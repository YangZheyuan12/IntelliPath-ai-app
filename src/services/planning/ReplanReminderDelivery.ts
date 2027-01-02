import type { CommandMeta, ContractMeta, ReminderCommand, ReminderExecutorPort } from '@/domain/contracts';
import type { ReplanCommitReceipt } from '@/domain/planningPersistence';

/** 事务外执行。稳定 ID 与幂等键来自持久化回执，不因通知失败回滚正式计划。 */
export async function deliverReplanReminders(receipt: ReplanCommitReceipt, executor: ReminderExecutorPort,
  meta: ContractMeta): Promise<string[]> {
  const { event } = receipt;
  const commandMeta = (key: string): CommandMeta => ({ ...meta, idempotencyKey: key });
  const commands: ReminderCommand[] = [
    ...event.cancelledReminderIds.map((reminderId): ReminderCommand => ({
      type: 'cancel', meta: commandMeta(`replan-cancel:${reminderId}:${event.currentRevision}`),
      expectedPlanRevision: event.currentRevision, userId: event.userId, planId: event.planId,
      reminderId, reason: '已确认新版本计划',
    })),
    ...receipt.reminderPayloads.map((payload): ReminderCommand => ({
      type: 'schedule', meta: commandMeta(`replan-schedule:${payload.reminderId}:${event.currentRevision}`),
      expectedPlanRevision: event.currentRevision, payload,
    })),
  ];
  const warnings: string[] = [];
  for (const command of commands) {
    try {
      const result = await executor.execute(command);
      if (!result.ok || result.data.status !== (command.type === 'cancel' ? 'cancelled' : 'scheduled')) {
        warnings.push(command.type === 'cancel' ? '旧提醒取消失败' : '新提醒注册失败');
      }
    } catch { warnings.push(command.type === 'cancel' ? '旧提醒取消失败' : '新提醒注册失败'); }
  }
  return warnings;
}
