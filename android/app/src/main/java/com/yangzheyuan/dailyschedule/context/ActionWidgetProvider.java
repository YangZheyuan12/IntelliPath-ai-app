package com.yangzheyuan.dailyschedule.context;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.Log;
import android.view.View;
import android.widget.RemoteViews;
import com.yangzheyuan.dailyschedule.MainActivity;
import com.yangzheyuan.dailyschedule.R;
import org.json.JSONArray;
import org.json.JSONObject;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

public class ActionWidgetProvider extends AppWidgetProvider {
    private static final String REFRESH = "com.yangzheyuan.dailyschedule.WIDGET_REFRESH";

    @Override public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        String action = intent.getAction();
        if (REFRESH.equals(action) || Intent.ACTION_BOOT_COMPLETED.equals(action) ||
                Intent.ACTION_TIME_CHANGED.equals(action) || Intent.ACTION_TIMEZONE_CHANGED.equals(action)) refreshAll(context);
    }

    @Override public void onUpdate(Context context, AppWidgetManager manager, int[] ids) { refreshAll(context); }
    @Override public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) { refreshAll(context); }
    @Override public void onDisabled(Context context) {
        ((AlarmManager) context.getSystemService(Context.ALARM_SERVICE)).cancel(refreshIntent(context));
    }

    private static PendingIntent refreshIntent(Context context) {
        return PendingIntent.getBroadcast(context, 0, new Intent(context, ActionWidgetProvider.class).setAction(REFRESH),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent openApp(Context context, JSONObject task) {
        Intent intent = new Intent(context, MainActivity.class).setAction("intellipath.widget.OPEN")
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (task != null) intent.putExtra("widgetDate", task.optString("date"));
        intent.putExtra("widgetOpen", true);
        return PendingIntent.getActivity(context, 7201, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent action(Context context, JSONObject task, String name) {
        Intent intent = new Intent(context, WidgetActionReceiver.class).setAction(name)
                .setData(Uri.parse("intellipath-widget://action/" + Uri.encode(task.optString("slotId")) + "/" + task.optLong("updatedAt") + "/" + name))
                .putExtra("slotId", task.optString("slotId")).putExtra("updatedAt", task.optLong("updatedAt"));
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    public static synchronized void refreshAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, ActionWidgetProvider.class));
        if (ids.length == 0) return;
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.action_widget);
        long now = System.currentTimeMillis();
        long refreshAt = now + 30 * 60_000L;
        JSONObject current = null;
        JSONObject next = null;
        views.setViewVisibility(R.id.widget_actions, View.GONE);
        views.setViewVisibility(R.id.widget_countdown, View.GONE);
        views.setChronometer(R.id.widget_countdown, SystemClock.elapsedRealtime(), "%s", false);
        views.setTextViewText(R.id.widget_location, "");
        views.setTextViewText(R.id.widget_reason, "");
        views.setTextViewText(R.id.widget_remaining, "");
        views.setTextViewText(R.id.widget_next, "下一项：暂无安排");
        try {
            JSONObject snapshot = ExecutionActionStore.snapshot(context);
            JSONArray queue = ExecutionActionStore.pending(context);
            boolean expired = snapshot.optLong("expiresAt") <= now;
            views.setTextViewText(R.id.widget_title, expired ? "请打开 App 同步计划" : "当前没有待执行任务");
            if (!expired) {
                refreshAt = Math.min(refreshAt, snapshot.getLong("expiresAt"));
                JSONArray tasks = snapshot.getJSONArray("tasks");
                JSONObject overdue = null;
                boolean hasDeferred = false;
                for (int i = 0; i < tasks.length(); i++) {
                    JSONObject task = tasks.getJSONObject(i);
                    long start = task.getLong("startAt");
                    long end = task.optLong("endAt", 0);
                    long dayEnd = task.getLong("dayEndAt");
                    long deferred = ExecutionActionStore.deferredUntil(queue, task);
                    if (dayEnd <= now || ExecutionActionStore.isCompleted(queue, task)) continue;
                    refreshAt = Math.min(refreshAt, dayEnd);
                    if (deferred > now) { hasDeferred = true; refreshAt = Math.min(refreshAt, deferred); continue; }
                    if (start > now) {
                        refreshAt = Math.min(refreshAt, start);
                        if (next == null) next = task;
                    } else if (end == 0 || end > now) {
                        // 按开始时间升序，最近开始的任务优先；无结束时间的旧任务不遮住新任务。
                        current = task;
                        if (end > now) refreshAt = Math.min(refreshAt, end);
                    } else { overdue = task; }
                }
                if (current == null) current = overdue;
                if (current == null && hasDeferred) views.setTextViewText(R.id.widget_title, "当前任务已暂缓展示");
                if (current != null) {
                    views.setTextViewText(R.id.widget_title, current.getString("title"));
                    views.setTextViewText(R.id.widget_location, "地点 · " + current.getString("location"));
                    views.setTextViewText(R.id.widget_reason, current.getString("reason"));
                    long end = current.optLong("endAt", 0);
                    views.setTextViewText(R.id.widget_remaining, end == 0 ? "进行中 · 未设置结束时间" : end <= now ? "计划时间已过 · 待完成" : "距计划结束");
                    if (end > now) {
                        views.setViewVisibility(R.id.widget_countdown, View.VISIBLE);
                        views.setChronometerCountDown(R.id.widget_countdown, true);
                        views.setChronometer(R.id.widget_countdown, SystemClock.elapsedRealtime() + end - now, "%s", true);
                    }
                    views.setViewVisibility(R.id.widget_actions, View.VISIBLE);
                    views.setOnClickPendingIntent(R.id.widget_complete, action(context, current, "complete"));
                    views.setOnClickPendingIntent(R.id.widget_snooze, action(context, current, "snooze_15m"));
                }
                if (next != null) views.setTextViewText(R.id.widget_next, "下一项 · " +
                        new SimpleDateFormat("MM-dd HH:mm", Locale.getDefault()).format(new Date(next.getLong("startAt"))) + "  " + next.getString("title"));
            }
            int count = queue.length();
            views.setTextViewText(R.id.widget_status, count > 0 ? count + " 条操作待同步 · 点击打开 App" : "IntelliPath · 点击查看时间轴");
        } catch (Exception error) {
            Log.e("IntelliPathWidget", "Unable to render widget", error);
            views.setTextViewText(R.id.widget_title, "组件数据不可用，请打开 App 重试");
            views.setViewVisibility(R.id.widget_actions, View.GONE);
        }
        views.setOnClickPendingIntent(R.id.widget_root, openApp(context, current != null ? current : next));
        manager.updateAppWidget(ids, views);
        // 不申请精确闹钟权限；休眠/省电时边界刷新可能延迟，倒计时由宿主 Chronometer 自行更新。
        ((AlarmManager) context.getSystemService(Context.ALARM_SERVICE)).setAndAllowWhileIdle(
                AlarmManager.RTC, Math.max(now + 30_000L, refreshAt), refreshIntent(context));
    }
}
