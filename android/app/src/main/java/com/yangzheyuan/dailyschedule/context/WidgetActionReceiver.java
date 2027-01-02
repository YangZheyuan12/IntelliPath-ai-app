package com.yangzheyuan.dailyschedule.context;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.widget.Toast;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** 独立于 WebView 的执行入口。进程冷启动也先写盘，绝不直接启动 Activity。 */
public class WidgetActionReceiver extends BroadcastReceiver {
    static final ExecutorService WORKER = Executors.newSingleThreadExecutor();

    @Override public void onReceive(Context context, Intent intent) {
        PendingResult result = goAsync();
        WORKER.execute(() -> {
            try {
                boolean stored = ExecutionActionStore.enqueueWidget(context, intent.getStringExtra("slotId"),
                        intent.getLongExtra("updatedAt", -1), intent.getAction(), System.currentTimeMillis());
                if (stored) show(context, "snooze_15m".equals(intent.getAction())
                        ? "组件暂缓展示 15 分钟，原日程不变" : "已记录完成，打开 App 后同步");
                else show(context, "任务已变化或操作已记录，请查看最新组件");
                ActionWidgetProvider.refreshAll(context);
            } catch (Exception error) {
                Log.e("IntelliPathWidget", "Unable to persist widget action", error);
                show(context, "操作未保存，请打开 App 重试");
            } finally { result.finish(); }
        });
    }

    private static void show(Context context, String message) {
        new Handler(Looper.getMainLooper()).post(() -> Toast.makeText(context, message, Toast.LENGTH_LONG).show());
    }
}
