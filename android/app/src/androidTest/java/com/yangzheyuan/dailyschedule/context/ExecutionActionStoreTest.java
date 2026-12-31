package com.yangzheyuan.dailyschedule.context;

import android.content.Context;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.After;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

/** 使用测试 APK 自己的 Context，绝不清除被测 App 的用户队列。 */
@RunWith(AndroidJUnit4.class)
public class ExecutionActionStoreTest {
    private Context context;
    private long now;
    private JSONObject task;
    private JSONObject snapshot;

    @Before public void setUp() throws Exception {
        context = InstrumentationRegistry.getInstrumentation().getContext();
        context.getSharedPreferences("intellipath_execution_v1", Context.MODE_PRIVATE).edit().clear().commit();
        now = System.currentTimeMillis();
        task = new JSONObject().put("slotId", "slot").put("date", "2026-12-30").put("userId", "local-device")
                .put("taskId", "slot").put("planId", "local:slot").put("planRevision", 0)
                .put("updatedAt", now - 1000).put("title", "测试任务").put("startAt", now - 10000)
                .put("endAt", now + 60000).put("dayEndAt", now + 3600000).put("deferredUntil", 0);
        snapshot = new JSONObject().put("version", 1).put("generatedAt", now).put("expiresAt", now + 3600000)
                .put("tasks", new JSONArray().put(task));
        ExecutionActionStore.publish(context, snapshot);
    }

    @After public void tearDown() {
        context.getSharedPreferences("intellipath_execution_v1", Context.MODE_PRIVATE).edit().clear().commit();
    }

    @Test public void completionPersistsWithoutWebViewAndDoubleTapDoesNotDuplicate() throws Exception {
        assertTrue(ExecutionActionStore.enqueueWidget(context, "slot", now - 1000, "complete", now));
        assertFalse(ExecutionActionStore.enqueueWidget(context, "slot", now - 1000, "complete", now + 1));
        JSONArray persisted = new JSONArray(context.getSharedPreferences("intellipath_execution_v1", Context.MODE_PRIVATE)
                .getString("actions", "[]"));
        assertEquals(1, persisted.length());
        JSONObject event = persisted.getJSONObject(0).getJSONObject("event");
        assertEquals("1.1.0", event.getJSONObject("meta").getString("contractVersion"));
        assertEquals("widget", event.getString("source"));
        assertTrue(ExecutionActionStore.isCompleted(context, task));
    }

    @Test public void snoozeExpiresAndAllowsSubsequentCompletion() throws Exception {
        assertTrue(ExecutionActionStore.enqueueWidget(context, "slot", now - 1000, "snooze_15m", now));
        assertEquals(now + 900000, ExecutionActionStore.deferredUntil(context, task));
        assertFalse(ExecutionActionStore.enqueueWidget(context, "slot", now - 1000, "complete", now + 1));
        assertTrue(ExecutionActionStore.enqueueWidget(context, "slot", now - 1000, "complete", now + 900000));
        assertEquals(2, ExecutionActionStore.pending(context).length());
    }

    @Test public void snapshotRefreshNeverErasesPendingActionsAndAckIsSelective() throws Exception {
        ExecutionActionStore.enqueueWidget(context, "slot", now - 1000, "snooze_15m", now);
        String firstId = ExecutionActionStore.pending(context).getJSONObject(0).getJSONObject("event").getJSONObject("meta").getString("eventId");
        ExecutionActionStore.publish(context, snapshot);
        assertEquals(1, ExecutionActionStore.pending(context).length());
        ExecutionActionStore.enqueueWidget(context, "slot", now - 1000, "complete", now + 900000);
        ExecutionActionStore.acknowledge(context, new JSONArray().put(firstId));
        assertEquals(1, ExecutionActionStore.pending(context).length());
        assertTrue(ExecutionActionStore.isCompleted(context, task));
    }

    @Test public void staleButtonsUnknownActionsAndExpiredSnapshotsAreRejected() throws Exception {
        assertFalse(ExecutionActionStore.enqueueWidget(context, "slot", now - 2000, "complete", now));
        assertFalse(ExecutionActionStore.enqueueWidget(context, "missing", now - 1000, "complete", now));
        assertFalse(ExecutionActionStore.enqueueWidget(context, "slot", now - 1000, "unknown", now));
        assertFalse(ExecutionActionStore.enqueueWidget(context, "slot", now - 1000, "complete", now + 3600001));
        assertEquals(0, ExecutionActionStore.pending(context).length());
    }
}
