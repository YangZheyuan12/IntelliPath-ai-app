import type { NormalizedTask } from './constraints';
import { MINUTE } from './timeRanges';

export function clamp(value: number, min = 0, max = 100): number {
  return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : min;
}

export interface TaskPriority {
  /** 本任务重要性、紧急性（候选评分使用，不重复计入截止压力）。 */
  importanceUrgency: number;
  /** 任务本身的排序分。 */
  score: number;
  /** 紧迫且重要的任务在不完整方案中优先保护。 */
  critical: boolean;
  deadlinePressure: number;
}

export function scoreTaskPriority(task: NormalizedTask, now: number): TaskPriority {
  const candidate = task.input.candidate;
  const importance = clamp(candidate.importance, 1, 5);
  const urgency = clamp(candidate.urgency, 1, 5);
  const explicitDeadline = candidate.timeWindow.latestEnd;
  // 只使用真实截止时间，不把当天 23:59 的技术边界当成截止时间。
  const slack = explicitDeadline === undefined ? Infinity
    : (explicitDeadline - Math.max(now, task.interval.startAt) - task.durationMs) / MINUTE;
  const deadlinePressure = explicitDeadline === undefined ? 0 : clamp(100 * (1 - slack / 240));
  return {
    importanceUrgency: (importance * 0.55 + urgency * 0.45) * 20,
    score: importance * 9 + urgency * 7 + deadlinePressure * 0.2,
    critical: importance >= 4 && urgency >= 4,
    deadlinePressure,
  };
}

export interface OrderingPriority extends TaskPriority {
  orderingScore: number;
  orderingCritical: boolean;
  /** 最晚开始提示：仅用于遍历顺序，不修改原硬约束。 */
  orderingLatestStart: number;
}

/** 前置任务继承后继的紧迫性，避免低优先级前置阻塞重要任务。 */
export function buildPriorities(tasks: readonly NormalizedTask[], now: number): Map<string, OrderingPriority> {
  const byId = new Map(tasks.map((task) => [task.input.taskId, task]));
  const priorities = new Map(tasks.map((task) => {
    const own = scoreTaskPriority(task, now);
    return [task.input.taskId, {
      ...own, orderingScore: own.score, orderingCritical: own.critical,
      orderingLatestStart: task.interval.endAt - task.durationMs,
    }];
  }));
  // 至多 N-1 轮传播，循环依赖仍由约束求解器阻断，避免无限迭代。
  for (let pass = 1; pass < tasks.length; pass++) {
    let changed = false;
    for (const item of tasks) {
      const next = priorities.get(item.input.taskId)!;
      for (const dep of item.dependencies) {
        if (dep.relation !== 'finish_before_start') continue;
        const previous = priorities.get(dep.targetId);
        if (!previous) continue;
        const predecessor = byId.get(dep.targetId)!;
        const latest = next.orderingLatestStart - dep.gapMs - predecessor.durationMs;
        if (next.orderingScore > previous.orderingScore) {
          previous.orderingScore = next.orderingScore;
          changed = true;
        }
        if (next.orderingCritical && !previous.orderingCritical) {
          previous.orderingCritical = true;
          changed = true;
        }
        if (latest < previous.orderingLatestStart) {
          previous.orderingLatestStart = latest;
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  return priorities;
}
