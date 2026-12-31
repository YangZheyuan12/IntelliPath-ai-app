package com.yangzheyuan.dailyschedule.context;

import android.Manifest;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import com.google.android.gms.location.Geofence;
import com.google.android.gms.location.GeofencingClient;
import com.google.android.gms.location.GeofencingRequest;
import com.google.android.gms.location.LocationServices;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.List;

/** Google Play services 适配器。规则与触发状态都落 SharedPreferences，重启后可恢复。 */
public final class GeofenceManager {
    private static final String PREFS = "intellipath_geofence_v1";
    private static final String RULES = "rules";
    private static final int MAX_GEOFENCES = 100;
    private static final int REQUEST_CODE = 9321;

    public interface Callback {
        void success(String status, String[] warnings);
        void failure(String message);
    }

    private GeofenceManager() {}

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static JSONArray rows(Context context) throws JSONException {
        return new JSONArray(prefs(context).getString(RULES, "[]"));
    }

    private static JSONObject find(Context context, String id) throws JSONException {
        JSONArray all = rows(context);
        for (int i = 0; i < all.length(); i++) if (id.equals(all.getJSONObject(i).getJSONObject("rule").optString("id"))) return all.getJSONObject(i);
        return null;
    }

    static boolean hasLocationPermission(Context context) {
        return ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED &&
                (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED);
    }

    static boolean canNotify(Context context) {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || NotificationManagerCompat.from(context).areNotificationsEnabled();
    }

    public static void register(Context context, JSONObject rule, Callback callback) throws JSONException {
        String id = rule.optString("id");
        double latitude = rule.optJSONObject("center") == null ? Double.NaN : rule.getJSONObject("center").optDouble("latitude", Double.NaN);
        double longitude = rule.optJSONObject("center") == null ? Double.NaN : rule.getJSONObject("center").optDouble("longitude", Double.NaN);
        double radius = rule.optDouble("radiusMeters", Double.NaN);
        long validUntil = rule.optLong("validUntil", 0);
        if (id.isEmpty() || !Double.isFinite(latitude) || !Double.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180 ||
                !Double.isFinite(radius) || radius < 100 || radius > 100000 || validUntil <= System.currentTimeMillis()) {
            callback.failure("Invalid geofence rule"); return;
        }
        if (!hasLocationPermission(context)) { callback.success("degraded", new String[]{"需要前台精确定位和后台定位权限"}); return; }
        if (!canNotify(context)) { callback.success("degraded", new String[]{"通知权限未开启，空间提醒已暂缓"}); return; }
        JSONArray all = rows(context);
        if (find(context, id) == null && all.length() >= MAX_GEOFENCES) { callback.success("degraded", new String[]{"已达到设备地理围栏上限"}); return; }
        removeInternal(context, id);
        Geofence.Builder builder = new Geofence.Builder().setRequestId(id).setCircularRegion(latitude, longitude, (float) radius)
                .setExpirationDuration(Math.max(1L, validUntil - System.currentTimeMillis()))
                .setTransitionTypes("dwell".equals(rule.optString("transition")) ? Geofence.GEOFENCE_TRANSITION_DWELL : Geofence.GEOFENCE_TRANSITION_ENTER);
        if ("dwell".equals(rule.optString("transition"))) builder.setLoiteringDelay(60_000);
        GeofencingRequest request = new GeofencingRequest.Builder().setInitialTrigger(GeofencingRequest.INITIAL_TRIGGER_ENTER).addGeofence(builder.build()).build();
        LocationServices.getGeofencingClient(context).addGeofences(request, pendingIntent(context)).addOnSuccessListener(unused -> {
            try {
                JSONArray current = rows(context);
                current.put(new JSONObject().put("rule", rule).put("lastTriggeredAt", 0).put("triggered", false));
                if (!prefs(context).edit().putString(RULES, current.toString()).commit()) callback.failure("地理围栏未能持久化");
                else callback.success("scheduled", new String[0]);
            } catch (Exception error) { callback.failure(error.getMessage() == null ? "地理围栏保存失败" : error.getMessage()); }
        }).addOnFailureListener(error -> callback.failure(error.getMessage() == null ? "地理围栏注册失败" : error.getMessage()));
    }

    public static void remove(Context context, String id, Callback callback) {
        try {
            removeInternal(context, id);
            callback.success("cancelled", new String[0]);
        } catch (Exception error) { callback.failure(error.getMessage() == null ? "地理围栏删除失败" : error.getMessage()); }
    }

    private static void removeInternal(Context context, String id) throws Exception {
        GeofencingClient client = LocationServices.getGeofencingClient(context);
        client.removeGeofences(java.util.Collections.singletonList(id));
        JSONArray all = rows(context); JSONArray retained = new JSONArray();
        for (int i = 0; i < all.length(); i++) if (!id.equals(all.getJSONObject(i).getJSONObject("rule").optString("id"))) retained.put(all.getJSONObject(i));
        if (!prefs(context).edit().putString(RULES, retained.toString()).commit()) throw new IllegalStateException("地理围栏删除未持久化");
    }

    public static JSONArray list(Context context) throws JSONException {
        JSONArray result = new JSONArray(); JSONArray all = rows(context);
        for (int i = 0; i < all.length(); i++) result.put(all.getJSONObject(i).getJSONObject("rule"));
        return result;
    }

    static PendingIntent pendingIntent(Context context) {
        Intent intent = new Intent(context, GeofenceBroadcastReceiver.class).setAction("com.yangzheyuan.dailyschedule.GEOFENCE_EVENT");
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0);
        return PendingIntent.getBroadcast(context, REQUEST_CODE, intent, flags);
    }

    static JSONObject acceptTrigger(Context context, String id, long now) throws Exception {
        JSONArray all = rows(context);
        for (int i = 0; i < all.length(); i++) {
            JSONObject row = all.getJSONObject(i); JSONObject rule = row.getJSONObject("rule");
            if (!id.equals(rule.optString("id"))) continue;
            long last = row.optLong("lastTriggeredAt", 0);
            if (now < rule.optLong("validFrom", 0) || now >= rule.optLong("validUntil", 0) ||
                    (rule.optBoolean("triggerOnce", false) && row.optBoolean("triggered", false)) ||
                    last > 0 && now - last < rule.optLong("cooldownMin", 15) * 60_000L) return null;
            row.put("lastTriggeredAt", now).put("triggered", true);
            if (!prefs(context).edit().putString(RULES, all.toString()).commit()) throw new IllegalStateException("围栏触发状态未能保存");
            return rule;
        }
        return null;
    }
}
