import type { ConstraintViolation, PlannedTaskSlot } from '@/domain/contracts';
import { blocking, type NormalizedTask, type PlanningProblem } from './constraints';
import { candidateStarts, MINUTE, overlaps, type TimeRange } from './timeRanges';

type Placement = PlannedTaskSlot;
type Mode = 'preferred' | 'deadline' | 'early';
interface Solution {
  slots: Placement[];
  violations: ConstraintViolation[];
  preference: number;
}

function priority(task: NormalizedTask): number {
  return task.input.candidate.urgency * 5 + task.input.candidate.importance;
}

function preferencePenalty(task: NormalizedTask, start: number, problem: PlanningProblem,
  placed: Map<string, TimeRange>): number {
  let cost = 0;
  if (task.preferredStart !== undefined) cost += Math.abs(start - task.preferredStart) / MINUTE;
  else if (problem.focus.length && !problem.focus.some((range) => start >= range.startAt
    && start + task.durationMs <= range.endAt)) cost += 30;
  for (const dep of task.dependencies) {
    const target = placed.get(dep.targetId) ?? problem.existingByTask.get(dep.targetId);
    if (dep.relation === 'prefer_adjacent' && target) {
      cost += Math.abs(start - target.endAt - dep.gapMs) / MINUTE;
    }
  }
  return cost;
}

/** 优先级仅决定遍历顺序；硬约束永远不允许用得分抵消。 */
function compareTasks(a: NormalizedTask, b: NormalizedTask, mode: Mode): number {
  const deadline = (a.interval.endAt - a.durationMs) - (b.interval.endAt - b.durationMs);
  const rank = priority(b) - priority(a);
  return (mode === 'deadline' ? deadline || rank : rank || deadline)
    || a.input.taskId.localeCompare(b.input.taskId);
}

function solve(problem: PlanningProblem, mode: Mode): Solution {
  const pending = [...problem.tasks].sort((a, b) => compareTasks(a, b, mode));
  const violations = [...problem.violations];
  const blocked = new Set(violations.filter((issue) => issue.blocking).flatMap((issue) => issue.taskIds));
  const placed = new Map<string, Placement>();
  let preference = 0;
  while (pending.length) {
    // 先处理入度为 0 的任务（或已知不可能满足的前置任务），不能按分数跳过前置约束。
    const index = pending.findIndex((task) => blocked.has(task.input.taskId)
      || task.dependencies.filter((dep) => dep.relation === 'finish_before_start').every((dep) =>
        placed.has(dep.targetId) || problem.existingByTask.has(dep.targetId) || blocked.has(dep.targetId)));
    if (index < 0) {
      // 剩余节点可能是环，也可能被环阻塞；不能误称每个节点都直接参与循环。
      violations.push(blocking('dependency_violation', pending.map((task) => task.input.taskId),
        '前置依赖存在循环或受循环阻塞，无法继续排程'));
      break;
    }
    const [task] = pending.splice(index, 1);
    const { input } = task;
    if (blocked.has(input.taskId)) continue;
    let earliest = task.interval.startAt;
    let invalidDep = false;
    const anchors = [...problem.focus.map((range) => range.startAt)];
    if (task.preferredStart !== undefined) anchors.push(task.preferredStart);
    for (const dep of task.dependencies) {
      const predecessor = placed.get(dep.targetId) ?? problem.existingByTask.get(dep.targetId);
      if (dep.relation === 'finish_before_start') {
        if (!predecessor || blocked.has(dep.targetId)) {
          violations.push(blocking('dependency_violation', [input.taskId], `前置任务 ${dep.targetId} 未能安排`));
          invalidDep = true;
        } else earliest = Math.max(earliest, predecessor.endAt + dep.gapMs);
      } else if (predecessor) anchors.push(predecessor.endAt + dep.gapMs);
    }
    if (invalidDep) {
      blocked.add(input.taskId);
      continue;
    }
    // 双向扩展已排任务，保证后插入到其前面的任务也有恢复间隔。
    const busy = [...problem.fixedBusy, ...[...placed.values()].map((slot) => ({
      startAt: slot.startAt - problem.recoveryMs,
      endAt: slot.endAt + problem.recoveryMs,
    }))];
    const candidates = candidateStarts({ startAt: earliest, endAt: task.interval.endAt },
      task.durationMs, busy, anchors);
    if (mode === 'preferred') candidates.sort((a, b) =>
      preferencePenalty(task, a, problem, placed) - preferencePenalty(task, b, problem, placed) || a - b);
    const startAt = candidates[0];
    if (startAt === undefined) {
      violations.push(blocking('deadline_risk', [input.taskId], '满足依赖、既有日程和休息约束的可用时间不足'));
      blocked.add(input.taskId);
      continue;
    }
    const candidate = input.candidate;
    const warnings = [...task.warnings];
    const reasons = ['避开已有日程和保护性休息时段', '满足必要资源、当前可核验条件和时间边界'];
    if (task.dependencies.some((dep) => dep.relation === 'finish_before_start')) reasons.push('满足前置任务和最小间隔约束');
    if (task.travel) reasons.push('已预留确认的出行时间，任务不早于到达时刻');
    if (problem.recoveryMs) reasons.push('任务之间预留 15 分钟恢复时间');
    const endAt = startAt + task.durationMs;
    preference += preferencePenalty(task, startAt, problem, placed);
    placed.set(input.taskId, {
      slotId: input.taskId, // 内部临时标识，输出阶段由 ID 工厂替换
      taskId: input.taskId,
      content: candidate.title,
      sectionId: 'study',
      startAt,
      endAt,
      location: candidate.location,
      travelProposalId: task.travel?.id,
      score: 80 + candidate.importance + candidate.urgency,
      reasons,
      warnings,
    });
  }
  return { slots: [...placed.values()].sort((a, b) => a.startAt - b.startAt || a.taskId.localeCompare(b.taskId)), violations, preference };
}

function signature(slots: readonly Placement[]): string {
  return JSON.stringify(slots.map((slot) => [slot.taskId, slot.startAt, slot.endAt]));
}

/** 独立复核完整方案与备选：窗口、占用、恢复、依赖、时长。 */
export function checkPlacements(problem: PlanningProblem, slots: readonly Placement[]): boolean {
  const map = new Map(slots.map((slot) => [slot.taskId, slot]));
  if (map.size !== slots.length) return false;
  for (const slot of slots) {
    const task = problem.tasks.find((item) => item.input.taskId === slot.taskId);
    if (!task || !Number.isFinite(slot.startAt) || !Number.isFinite(slot.endAt)
      || slot.startAt < task.interval.startAt || slot.endAt > task.interval.endAt
      || slot.endAt - slot.startAt !== task.durationMs
      || problem.fixedBusy.some((busy) => overlaps(busy, slot))) return false;
    if (slots.some((other) => other.taskId !== slot.taskId && overlaps(slot, {
      startAt: other.startAt - problem.recoveryMs,
      endAt: other.endAt + problem.recoveryMs,
    }))) return false;
    for (const dep of task.dependencies) {
      if (dep.relation !== 'finish_before_start') continue;
      const previous = map.get(dep.targetId) ?? problem.existingByTask.get(dep.targetId);
      if (!previous || slot.startAt < previous.endAt + dep.gapMs) return false;
    }
  }
  return true;
}

/** 有界、多策略贪心：先尽可能完整，再考虑优先级和偏好；非全局最优保证。 */
export function solveBaseline(problem: PlanningProblem): { primary: Solution; variants: Placement[][] } {
  const solutions = (['preferred', 'deadline', 'early'] as const).map((mode) => solve(problem, mode))
    .filter((solution) => checkPlacements(problem, solution.slots));
  const rank = (solution: Solution) => solution.slots.reduce((sum, slot) =>
    sum + priority(problem.tasks.find((task) => task.input.taskId === slot.taskId)!), 0);
  solutions.sort((a, b) => b.slots.length - a.slots.length || rank(b) - rank(a)
    || a.preference - b.preference || a.violations.length - b.violations.length);
  const primary = solutions[0] ?? {
    slots: [], preference: 0,
    violations: [...problem.violations, blocking('time_conflict', problem.tasks.map((task) => task.input.taskId), '内部方案复核未通过')],
  };
  if (primary.slots.length === 0) return { primary, variants: [] };
  const variants = [primary.slots];
  // 部分排程用于解释失败原因，不为阻断性草稿生成可误解的其他备选。
  if (primary.violations.some((item) => item.blocking)) return { primary, variants };
  const shifted = primary.slots.map((slot) => ({
    ...slot, startAt: slot.startAt + 30 * MINUTE, endAt: slot.endAt + 30 * MINUTE,
    reasons: [...slot.reasons, '整体后移 30 分钟，留出额外准备时间'],
  }));
  const seen = new Set([signature(primary.slots)]);
  for (const slots of [...solutions.slice(1).filter((item) => !item.violations.some((v) => v.blocking)).map((item) => item.slots), shifted]) {
    if (slots.length !== primary.slots.length || !checkPlacements(problem, slots)) continue;
    const key = signature(slots);
    if (!seen.has(key)) {
      variants.push(slots);
      seen.add(key);
    }
    if (variants.length === 3) break;
  }
  return { primary, variants };
}
