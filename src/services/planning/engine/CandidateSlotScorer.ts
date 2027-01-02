import type { PlanningRequest } from '@/domain/contracts';
import type { NormalizedTask, PlanningProblem } from './constraints';
import { clamp, scoreTaskPriority } from './TaskPriorityScorer';
import { mergeBusy, MINUTE, type TimeRange } from './timeRanges';

export const SLOT_WEIGHTS = {
  deadline: 0.30, priority: 0.20, energy: 0.15,
  preference: 0.15, travel: 0.10, history: 0.10,
} as const;

export interface SlotScore {
  score: number;
  components: Record<keyof typeof SLOT_WEIGHTS, number>;
  penalty: number;
  reasons: string[];
  warnings: string[];
}

export interface SlotScoringContext {
  request: PlanningRequest;
  problem: PlanningProblem;
  focus: TimeRange[];
}

/** 偏好快照到期不拿旧窗口加分；保护性休息仍由硬约束处理。 */
export function createSlotScoringContext(request: PlanningRequest, problem: PlanningProblem): SlotScoringContext {
  return { request, problem, focus: request.personalContext.validUntil > request.meta.producedAt
    ? mergeBusy(problem.focus) : [] };
}

/**
 * 只给已经通过硬约束过滤的候选计分。
 * 评分分项全部为 0–100；无足够证据的分项使用中性 50。
 */
export function scoreCandidateSlot(
  task: NormalizedTask,
  startAt: number,
  context: SlotScoringContext,
  placed: ReadonlyMap<string, TimeRange>,
): SlotScore {
  const { request, problem, focus } = context;
  const candidate = task.input.candidate;
  const endAt = startAt + task.durationMs;
  const warnings = [...task.warnings];
  const reasons: string[] = [];
  let deadline = 50;
  if (candidate.timeWindow.latestEnd !== undefined) {
    const slack = (candidate.timeWindow.latestEnd - endAt) / MINUTE;
    deadline = clamp(slack / 60 * 100);
    reasons.push(`截止前剩余 ${Math.floor(slack)} 分钟缓冲`);
  } else reasons.push('未设置明确截止时间，截止项按中性分处理');

  const priority = scoreTaskPriority(task, request.meta.producedAt).importanceUrgency;
  reasons.push(`重要性 ${candidate.importance}/5，紧急性 ${candidate.urgency}/5`);

  const health = request.personalContext.currentHealth;
  const healthValid = health && request.personalContext.validUntil > request.meta.producedAt
    && health.sampledAt <= request.meta.producedAt && health.expiresAt > request.meta.producedAt
    && health.expiresAt >= endAt;
  let energy = 50;
  if (healthValid && health) {
    const demand = candidate.energyDemand;
    const tired = health.level === 'low' || health.fatigueRisk === 'high';
    // 这只是按摘要做的软偏好，不判断医疗状态，也不预测之后的精力。
    const fit = tired ? { low: 100, medium: 65, high: 20 }[demand]
      : health.level === 'good' && health.fatigueRisk === 'low'
        ? { low: 75, medium: 85, high: 100 }[demand]
        : { low: 80, medium: 85, high: 70 }[demand];
    energy = 50 + (fit - 50) * clamp(health.confidence, 0, 1);
    reasons.push(tired ? '当前有效摘要提示低精力或高疲劳，优先适配低消耗任务'
      : '按任务耗能与有效个人状态摘要匹配');
  } else reasons.push('没有覆盖该时间段的有效精力摘要，精力项按中性分处理');

  let preference = 50;
  if (task.preferredStart !== undefined) {
    const distance = Math.abs(startAt - task.preferredStart) / MINUTE;
    preference = clamp(100 * (1 - distance / 120));
    reasons.push(`与期望开始时间相差 ${Math.round(distance)} 分钟`);
  } else if (focus.length) {
    const overlap = focus.reduce((sum, range) =>
      sum + Math.max(0, Math.min(endAt, range.endAt) - Math.max(startAt, range.startAt)), 0);
    preference = clamp(100 * overlap / task.durationMs);
    reasons.push(`与有效专注时段重合 ${Math.round(preference)}%`);
  } else reasons.push('无有效专注窗口或明确开始偏好，偏好项按中性分处理');

  let travel = 50;
  if (task.travel) {
    const wait = Math.max(0, (startAt - task.travel.arriveAt) / MINUTE);
    // 已确认路线不能重新估算交通成本；仅比较到达后等待时间。
    travel = clamp(100 * (1 - wait / 120));
    reasons.push(`已确认出行，到达后等待 ${Math.floor(wait)} 分钟`);
  } else reasons.push('无已确认出行方案，不推测距离或交通成本');

  // PlanningRequest 尚无任务级历史完成率或已确认节律建议。
  const history = 50;
  reasons.push('暂无任务级历史完成数据，历史项按中性分处理');
  const components = { deadline, priority, energy, preference, travel, history };
  const requiresWeather = candidate.weatherSensitive
    || (candidate.conditions.weather?.length && !candidate.conditions.weather.includes('any'));
  if (requiresWeather && (!request.contextSnapshot.weather
    || request.contextSnapshot.weather.expiresAt < endAt)) {
    warnings.push('天气快照未覆盖完整任务时段，执行前需重新核验');
  }

  // 只有已知目标的位置才参与相邻偏好；完整方案评价时会重新计算。
  let adjacencyPenalty = 0;
  for (const dep of task.dependencies) {
    const target = placed.get(dep.targetId) ?? problem.existingByTask.get(dep.targetId);
    if (dep.relation === 'prefer_adjacent' && target) {
      const gap = Math.abs(startAt - target.endAt - dep.gapMs) / MINUTE;
      adjacencyPenalty += Math.min(8, gap / 10);
      reasons.push(`与关联任务的期望间隔相差 ${Math.round(gap)} 分钟`);
    }
  }
  const uncertaintyPenalty = Math.min(6, new Set(warnings).size * 2);
  const penalty = Math.min(8, adjacencyPenalty) + uncertaintyPenalty;
  const total = (Object.keys(SLOT_WEIGHTS) as Array<keyof typeof SLOT_WEIGHTS>)
    .reduce((sum, key) => sum + components[key] * SLOT_WEIGHTS[key], 0);
  return { score: clamp(total - penalty), components, penalty, reasons, warnings: [...new Set(warnings)] };
}
