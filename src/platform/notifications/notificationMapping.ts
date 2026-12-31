import type { LocalNotificationSchema } from '@capacitor/local-notifications';
import type { ReminderCommand } from '@/domain/contracts';
import type { ExecutionActionInput } from '@/services/context/ContextExecutionCoordinator';

export const NOTIFICATION_ACTION_TYPE = 'intellipath-reminder-actions';
export const NOTIFICATION_CHANNELS = {
  normal: 'intellipath-normal',
  near: 'intellipath-near',
  risk: 'intellipath-risk',
} as const;

export interface ReminderNotificationExtra {
  kind: 'intellipath-reminder';
  reminderId: string;
  userId: string;
  planId: string;
  slotId?: string;
  taskId: string;
  planRevision: number;
  title: string;
  body: string;
  triggerAt?: number;
  urgency: 'normal' | 'near' | 'risk';
  actions: Array<'complete' | 'snooze_15m' | 'replan'>;
}

/** 同一个 reminderId 跨重启保持稳定的 Android 整数通知 id。 */
export function notificationIdFor(reminderId: string): number {
  let hash = 2166136261;
  for (let index = 0; index < reminderId.length; index += 1) {
    hash ^= reminderId.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 2_000_000_000 + 1;
}

export function channelForUrgency(urgency: ReminderNotificationExtra['urgency']): string {
  return NOTIFICATION_CHANNELS[urgency];
}

export function notificationExtraFor(
  command: Extract<ReminderCommand, { type: 'schedule' | 'update' }>,
): ReminderNotificationExtra {
  const { payload } = command;
  return {
    kind: 'intellipath-reminder',
    reminderId: payload.reminderId,
    userId: payload.userId,
    planId: payload.planId,
    slotId: payload.slotId,
    taskId: payload.taskId,
    planRevision: payload.planRevision,
    title: payload.title,
    body: payload.body,
    triggerAt: payload.triggerAt,
    urgency: payload.urgency,
    actions: payload.actions,
  };
}

export function buildNotificationSchema(
  command: Extract<ReminderCommand, { type: 'schedule' | 'update' }>,
  triggerAt = command.payload.triggerAt,
): LocalNotificationSchema {
  const extra = notificationExtraFor(command);
  extra.triggerAt = triggerAt;
  return {
    id: notificationIdFor(extra.reminderId),
    title: extra.title,
    body: extra.body,
    actionTypeId: NOTIFICATION_ACTION_TYPE,
    channelId: channelForUrgency(extra.urgency),
    extra,
    ...(triggerAt ? {
      schedule: {
        at: new Date(triggerAt),
        allowWhileIdle: extra.urgency === 'risk',
      },
    } : {}),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function parseReminderNotificationExtra(value: unknown): ReminderNotificationExtra | null {
  if (!isRecord(value) || value.kind !== 'intellipath-reminder') return null;
  if (
    typeof value.reminderId !== 'string'
    || typeof value.userId !== 'string'
    || typeof value.planId !== 'string'
    || typeof value.taskId !== 'string'
    || typeof value.planRevision !== 'number'
    || typeof value.title !== 'string'
    || typeof value.body !== 'string'
    || !['normal', 'near', 'risk'].includes(String(value.urgency))
    || !Array.isArray(value.actions)
  ) return null;
  const actions = value.actions.filter(
    (action): action is 'complete' | 'snooze_15m' | 'replan' =>
      action === 'complete' || action === 'snooze_15m' || action === 'replan',
  );
  return {
    kind: 'intellipath-reminder',
    reminderId: value.reminderId,
    userId: value.userId,
    planId: value.planId,
    slotId: typeof value.slotId === 'string' ? value.slotId : undefined,
    taskId: value.taskId,
    planRevision: value.planRevision,
    title: value.title,
    body: value.body,
    triggerAt: typeof value.triggerAt === 'number' ? value.triggerAt : undefined,
    urgency: value.urgency as ReminderNotificationExtra['urgency'],
    actions,
  };
}

export function actionInputFromNotification(
  notificationId: number,
  actionId: string,
  extra: unknown,
  now = Date.now(),
): ExecutionActionInput | null {
  const payload = parseReminderNotificationExtra(extra);
  if (!payload || !['complete', 'snooze_15m', 'replan'].includes(actionId)) return null;
  const eventId = `notification:${notificationId}:${actionId}`;
  return {
    eventId,
    idempotencyKey: eventId,
    userId: payload.userId,
    planId: payload.planId,
    slotId: payload.slotId,
    taskId: payload.taskId,
    reminderId: payload.reminderId,
    planRevision: payload.planRevision,
    action: actionId as ExecutionActionInput['action'],
    source: 'notification',
    details: actionId === 'snooze_15m' ? { snoozeUntil: now + 15 * 60_000 } : undefined,
  };
}
