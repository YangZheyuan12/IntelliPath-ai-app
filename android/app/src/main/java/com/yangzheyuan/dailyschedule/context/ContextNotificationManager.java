package com.yangzheyuan.dailyschedule.context;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import com.yangzheyuan.dailyschedule.MainActivity;
import com.yangzheyuan.dailyschedule.R;
import org.json.JSONObject;

/** 空间提醒的最小通知适配器；通知点击只打开 App，执行按钮仍由后续通知阶段接管。 */
public final class ContextNotificationManager {
    private static final String CHANNEL_ID = "intellipath-geofence";
    private ContextNotificationManager() {}

    public static void show(Context context, JSONObject rule) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) manager.createNotificationChannel(new NotificationChannel(CHANNEL_ID, "位置提醒", NotificationManager.IMPORTANCE_DEFAULT));
        Intent intent = new Intent(context, MainActivity.class).setAction("intellipath.geofence.open").addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra("geofenceTaskId", rule.optString("taskId"));
        PendingIntent pending = PendingIntent.getActivity(context, rule.optString("id").hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        JSONObject center = rule.optJSONObject("center");
        String label = center == null ? "目标地点" : center.optString("label", "目标地点");
        NotificationCompat.Builder notification = new NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.mipmap.ic_launcher).setContentTitle("到达提醒").setContentText("你已接近「" + label + "」")
                .setContentIntent(pending).setAutoCancel(true).setPriority(NotificationCompat.PRIORITY_DEFAULT);
        manager.notify(Math.abs(rule.optString("id").hashCode()), notification.build());
    }
}
