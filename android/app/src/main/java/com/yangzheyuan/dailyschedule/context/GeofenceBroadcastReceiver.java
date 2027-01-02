package com.yangzheyuan.dailyschedule.context;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;
import com.google.android.gms.location.Geofence;
import com.google.android.gms.location.GeofencingEvent;
import org.json.JSONObject;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** 后台只负责去重、冷却和发通知；不启动页面，也不直接改时间轴。 */
public class GeofenceBroadcastReceiver extends BroadcastReceiver {
    private static final ExecutorService WORKER = Executors.newSingleThreadExecutor();

    @Override public void onReceive(Context context, Intent intent) {
        PendingResult result = goAsync();
        WORKER.execute(() -> {
            try {
                GeofencingEvent event = GeofencingEvent.fromIntent(intent);
                if (event == null || event.hasError() || event.getTriggeringGeofences() == null) return;
                int transition = event.getGeofenceTransition();
                if (transition != Geofence.GEOFENCE_TRANSITION_ENTER && transition != Geofence.GEOFENCE_TRANSITION_DWELL) return;
                for (Geofence fence : event.getTriggeringGeofences()) {
                    JSONObject rule = GeofenceManager.acceptTrigger(context, fence.getRequestId(), System.currentTimeMillis());
                    if (rule != null) ContextNotificationManager.show(context, rule);
                }
            } catch (Exception error) { Log.e("IntelliPathGeofence", "Geofence event failed", error); }
            finally { result.finish(); }
        });
    }
}
