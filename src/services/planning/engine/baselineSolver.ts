import type { ConstraintViolation, PlannedTaskSlot, PlanningRequest } from '@/domain/contracts';
import { blocking, type NormalizedTask, type PlanningProblem } from './constraints';
import { candidateStarts, MINUTE, overlaps } from './timeRanges';
import { buildPriorities, type OrderingPriority } from './TaskPriorityScorer';
import { createSlotScoringContext, scoreCandidateSlot, type SlotScoringContext } from './CandidateSlotScorer';
import { compareEvaluations, scorePlan, type PlanEvaluation } from './PlanScorer';

type Placement = PlannedTaskSlot;
type Mode = 'preferred' | 'deadline' | 'early' | 'beam';
export type StabilityBaseline = ReadonlyMap<string, PlannedTaskSlot>;
interface Solution extends PlanEvaluation {
  violations: ConstraintViolation[];
}

interface SearchState {
  pending: NormalizedTask[];
  violations: ConstraintViolation[];
  blocked: Set<string>;
  placed: Map<string, Placement>;
}

const BEAM_WIDTH = 6;
const BEAM_TASK_LIMIT = 18;

function compareTasks(a: NormalizedTask, b: NormalizedTask, mode: Mode, priorities: ReadonlyMap<string, OrderingPriority>): number {
  const pa = priorities.get(a.input.taskId)!;
  const pb = priorities.get(b.input.taskId)!;
  const deadline = pa.orderingLatestStart - pb.orderingLatestStart;
  const rank = Number(pb.orderingCritical) - Number(pa.orderingCritical) || pb.orderingScore - pa.orderingScore;
  return (mode === 'deadline' ? deadline || rank : rank || deadline)
    || a.input.taskId.localeCompare(b.input.taskId);
}

function initialState(problem: PlanningProblem, mode: Mode, priorities: ReadonlyMap<string, OrderingPriority>): SearchState {
  return {
    pending: [...problem.tasks].sort((a, b) => compareTasks(a, b, mode, priorities)),
    violations: [...problem.violations],
    blocked: new Set(problem.violations.filter((issue) => issue.blocking).flatMap((issue) => issue.taskIds)),
    placed: new Map(),
  };
}

function failure(state: SearchState, task: NormalizedTask, code: ConstraintViolation['code'], message: string): SearchState {
  return { ...state,
    violations: [...state.violations, blocking(code, [task.input.taskId], message)],
    blocked: new Set([...state.blocked, task.input.taskId]),
  };
}

/** 先按依赖就绪度选择任务，再生成通过基础硬约束的候选时间。 */
function advance(state: SearchState, context: SlotScoringContext, mode: Mode, stable?: StabilityBaseline): SearchState[] {
  if (!state.pending.length) return [state];
  const { problem } = context;
  const index = state.pending.findIndex((task) => state.blocked.has(task.input.taskId)
    || task.dependencies.filter((dep) => dep.relation === 'finish_before_start').every((dep) =>
      state.placed.has(dep.targetId) || problem.existingByTask.has(dep.targetId) || state.blocked.has(dep.targetId)));
  if (index < 0) {
    return [{ ...state, pending: [], violations: [...state.violations,
      blocking('dependency_violation', state.pending.map((task) => task.input.taskId),
        '前置依赖存在循环或受循环阻塞，无法继续排程')] }];
  }
  const task = state.pending[index];
  const next = { ...state, pending: state.pending.filter((_, i) => i !== index) };
  const { input } = task;
  if (next.blocked.has(input.taskId)) return [next];
  let earliest = task.interval.startAt;
  const anchors = [...context.focus.map((range) => range.startAt)];
  if (task.preferredStart !== undefined) anchors.push(task.preferredStart);
  const old = stable?.get(input.taskId);
  if (old) anchors.push(old.startAt);
  for (const dep of task.dependencies) {
    const predecessor = next.placed.get(dep.targetId) ?? problem.existingByTask.get(dep.targetId);
    if (dep.relation === 'finish_before_start') {
      if (!predecessor || next.blocked.has(dep.targetId)) {
        return [failure(next, task, 'dependency_violation', `前置任务 ${dep.targetId} 未能安排`)];
      }
      earliest = Math.max(earliest, predecessor.endAt + dep.gapMs);
    } else if (predecessor) anchors.push(predecessor.endAt + dep.gapMs);
  }
  // 双向扩展已排任务，后插入到其前面的任务也必须保持恢复间隔。
  const busy = [...problem.fixedBusy, ...[...next.placed.values()].map((slot) => ({
    startAt: slot.startAt - problem.recoveryMs,
    endAt: slot.endAt + problem.recoveryMs,
  }))];
  const candidates = candidateStarts({ startAt: earliest, endAt: task.interval.endAt },
    task.durationMs, busy, anchors);
  if (!candidates.length) {
    return [failure(next, task, 'deadline_risk', '满足依赖、既有日程和休息约束的可用时间不足')];
  }
  let starts = [candidates[0]];
  if (mode === 'preferred' || mode === 'beam') {
    const distance = (start: number) => old ? Math.abs(old.startAt - start) : 0;
    const interference = (start: number) => stable ? [...stable.values()].filter((slot) =>
      slot.taskId !== input.taskId && !next.placed.has(slot.taskId)
        && overlaps(slot, { startAt: start, endAt: start + task.durationMs })).length : 0;
    const ranked = candidates.map((start) => ({
      start, score: scoreCandidateSlot(task, start, context, next.placed).score,
      moved: Number(Boolean(old && start !== old.startAt)), interference: interference(start), distance: distance(start),
    })).sort((a, b) => a.moved - b.moved || a.interference - b.interference || a.distance - b.distance || b.score - a.score || a.start - b.start);
    starts = mode === 'preferred' ? [ranked[0].start]
      // 在高分候选之外保留首尾候选，避免只探索相近时段。
      : [...new Set([...ranked.slice(0, 3).map((item) => item.start), candidates[0], candidates[candidates.length - 1]])];
  }
  return starts.map((startAt) => {
    const placed = new Map(next.placed);
    const candidate = input.candidate;
    placed.set(input.taskId, {
      slotId: input.taskId, // 输出阶段由 ID 工厂替换
      taskId: input.taskId,
      content: candidate.title,
      sectionId: 'study',
      startAt,
      endAt: startAt + task.durationMs,
      location: candidate.location,
      travelProposalId: task.travel?.id,
      score: 0, reasons: [], warnings: [],
    });
    return { ...next, placed };
  });
}

function signature(slots: readonly Placement[]): string {
  return JSON.stringify(slots.map((slot) => [slot.taskId, slot.startAt, slot.endAt]));
}

function evaluateState(state: SearchState, context: SlotScoringContext, priorities: ReadonlyMap<string, OrderingPriority>): Solution {
  return { ...scorePlan([...state.placed.values()], context, priorities), violations: state.violations };
}

export function stabilityCost(slots: readonly Placement[], stable: StabilityBaseline): { moved: number; minutes: number } {
  let moved = 0;
  let minutes = 0;
  for (const slot of slots) {
    const old = stable.get(slot.taskId);
    if (old && (old.startAt !== slot.startAt || old.endAt !== slot.endAt)) {
      moved++;
      minutes += (Math.abs(old.startAt - slot.startAt) + Math.abs(old.endAt - slot.endAt)) / (2 * MINUTE);
    }
  }
  return { moved, minutes };
}
function compareSolutions(a: Solution, b: Solution, stable?: StabilityBaseline): number {
  const coverage = b.criticalCount - a.criticalCount || b.taskCount - a.taskCount || b.prioritySum - a.prioritySum;
  const ca = stable ? stabilityCost(a.slots, stable) : { moved: 0, minutes: 0 };
  const cb = stable ? stabilityCost(b.slots, stable) : { moved: 0, minutes: 0 };
  const comparison = coverage || ca.moved - cb.moved || ca.minutes - cb.minutes
    || compareEvaluations(a, b) || a.violations.length - b.violations.length;
  if (comparison) return comparison;
  // 分数相同优先安排更早的时间；确定性排序，不依赖输入数组顺序。
  for (let i = 0; i < Math.min(a.slots.length, b.slots.length); i++) {
    const order = a.slots[i].startAt - b.slots[i].startAt
      || a.slots[i].taskId.localeCompare(b.slots[i].taskId);
    if (order) return order;
  }
  return 0;
}

function solveMode(problem: PlanningProblem, mode: Mode, context: SlotScoringContext,
  priorities: ReadonlyMap<string, OrderingPriority>, stable?: StabilityBaseline): Solution[] {
  let states = [initialState(problem, mode, priorities)];
  while (states.some((state) => state.pending.length)) {
    const expanded = states.flatMap((state) => advance(state, context, mode, stable));
    if (mode !== 'beam') {
      states = expanded;
      continue;
    }
    // 每个候选在当轮重新计算综合分（含双向已知关联和连续安排扣分）。
    const ranked = expanded.map((state) => ({ state, value: evaluateState(state, context, priorities) }))
      .sort((a, b) => compareSolutions(a.value, b.value, stable));
    states = ranked.slice(0, BEAM_WIDTH).map((item) => item.state);
  }
  return states.map((state) => evaluateState(state, context, priorities));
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

/** 多策略贪心 + 有界候选时间 Beam Search；保留基线回退，不保证全局最优。 */
export function solveBaseline(problem: PlanningProblem, request: PlanningRequest, stable?: StabilityBaseline): {
  primary: Solution; variants: Solution[];
} {
  const context = createSlotScoringContext(request, problem);
  const priorities = buildPriorities(problem.tasks, request.meta.producedAt);
  const modes: Mode[] = ['preferred', 'deadline', 'early'];
  if (problem.tasks.length <= BEAM_TASK_LIMIT) modes.push('beam');
  const solutions = modes.flatMap((mode) => solveMode(problem, mode, context, priorities, stable))
    .filter((solution) => checkPlacements(problem, solution.slots))
    .sort((a, b) => compareSolutions(a, b, stable));
  if (stable && problem.tasks.every((task) => stable.has(task.input.taskId))) {
    const unchanged = problem.tasks.map((task) => stable.get(task.input.taskId)!);
    if (!problem.violations.some((item) => item.blocking) && checkPlacements(problem, unchanged)) {
      solutions.push({ ...scorePlan(unchanged, context, priorities), violations: [] });
      solutions.sort((a, b) => compareSolutions(a, b, stable));
    }
  }
  const initial = solutions[0] ?? {
    ...scorePlan([], context, priorities),
    violations: [...problem.violations,
      blocking('time_conflict', problem.tasks.map((task) => task.input.taskId), '内部方案复核未通过')],
  };
  if (!initial.slots.length) return { primary: initial, variants: [] };
  // 有阻断性的草稿不能正式提交，不提供可误解的备选。
  if (initial.violations.some((item) => item.blocking)) return { primary: initial, variants: [initial] };
  const shifted = initial.slots.map((slot) => ({
    ...slot, startAt: slot.startAt + 30 * MINUTE, endAt: slot.endAt + 30 * MINUTE,
  }));
  const full = solutions.filter((solution) => !solution.violations.some((item) => item.blocking)
    && solution.slots.length === initial.slots.length);
  if (checkPlacements(problem, shifted)) full.push({ ...scorePlan(shifted, context, priorities), violations: [] });
  // 推荐与备选都重新计分并按真实方案质量排序。
  const seen = new Set<string>();
  const variants: Solution[] = [];
  for (const solution of full.sort((a, b) => compareSolutions(a, b, stable))) {
    const key = signature(solution.slots);
    if (!seen.has(key)) {
      seen.add(key);
      variants.push(solution);
    }
    if (variants.length === 3) break;
  }
  return { primary: variants[0] ?? initial, variants };
}
