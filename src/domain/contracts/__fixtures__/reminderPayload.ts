import type { ReminderPayload } from '../context';

export const reminderPayloadFixture: ReminderPayload = {
  reminderId: 'reminder-report-1',
  userId: 'user-demo',
  planId: 'plan-demo-1',
  slotId: 'slot-report-1',
  taskId: 'candidate-report-1',
  planRevision: 1,
  title: '准备完成小组报告',
  body: '电脑和网络已就绪，计划 10 分钟后开始。',
  triggerAt: 1_799_999_400_000,
  urgency: 'near',
  actions: ['complete', 'snooze_15m', 'replan'],
};
