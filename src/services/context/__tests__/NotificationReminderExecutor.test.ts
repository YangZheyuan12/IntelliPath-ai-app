import { describe, expect, it, vi } from 'vitest';
import type { ReminderCommand } from '@/domain/contracts';
import { reminderPayloadFixture } from '@/domain/contracts/__fixtures__';
import { NotificationReminderExecutor, type NotificationBridge } from '@/services/context';

function meta(idempotencyKey: string) {
  return {
    contractVersion: '1.1.0' as const,
    requestId: `request-${idempotencyKey}`,
    correlationId: 'flow-notification',
    producedAt: 100,
    producer: 'B' as const,
    idempotencyKey,
  };
}

function schedule(idempotencyKey: string, revision = 1): Extract<ReminderCommand, { type: 'schedule' }> {
  return {
    type: 'schedule',
    meta: meta(idempotencyKey),
    expectedPlanRevision: revision,
    payload: { ...reminderPayloadFixture, planRevision: revision },
  };
}

describe('NotificationReminderExecutor', () => {
  it('权限拒绝时不让计划失败，而是降级为应用内提醒', async () => {
    const bridge: NotificationBridge = {
      requestPermission: vi.fn(async () => 'denied' as const),
      schedule: vi.fn(),
      cancel: vi.fn(),
    };
    const result = await new NotificationReminderExecutor(bridge).execute(schedule('denied'));

    expect(result).toMatchObject({
      ok: true,
      data: { status: 'degraded', degradedReason: 'permission_denied' },
    });
    expect(bridge.schedule).not.toHaveBeenCalled();
  });

  it('通过系统通知端口排程，并按幂等键返回同一结果', async () => {
    const bridge: NotificationBridge = {
      requestPermission: vi.fn(async () => 'granted' as const),
      schedule: vi.fn(async () => ({ platformRegistrationId: 'local:42', warnings: [] })),
      cancel: vi.fn(),
    };
    const executor = new NotificationReminderExecutor(bridge);
    const command = schedule('schedule-1');
    const first = await executor.execute(command);
    const replay = await executor.execute(command);

    expect(first).toMatchObject({ ok: true, data: { status: 'scheduled', platformRegistrationId: 'local:42' } });
    expect(replay).toEqual(first);
    expect(bridge.schedule).toHaveBeenCalledTimes(1);
  });

  it('取消命令会调用桥接器，并阻止旧提醒继续存在', async () => {
    const bridge: NotificationBridge = {
      requestPermission: vi.fn(async () => 'granted' as const),
      schedule: vi.fn(async () => ({ warnings: [] })),
      cancel: vi.fn(async () => undefined),
    };
    const executor = new NotificationReminderExecutor(bridge);
    const command = schedule('cancel-1');
    await executor.execute(command);
    const result = await executor.execute({
      type: 'cancel',
      meta: meta('cancel-2'),
      expectedPlanRevision: 1,
      userId: reminderPayloadFixture.userId,
      planId: reminderPayloadFixture.planId,
      reminderId: reminderPayloadFixture.reminderId,
      reason: '用户完成任务',
    });

    expect(result).toMatchObject({ ok: true, data: { status: 'cancelled' } });
    expect(bridge.cancel).toHaveBeenCalledTimes(1);
  });
});
