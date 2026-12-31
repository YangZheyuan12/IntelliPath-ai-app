import type { TimeSlot } from '@/domain/types';
import type { QueuedExecutionAction, WidgetActionDecision } from '@/domain/widget';
import { projectWidgetTask } from '@/services/context/widgetProjection';

/** B 决策：完成落时间轴；延后只记执行事实，不改变已确认计划的时间。 */
export function decideWidgetAction(
  queued: QueuedExecutionAction, slot: TimeSlot | undefined, now: number,
): WidgetActionDecision {
  const event = queued?.event;
  if (!event?.meta || event.meta.contractVersion !== '1.1.0' || event.meta.producer !== 'C' ||
      event.meta.eventType !== 'execution.action' || !event.meta.eventId ||
      event.source !== 'widget' || !['complete', 'snooze_15m'].includes(event.action) ||
      !Number.isFinite(event.meta.occurredAt) || event.meta.occurredAt <= 0 ||
      event.meta.occurredAt > now + 60_000 || !Number.isFinite(queued.expectedUpdatedAt)) {
    return { result: 'invalid' };
  }
  if (!slot || slot.done || slot.deletedAt != null || slot.date !== queued.slotDate ||
      slot.id !== event.slotId || slot.updatedAt !== queued.expectedUpdatedAt ||
      event.meta.occurredAt < slot.updatedAt) return { result: 'stale' };
  let task;
  try { task = projectWidgetTask(slot); } catch { return { result: 'invalid' }; }
  if (!Number.isFinite(task.startAt) || !Number.isFinite(task.dayEndAt)) return { result: 'invalid' };
  if (event.userId !== task.userId || event.planId !== task.planId ||
      event.taskId !== task.taskId || event.planRevision !== task.planRevision ||
      event.meta.aggregateId !== task.planId || event.meta.aggregateRevision !== task.planRevision ||
      event.meta.occurredAt < task.startAt || event.meta.occurredAt >= task.dayEndAt) return { result: 'stale' };
  return {
    result: 'applied',
    // 不凭空推断实际开始时间，完成事实使用原生点击时间。
    slot: event.action === 'complete' ? { ...slot, done: true, updatedAt: now } : undefined,
    record: {
      id: `execution:${event.meta.eventId}`, sourceEventId: event.meta.eventId,
      idempotencyKey: `execution:${event.meta.eventId}`, userId: event.userId,
      taskId: event.taskId, planId: event.planId, planRevision: event.planRevision,
      plannedStartAt: task.startAt, plannedEndAt: task.endAt ?? undefined,
      actualActionAt: event.meta.occurredAt,
      actualEndAt: event.action === 'complete' ? event.meta.occurredAt : undefined,
      action: event.action, source: event.source,
    },
  };
}
