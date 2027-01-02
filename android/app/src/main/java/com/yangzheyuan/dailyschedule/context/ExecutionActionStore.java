package com.yangzheyuan.dailyschedule.context;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.IOException;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;

/** 原生持久化 outbox。通知/围栏将来可复用 enqueue；不得读后即删。 */
public final class ExecutionActionStore {
    private static final String PREFS = "intellipath_execution_v1";
    private ExecutionActionStore() {}

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static synchronized JSONObject snapshot(Context context) throws JSONException {
        return new JSONObject(prefs(context).getString("snapshot", "{}"));
    }

    public static synchronized JSONArray pending(Context context) throws JSONException {
        return new JSONArray(prefs(context).getString("actions", "[]"));
    }

    public static synchronized void publish(Context context, JSONObject snapshot) throws Exception {
        if (snapshot.getInt("version") != 1 || snapshot.getJSONArray("tasks").length() > 100 ||
                snapshot.getLong("expiresAt") <= snapshot.getLong("generatedAt")) {
            throw new JSONException("Invalid widget snapshot");
        }
        if (!prefs(context).edit().putString("snapshot", snapshot.toString()).commit()) {
            throw new IOException("Widget snapshot was not persisted");
        }
    }

    public static synchronized void acknowledge(Context context, JSONArray eventIds) throws Exception {
        Set<String> ids = new HashSet<>();
        for (int i = 0; i < eventIds.length(); i++) ids.add(eventIds.getString(i));
        JSONArray retained = new JSONArray();
        JSONArray queue = pending(context);
        for (int i = 0; i < queue.length(); i++) {
            JSONObject row = queue.getJSONObject(i);
            if (!ids.contains(row.getJSONObject("event").getJSONObject("meta").getString("eventId"))) retained.put(row);
        }
        if (!prefs(context).edit().putString("actions", retained.toString()).commit()) {
            throw new IOException("Execution acknowledgement was not persisted");
        }
    }

    /** 显式提交成功后才让组件显示“已记录”，失败时保留旧显示并报错。 */
    public static synchronized boolean enqueueWidget(Context context, String slotId, long revision,
            String action, long now) throws Exception {
        if (!"complete".equals(action) && !"snooze_15m".equals(action)) return false;
        JSONObject state = snapshot(context);
        if (state.optLong("expiresAt") <= now) return false;
        JSONArray tasks = state.optJSONArray("tasks");
        if (tasks == null) return false;
        JSONObject task = null;
        for (int i = 0; i < tasks.length(); i++) {
            JSONObject candidate = tasks.getJSONObject(i);
            if (slotId.equals(candidate.getString("slotId")) && candidate.getLong("updatedAt") == revision) task = candidate;
        }
        if (task == null || task.getLong("dayEndAt") <= now || task.getLong("startAt") > now ||
                task.getLong("updatedAt") > now || deferredUntil(context, task) > now || isCompleted(context, task)) return false;
        String eventId = UUID.randomUUID().toString();
        JSONObject meta = new JSONObject().put("eventId", eventId).put("eventType", "execution.action")
                .put("contractVersion", "1.1.0").put("correlationId", eventId).put("producedAt", now)
                .put("producer", "C").put("aggregateId", task.getString("planId"))
                .put("aggregateRevision", task.getInt("planRevision")).put("occurredAt", now);
        JSONObject event = new JSONObject().put("meta", meta).put("userId", task.getString("userId"))
                .put("planId", task.getString("planId")).put("slotId", slotId).put("taskId", task.getString("taskId"))
                .put("planRevision", task.getInt("planRevision")).put("action", action).put("source", "widget");
        if ("snooze_15m".equals(action)) event.put("details", new JSONObject().put("snoozeUntil", now + 900000L));
        enqueue(context, new JSONObject().put("event", event).put("slotDate", task.getString("date"))
                .put("expectedUpdatedAt", revision));
        return true;
    }

    public static synchronized void enqueue(Context context, JSONObject envelope) throws Exception {
        JSONArray queue = pending(context);
        String eventId = envelope.getJSONObject("event").getJSONObject("meta").getString("eventId");
        for (int i = 0; i < queue.length(); i++) {
            if (eventId.equals(queue.getJSONObject(i).getJSONObject("event").getJSONObject("meta").getString("eventId"))) return;
        }
        // 不静默丢弃旧事件；满队列要求用户打开 App 同步。
        if (queue.length() >= 1000) throw new IOException("Open the app to sync pending actions");
        queue.put(envelope);
        if (!prefs(context).edit().putString("actions", queue.toString()).commit()) {
            throw new IOException("Execution action was not persisted");
        }
    }

    private static boolean matches(JSONObject row, JSONObject task) throws JSONException {
        JSONObject event = row.getJSONObject("event");
        return "widget".equals(event.optString("source")) && task.getString("slotId").equals(event.optString("slotId")) &&
                row.getLong("expectedUpdatedAt") == task.getLong("updatedAt");
    }

    public static synchronized boolean isCompleted(Context context, JSONObject task) throws JSONException {
        return isCompleted(pending(context), task);
    }

    static boolean isCompleted(JSONArray queue, JSONObject task) throws JSONException {
        for (int i = 0; i < queue.length(); i++) {
            JSONObject row = queue.getJSONObject(i);
            if (matches(row, task) && "complete".equals(row.getJSONObject("event").getString("action"))) return true;
        }
        return false;
    }

    public static synchronized long deferredUntil(Context context, JSONObject task) throws JSONException {
        return deferredUntil(pending(context), task);
    }

    static long deferredUntil(JSONArray queue, JSONObject task) throws JSONException {
        long until = task.optLong("deferredUntil");
        for (int i = 0; i < queue.length(); i++) {
            JSONObject row = queue.getJSONObject(i);
            JSONObject event = row.getJSONObject("event");
            if (matches(row, task) && "snooze_15m".equals(event.getString("action"))) {
                until = Math.max(until, event.getJSONObject("meta").getLong("occurredAt") + 900000L);
            }
        }
        return until;
    }
}
