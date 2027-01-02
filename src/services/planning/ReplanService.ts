import type { CommitReplanCommand, PlanAlternative, PlanProposal, PlannedTaskSlot, PlanningRequest,
  PlanningTaskInput, ReminderPayload, ReplanProposal, ReplanRequest } from '@/domain/contracts';
import { timeSlotAdapter, validatePersonalContext, validateTaskCandidate, validateReplanProposal } from '@/domain/contracts';
import { DomainError } from '@/domain/errors';
import { currentPlan, currentRequest, currentReminders, timelineFingerprint, type PlanningRecord,
  type PlanningRepository, type StoredReplanDraft, type ReplanInputs, type ReplanCommitReceipt } from '@/domain/planningPersistence';
import type { TimeSlot } from '@/domain/types';
import type { Clock } from '@/services/clock';
import { normalizeProblem, blocking } from './engine/constraints';
import { checkPlacements, solveBaseline, stabilityCost } from './engine/baselineSolver';
import { createSlotScoringContext } from './engine/CandidateSlotScorer';
import { buildPriorities } from './engine/TaskPriorityScorer';
import { scorePlan } from './engine/PlanScorer';
import { MINUTE } from './engine/timeRanges';
import { localMinuteToUnix, unixToLocalMinute } from './timeConversion';

function requireValid(issues: Array<{ message: string }>) {
  if (issues.length) throw new DomainError(issues.map((issue) => issue.message).join('；'));
}

function eventId(trigger: ReplanRequest['trigger']) {
  return trigger.type === 'user_request' ? undefined : trigger.event.meta.eventId;
}

function validateInput(task: PlanningTaskInput, userId: string) {
  if (task.candidate.userId !== userId || task.candidate.reviewStatus !== 'confirmed'
    || task.candidateId !== task.candidate.id || task.candidateRevision !== task.candidate.revision
    || !task.taskId.trim()) throw new DomainError('重排任务身份、用户或确认版本不一致');
  requireValid(validateTaskCandidate(task.candidate));
  const copy = structuredClone(task);
  delete copy.evidenceSummary;
  delete (copy.candidate as { evidence?: unknown }).evidence;
  return copy;
}

function assertFresh(request: PlanningRequest, now: number) {
  if (request.contextSnapshot.userId !== request.userId || request.personalContext.userId !== request.userId
    || !Number.isFinite(request.contextSnapshot.capturedAt) || request.contextSnapshot.capturedAt > now
    || !Number.isFinite(request.contextSnapshot.expiresAt) || request.contextSnapshot.expiresAt <= now
    || !Number.isFinite(request.personalContext.validUntil) || request.personalContext.validUntil <= now) {
    throw new DomainError('重排需要当前用户有效的环境和个人快照，请刷新后重试');
  }
  requireValid(validatePersonalContext(request.personalContext));
}

function ownRows(plan: PlanProposal, rows: TimeSlot[]) {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return new Map(plan.slots.map((slot) => {
    const row = byId.get(slot.slotId);
    if (!row || row.deletedAt != null || row.planId !== plan.planId || row.taskId !== slot.taskId
      || row.userId !== plan.userId || row.date !== plan.date || row.timeZone !== plan.timeZone
      || row.startMin !== unixToLocalMinute(slot.startAt, plan.date, plan.timeZone)
      || row.endMin !== unixToLocalMinute(slot.endAt, plan.date, plan.timeZone)
      || row.content !== slot.content) throw new DomainError('正式计划与时间轴记录不一致，请先核对变更');
    return [slot.taskId, row] as const;
  }));
}

/** 只允许显式延后尚未执行的任务；历史和执行事实不得被覆盖。 */
function lockedIds(plan: PlanProposal, rows: ReadonlyMap<string, TimeSlot>, now: number, delay?: ReplanInputs['delay']) {
  return plan.slots.filter((slot) => {
    const row = rows.get(slot.taskId)!;
    return row.done || row.actualStartMin != null || row.actualEndMin != null
      || (slot.startAt <= now && delay?.taskId !== slot.taskId);
  }).map((slot) => slot.taskId).sort();
}

function departureRelevant(trigger: ReplanRequest['trigger'], oldRequest: PlanningRequest, next: PlanningRequest) {
  if (trigger.type === 'context_changed' && trigger.event.changedFields.some((field) => field === 'location' || field === 'weather')) return true;
  if (JSON.stringify(oldRequest.contextSnapshot.currentLocation) !== JSON.stringify(next.contextSnapshot.currentLocation)
    || oldRequest.contextSnapshot.weather?.condition !== next.contextSnapshot.weather?.condition) return true;
  if (trigger.type !== 'task_updated') return false;
  const old = oldRequest.tasks.find((task) => task.candidateId === trigger.event.candidate.id);
  const updated = next.tasks.find((task) => task.candidateId === trigger.event.candidate.id);
  return Boolean(old && updated && JSON.stringify(old.candidate.location) !== JSON.stringify(updated.candidate.location));
}

function toExisting(row: TimeSlot, zone: string, locked = false): PlanningRequest['existingSlots'][number] {
  // 对锁定任务使用真实执行区间（若已记录）；外部时间段仍不允许移动。
  const start = locked ? row.actualStartMin ?? row.startMin : row.startMin;
  const nominalEnd = row.endMin > row.startMin ? row.endMin : row.startMin + 30;
  const end = locked ? row.actualEndMin ?? nominalEnd : nominalEnd;
  return { id: row.id, taskId: row.taskId, planId: row.planId, revision: row.sourcePlanRevision, date: row.date,
    startAt: localMinuteToUnix(row.date, start, row.timeZone ?? zone),
    endAt: localMinuteToUnix(row.date, Math.max(start + 1, end), row.timeZone ?? zone), movable: false };
}

function buildProblem(base: PlanProposal, request: PlanningRequest, rows: TimeSlot[], locked: string[],
  notBeforeByTask: Record<string, number>, now: number) {
  const own = ownRows(base, rows);
  const lockedSet = new Set(locked);
  const lockedSlots = base.slots.filter((slot) => lockedSet.has(slot.taskId));
  // 未结束且超过预计结束时间时不猜测恢复时刻，要求用户先记录结束。
  if (lockedSlots.some((slot) => {
    const row = own.get(slot.taskId)!;
    return !row.done && row.actualStartMin != null && row.actualEndMin == null && slot.endAt <= now;
  })) throw new DomainError('正在执行的任务已超过预计结束时间，请先记录实际结束时间');

  const lockedRows = lockedSlots.map((slot) => toExisting(own.get(slot.taskId)!, base.timeZone, true));
  const dependencies = new Map(request.tasks.map((task) => [task.candidateId, task.taskId]));
  const movableTasks = request.tasks.filter((task) => !lockedSet.has(task.taskId)).map((task) => ({
    ...structuredClone(task),
    candidate: { ...structuredClone(task.candidate), dependencies: task.candidate.dependencies.map((dep) => ({
      ...dep, targetId: dependencies.get(dep.targetId) ?? dep.targetId,
    })) },
  }));
  // 历史出行只是已经发生的事实，不重新校验其与最新休息时间的重叠。
  const solverRequest: PlanningRequest = {
    ...request, meta: { ...request.meta, producedAt: now }, tasks: movableTasks,
    existingSlots: [...rows.filter((row) => row.deletedAt == null && row.planId !== base.planId)
      .map((row) => toExisting(row, base.timeZone)), ...lockedRows],
    confirmedTravel: request.confirmedTravel.filter((travel) => !lockedSet.has(travel.taskId)),
  };
  const problem = normalizeProblem(solverRequest, 0);
  if (problem.recoveryMs) {
    problem.fixedBusy.push(...lockedRows.map((range) => ({ startAt: range.startAt - problem.recoveryMs,
      endAt: range.endAt! + problem.recoveryMs })));
  }
  for (const task of problem.tasks) {
    const floor = notBeforeByTask[task.input.taskId];
    if (Number.isFinite(floor)) task.interval.startAt = Math.max(task.interval.startAt, floor);
  }
  // 已过期但未完成的前置任务不能当成已完成事实。
  for (const task of problem.tasks) {
    for (const dep of task.dependencies) {
      const predecessor = own.get(dep.targetId);
      const slot = lockedSlots.find((item) => item.taskId === dep.targetId);
      if (dep.relation === 'finish_before_start' && predecessor && slot
        && slot.endAt <= now && !predecessor.done && predecessor.actualEndMin == null) {
        problem.violations.push(blocking('dependency_violation', [task.input.taskId], '前置任务已过预计结束时间但未完成，请先确认执行状态'));
      }
    }
  }
  // 不能通过重排让可移动的前置任务跑到锁定后继之后。
  for (const slot of lockedSlots) {
    const lockedTask = request.tasks.find((task) => task.taskId === slot.taskId);
    for (const dep of lockedTask?.candidate.dependencies ?? []) {
      const predecessor = problem.tasks.find((task) => task.input.taskId === (dependencies.get(dep.targetId) ?? dep.targetId));
      if (predecessor && dep.relation === 'finish_before_start') {
        const start = lockedRows.find((row) => row.taskId === slot.taskId)!.startAt;
        predecessor.interval.endAt = Math.min(predecessor.interval.endAt, start - (dep.minimumGapMin ?? 0) * MINUTE);
      } else if (predecessor && dep.relation === 'start_together') {
        problem.violations.push(blocking('dependency_violation', [predecessor.input.taskId], '不能与锁定任务同时开始'));
      }
    }
  }
  return { solverRequest, problem, lockedSlots, own };
}

function scoreRemaining(slots: PlannedTaskSlot[], model: ReturnType<typeof buildProblem>) {
  const movable = slots.filter((slot) => !model.lockedSlots.some((locked) => locked.taskId === slot.taskId));
  if (movable.length !== model.solverRequest.tasks.length || model.problem.tasks.length !== movable.length
    || model.problem.violations.some((issue) => issue.blocking)
    || !checkPlacements(model.problem, movable)) throw new DomainError('重排方案不满足最新硬约束，不能确认');
  const evaluated = scorePlan(movable, createSlotScoringContext(model.solverRequest, model.problem),
    buildPriorities(model.problem.tasks, model.solverRequest.meta.producedAt));
  const all = [...model.lockedSlots, ...evaluated.slots].sort((a, b) => a.startAt - b.startAt || a.taskId.localeCompare(b.taskId));
  return { slots: all, score: movable.length ? Math.round(evaluated.score) : 0 };
}

function changedTaskIds(base: PlanProposal, slots: PlannedTaskSlot[]): string[] {
  const old = new Map(base.slots.map((slot) => [slot.taskId, slot]));
  const next = new Map(slots.map((slot) => [slot.taskId, slot]));
  return [...new Set([...old.keys(), ...next.keys()])].filter((id) => {
    const a = old.get(id), b = next.get(id);
    return !a || !b || a.startAt !== b.startAt || a.endAt !== b.endAt || a.content !== b.content
      || a.travelProposalId !== b.travelProposalId || JSON.stringify(a.location) !== JSON.stringify(b.location);
  }).sort();
}

/** B 的动态重排业务入口。读写正式计划只经仓储，外部模块通过契约传入快照/事件。 */
export class ReplanService {
  constructor(private readonly repository: PlanningRepository, private readonly clock: Clock,
    private readonly newId: (prefix: string) => string) {}

  async propose(input: ReplanRequest, changes: ReplanInputs = {}): Promise<ReplanProposal> {
    const req = structuredClone(input);
    const extra = structuredClone(changes);
    const now = this.clock.now();
    if (req.meta.contractVersion !== '1.1.0' || req.keepCompletedSlots !== true) throw new DomainError('重排命令契约或保留历史标志无效');
    const { record, existing } = await this.repository.readReplanState(req.userId, req.currentPlanId);
    const base = currentPlan(record);
    if (base.revision !== req.expectedPlanRevision) throw new DomainError('计划版本已变化，请重新获取正式计划');
    const trigger = req.trigger;
    if (trigger.type !== 'user_request') {
      if (trigger.event.userId !== req.userId || trigger.event.meta.contractVersion !== '1.1.0'
        || !trigger.event.meta.eventId || !Number.isFinite(trigger.event.meta.occurredAt) || trigger.event.meta.occurredAt > now
        || trigger.event.meta.producer !== (trigger.type === 'task_updated' ? 'A' : 'C')) throw new DomainError('变化事件用户、版本或时间无效');
      if (record.replanHistory?.some((entry) => eventId(entry.draft.trigger) === eventId(trigger))) throw new DomainError('变化事件已处理');
    }
    const oldRequest = currentRequest(record);
    const request = structuredClone(oldRequest);
    request.meta = { ...req.meta, producedAt: now };
    const oldOwn = ownRows(base, existing);
    let delay = extra.delay;
    if (trigger.type === 'execution_action') {
      const event = trigger.event;
      const slot = base.slots.find((item) => item.taskId === event.taskId);
      if (event.planId !== base.planId || event.planRevision !== base.revision || !slot
        || (event.slotId !== undefined && event.slotId !== slot.slotId)) throw new DomainError('执行事件不属于当前计划版本');
      if (event.action === 'dismiss') throw new DomainError('忽略提醒不需要重排');
      if (event.action === 'complete' && !oldOwn.get(event.taskId)?.done) throw new DomainError('请先保存完成记录，再生成重排');
      if (event.action === 'snooze_15m') delay = { taskId: event.taskId,
        notBefore: Math.max(now + MINUTE, slot.startAt + 15 * MINUTE, event.details?.snoozeUntil ?? event.meta.occurredAt + 15 * MINUTE) };
    }
    if (delay && (!oldOwn.has(delay.taskId) || !Number.isFinite(delay.notBefore) || delay.notBefore <= now)) throw new DomainError('延后目标或时间无效');
    const locked = lockedIds(base, oldOwn, now, delay);
    if (delay && locked.includes(delay.taskId)) throw new DomainError('不能延后已完成或正在执行的任务');
    if (trigger.type === 'context_changed') {
      if (trigger.event.current.capturedAt < oldRequest.contextSnapshot.capturedAt) throw new DomainError('环境更新事件已过期');
      request.contextSnapshot = structuredClone(trigger.event.current);
    }
    if (extra.contextSnapshot) {
      if (extra.contextSnapshot.capturedAt < request.contextSnapshot.capturedAt) throw new DomainError('不能使用更旧的环境快照');
      request.contextSnapshot = extra.contextSnapshot;
    }
    if (extra.personalContext) {
      if (extra.personalContext.revision < oldRequest.personalContext.revision) throw new DomainError('个人上下文版本已过期');
      request.personalContext = extra.personalContext;
    }
    if (trigger.type === 'task_updated') {
      const event = trigger.event;
      const task = request.tasks.find((item) => item.candidateId === event.candidate.id);
      if (!task || task.candidateRevision !== event.previousRevision || event.candidate.revision <= event.previousRevision)
        throw new DomainError('候选任务版本不匹配，请重新获取 A 的确认信息');
      if (locked.includes(task.taskId)) throw new DomainError('不能修改已完成或正在执行的任务');
      const updated = validateInput({ ...task, candidateRevision: event.candidate.revision, candidate: event.candidate }, req.userId);
      request.tasks = request.tasks.map((item) => item.taskId === task.taskId ? updated : item);
    }
    const removed = new Set(extra.cancelledTaskIds ?? []);
    if ([...removed].some((id) => !request.tasks.some((task) => task.taskId === id) || locked.includes(id)))
      throw new DomainError('不能取消不存在或已锁定的任务');
    if (delay && removed.has(delay.taskId)) throw new DomainError('不能同时取消和延后同一任务');
    request.tasks = [...request.tasks.filter((task) => !removed.has(task.taskId)),
      ...(extra.addedTasks ?? []).map((task) => validateInput(task, req.userId))];
    if (new Set(request.tasks.map((task) => task.taskId)).size !== request.tasks.length
      || new Set(request.tasks.map((task) => task.candidateId)).size !== request.tasks.length
      || (extra.addedTasks ?? []).some((task) => oldOwn.has(task.taskId) || oldRequest.tasks.some((old) => old.candidateId === task.candidateId)))
      throw new DomainError('新增或保留任务的标识重复');
    request.confirmedTravel = (extra.confirmedTravel ?? request.confirmedTravel).filter((route) => !removed.has(route.taskId));
    if (departureRelevant(trigger, oldRequest, request)) {
      const affectedRoutes = oldRequest.confirmedTravel.filter((route) => !locked.includes(route.taskId)
        && !removed.has(route.taskId));
      if (affectedRoutes.some((old) => !extra.confirmedTravel?.some((next) => next.taskId === old.taskId
        && (next.id !== old.id || next.revision > old.revision)))) {
        throw new DomainError('位置或天气变化涉及已确认出行，请先获取 C 的最新出行方案');
      }
    }
    if (request.confirmedTravel.some((route) => !request.tasks.some((task) => task.taskId === route.taskId)
      || route.status !== 'confirmed' || route.userId !== req.userId)) throw new DomainError('确认出行方案与当前计划任务或用户不一致');
    const previousFloors = record.replanHistory?.[record.replanHistory.length - 1]?.draft.notBeforeByTask ?? {};
    const notBeforeByTask = Object.fromEntries(Object.entries(previousFloors)
      .filter(([id]) => request.tasks.some((task) => task.taskId === id) && !locked.includes(id)));
    if (delay) notBeforeByTask[delay.taskId] = Math.max(notBeforeByTask[delay.taskId] ?? 0, delay.notBefore);
    assertFresh(request, now);
    const model = buildProblem(base, request, existing, locked, notBeforeByTask, now);
    const stable = new Map(base.slots.filter((slot) => !locked.includes(slot.taskId) && !removed.has(slot.taskId)).map((slot) => [slot.taskId, slot]));
    const { primary, variants } = solveBaseline(model.problem, model.solverRequest, stable);
    const ids = new Map(request.tasks.map((task) => [task.taskId, stable.get(task.taskId)?.slotId ?? this.newId('slot')]));
    const materialize = (slots: PlannedTaskSlot[]) => slots.map((slot) => {
      const task = model.problem.tasks.find((item) => item.input.taskId === slot.taskId)!;
      return { ...slot, slotId: ids.get(slot.taskId)!, content: task.input.candidate.title,
        location: task.input.candidate.location, travelProposalId: task.travel?.id,
        sectionId: stable.get(slot.taskId)?.sectionId ?? slot.sectionId };
    });
    const alternatives: PlanAlternative[] = [];
    const addAlternative = (movable: PlannedTaskSlot[]) => {
      const evaluated = scoreRemaining([...model.lockedSlots, ...materialize(movable)], model);
      const cost = stabilityCost(movable, stable);
      alternatives.push({ id: this.newId('alternative'), slots: evaluated.slots, score: evaluated.score,
        tradeOffs: [`保留 ${locked.length} 项锁定任务，移动 ${cost.moved} 项既有任务，折合移动 ${Math.round(cost.minutes)} 分钟`,
          movable.length ? `剩余任务综合评分 ${evaluated.score}/100` : '没有待安排任务，不计算剩余任务评分'] });
    };
    if (!primary.violations.some((issue) => issue.blocking) && primary.slots.length === model.solverRequest.tasks.length) {
      if (!model.solverRequest.tasks.length) addAlternative([]);
      else for (const variant of variants) addAlternative(variant.slots);
    }
    const affected = new Set(alternatives.flatMap((item) => changedTaskIds(base, item.slots)));
    if (trigger.type === 'task_updated') {
      const task = request.tasks.find((item) => item.candidateId === trigger.event.candidate.id);
      if (task) affected.add(task.taskId);
    }
    for (const id of primary.violations.flatMap((item) => item.taskIds)) affected.add(id);
    const proposal: ReplanProposal = {
      proposalId: this.newId('replan'), userId: base.userId, basePlanId: base.planId, basePlanRevision: base.revision,
      date: base.date, timeZone: base.timeZone, affectedTaskIds: [...affected].sort(),
      alternatives, recommendedAlternativeId: alternatives[0]?.id,
      alternativeShortfallReason: alternatives.length < 2
        ? alternatives.length ? '搜索范围内只有一个可行方案' : primary.violations.map((item) => item.message).join('；') || '无法在当天安排全部未锁定任务'
        : undefined,
      generatedAt: now,
    };
    requireValid(validateReplanProposal(proposal));
    await this.repository.saveReplanDraft(req.userId, base.planId, {
      proposal, request, trigger: trigger.type === 'task_updated' ? { ...trigger, event: { ...trigger.event, candidate: { ...trigger.event.candidate, evidence: [] } } } : trigger, lockedTaskIds: locked, delay, notBeforeByTask, timelineFingerprint: timelineFingerprint(existing),
    });
    return proposal;
  }

  async commit(command: CommitReplanCommand): Promise<ReplanCommitReceipt> {
    if (command.meta.contractVersion !== '1.1.0' || !command.meta.idempotencyKey?.trim()) throw new DomainError('重排确认版本或幂等键无效');
    const input = structuredClone(command);
    return this.repository.commitReplan(input, (record, draft, existing) => this.prepare(record, draft, existing, input));
  }

  private prepare(record: PlanningRecord, draft: StoredReplanDraft, existing: TimeSlot[], command: CommitReplanCommand): ReplanCommitReceipt {
    const base = currentPlan(record);
    const now = this.clock.now();
    const selected = draft.proposal.alternatives.find((alternative) => alternative.id === command.alternativeId);
    if (!selected) throw new DomainError('不存在可确认的重排备选方案');
    assertFresh(draft.request, now);
    const own = ownRows(base, existing);
    const locked = lockedIds(base, own, now, draft.delay);
    if (JSON.stringify(locked) !== JSON.stringify(draft.lockedTaskIds)) throw new DomainError('有任务已进入执行时间，请重新生成预演');
    const model = buildProblem(base, draft.request, existing, locked, draft.notBeforeByTask ?? (draft.delay ? { [draft.delay.taskId]: draft.delay.notBefore } : {}), now);
    const evaluated = scoreRemaining(selected.slots, model);
    const changed = new Set(changedTaskIds(base, evaluated.slots));
    const oldRequest = currentRequest(record);
    for (const task of draft.request.tasks) {
      const old = oldRequest.tasks.find((item) => item.taskId === task.taskId);
      if (old && old.candidateRevision !== task.candidateRevision) changed.add(task.taskId);
    }
    const updatedPlan: PlanProposal & { status: 'confirmed' } = {
      ...base, proposalId: draft.proposal.proposalId, revision: base.revision + 1, status: 'confirmed',
      generatedAt: draft.proposal.generatedAt, slots: evaluated.slots, score: evaluated.score,
      alternatives: [{ ...selected, slots: evaluated.slots, score: evaluated.score }],
      recommendedAlternativeId: selected.id, alternativeShortfallReason: '已确认的重排方案',
      violations: [], summaryReasons: [`重排已确认，保留 ${locked.length} 个锁定任务`, `变更 ${changed.size} 项任务`],
    };
    const updatedSlots: TimeSlot[] = [];
    const addedSlots: TimeSlot[] = [];
    let order = existing.reduce((max, row) => Math.max(max, row.order), 0);
    const lockedSet = new Set(locked);
    for (const slot of evaluated.slots) {
      const old = model.own.get(slot.taskId);
      if (lockedSet.has(slot.taskId)) {
        // 保留锁定时间/实际执行数据；未完成锁定任务仅推进执行动作的版本标记。
        if (old && !old.done) updatedSlots.push({ ...old, sourcePlanRevision: updatedPlan.revision, updatedAt: now });
        continue;
      }
      const row = timeSlotAdapter({ plan: updatedPlan, slot, order: old?.order ?? (order += 1000), now, toLocalMinute: unixToLocalMinute });
      if (old) updatedSlots.push({ ...old, ...row, createdAt: old.createdAt });
      else addedSlots.push(row);
    }
    for (const [taskId, row] of model.own) {
      if (!evaluated.slots.some((slot) => slot.taskId === taskId)) updatedSlots.push({ ...row, deletedAt: now, updatedAt: now, sourcePlanRevision: updatedPlan.revision });
    }
    const priorReminders = currentReminders(record);
    const reminderPayloads: ReminderPayload[] = evaluated.slots.filter((slot) => !lockedSet.has(slot.taskId)).map((slot) => ({
      reminderId: this.newId('reminder'), userId: base.userId, planId: base.planId, slotId: slot.slotId,
      taskId: slot.taskId, planRevision: updatedPlan.revision, title: slot.content,
      body: '重排后的任务即将开始', triggerAt: Math.max(now, slot.startAt - 10 * MINUTE), urgency: 'near',
      actions: ['complete', 'snooze_15m', 'replan'],
    }));
    return { updatedSlots, addedSlots, reminderPayloads, event: {
      meta: { eventId: this.newId('event'), eventType: 'plan.changed', contractVersion: '1.1.0', correlationId: command.meta.correlationId,
        producedAt: now, producer: 'B', aggregateId: base.planId, aggregateRevision: updatedPlan.revision, occurredAt: now },
      userId: base.userId, planId: base.planId, plan: updatedPlan, previousRevision: base.revision, currentRevision: updatedPlan.revision,
      changedTaskIds: [...changed].sort(), cancelledReminderIds: priorReminders.map((payload) => payload.reminderId),
    } };
  }
}
