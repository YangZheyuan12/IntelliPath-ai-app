import type {
  ConstraintViolation,
  PlanProposal,
  PlannedTaskSlot,
  PlanningRequest,
  ReplanProposal,
  ReplanRequest,
} from '@/domain/contracts';
import type { PlanningEngine } from './PlanningService';
import { localMinuteToUnix } from './timeConversion';

interface Options {
  newId: (prefix: string) => string;
  now: () => number;
}

interface BusyRange {
  startAt: number;
  endAt: number;
}

function firstConflict(startAt: number, endAt: number, busy: BusyRange[]): BusyRange | undefined {
  return busy.find((range) => startAt < range.endAt && endAt > range.startAt);
}

function resourceViolation(request: PlanningRequest, taskId: string): ConstraintViolation | undefined {
  const input = request.tasks.find((item) => item.taskId === taskId);
  const task = input?.candidate;
  if (!task) return undefined;
  const missing = task.resources.filter((required) => {
    if (!required.required) return false;
    return !request.contextSnapshot.availableResources.some(
      (available) => available.type === required.type && available.available,
    );
  });
  if (missing.length === 0) return undefined;
  return {
    code: 'resource_unavailable',
    taskIds: [taskId],
    message: `缺少资源：${missing.map((item) => item.label).join('、')}`,
    blocking: true,
  };
}

/** B 模块 MVP 排程内核：按优先级找首个无冲突时间段，并执行资源与网络守卫。 */
export class MvpPlanningEngine implements PlanningEngine {
  constructor(private readonly options: Options) {}

  async propose(request: PlanningRequest): Promise<PlanProposal> {
    const dayStart = localMinuteToUnix(request.date, 0, request.timeZone);
    const dayEnd = dayStart + 24 * 60 * 60_000;
    const focusStart = request.personalContext.preferredFocusWindows[0]?.startMin ?? 8 * 60;
    const health = request.personalContext.currentHealth;
    const recoveryBuffer = health && health.expiresAt > request.meta.producedAt && (health.fatigueRisk === 'high' || health.level === 'low') ? 15 * 60_000 : 0;
    const busy: BusyRange[] = [
      ...request.existingSlots.map((slot) => ({
        startAt: slot.startAt,
        endAt: slot.endAt ?? slot.startAt + 30 * 60_000,
      })),
      ...request.personalContext.protectedRestWindows.map((period) => ({
        startAt: localMinuteToUnix(request.date, period.startMin, request.timeZone),
        endAt: localMinuteToUnix(request.date, period.endMin, request.timeZone),
      })),
    ].sort((a, b) => a.startAt - b.startAt);
    const fixedBusy = busy.map((range) => ({ ...range }));
    const slots: PlannedTaskSlot[] = [];
    const violations: ConstraintViolation[] = [];
    const ordered = [...request.tasks].sort(
      (a, b) => b.candidate.urgency - a.candidate.urgency
        || b.candidate.importance - a.candidate.importance
        || a.taskId.localeCompare(b.taskId),
    );

    for (const input of ordered) {
      const task = input.candidate;
      const missingResource = resourceViolation(request, input.taskId);
      if (missingResource) {
        violations.push(missingResource);
        continue;
      }
      if (task.conditions.needsNetwork && !request.contextSnapshot.networkAvailable) {
        violations.push({
          code: 'condition_unsatisfied',
          taskIds: [input.taskId],
          message: '任务需要网络，但当前网络不可用',
          blocking: true,
        });
        continue;
      }

      const durationMs = Math.max(15, task.expectedDurationMin ?? 60) * 60_000;
      const preferred = localMinuteToUnix(request.date, focusStart, request.timeZone);
      const requestTimeOnThisDay =
        request.meta.producedAt >= dayStart && request.meta.producedAt < dayEnd
          ? request.meta.producedAt + 5 * 60_000
          : dayStart;
      let cursor = Math.max(
        dayStart,
        preferred,
        requestTimeOnThisDay,
        task.timeWindow.earliestStart ?? dayStart,
      );
      const latestEnd = Math.min(dayEnd, task.timeWindow.latestEnd ?? dayEnd);
      while (cursor + durationMs <= latestEnd) {
        const conflict = firstConflict(cursor, cursor + durationMs, busy);
        if (!conflict) break;
        cursor = conflict.endAt;
      }
      if (cursor + durationMs > latestEnd) {
        violations.push({
          code: 'deadline_risk',
          taskIds: [input.taskId],
          message: '可用时间不足，无法在截止时间前安排',
          blocking: true,
        });
        continue;
      }

      const slot: PlannedTaskSlot = {
        slotId: this.options.newId('slot'),
        taskId: input.taskId,
        content: task.title,
        sectionId: 'study',
        startAt: cursor,
        endAt: cursor + durationMs,
        location: task.location,
        score: 80 + task.importance + task.urgency,
        reasons: ['避开现有时间段和休息时段', '满足当前资源与网络条件', ...(recoveryBuffer ? ['根据当前状态，任务之间预留 15 分钟恢复时间'] : [])],
        warnings: [],
      };
      slots.push(slot);
      busy.push({ startAt: slot.startAt, endAt: slot.endAt + recoveryBuffer });
      busy.sort((a, b) => a.startAt - b.startAt);
    }

    const score = slots.length === 0
      ? 0
      : Math.round(slots.reduce((sum, slot) => sum + slot.score, 0) / slots.length);
    const planId = this.options.newId('plan');
    const proposalId = this.options.newId('proposal');
    const alternatives = slots.length === 0 ? [] : [{
      id: this.options.newId('alternative'),
      slots: structuredClone(slots),
      tradeOffs: ['优先满足当前偏好专注时段'],
      score,
    }];
    const shiftedSlots = slots.map((slot) => ({
      ...slot,
      startAt: slot.startAt + 30 * 60_000,
      endAt: slot.endAt + 30 * 60_000,
      reasons: [...slot.reasons, '整体后移 30 分钟，保留缓冲时间'],
    }));
    const shiftedValid = shiftedSlots.length > 0 && shiftedSlots.every((slot) => {
      const task = request.tasks.find((item) => item.taskId === slot.taskId)?.candidate;
      return slot.endAt <= Math.min(dayEnd, task?.timeWindow.latestEnd ?? dayEnd)
        && !firstConflict(slot.startAt, slot.endAt, fixedBusy);
    });
    if (shiftedValid) {
      alternatives.push({
        id: this.options.newId('alternative'),
        slots: shiftedSlots,
        tradeOffs: ['开始时间更晚，但预留了额外准备时间'],
        score: Math.max(0, score - 3),
      });
    }
    return {
      planId,
      proposalId,
      userId: request.userId,
      revision: 1,
      date: request.date,
      timeZone: request.timeZone,
      slots,
      alternatives,
      recommendedAlternativeId: alternatives[0]?.id,
      alternativeShortfallReason: alternatives.length < 2
        ? '当天剩余时间或既有日程不足以生成第二个无冲突方案'
        : undefined,
      violations,
      score,
      summaryReasons: slots.length > 0 ? ['已按紧急度、重要度和可用时间生成无冲突方案'] : ['没有可提交的时间段'],
      status: 'draft',
      generatedAt: this.options.now(),
    };
  }

  async replan(request: ReplanRequest): Promise<ReplanProposal> {
    return {
      proposalId: this.options.newId('replan'),
      userId: request.userId,
      basePlanId: request.currentPlanId,
      basePlanRevision: request.expectedPlanRevision,
      date: new Date(request.meta.producedAt).toISOString().slice(0, 10),
      timeZone: 'UTC',
      affectedTaskIds: [],
      alternatives: [],
      alternativeShortfallReason: 'MVP 重排内核尚未生成备选方案',
      generatedAt: this.options.now(),
    };
  }
}
