import type {
  ConstraintViolation,
  PlanningRequest,
  PlanningTaskInput,
  ConfirmedTravelProposal,
} from '@/domain/contracts';
import { DomainError } from '@/domain/errors';
import { localMinuteToUnix } from '../timeConversion';
import { MINUTE, overlaps, type TimeRange } from './timeRanges';

export interface NormalizedDependency {
  targetId: string;
  relation: 'finish_before_start' | 'prefer_adjacent';
  gapMs: number;
}

export interface NormalizedTask {
  input: PlanningTaskInput;
  interval: TimeRange;
  durationMs: number;
  dependencies: NormalizedDependency[];
  preferredStart?: number;
  travel?: ConfirmedTravelProposal;
  warnings: string[];
}

export interface PlanningProblem {
  tasks: NormalizedTask[];
  fixedBusy: TimeRange[];
  focus: TimeRange[];
  existingByTask: Map<string, TimeRange>;
  recoveryMs: number;
  violations: ConstraintViolation[];
}

type ViolationCode = ConstraintViolation['code'];

export function blocking(code: ViolationCode, taskIds: string[], message: string): ConstraintViolation {
  return { code, taskIds, message, blocking: true };
}

function localWindows(
  request: PlanningRequest,
  windows: Array<{ startMin: number; endMin: number }>,
): TimeRange[] {
  const at = (minute: number) => localMinuteToUnix(request.date, minute, request.timeZone);
  return windows.flatMap(({ startMin, endMin }) => {
    if (!Number.isInteger(startMin) || !Number.isInteger(endMin)
      || startMin < 0 || startMin > 1439 || endMin < 0 || endMin > 1439) {
      throw new DomainError('个人时间窗口不合法');
    }
    // 如 23:00–07:00，拆分到当天两端。相等表示空区间。
    if (startMin > endMin) return [
      { startAt: at(0), endAt: at(endMin) },
      { startAt: at(startMin), endAt: at(1439) },
    ];
    return [{ startAt: at(startMin), endAt: at(endMin) }];
  }).filter((range) => range.startAt < range.endAt);
}

function checkConditions(request: PlanningRequest, input: PlanningTaskInput): ConstraintViolation[] {
  const task = input.candidate;
  const snapshot = request.contextSnapshot;
  const violations: ConstraintViolation[] = [];
  const missing = task.resources.filter((required) => {
    if (!required.required) return false;
    if (required.type === 'network') return !snapshot.networkAvailable;
    return !snapshot.availableResources.some((available) =>
      available.type === required.type && available.available
      && (required.type === 'computer'
        || available.label.trim().toLowerCase() === required.label.trim().toLowerCase()));
  });
  if (missing.length) violations.push(blocking('resource_unavailable', [input.taskId],
    `缺少必要资源：${missing.map((item) => item.label).join('、')}`));
  if (task.conditions.needsNetwork && !snapshot.networkAvailable) {
    violations.push(blocking('condition_unsatisfied', [input.taskId], '任务需要网络，但当前网络不可用'));
  }
  const allowed = task.conditions.weather;
  if (allowed?.length && !allowed.includes('any')) {
    const weather = snapshot.weather;
    if (!weather || weather.expiresAt <= request.meta.producedAt || weather.condition === 'unknown'
      || !allowed.includes(weather.condition)) {
      violations.push(blocking('condition_unsatisfied', [input.taskId], '当前天气未知、过期或不满足任务要求'));
    }
  }
  // ContextSnapshot 只有 computer 资源可直接佐证；手机/平板、室内外没有可靠独立字段。
  if (task.conditions.device?.length && task.conditions.device.every((device) => device === 'computer')
    && !snapshot.availableResources.some((resource) => resource.type === 'computer' && resource.available)) {
    violations.push(blocking('resource_unavailable', [input.taskId], '任务需要电脑，但电脑资源不可用'));
  }
  return violations;
}

/** 仅消费已有契约 DTO，不调用 A/C/D 服务，不修改请求。 */
export function normalizeProblem(request: PlanningRequest, preparationMinutes = 5): PlanningProblem {
  // 当前 TimeSlot 适配器采用 0–1439 分钟，且只实现上海/UTC 时区。
  // 不默默将其他时区当作 UTC；完整 IANA 时区支持留给独立适配升级。
  if (!['Asia/Shanghai', 'UTC', 'Etc/UTC'].includes(request.timeZone)) {
    throw new DomainError('当前排程仅支持 Asia/Shanghai 与 UTC 时区');
  }
  const dayStart = localMinuteToUnix(request.date, 0, request.timeZone);
  const dayEnd = localMinuteToUnix(request.date, 1439, request.timeZone);
  if (!Number.isFinite(dayStart) || !/^\d{4}-\d{2}-\d{2}$/.test(request.date)
    || new Date(Date.parse(`${request.date}T00:00:00Z`)).toISOString().slice(0, 10) !== request.date
    || !Number.isFinite(request.meta.producedAt)) {
    throw new DomainError('排程日期或请求时间无效');
  }
  const notBefore = Math.max(dayStart, request.meta.producedAt >= dayStart
    ? request.meta.producedAt + preparationMinutes * MINUTE : dayStart);
  const fixedBusy = localWindows(request, request.personalContext.protectedRestWindows);
  const focus = localWindows(request, request.personalContext.preferredFocusWindows);
  const existingByTask = new Map<string, TimeRange>();
  const violations: ConstraintViolation[] = [];
  for (const slot of request.existingSlots) {
    const range = { startAt: slot.startAt, endAt: slot.endAt ?? slot.startAt + 30 * MINUTE };
    if (!Number.isFinite(range.startAt) || !Number.isFinite(range.endAt) || range.startAt >= range.endAt) {
      throw new DomainError('已有日程时间区间无效，不能安全排程');
    }
    // 基础排程不移动任何既有日程；movable 仅由重排阶段使用。
    fixedBusy.push(range);
    if (slot.taskId) {
      const prior = existingByTask.get(slot.taskId);
      if (!prior || prior.endAt < range.endAt) existingByTask.set(slot.taskId, range);
    }
  }
  const byId = new Map<string, PlanningTaskInput>();
  const byCandidate = new Map<string, string[]>();
  for (const input of request.tasks) {
    if (byId.has(input.taskId)) throw new DomainError('排程请求包含重复 taskId');
    byId.set(input.taskId, input);
    const ids = byCandidate.get(input.candidateId) ?? [];
    byCandidate.set(input.candidateId, [...ids, input.taskId]);
  }
  const resolve = (id: string): string | undefined => {
    if (byId.has(id) || existingByTask.has(id)) return id;
    const candidates = byCandidate.get(id);
    return candidates?.length === 1 ? candidates[0] : undefined;
  };
  const travelByTask = new Map<string, ConfirmedTravelProposal>();
  for (const travel of request.confirmedTravel) {
    if (travel.status !== 'confirmed' || travel.userId !== request.userId
      || !Number.isFinite(travel.departAt) || !Number.isFinite(travel.arriveAt)
      || travel.departAt >= travel.arriveAt || travelByTask.has(travel.taskId)) {
      violations.push(blocking('travel_time_insufficient', [travel.taskId], '已确认出行方案无效或不唯一'));
      continue;
    }
    const range = { startAt: travel.departAt, endAt: travel.arriveAt };
    if (fixedBusy.some((busy) => overlaps(busy, range))) {
      violations.push(blocking('travel_time_insufficient', [travel.taskId], '确认的出行时间与已有日程或休息冲突'));
    }
    travelByTask.set(travel.taskId, travel);
    fixedBusy.push(range);
  }
  const health = request.personalContext.currentHealth;
  const recoveryMs = health && health.sampledAt <= request.meta.producedAt
    && health.expiresAt > request.meta.producedAt
    && (health.fatigueRisk === 'high' || health.level === 'low') ? 15 * MINUTE : 0;
  const tasks: NormalizedTask[] = [];
  for (const input of request.tasks) {
    const task = input.candidate;
    const issues = checkConditions(request, input);
    if (![task.importance, task.urgency].every((value) => Number.isInteger(value) && value >= 1 && value <= 5)
      || !['low', 'medium', 'high'].includes(task.energyDemand)) {
      issues.push(blocking('condition_unsatisfied', [input.taskId], '任务重要性、紧急性或耗能等级无效，请确认任务信息'));
    }
    const duration = task.expectedDurationMin;
    if (duration === undefined || !Number.isInteger(duration) || duration <= 0) {
      issues.push(blocking('condition_unsatisfied', [input.taskId], '缺少有效预计时长，请补充正整数分钟数'));
    }
    const { earliestStart, latestEnd, preferredStart } = task.timeWindow;
    if ([earliestStart, latestEnd, preferredStart].some((value) => value !== undefined && !Number.isFinite(value))) {
      issues.push(blocking('condition_unsatisfied', [input.taskId], '任务时间窗口包含无效时间'));
    }
    if (existingByTask.has(input.taskId)) {
      issues.push(blocking('time_conflict', [input.taskId], '该任务已存在于时间轴，请通过重排调整'));
    }
    const dependencies: NormalizedDependency[] = [];
    for (const dep of task.dependencies) {
      const target = resolve(dep.targetId);
      if (!target || target === input.taskId || (dep.minimumGapMin !== undefined
        && (!Number.isFinite(dep.minimumGapMin) || dep.minimumGapMin < 0))) {
        issues.push(blocking('dependency_violation', [input.taskId], `无法解析或使用任务依赖：${dep.targetId}`));
      } else if (dep.relation === 'start_together') {
        issues.push(blocking('dependency_violation', [input.taskId, target],
          '单用户独占时间轴不支持两个任务同时开始，请合并任务或确认依赖关系'));
      } else {
        dependencies.push({ targetId: target, relation: dep.relation, gapMs: (dep.minimumGapMin ?? 0) * MINUTE });
      }
    }
    const travel = travelByTask.get(input.taskId);
    const interval = {
      startAt: Math.max(notBefore, earliestStart ?? dayStart, travel?.arriveAt ?? dayStart),
      endAt: Math.min(dayEnd, latestEnd ?? dayEnd),
    };
    if (duration !== undefined && interval.startAt + duration * MINUTE > interval.endAt) {
      issues.push(blocking('deadline_risk', [input.taskId], '可用时间不足，无法在截止时间前安排'));
    }
    const warnings: string[] = [];
    if (task.conditions.environment && task.conditions.environment !== 'either') {
      warnings.push('当前环境快照无法核验室内外条件，执行前需检查');
    }
    if (task.conditions.device?.some((device) => device === 'phone' || device === 'tablet')
      && !task.conditions.device.includes('none')
      && !(task.conditions.device.includes('computer')
        && request.contextSnapshot.availableResources.some((resource) => resource.type === 'computer' && resource.available))) {
      warnings.push('当前环境快照无法核验手机或平板设备，执行前需检查');
    }
    if (issues.length) violations.push(...issues);
    else tasks.push({ input, interval, durationMs: duration! * MINUTE, dependencies, preferredStart, travel, warnings });
  }
  return { tasks, fixedBusy, focus, existingByTask, recoveryMs, violations };
}
