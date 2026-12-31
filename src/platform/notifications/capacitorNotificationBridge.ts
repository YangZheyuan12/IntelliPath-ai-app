import { Capacitor } from '@capacitor/core';
import {
  LocalNotifications,
  type ActionType,
  type Channel,
  type PendingLocalNotificationSchema,
} from '@capacitor/local-notifications';
import type { ReminderCommand } from '@/domain/contracts';
import type {
  NotificationBridge,
  NotificationBridgeResult,
} from '@/services/context/NotificationReminderExecutor';
import type { ExecutionActionInput } from '@/services/context/ContextExecutionCoordinator';
import {
  actionInputFromNotification,
  buildNotificationSchema,
  notificationIdFor,
  NOTIFICATION_ACTION_TYPE,
  NOTIFICATION_CHANNELS,
  parseReminderNotificationExtra,
  type ReminderNotificationExtra,
} from './notificationMapping';

export interface PendingReminderNotification {
  id: number;
  reminder: ReminderNotificationExtra;
}

export type NotificationActionHandler = (input: ExecutionActionInput) => Promise<unknown> | unknown;

const ACTION_TYPE: ActionType = {
  id: NOTIFICATION_ACTION_TYPE,
  actions: [
    { id: 'complete', title: '完成', foreground: true },
    { id: 'snooze_15m', title: '延后 15 分钟', foreground: true },
    { id: 'replan', title: '重新排程', foreground: true },
  ],
};

const CHANNELS: Channel[] = [
  { id: NOTIFICATION_CHANNELS.normal, name: '普通提醒', description: '日程的常规提醒', importance: 3, vibration: false },
  { id: NOTIFICATION_CHANNELS.near, name: '临近提醒', description: '即将开始的日程提醒', importance: 4, vibration: true },
  { id: NOTIFICATION_CHANNELS.risk, name: '风险提醒', description: '天气、交通或时间风险提醒', importance: 5, vibration: true },
];

function permissionState(display: string): 'granted' | 'denied' | 'prompt' {
  if (display === 'granted') return 'granted';
  if (display === 'denied') return 'denied';
  return 'prompt';
}

/** Capacitor Local Notifications 的唯一封装，业务层不直接接触插件。 */
export class CapacitorNotificationBridge implements NotificationBridge {
  private configured = false;
  private pending = new Map<string, PendingReminderNotification>();

  async configure(): Promise<void> {
    if (this.configured) return;
    this.configured = true;
    try {
      await LocalNotifications.registerActionTypes({ types: [ACTION_TYPE] });
    } catch {
      // Web 插件或较旧 iOS 不支持 action category；通知本身仍可用。
    }
    if (Capacitor.getPlatform() === 'android') {
      await Promise.all(CHANNELS.map((channel) => LocalNotifications.createChannel(channel).catch(() => undefined)));
    }
  }

  async requestPermission(): Promise<'granted' | 'denied' | 'prompt'> {
    await this.configure();
    try {
      const checked = permissionState((await LocalNotifications.checkPermissions()).display);
      if (checked === 'granted' || checked === 'denied') return checked;
      return permissionState((await LocalNotifications.requestPermissions()).display);
    } catch {
      return 'denied';
    }
  }

  async schedule(
    command: Extract<ReminderCommand, { type: 'schedule' | 'update' }>,
  ): Promise<NotificationBridgeResult> {
    await this.configure();
    const id = notificationIdFor(command.payload.reminderId);
    await this.cancelById(id);
    if (!command.payload.triggerAt) {
      return {
        platformRegistrationId: `geofence:${command.payload.reminderId}`,
        warnings: ['当前提醒由地理围栏触发，系统通知将在围栏事件到达时显示'],
      };
    }
    const schema = buildNotificationSchema(command);
    await LocalNotifications.schedule({ notifications: [schema] });
    return {
      platformRegistrationId: `local:${id}`,
      effectiveTriggerAt: command.payload.triggerAt,
      warnings: [],
    };
  }

  async cancel(command: Extract<ReminderCommand, { type: 'cancel' }>): Promise<void> {
    await this.configure();
    await this.cancelById(notificationIdFor(command.reminderId));
  }

  async restorePending(): Promise<PendingReminderNotification[]> {
    await this.configure();
    try {
      const result = await LocalNotifications.getPending();
      const pending = result.notifications.flatMap((notification: PendingLocalNotificationSchema) => {
        const reminder = parseReminderNotificationExtra(notification.extra);
        return reminder ? [{ id: notification.id, reminder }] : [];
      });
      this.pending = new Map(pending.map((item) => [item.reminder.reminderId, item]));
      return pending;
    } catch {
      return [];
    }
  }

  /** 启动恢复后的只读快照，供 UI 显示“仍有 N 条待提醒”或做后续对账。 */
  restoredPending(): PendingReminderNotification[] {
    return [...this.pending.values()];
  }

  async addActionListener(handler: NotificationActionHandler): Promise<() => void> {
    await this.configure();
    const listener = await LocalNotifications.addListener(
      'localNotificationActionPerformed',
      ({ actionId, notification }) => {
        void this.handleAction(notification.id, actionId, notification.extra, handler);
      },
    );
    return () => { void listener.remove(); };
  }

  private async handleAction(
    notificationId: number,
    actionId: string,
    extra: unknown,
    handler: NotificationActionHandler,
  ): Promise<void> {
    const action = actionInputFromNotification(notificationId, actionId, extra);
    const payload = parseReminderNotificationExtra(extra);
    if (!action || !payload) return;
    if (action.action === 'snooze_15m') {
      await this.rescheduleSnoozed(notificationId, payload, action.details?.snoozeUntil);
    } else {
      // 完成/重排后立即移除旧通知，避免用户再次点击过时动作。
      await this.cancelById(notificationId);
    }
    await handler(action);
  }

  private async rescheduleSnoozed(
    notificationId: number,
    payload: ReminderNotificationExtra,
    triggerAt?: number,
  ): Promise<void> {
    await this.cancelById(notificationId);
    if (!triggerAt) return;
    const syntheticCommand = {
      type: 'schedule' as const,
      meta: {
        contractVersion: '1.1.0' as const,
        requestId: `notification-snooze:${notificationId}`,
        idempotencyKey: `notification-snooze:${notificationId}:${triggerAt}`,
        correlationId: `notification-snooze:${notificationId}`,
        producedAt: Date.now(),
        producer: 'C' as const,
      },
      expectedPlanRevision: payload.planRevision,
      payload: {
        ...payload,
        triggerAt,
      },
    } satisfies Extract<ReminderCommand, { type: 'schedule' }>;
    const schema = buildNotificationSchema(syntheticCommand, triggerAt);
    await LocalNotifications.schedule({ notifications: [schema] });
  }

  private async cancelById(id: number): Promise<void> {
    try { await LocalNotifications.cancel({ notifications: [{ id }] }); } catch { /* 已不存在 */ }
    try { await LocalNotifications.removeDeliveredNotificationsById({ ids: [id] }); } catch { /* Web 不支持 */ }
  }
}

/** main.tsx 调用的启动装配：注册动作监听，同时恢复系统仍保留的 pending 通知。 */
export function setupNotificationBridge(
  bridge: CapacitorNotificationBridge,
  handler: NotificationActionHandler,
): () => void {
  let disposed = false;
  let cleanup: (() => void) | undefined;
  void bridge.restorePending().then(() => {
    // Local Notifications 会跨进程持久化 pending；这里读取一次完成启动校验。
  }).catch(() => undefined);
  void bridge.addActionListener(handler).then((remove) => {
    if (disposed) remove();
    else cleanup = remove;
  }).catch(() => undefined);
  return () => {
    disposed = true;
    cleanup?.();
  };
}
