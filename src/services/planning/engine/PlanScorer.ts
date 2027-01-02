import type { PlannedTaskSlot } from '@/domain/contracts';
import { scoreCandidateSlot, type SlotScoringContext } from './CandidateSlotScorer';
import { clamp, type OrderingPriority } from './TaskPriorityScorer';
import { MINUTE } from './timeRanges';

export interface PlanEvaluation {
  score: number;
  slots: PlannedTaskSlot[];
  criticalCount: number;
  taskCount: number;
  prioritySum: number;
  congestionPenalty: number;
}

/** 相邻新任务间不足 15 分钟时视为连续工作块，连续超 120 分钟产生软扣分。 */
export function scoreCongestion(slots: readonly PlannedTaskSlot[]): number {
  const ordered = [...slots].sort((a, b) => a.startAt - b.startAt);
  let endAt = -Infinity;
  let work = 0;
  let penalty = 0;
  for (const slot of ordered) {
    if (slot.startAt - endAt >= 15 * MINUTE) {
      penalty += Math.max(0, work - 120) / 30;
      work = 0;
    }
    work += (slot.endAt - slot.startAt) / MINUTE;
    endAt = slot.endAt;
  }
  return Math.min(8, penalty + Math.max(0, work - 120) / 30);
}

export function scorePlan(
  slots: readonly PlannedTaskSlot[],
  context: SlotScoringContext,
  priorities: ReadonlyMap<string, OrderingPriority>,
): PlanEvaluation {
  const byTask = new Map(context.problem.tasks.map((task) => [task.input.taskId, task]));
  const placed = new Map(slots.map((slot) => [slot.taskId, slot]));
  let sum = 0;
  let criticalCount = 0;
  // 使用 taskId 顺序求和，避免相同任务集合因浮点加法顺序产生微小差异，
  // 导致完整方案错误地用排序分越过实际综合分。
  const prioritySum = [...slots].sort((a, b) => a.taskId.localeCompare(b.taskId))
    .reduce((total, slot) => total + priorities.get(slot.taskId)!.score, 0);
  const scored = [...slots].sort((a, b) => a.startAt - b.startAt || a.taskId.localeCompare(b.taskId)).map((slot) => {
    const task = byTask.get(slot.taskId)!;
    const priority = priorities.get(slot.taskId)!;
    const evaluation = scoreCandidateSlot(task, slot.startAt, context, placed);
    sum += evaluation.score;
    criticalCount += Number(priority.critical);
    // 每次重新生成理由，确保整体延后或更换方案不会残留旧分数和旧解释。
    const reasons = ['已通过时间窗口、固定占用、必要资源及依赖约束检查', ...evaluation.reasons];
    if (context.problem.recoveryMs) reasons.push('任务之间预留 15 分钟恢复时间');
    return { ...slot, score: Math.round(evaluation.score), reasons, warnings: evaluation.warnings };
  });
  const congestionPenalty = scoreCongestion(scored);
  // 未安排的任务记 0 分（含已在规范化阶段阻断的任务），避免部分计划虚高。
  const score = context.request.tasks.length
    ? clamp(sum / context.request.tasks.length - congestionPenalty) : 0;
  return { score, slots: scored, criticalCount, taskCount: slots.length, prioritySum, congestionPenalty };
}

/** 硬约束在调用方检查；部分草稿先保留重要紧急任务，再比覆盖、优先级和质量。 */
export function compareEvaluations(a: PlanEvaluation, b: PlanEvaluation): number {
  return b.criticalCount - a.criticalCount || b.taskCount - a.taskCount
    || b.prioritySum - a.prioritySum || b.score - a.score;
}
