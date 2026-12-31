import { describe, expect, it } from 'vitest';
import { reminderPayloadFixture } from '@/domain/contracts/__fixtures__';
import {
  actionInputFromNotification,
  buildNotificationSchema,
  channelForUrgency,
  notificationIdFor,
  NOTIFICATION_CHANNELS,
} from '../notificationMapping';

function command() {
  return {
    type: 'schedule' as const,
    meta: {
      contractVersion: '1.1.0' as const,
      requestId: 'request-1',
      correlationId: 'flow-1',
      producedAt: 100,
      producer: 'B' as const,
      idempotencyKey: 'schedule-1',
    },
    expectedPlanRevision: 1,
    payload: reminderPayloadFixture,
  };
}

describe('notificationMapping', () => {
  it('为同一提醒生成稳定 id，并按紧急程度选择渠道', () => {
    expect(notificationIdFor('reminder-1')).toBe(notificationIdFor('reminder-1'));
    expect(notificationIdFor('reminder-1')).not.toBe(notificationIdFor('reminder-2'));
    expect(channelForUrgency('normal')).toBe(NOTIFICATION_CHANNELS.normal);
    expect(channelForUrgency('risk')).toBe(NOTIFICATION_CHANNELS.risk);
  });

  it('通知 schema 携带动作所需的完整恢复数据', () => {
    const schema = buildNotificationSchema(command());
    expect(schema).toMatchObject({
      id: notificationIdFor(reminderPayloadFixture.reminderId),
      actionTypeId: 'intellipath-reminder-actions',
      channelId: NOTIFICATION_CHANNELS[reminderPayloadFixture.urgency],
    });
    expect(schema.extra).toMatchObject({
      kind: 'intellipath-reminder',
      reminderId: reminderPayloadFixture.reminderId,
      taskId: reminderPayloadFixture.taskId,
    });
  });

  it('点击通知动作会转成 C 的执行动作事件输入', () => {
    const schema = buildNotificationSchema(command());
    const input = actionInputFromNotification(
      schema.id,
      'snooze_15m',
      schema.extra,
      1_000,
    );
    expect(input).toMatchObject({
      eventId: `notification:${schema.id}:snooze_15m`,
      action: 'snooze_15m',
      source: 'notification',
      details: { snoozeUntil: 901_000 },
    });
  });
});
