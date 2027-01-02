package com.yangzheyuan.dailyschedule.context;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.content.Intent;
import com.getcapacitor.JSArray;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** C 模块原生统一入口。后续通知、围栏与组件能力继续在 context 包内扩展。 */
@CapacitorPlugin(name = "IntelliPathContext")
public class ContextExecutionPlugin extends Plugin {
    @PluginMethod
    public void registerGeofence(PluginCall call) {
        try {
            JSObject raw = call.getObject("rule");
            if (raw == null) throw new IllegalArgumentException("rule is required");
            GeofenceManager.register(getContext(), raw, new GeofenceManager.Callback() {
                @Override public void success(String status, String[] warnings) {
                    JSArray warningArray = new JSArray();
                    for (String warning : warnings) warningArray.put(warning);
                    JSObject result = new JSObject().put("status", status).put("warnings", warningArray);
                    call.resolve(result);
                }
                @Override public void failure(String message) { call.reject(message); }
            });
        } catch (Exception error) { call.reject("Unable to register geofence", error); }
    }

    @PluginMethod
    public void removeGeofence(PluginCall call) {
        try {
            String ruleId = call.getString("ruleId");
            if (ruleId == null || ruleId.trim().isEmpty()) throw new IllegalArgumentException("ruleId is required");
            GeofenceManager.remove(getContext(), ruleId, new GeofenceManager.Callback() {
                @Override public void success(String status, String[] warnings) { call.resolve(); }
                @Override public void failure(String message) { call.reject(message); }
            });
        } catch (Exception error) { call.reject("Unable to remove geofence", error); }
    }

    @PluginMethod
    public void listRegisteredGeofences(PluginCall call) {
        try {
            JSObject result = new JSObject();
            result.put("rules", new JSArray(GeofenceManager.list(getContext()).toString()));
            call.resolve(result);
        } catch (Exception error) { call.reject("Unable to list geofences", error); }
    }

    @PluginMethod
    public void requestGeofencePermissions(PluginCall call) {
        String step = call.getString("step");
        if (step == null) step = "foreground";
        String[] permissions;
        if ("notification".equals(step) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            permissions = new String[]{ Manifest.permission.POST_NOTIFICATIONS };
        } else if ("background".equals(step) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            permissions = new String[]{ Manifest.permission.ACCESS_BACKGROUND_LOCATION };
        } else {
            permissions = new String[]{ Manifest.permission.ACCESS_FINE_LOCATION };
        }
        try {
            androidx.core.app.ActivityCompat.requestPermissions(getActivity(), permissions, 9123);
            JSObject result = permissionResult();
            result.put("requested", true);
            call.resolve(result);
        } catch (Exception error) { call.reject("Unable to request location permissions", error); }
    }

    private JSObject permissionResult() {
        JSObject result = new JSObject();
        String notification = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ? "granted" : permissionState(Manifest.permission.POST_NOTIFICATIONS);
        result.put("notification", notification);
        result.put("foregroundLocation", permissionState(Manifest.permission.ACCESS_FINE_LOCATION));
        result.put("backgroundLocation", Build.VERSION.SDK_INT < Build.VERSION_CODES.Q
                ? permissionState(Manifest.permission.ACCESS_FINE_LOCATION) : permissionState(Manifest.permission.ACCESS_BACKGROUND_LOCATION));
        return result;
    }

    @PluginMethod
    public void publishWidget(PluginCall call) {
        WidgetActionReceiver.WORKER.execute(() -> {
            try {
                JSObject snapshot = call.getObject("snapshot");
                if (snapshot == null) throw new IllegalArgumentException("snapshot is required");
                ExecutionActionStore.publish(getContext(), snapshot);
                ActionWidgetProvider.refreshAll(getContext());
                call.resolve();
            } catch (Exception error) { call.reject("Unable to publish widget", error); }
        });
    }

    @PluginMethod
    public void readExecutionActions(PluginCall call) {
        try {
            JSObject result = new JSObject();
            result.put("actions", ExecutionActionStore.pending(getContext()));
            call.resolve(result);
        } catch (Exception error) { call.reject("Unable to read execution queue", error); }
    }

    @PluginMethod
    public void acknowledgeExecutionActions(PluginCall call) {
        WidgetActionReceiver.WORKER.execute(() -> {
            try {
                JSArray ids = call.getArray("eventIds");
                if (ids == null) throw new IllegalArgumentException("eventIds is required");
                ExecutionActionStore.acknowledge(getContext(), ids);
                ActionWidgetProvider.refreshAll(getContext());
                call.resolve();
            } catch (Exception error) { call.reject("Unable to acknowledge execution queue", error); }
        });
    }

    @PluginMethod
    public void getWidgetLaunch(PluginCall call) {
        Intent intent = getActivity().getIntent();
        JSObject result = new JSObject();
        boolean available = intent != null && intent.getBooleanExtra("widgetOpen", false);
        result.put("available", available);
        if (available) {
            result.put("date", intent.getStringExtra("widgetDate"));
            intent.removeExtra("widgetOpen");
            intent.removeExtra("widgetDate");
        }
        call.resolve(result);
    }

    @Override protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (intent.getBooleanExtra("widgetOpen", false)) {
            getActivity().setIntent(intent);
            notifyListeners("widgetLaunch", new JSObject(), true);
        }
    }

    private String permissionState(String permission) {
        return ContextCompat.checkSelfPermission(getContext(), permission) == PackageManager.PERMISSION_GRANTED
                ? "granted"
                : "prompt";
    }

    @PluginMethod
    public void getPermissionState(PluginCall call) {
        call.resolve(permissionResult());
    }
}
