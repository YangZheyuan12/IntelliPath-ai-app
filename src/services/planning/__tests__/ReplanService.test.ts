import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CommitReplanCommand, ContractMeta, EventMeta, PlanProposal, PlanningRequest,
  PlanningTaskInput, ReplanProposal, ReplanRequest, TaskCandidateUpdatedEvent } from '@/domain/contracts';
import { confirmedTaskCandidateFixture, contextSnapshotFixture, personalContextFixture } from '@/domain/contracts/__fixtures__';
import { AppDatabase } from '@/repositories/db/DexieDatabase';
import { IndexedDbPlanningRepository } from '@/repositories/IndexedDbPlanningRepository';
import { currentPlan, currentRequest } from '@/domain/planningPersistence';
import type { TimeSlot } from '@/domain/types';
import { MvpPlanningEngine } from '../MvpPlanningEngine';
import { PlanningService } from '../PlanningService';
import { PlanCommitService } from '../PlanCommitService';
import { ReplanService } from '../ReplanService';
import { PlanningPortAdapter } from '../PlanningPortAdapter';
import { deliverReplanReminders } from '../ReplanReminderDelivery';
import { localMinuteToUnix } from '../timeConversion';
import { MemoryReminderExecutor } from '@/services/context/MemoryReminderExecutor';

const date = '2027-01-15';
const zone = 'Asia/Shanghai';
const at = (minute: number) => localMinuteToUnix(date, minute, zone);
const dbs: AppDatabase[] = [];
let n = 0;
afterEach(async () => { for (const db of dbs.splice(0)) { db.close(); await db.delete(); } });
const meta = (producedAt = at(420)): ContractMeta => ({
  contractVersion: '1.1.0', requestId: 'replan-request', correlationId: 'flow', producer: 'B', producedAt,
});
const eventMeta = (producer: 'A' | 'C', occurredAt = at(430)): EventMeta => ({
  eventId: `event-${producer}-${occurredAt}`, eventType: 'change', producer, occurredAt, producedAt: occurredAt,
  correlationId: 'flow', contractVersion: '1.1.0', aggregateId: 'aggregate', aggregateRevision: 2,
});
function task(taskId: string, earliest = 540, latest = 720, duration = 30, preferred = earliest): PlanningTaskInput {
  const candidate = { ...structuredClone(confirmedTaskCandidateFixture), id: `candidate-${taskId}`, title: taskId,
    expectedDurationMin: duration, timeWindow: { earliestStart: at(earliest), latestEnd: at(latest), preferredStart: at(preferred) },
    resources: [], conditions: {}, dependencies: [] };
  return { taskId, candidateId: candidate.id, candidateRevision: candidate.revision, candidate };
}
const tasks = () => [task('a', 540, 570), task('b', 600, 660), task('c', 660, 690)];
function request(items = tasks()): PlanningRequest {
  return { meta: meta(), userId: 'user-demo', date, timeZone: zone, tasks: items, existingSlots: [], confirmedTravel: [],
    contextSnapshot: { ...structuredClone(contextSnapshotFixture), capturedAt: at(420), expiresAt: at(1400), networkAvailable: true },
    personalContext: { ...structuredClone(personalContextFixture), validUntil: at(1400), currentHealth: undefined,
      preferredFocusWindows: [{ startMin: 540, endMin: 720 }], protectedRestWindows: [{ startMin: 720, endMin: 780 }] } };
}
function h() {
  const db = new AppDatabase(`b-replan-${n++}`);
  dbs.push(db);
  let now = at(420), id = 0;
  const clock = { now: () => now };
  const newId = (prefix: string) => `${prefix}-${++id}`;
  const repo = new IndexedDbPlanningRepository(db);
  const replans = new ReplanService(repo, clock, newId);
  const planner = new PlanningService(new MvpPlanningEngine({ now: clock.now, newId }), repo, replans);
  const commits = new PlanCommitService(repo, clock, newId);
  const port = new PlanningPortAdapter(planner, commits, replans);
  const confirmInitial = async (input = request()) => {
    const draft = await planner.propose(input);
    return commits.commit(draft, { meta: { ...meta(), idempotencyKey: `commit-${draft.planId}` },
      userId: draft.userId, planId: draft.planId, expectedPlanRevision: draft.revision,
      proposalId: draft.proposalId, alternativeId: draft.recommendedAlternativeId });
  };
  return { db, repo, replans, planner, commits, confirmInitial, port, clock, newId, now: (t: number) => { now = t; } };
}
function replan(plan: PlanProposal, trigger: ReplanRequest['trigger'] = { type: 'user_request', reason: '日程变化' }): ReplanRequest {
  return { meta: meta(at(430)), userId: plan.userId, currentPlanId: plan.planId, expectedPlanRevision: plan.revision,
    trigger, keepCompletedSlots: true };
}
function commit(p: ReplanProposal, alternativeId = p.recommendedAlternativeId ?? 'missing'): CommitReplanCommand {
  return { meta: { ...meta(at(430)), idempotencyKey: `confirmInitial-${p.proposalId}` }, userId: p.userId,
    planId: p.basePlanId, basePlanRevision: p.basePlanRevision, proposalId: p.proposalId, alternativeId };
}
const byTask = (p: Pick<PlanProposal, 'slots'>, id: string) => p.slots.find((slot) => slot.taskId === id)!;
function otherRow(id = 'fixed', startMin = 630, endMin = 645): TimeSlot {
  return { id, date, startMin, endMin, actualStartMin: null, actualEndMin: null, content: '固定日程', sectionId: null,
    done: false, order: 30000, createdAt: at(400), updatedAt: at(400), deletedAt: null };
}

describe('B 动态重排：影响分析、稳定性、持久化与契约', () => {
  it('只延后指定任务，保留未受影响任务；预演不写时间轴，确认版本+1', async () => {
    const x = h();
    const initial = await x.confirmInitial();
    const base = initial.event.plan;
    const before = await x.db.timeSlots.toArray();
    x.now(at(430));
    const p = await x.replans.propose(replan(base), { delay: { taskId: 'b', notBefore: at(615) } });
    expect(p.alternatives.length).toBeGreaterThan(0);
    expect(await x.db.timeSlots.toArray()).toEqual(before);
    expect(currentPlan((await x.repo.get(base.userId, base.planId))!).revision).toBe(1);
    const best = p.alternatives[0];
    expect(byTask(best, 'b').startAt).toBe(at(615));
    expect(byTask(best, 'a').startAt).toBe(byTask(base, 'a').startAt);
    expect(byTask(best, 'c').startAt).toBe(byTask(base, 'c').startAt);
    const receipt = await x.replans.commit(commit(p));
    expect(receipt.event).toMatchObject({ planId: base.planId, previousRevision: 1, currentRevision: 2, changedTaskIds: ['b'] });
    expect(receipt.event.plan.revision).toBe(2);
    expect(receipt.event.cancelledReminderIds).toEqual(initial.reminderPayloads.map((item) => item.reminderId));
    expect(receipt.reminderPayloads.every((item) => item.planRevision === 2)).toBe(true);
    expect(await x.db.timeSlots.count()).toBe(3);
    expect(await x.db.timeSlots.get(byTask(base, 'b').slotId)).toMatchObject({ startMin: 615, sourcePlanRevision: 2 });
    expect(await x.commits.getPlan({ meta: meta(), userId: base.userId, planId: base.planId })).toEqual(receipt.event.plan);
    expect((await x.commits.listConfirmedPlans(base.userId, date))[0]).toEqual(receipt.event.plan);
    // 新服务实例从同一持久化记录读取新版本。
    const reopened = new ReplanService(new IndexedDbPlanningRepository(x.db), x.clock, x.newId);
    expect((await reopened.propose(replan(receipt.event.plan))).basePlanRevision).toBe(2);
  });

  it('无法找到更优移动需要时保留全部原时间，不静默移动', async () => {
    const x = h(), base = (await x.confirmInitial()).event.plan;
    x.now(at(430));
    const p = await x.replans.propose(replan(base));
    expect(p.alternatives[0].slots.map((s) => [s.taskId, s.startAt])).toEqual(base.slots.map((s) => [s.taskId, s.startAt]));
  });

  it('已完成、已开始、已有固定日程不可移动，保留 actual 字段', async () => {
    const x = h(), base = (await x.confirmInitial()).event.plan;
    const a = byTask(base, 'a'), b = byTask(base, 'b');
    await x.db.timeSlots.update(a.slotId, { done: true, actualStartMin: 540, actualEndMin: 565, updatedAt: at(565) });
    await x.db.timeSlots.update(b.slotId, { actualStartMin: 600, updatedAt: at(600) });
    const fixed = otherRow('outside'); await x.db.timeSlots.add(fixed);
    const beforeA = await x.db.timeSlots.get(a.slotId);
    x.now(at(610));
    await expect(x.replans.propose(replan(base), { delay: { taskId: 'b', notBefore: at(630) } })).rejects.toThrow('不能延后');
    const p = await x.replans.propose(replan(base));
    expect(p.alternatives.length).toBeGreaterThan(0);
    const r = await x.replans.commit(commit(p));
    expect(byTask(r.event.plan, 'a')).toEqual(a);
    expect(byTask(r.event.plan, 'b')).toEqual(b);
    expect(await x.db.timeSlots.get(a.slotId)).toEqual(beforeA);
    expect(await x.db.timeSlots.get(b.slotId)).toMatchObject({ startMin: 600, actualStartMin: 600, actualEndMin: null });
    expect(await x.db.timeSlots.get(fixed.id)).toEqual(fixed);
    expect(r.reminderPayloads.map((item) => item.taskId)).toEqual(['c']);
  });

  it('A 任务变更按候选版本更新时长和标题，旧事件被拒绝', async () => {
    const x = h(), input = request(), base = (await x.confirmInitial(input)).event.plan;
    x.now(at(430));
    const previous = input.tasks[1].candidate;
    const candidate = { ...previous, revision: previous.revision + 1, title: '更新后的任务', expectedDurationMin: 45,
      evidence: [] };
    const event: TaskCandidateUpdatedEvent = { meta: eventMeta('A'), userId: base.userId, candidate, previousRevision: previous.revision };
    const trigger = { type: 'task_updated' as const, event };
    const p = await x.replans.propose(replan(base, trigger));
    expect(p.alternatives.length).toBeGreaterThan(0);
    const result = await x.replans.commit(commit(p));
    const slot = byTask(result.event.plan, 'b');
    expect(slot.content).toBe('更新后的任务');
    expect(slot.endAt - slot.startAt).toBe(45 * 60_000);
    expect(result.event.changedTaskIds).toContain('b');
    expect(currentRequest((await x.repo.get(base.userId, base.planId))!).tasks[1].candidateRevision).toBe(candidate.revision);
    await expect(x.replans.propose(replan(result.event.plan, trigger))).rejects.toThrow('已处理');
    await expect(x.replans.propose(replan(result.event.plan, { ...trigger, event: { ...event, meta: eventMeta('A', at(429)) } }))).rejects.toThrow('版本');
  });

  it('C 网络丢失阻断必要资源任务，不能提交部分排程', async () => {
    const x = h(), input = request();
    input.tasks[1].candidate.conditions.needsNetwork = true;
    const base = (await x.confirmInitial(input)).event.plan;
    x.now(at(430));
    const p = await x.replans.propose(replan(base, { type: 'context_changed', event: {
      meta: eventMeta('C'), userId: base.userId, changedFields: ['network'], significance: 'replan_required',
      current: { ...input.contextSnapshot, snapshotId: 'no-network', capturedAt: at(430), networkAvailable: false },
    } }));
    expect(p.alternatives).toEqual([]);
    expect(p.alternativeShortfallReason).toMatch(/网络/);
    expect(p.affectedTaskIds).toContain('b');
    await expect(x.replans.commit(commit(p))).rejects.toThrow('不存在可确认');
    expect(await x.db.timeSlots.count()).toBe(3);
  });

  it('D 快照增加休息边界、高疲劳恢复间隔，实际重新排程', async () => {
    const x = h(), input = request([task('a', 540, 630), task('b', 570, 690), task('c', 660, 710)]);
    const base = (await x.confirmInitial(input)).event.plan;
    x.now(at(430));
    const personalContext = { ...input.personalContext, revision: input.personalContext.revision + 1,
      protectedRestWindows: [{ startMin: 540, endMin: 555 }],
      currentHealth: { level: 'low' as const, fatigueRisk: 'high' as const, confidence: 1,
        sampledAt: at(430), expiresAt: at(1400), explanation: [] } };
    const p = await x.replans.propose(replan(base), { personalContext });
    expect(p.alternatives.length).toBeGreaterThan(0);
    const slots = p.alternatives[0].slots;
    expect(slots[0].startAt).toBeGreaterThanOrEqual(at(555));
    expect(slots.slice(1).every((slot, i) => slot.startAt - slots[i].endAt >= 15 * 60_000)).toBe(true);
    const r = await x.replans.commit(commit(p));
    expect(r.event.currentRevision).toBe(2);
  });

  it('支持 A 已确认新增和取消的内部适配输入，取消软删除、新增唯一槽位', async () => {
    const x = h(), base = (await x.confirmInitial()).event.plan;
    x.now(at(430));
    const p = await x.replans.propose(replan(base), { cancelledTaskIds: ['b'], addedTasks: [task('d', 610, 650)] });
    const r = await x.replans.commit(commit(p));
    expect(r.event.plan.slots.map((slot) => slot.taskId)).toEqual(['a', 'd', 'c']);
    expect(r.event.changedTaskIds).toEqual(['b', 'd']);
    expect((await x.db.timeSlots.get(byTask(base, 'b').slotId))?.deletedAt).toBe(at(430));
    expect(await x.db.timeSlots.get(byTask(r.event.plan, 'd').slotId)).toMatchObject({ taskId: 'd', sourcePlanRevision: 2 });
    expect(await x.db.timeSlots.count()).toBe(4);
  });

  it('取消前置依赖不会偷偷安排后继，跨计划重复候选不能确认', async () => {
    const x = h(), input = request();
    input.tasks[1].candidate.dependencies = [{ targetId: input.tasks[0].candidateId, relation: 'finish_before_start' }];
    const base = (await x.confirmInitial(input)).event.plan;
    x.now(at(430));
    const blocked = await x.replans.propose(replan(base), { cancelledTaskIds: ['a'] });
    expect(blocked.alternatives).toEqual([]);
    const another = request([task('d', 900, 960)]);
    await x.confirmInitial(another);
    const p = await x.replans.propose(replan(base), { addedTasks: [{ ...another.tasks[0], taskId: 'different-task' }] });
    expect(p.alternatives.length).toBeGreaterThan(0);
    await expect(x.replans.commit(commit(p))).rejects.toThrow('其他正式计划');
  });

  it('同一重排确认并发重放返回完全相同的持久化回执；新键不能重复确认', async () => {
    const x = h(), base = (await x.confirmInitial()).event.plan;
    x.now(at(430));
    const p = await x.replans.propose(replan(base), { delay: { taskId: 'b', notBefore: at(615) } });
    const cmd = commit(p);
    const [a, b] = await Promise.all([x.replans.commit(cmd), x.replans.commit(cmd)]);
    expect(a).toEqual(b);
    expect(a.event.currentRevision).toBe(2);
    const record = (await x.repo.get(base.userId, base.planId))!;
    expect(record.replanHistory).toHaveLength(1);
    await expect(x.replans.commit({ ...cmd, meta: { ...cmd.meta, idempotencyKey: 'different' } })).rejects.toThrow('版本');
    await expect(x.replans.commit({ ...cmd, alternativeId: 'forged' })).rejects.toThrow('幂等键');
  });

  it('更新的预演废弃旧预演，时间轴发生变化后拒绝确认', async () => {
    const x = h(), base = (await x.confirmInitial()).event.plan;
    x.now(at(430));
    const a = await x.replans.propose(replan(base));
    const b = await x.replans.propose(replan(base), { delay: { taskId: 'b', notBefore: at(615) } });
    await expect(x.replans.commit(commit(a))).rejects.toThrow('版本');
    await x.db.timeSlots.add(otherRow());
    await expect(x.replans.commit(commit(b))).rejects.toThrow('时间轴已变化');
    expect(currentPlan((await x.repo.get(base.userId, base.planId))!).revision).toBe(1);
  });

  it('确认时再次检查事件版本、上下文有效期和任务已开始', async () => {
    const x = h(), base = (await x.confirmInitial()).event.plan;
    x.now(at(430));
    await expect(x.replans.propose({ ...replan(base), expectedPlanRevision: 9 })).rejects.toThrow('版本');
    const p = await x.replans.propose(replan(base));
    x.now(at(545));
    await expect(x.replans.commit(commit(p))).rejects.toThrow('执行时间');
    x.now(at(1400));
    await expect(x.replans.commit(commit(p))).rejects.toThrow('有效的环境');
  });

  it('单次事务失败回滚槽位更新和版本；原初次确认回执仍保留', async () => {
    const x = h(), initial = await x.confirmInitial(), base = initial.event.plan;
    x.now(at(430));
    const p = await x.replans.propose(replan(base), { delay: { taskId: 'b', notBefore: at(615) } });
    const before = await x.db.timeSlots.toArray();
    vi.spyOn(x.db.planningRecords, 'put').mockRejectedValueOnce(new Error('injected storage error'));
    await expect(x.replans.commit(commit(p))).rejects.toThrow('事务已回滚');
    expect(await x.db.timeSlots.toArray()).toEqual(before);
    expect(currentPlan((await x.repo.get(base.userId, base.planId))!).revision).toBe(1);
    const r = await x.replans.commit(commit(p));
    const record = (await x.repo.get(base.userId, base.planId))!;
    expect(record.confirmation?.receipt).toEqual(initial);
    expect(r.event.currentRevision).toBe(2);
  });

  it('C 延后动作仅允许未执行任务，旧 revision 和用户不匹配被拒绝', async () => {
    const x = h(), base = (await x.confirmInitial()).event.plan;
    x.now(at(605));
    const event = { meta: eventMeta('C', at(605)), userId: base.userId, planId: base.planId,
      taskId: 'b', slotId: byTask(base, 'b').slotId, planRevision: 1, action: 'snooze_15m' as const, source: 'app' as const,
      details: { snoozeUntil: at(620) } };
    const p = await x.replans.propose(replan(base, { type: 'execution_action', event }));
    expect(p.alternatives[0].slots.find((slot) => slot.taskId === 'b')!.startAt).toBeGreaterThanOrEqual(at(620));
    const r = await x.replans.commit(commit(p));
    await expect(x.replans.propose(replan(r.event.plan, { type: 'execution_action', event }))).rejects.toThrow();
    await expect(x.replans.propose({ ...replan(r.event.plan), userId: 'outsider' })).rejects.toThrow('找不到当前用户');
  });

  it('保留已确认的延后下界，后续重排不将该任务提前到原来时间', async () => {
    const x = h(), base = (await x.confirmInitial()).event.plan;
    x.now(at(430));
    const first = await x.replans.propose(replan(base), { delay: { taskId: 'b', notBefore: at(615) } });
    const r = await x.replans.commit(commit(first));
    const next = await x.replans.propose(replan(r.event.plan));
    expect(next.alternatives.every((item) => byTask(item, 'b').startAt >= at(615))).toBe(true);
  });

  it('全部未执行任务取消时允许空正式计划，所有历史时间段软删除', async () => {
    const x = h(), base = (await x.confirmInitial()).event.plan;
    x.now(at(430));
    const p = await x.replans.propose(replan(base), { cancelledTaskIds: ['a', 'b', 'c'] });
    expect(p.alternatives[0].slots).toEqual([]);
    const result = await x.replans.commit(commit(p));
    expect(result.event.plan.slots).toEqual([]);
    expect(result.reminderPayloads).toEqual([]);
    expect((await x.db.timeSlots.toArray()).every((slot) => slot.deletedAt === at(430))).toBe(true);
  });

  it('确认前原任务被完成时禁止旧预演覆盖执行历史', async () => {
    const x = h(), base = (await x.confirmInitial()).event.plan;
    x.now(at(430));
    const p = await x.replans.propose(replan(base), { delay: { taskId: 'b', notBefore: at(615) } });
    await x.db.timeSlots.update(byTask(base, 'b').slotId, { done: true, actualStartMin: 420, actualEndMin: 429, updatedAt: at(429) });
    await expect(x.replans.commit(commit(p))).rejects.toThrow('时间轴已变化');
    expect(await x.db.timeSlots.get(byTask(base, 'b').slotId)).toMatchObject({ done: true, actualEndMin: 429 });
  });

  it('已确认出行遇到地点变化时拒绝沿用旧路线，接受明确的新出行快照', async () => {
    const x = h(), input = request();
    input.confirmedTravel = [{ id: 'route1', userId: input.userId, requestId: 'travel', taskId: 'b',
      revision: 1, mode: 'walk', departAt: at(580), arriveAt: at(590), durationMin: 10,
      weatherRisk: 'low', reliability: 1, reasons: [], status: 'confirmed' }];
    const base = (await x.confirmInitial(input)).event.plan;
    x.now(at(430));
    const trigger = { type: 'context_changed' as const, event: { meta: eventMeta('C'), userId: base.userId,
      changedFields: ['location' as const], significance: 'replan_required' as const,
      current: { ...input.contextSnapshot, snapshotId: 'new-location', capturedAt: at(430) } } };
    await expect(x.replans.propose(replan(base, trigger))).rejects.toThrow('最新出行方案');
    await expect(x.replans.propose(replan(base, trigger), { confirmedTravel: [] })).rejects.toThrow('最新出行方案');
    const p = await x.replans.propose(replan(base, trigger), { confirmedTravel: [{ ...input.confirmedTravel[0],
      id: 'route2', revision: 2, departAt: at(590), arriveAt: at(610), durationMin: 20 }] });
    expect(p.alternatives.length).toBeGreaterThan(0);
    expect(byTask(p.alternatives[0], 'b').startAt).toBeGreaterThanOrEqual(at(610));
    expect(byTask(p.alternatives[0], 'b').travelProposalId).toBe('route2');
  });

  it('过期但未完成的前置任务不会被当成完成事实', async () => {
    const x = h(), input = request();
    input.tasks[1].candidate.dependencies = [{ targetId: input.tasks[0].candidateId, relation: 'finish_before_start' }];
    const base = (await x.confirmInitial(input)).event.plan;
    x.now(at(580));
    const p = await x.replans.propose(replan(base));
    expect(p.alternatives).toEqual([]);
    expect(p.alternativeShortfallReason).toContain('未完成');
    await x.db.timeSlots.update(byTask(base, 'a').slotId, { done: true, actualEndMin: 570, updatedAt: at(580) });
    const newPreview = await x.replans.propose(replan(base));
    expect(newPreview.alternatives.length).toBeGreaterThan(0);
  });

  it('公共 PlanningPort 返回 ContractResult，提醒失败不撤销正式计划', async () => {
    const x = h(), initial = await x.confirmInitial(), base = initial.event.plan;
    x.now(at(430));
    const req = replan(base);
    const p = await x.port.replan(req);
    expect(p.ok).toBe(true);
    if (!p.ok) throw Error('preview failed');
    const result = await x.port.commitReplan(commit(p.data));
    expect(result.ok).toBe(true);
    const receipt = await x.replans.commit(commit(p.data));
    const executor = new MemoryReminderExecutor();
    vi.spyOn(executor, 'execute').mockRejectedValueOnce(new Error('native registration failure'));
    const warnings = await deliverReplanReminders(receipt, executor, meta());
    expect(warnings).toContain('旧提醒取消失败');
    expect(currentPlan((await x.repo.get(base.userId, base.planId))!).revision).toBe(2);
    const stale = await x.port.replan(req);
    expect(stale.ok === false && stale.error.code).toBe('STALE_REVISION');
  });
});
