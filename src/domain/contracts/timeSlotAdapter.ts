import { isSectionKey } from '../enums';
import type { TimeSlot } from '../types';
import type { PlanProposal, PlannedTaskSlot } from './planning';

export interface TimeSlotAdapterInput {
  plan: PlanProposal;
  slot: PlannedTaskSlot;
  order: number;
  now: number;
  toLocalMinute: (unixMs: number, date: string, timeZone: string) => number;
}

/**
 * B 契约到既有时间轴模型的唯一转换边界。
 * 追溯字段不参与 Dexie 索引，因此兼容既有数据库结构。
 */
export function timeSlotAdapter(input: TimeSlotAdapterInput): TimeSlot {
  const { plan, slot, order, now, toLocalMinute } = input;
  return {
    id: slot.slotId,
    date: plan.date,
    startMin: toLocalMinute(slot.startAt, plan.date, plan.timeZone),
    endMin: toLocalMinute(slot.endAt, plan.date, plan.timeZone),
    actualStartMin: null,
    actualEndMin: null,
    content: slot.content,
    sectionId: isSectionKey(slot.sectionId) ? slot.sectionId : null,
    done: false,
    order,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    planId: plan.planId,
    taskId: slot.taskId,
    sourcePlanRevision: plan.revision,
    userId: plan.userId,
    timeZone: plan.timeZone,
    locationLabel: slot.location?.label,
    planningReasons: [...slot.reasons],
  };
}
