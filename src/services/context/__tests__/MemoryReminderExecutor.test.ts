import { describe, expect, it } from 'vitest';
import { reminderPayloadFixture } from '@/domain/contracts/__fixtures__';
import { MemoryReminderExecutor } from '@/services/context';

function meta(idempotencyKey: string) {
  return {
    contractVersion: '1.1.0' as const,
    requestId: `request-${idempotencyKey}`,
    correlationId: 'flow-1',
    producedAt: 100,
    producer: 'B' as const,
    idempotencyKey,
  };
}

describe('MemoryReminderExecutor', () => {
  it('同一幂等键重放只返回同一注册结果', async () => {
    const executor = new MemoryReminderExecutor();
    const command = {
      type: 'schedule' as const,
      meta: meta('schedule-1'),
      expectedPlanRevision: 1,
      payload: reminderPayloadFixture,
    };

    const first = await executor.execute(command);
    const replay = await executor.execute(command);

    expect(replay).toEqual(first);
  });

  it('已接收新版计划后拒绝旧版本提醒', async () => {
    const executor = new MemoryReminderExecutor();
    await executor.execute({
      type: 'schedule',
      meta: meta('schedule-new'),
      expectedPlanRevision: 2,
      payload: { ...reminderPayloadFixture, planRevision: 2 },
    });
    const stale = await executor.execute({
      type: 'update',
      meta: meta('update-old'),
      expectedPlanRevision: 1,
      payload: reminderPayloadFixture,
    });

    expect(stale).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
  });
});
