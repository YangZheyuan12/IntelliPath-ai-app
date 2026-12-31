import type {
  ContractResult,
  ReminderCommand,
  ReminderExecutorPort,
  ReminderRegistration,
} from '@/domain/contracts';
import { validateReminderCommand } from '@/domain/contracts';

export interface NotificationBridgeResult {
  platformRegistrationId?: string;
  effectiveTriggerAt?: number;
  warnings: string[];
}

/** C 层的系统通知端口。具体是 Capacitor、Web Notification 还是测试替身由 platform 注入。 */
export interface NotificationBridge {
  requestPermission(): Promise<'granted' | 'denied' | 'prompt'>;
  schedule(command: Extract<ReminderCommand, { type: 'schedule' | 'update' }>): Promise<NotificationBridgeResult>;
  cancel(command: Extract<ReminderCommand, { type: 'cancel' }>): Promise<void>;
}

/**
 * 将 B 的 ReminderCommand 转成系统通知，并把权限拒绝降级为可解释的状态。
 * 这里不导入任何浏览器/原生 API，因此仍可在小程序、Node 测试中复用。
 */
export class NotificationReminderExecutor implements ReminderExecutorPort {
  private readonly processed = new Map<string, ReminderRegistration>();
  private readonly planRevisions = new Map<string, number>();

  constructor(private readonly bridge: NotificationBridge) {}

  async execute(command: ReminderCommand): Promise<ContractResult<ReminderRegistration>> {
    const replay = this.processed.get(command.meta.idempotencyKey);
    if (replay) return { ok: true, data: replay, meta: command.meta };

    const issues = validateReminderCommand(command);
    if (issues.length > 0) {
      return {
        ok: false,
        error: {
          code: 'VALIDATION_FAILED',
          message: issues.map((item) => `${item.field}: ${item.message}`).join('；'),
          retryable: false,
        },
        meta: command.meta,
      };
    }

    const planId = command.type === 'cancel' ? command.planId : command.payload.planId;
    const currentRevision = this.planRevisions.get(planId) ?? 0;
    if (command.expectedPlanRevision < currentRevision) {
      return {
        ok: false,
        error: { code: 'STALE_REVISION', message: '旧计划版本不能覆盖新提醒', retryable: false },
        meta: command.meta,
      };
    }

    if (command.type === 'cancel') {
      try {
        await this.bridge.cancel(command);
      } catch (error) {
        return {
          ok: false,
          error: {
            code: 'PERSISTENCE_FAILED',
            message: error instanceof Error ? error.message : '系统通知取消失败',
            retryable: true,
          },
          meta: command.meta,
        };
      }
      const registration: ReminderRegistration = {
        reminderId: command.reminderId,
        status: 'cancelled',
        warnings: [],
      };
      this.planRevisions.set(planId, command.expectedPlanRevision);
      this.processed.set(command.meta.idempotencyKey, registration);
      return { ok: true, data: registration, meta: command.meta };
    }

    let permission: 'granted' | 'denied' | 'prompt';
    try {
      permission = await this.bridge.requestPermission();
    } catch {
      permission = 'denied';
    }
    if (permission !== 'granted') {
      const registration: ReminderRegistration = {
        reminderId: command.payload.reminderId,
        status: 'degraded',
        effectiveTriggerAt: command.payload.triggerAt,
        warnings: ['系统通知权限未开启，已保留为应用内提醒'],
        degradedReason: 'permission_denied',
      };
      this.planRevisions.set(planId, command.expectedPlanRevision);
      this.processed.set(command.meta.idempotencyKey, registration);
      return { ok: true, data: registration, meta: command.meta };
    }

    try {
      const result = await this.bridge.schedule(command);
      const registration: ReminderRegistration = {
        reminderId: command.payload.reminderId,
        status: 'scheduled',
        platformRegistrationId: result.platformRegistrationId,
        effectiveTriggerAt: result.effectiveTriggerAt ?? command.payload.triggerAt,
        warnings: result.warnings,
      };
      this.planRevisions.set(planId, command.expectedPlanRevision);
      this.processed.set(command.meta.idempotencyKey, registration);
      return { ok: true, data: registration, meta: command.meta };
    } catch (error) {
      const registration: ReminderRegistration = {
        reminderId: command.payload.reminderId,
        status: 'degraded',
        effectiveTriggerAt: command.payload.triggerAt,
        warnings: [error instanceof Error ? error.message : '系统通知暂不可用，已保留为应用内提醒'],
        degradedReason: 'unknown',
      };
      this.planRevisions.set(planId, command.expectedPlanRevision);
      this.processed.set(command.meta.idempotencyKey, registration);
      return { ok: true, data: registration, meta: command.meta };
    }
  }
}
