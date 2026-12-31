import { describe, expect, it, vi } from 'vitest';
import type {
  ContextSnapshot,
  ContractMeta,
  ContractResult,
  ExecutionRecord,
  ExecutionLearningPort,
  ReminderCommand,
  ReminderExecutorPort,
  ReminderRegistration,
} from '@/domain/contracts';
import { ContextExecutionCoordinator, MemoryContextEventBus } from '../ContextExecutionCoordinator';
import { GeofenceService, type GeofenceBridge } from '../geofenceService';

const now = 1_700_000_000_000;

function meta(requestId = 'request-1'): ContractMeta {
  return {
    contractVersion: '1.1.0',
    requestId,
    correlationId: requestId,
    producedAt: now,
    producer: 'C',
  };
}

function snapshot(overrides: Partial<ContextSnapshot> = {}): ContextSnapshot {
  return {
    snapshotId: 'snapshot-1',
    userId: 'user-1',
    capturedAt: now,
    expiresAt: now + 30 * 60_000,
    currentLocation: { label: '宿舍', latitude: 28.2, longitude: 112.9, resolution: 'resolved' },
    weather: {
      condition: 'clear',
      precipitationProbability: 0.05,
      observedAt: now,
      expiresAt: now + 60 * 60_000,
    },
    networkAvailable: true,
    permissions: { notification: 'granted', foregroundLocation: 'granted', backgroundLocation: 'prompt' },
    availableResources: [{ type: 'network', label: '校园网络', available: true, confidence: 1 }],
    ...overrides,
  };
}

class FakeExecutionLearning implements ExecutionLearningPort {
  readonly records: ExecutionRecord[] = [];

  async recordExecution(command: { meta: ContractMeta & { idempotencyKey: string }; record: ExecutionRecord }): Promise<ContractResult<{ stored: true }>> {
    this.records.push(command.record);
    return { ok: true, data: { stored: true }, meta: command.meta };
  }
}

class FakeReminderExecutor implements ReminderExecutorPort {
  async execute(command: ReminderCommand): Promise<ContractResult<ReminderRegistration>> {
    const reminderId = command.type === 'cancel' ? command.reminderId : command.payload.reminderId;
    return {
      ok: true,
      data: {
        reminderId,
        status: command.type === 'cancel' ? 'cancelled' : 'scheduled',
        effectiveTriggerAt: command.type === 'cancel' ? undefined : command.payload.triggerAt,
        warnings: [],
      },
      meta: command.meta,
    };
  }
}

describe('ContextExecutionCoordinator', () => {
  it('执行事件先交给 D，再通知 B；重复事件不会重复学习', async () => {
    const learning = new FakeExecutionLearning();
    const bus = new MemoryContextEventBus();
    const coordinator = new ContextExecutionCoordinator({
      reminderExecutor: new FakeReminderExecutor(),
      executionLearning: learning,
      createMeta: (correlationId) => meta(correlationId),
      now: () => now,
      newId: (prefix) => `${prefix}-generated`,
      sinks: {
        publishExecutionAction: (event) => bus.publishExecutionAction(event),
      },
    });
    const input = {
      eventId: 'event-1',
      userId: 'user-1',
      planId: 'plan-1',
      taskId: 'task-1',
      planRevision: 2,
      action: 'complete' as const,
      source: 'notification' as const,
    };
    const first = await coordinator.dispatchExecutionAction(input);
    const replay = await coordinator.dispatchExecutionAction(input);
    expect(first.ok).toBe(true);
    expect(replay.ok).toBe(true);
    expect(learning.records).toHaveLength(1);
    expect(bus.executionActions).toHaveLength(1);
    expect(first.ok && first.data.record.sourceEventId).toBe('event-1');
  });

  it('B 暂不可达时保留待发送事件，恢复后可重试', async () => {
    const learning = new FakeExecutionLearning();
    let available = false;
    const coordinator = new ContextExecutionCoordinator({
      reminderExecutor: new FakeReminderExecutor(),
      executionLearning: learning,
      createMeta: (correlationId) => meta(correlationId),
      now: () => now,
      sinks: {
        publishExecutionAction: async () => {
          if (!available) throw new Error('B 暂不可达');
        },
      },
    });
    const result = await coordinator.dispatchExecutionAction({
      eventId: 'event-pending', userId: 'user-1', planId: 'plan-1', taskId: 'task-1',
      planRevision: 1, action: 'replan', source: 'widget',
    });
    expect(result.ok).toBe(false);
    expect(coordinator.pendingEvents()).toEqual({ executionActions: 1, contextChanges: 0 });
    available = true;
    expect(await coordinator.retryPendingEvents()).toEqual({ executionActions: 0, contextChanges: 0 });
  });

  it('环境恶化会生成 replan_required，旧快照被拒绝', async () => {
    const bus = new MemoryContextEventBus();
    const coordinator = new ContextExecutionCoordinator({
      reminderExecutor: new FakeReminderExecutor(),
      executionLearning: new FakeExecutionLearning(),
      createMeta: (correlationId) => meta(correlationId),
      now: () => now,
      newId: (prefix) => `${prefix}-context`,
      sinks: { publishContextChanged: (event) => bus.publishContextChanged(event) },
    });
    const previous = snapshot();
    const current = snapshot({
      snapshotId: 'snapshot-2',
      capturedAt: now + 60_000,
      weather: { ...previous.weather!, condition: 'rain', precipitationProbability: 0.9 },
      networkAvailable: false,
    });
    const changed = await coordinator.ingestContextChange(previous, current);
    expect(changed.ok).toBe(true);
    expect(changed.ok && changed.data?.significance).toBe('replan_required');
    expect(changed.ok && changed.data?.changedFields).toEqual(['weather', 'network']);
    expect(bus.contextChanges).toHaveLength(1);

    const stale = await coordinator.ingestContextChange(current, previous);
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.error.code).toBe('STALE_REVISION');
  });

  it('围栏平台降级时仍保留通知注册结果', async () => {
    const bridge: GeofenceBridge = {
      registerGeofence: vi.fn(async () => ({ status: 'degraded' as const, warnings: ['后台定位权限未授予'] })),
      removeGeofence: vi.fn(async () => undefined),
      listRegisteredGeofences: vi.fn(async () => ({ rules: [] })),
    };
    const coordinator = new ContextExecutionCoordinator({
      reminderExecutor: new FakeReminderExecutor(),
      executionLearning: new FakeExecutionLearning(),
      createMeta: (correlationId) => meta(correlationId),
      now: () => now,
      geofenceService: new GeofenceService(bridge, () => now),
    });
    const command: ReminderCommand = {
      type: 'schedule',
      meta: { ...meta('reminder'), idempotencyKey: 'schedule-1' },
      expectedPlanRevision: 1,
      payload: {
        reminderId: 'reminder-1', userId: 'user-1', planId: 'plan-1', taskId: 'task-1', planRevision: 1,
        title: '取快递', body: '经过快递站时提醒', triggerAt: now + 60_000, urgency: 'near',
        actions: ['complete', 'snooze_15m', 'replan'],
        geofence: {
          id: 'geofence-1', taskId: 'task-1',
          center: { label: '快递站', latitude: 28.2, longitude: 112.9, resolution: 'user_confirmed' },
          radiusMeters: 150, transition: 'enter', validFrom: now - 60_000, validUntil: now + 3_600_000,
          cooldownMin: 15, triggerOnce: true,
        },
      },
    };
    const result = await coordinator.executeReminder(command);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.status).toBe('degraded');
      expect(result.data.warnings).toContain('后台定位权限未授予');
    }
  });
});
