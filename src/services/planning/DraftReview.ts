import type { PlannedTaskSlot, PlanningRequest, PlanProposal } from '@/domain/contracts';
import { DomainError } from '@/domain/errors';
import { normalizeProblem } from './engine/constraints';
import { checkPlacements } from './engine/baselineSolver';
import { createSlotScoringContext } from './engine/CandidateSlotScorer';
import { buildPriorities } from './engine/TaskPriorityScorer';
import { scorePlan } from './engine/PlanScorer';
import { MINUTE } from './engine/timeRanges';

/** 仅接受时间移动：任务 ID、slot ID、内容、位置和关联关系以原草稿为准。 */
export function selectDraftSlots(original: PlanProposal, chosen: readonly PlannedTaskSlot[]): PlannedTaskSlot[] {
  if (chosen.length !== original.slots.length || !chosen.length) {
    throw new DomainError('不能删除或新增草稿任务，请重新排程');
  }
  const byId = new Map(original.slots.map((slot) => [slot.slotId, slot]));
  if (byId.size !== original.slots.length || new Set(chosen.map((slot) => slot.slotId)).size !== chosen.length
    || new Set(chosen.map((slot) => slot.taskId)).size !== chosen.length) {
    throw new DomainError('草稿时间段或任务标识重复');
  }
  return chosen.map((slot) => {
    const canonical = byId.get(slot.slotId);
    if (!canonical || canonical.taskId !== slot.taskId) throw new DomainError('时间段不属于原排程任务');
    if (!Number.isFinite(slot.startAt) || !Number.isFinite(slot.endAt)
      || slot.startAt % MINUTE !== 0 || slot.endAt % MINUTE !== 0
      || slot.endAt - slot.startAt !== canonical.endAt - canonical.startAt) {
      throw new DomainError('移动时间段必须保留已确认任务的分钟时长');
    }
    return { ...structuredClone(canonical), startAt: slot.startAt, endAt: slot.endAt };
  });
}

/** 编辑和确认使用同一硬约束验证与三层评分；不移动、删减或自动修正用户选中的时间。 */
export function reviewDraft(
  request: PlanningRequest, original: PlanProposal, chosen: readonly PlannedTaskSlot[],
  alternativeId?: string, preparationMinutes = 5,
): PlanProposal {
  if (original.status !== 'draft') throw new DomainError('只能编辑草稿计划');
  if (original.userId !== request.userId || original.date !== request.date || original.timeZone !== request.timeZone) {
    throw new DomainError('草稿与排程请求不一致');
  }
  if (original.violations.some((issue) => issue.blocking)) throw new DomainError('方案仍有阻断性约束，请重新排程');
  const slots = selectDraftSlots(original, chosen);
  const problem = normalizeProblem(request, preparationMinutes);
  if (problem.violations.some((issue) => issue.blocking)) {
    throw new DomainError(problem.violations.filter((issue) => issue.blocking).map((issue) => issue.message).join('；'));
  }
  if (slots.length !== request.tasks.length) throw new DomainError('部分任务缺失，不能确认计划');
  for (const slot of slots) {
    const task = problem.tasks.find((item) => item.input.taskId === slot.taskId);
    if (!task || slot.startAt < task.interval.startAt || slot.endAt > task.interval.endAt) {
      throw new DomainError('调整后的时间超出任务允许时段，请重新排程');
    }
  }
  if (!checkPlacements(problem, slots)) {
    throw new DomainError('调整后的时间与已有日程、休息、出行、任务依赖或恢复间隔冲突');
  }
  const evaluated = scorePlan(slots, createSlotScoringContext(request, problem), buildPriorities(problem.tasks, request.meta.producedAt));
  return {
    ...structuredClone(original),
    slots: evaluated.slots,
    alternatives: original.alternatives.map((alternative) => alternative.id === alternativeId
      ? { ...structuredClone(alternative), slots: structuredClone(evaluated.slots), score: Math.round(evaluated.score) }
      : structuredClone(alternative)),
    recommendedAlternativeId: alternativeId,
    score: Math.round(evaluated.score),
    violations: problem.violations,
    summaryReasons: [
      '已重新复核所有任务的约束与综合评分',
      `已安排 ${evaluated.taskCount}/${request.tasks.length} 项任务，综合评分 ${Math.round(evaluated.score)}/100`,
    ],
  };
}
