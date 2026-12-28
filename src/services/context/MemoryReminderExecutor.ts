import type {
  ContractResult,
  ReminderCommand,
  ReminderExecutorPort,
  ReminderRegistration,
} from '@/domain/contracts';
import { validateReminderCommand } from '@/domain/contracts';

/** C 模块联调用的幂等内存提醒器；相同 reminderId 重放只更新同一注册。 */
export class MemoryReminderExecutor implements ReminderExecutorPort {
  private readonly registrations = new Map<string, ReminderRegistration>();
  private readonly processed = new Map<string, ReminderRegistration>();
  private readonly planRevisions = new Map<string, number>();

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
    const reminderId = command.type === 'cancel' ? command.reminderId : command.payload.reminderId;
    const registration: ReminderRegistration =
      command.type === 'cancel'
        ? { reminderId, status: 'cancelled', warnings: [] }
        : {
            reminderId,
            status: 'scheduled',
            effectiveTriggerAt: command.payload.triggerAt,
            warnings: [],
          };
    this.registrations.set(reminderId, registration);
    this.planRevisions.set(planId, command.expectedPlanRevision);
    this.processed.set(command.meta.idempotencyKey, registration);
    return { ok: true, data: registration, meta: command.meta };
  }
}
