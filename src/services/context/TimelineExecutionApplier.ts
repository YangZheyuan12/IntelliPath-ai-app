import type { ExecutionActionEvent, TimeSlotRepository } from '@/domain';
import { unixToLocalMinute } from '@/services/planning';

export type TimelineExecutionApplyResult = 'applied' | 'duplicate' | 'ignored';

/**
 * B 的本地时间轴投影：通知/组件的 complete 动作落回已确认的 TimeSlot。
 * 事件没有匹配的计划时只返回 ignored，不能因为历史通知阻塞其它事件。
 */
export class TimelineExecutionApplier {
  constructor(
    private readonly timeSlots: TimeSlotRepository,
    private readonly defaultTimeZone = 'Asia/Shanghai',
  ) {}

  async apply(event: ExecutionActionEvent): Promise<TimelineExecutionApplyResult> {
    if (event.action !== 'complete') return 'ignored';
    const slots = await this.timeSlots.listAll();
    const current = slots.find((slot) =>
      !slot.deletedAt
      && !slot.done
      && slot.taskId === event.taskId
      && slot.planId === event.planId
      && slot.sourcePlanRevision === event.planRevision
      && (!slot.userId || slot.userId === event.userId));
    if (!current) {
      const alreadyDone = slots.some((slot) =>
        !slot.deletedAt
        && slot.done
        && slot.taskId === event.taskId
        && slot.planId === event.planId
        && slot.sourcePlanRevision === event.planRevision,
      );
      return alreadyDone ? 'duplicate' : 'ignored';
    }
    const actionAt = event.meta.occurredAt;
    const actionMinute = unixToLocalMinute(actionAt, current.date, current.timeZone ?? this.defaultTimeZone);
    const actualStartMin = current.actualStartMin ?? Math.min(current.startMin, actionMinute);
    await this.timeSlots.upsertMany([{
      ...current,
      done: true,
      actualStartMin,
      actualEndMin: Math.max(actionMinute, actualStartMin),
      updatedAt: actionAt,
    }]);
    return 'applied';
  }
}
