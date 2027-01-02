import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CommitPlanCommand, PlanProposal, PlanningRequest, PlanningTaskInput } from '@/domain/contracts';
import { confirmedTaskCandidateFixture, contextSnapshotFixture, personalContextFixture } from '@/domain/contracts/__fixtures__';
import type { TimeSlot } from '@/domain/types';
import { AppDatabase } from '@/repositories/db/DexieDatabase';
import { IndexedDbPlanningRepository } from '@/repositories/IndexedDbPlanningRepository';
import { MvpPlanningEngine } from '../MvpPlanningEngine';
import { PlanningService } from '../PlanningService';
import { PlanCommitService } from '../PlanCommitService';
import { reviewDraft } from '../DraftReview';
import { localMinuteToUnix } from '../timeConversion';

const date = '2027-01-15';
const timeZone = 'Asia/Shanghai';
const at = (minute: number) => localMinuteToUnix(date, minute, timeZone);
const databases: AppDatabase[] = [];
let count = 0;
afterEach(async () => {
  await Promise.all(databases.splice(0).map(async (db) => { db.close(); await db.delete(); }));
});

function task(id: string, duration = 30, earliest = 540, latest = 690): PlanningTaskInput {
  const candidate = {
    ...structuredClone(confirmedTaskCandidateFixture), id: `candidate-${id}`, title: id, expectedDurationMin: duration,
    timeWindow: { earliestStart: at(earliest), latestEnd: at(latest) }, conditions: {}, resources: [], dependencies: [],
  };
  return { taskId: id, candidateId: candidate.id, candidateRevision: candidate.revision, candidate,
    evidenceSummary: [{ excerpt: '不应写入B草稿的原始摘要', confidence: 1 }] };
}
function makeRequest(tasks: PlanningTaskInput[]): PlanningRequest {
  return {
    meta: { contractVersion: '1.1.0', requestId: 'req', correlationId: 'flow', producedAt: at(420), producer: 'B' },
    userId: 'user-demo', date, timeZone, tasks, existingSlots: [], confirmedTravel: [],
    contextSnapshot: { ...structuredClone(contextSnapshotFixture), capturedAt: at(420), expiresAt: at(1439) },
    personalContext: { ...structuredClone(personalContextFixture), validUntil: at(1439),
      currentHealth: undefined, preferredFocusWindows: [{ startMin: 540, endMin: 690 }],
      protectedRestWindows: [{ startMin: 720, endMin: 780 }] },
  };
}
function harness() {
  const db = new AppDatabase(`b-plan-commit-${count++}`);
  databases.push(db);
  const repo = new IndexedDbPlanningRepository(db);
  let now = at(420);
  let nextId = 0;
  const newId = (prefix: string) => `${prefix}-${++nextId}`;
  const clock = { now: () => now };
  const planning = new PlanningService(new MvpPlanningEngine({ newId, now: clock.now }), repo);
  const service = new PlanCommitService(repo, clock, newId);
  return { db, repo, service, planning, clock, setNow: (value: number) => { now = value; } };
}
function command(proposal: PlanProposal, alternativeId = proposal.recommendedAlternativeId): CommitPlanCommand {
  return {
    meta: { contractVersion: '1.1.0', requestId: 'commit-request', correlationId: 'flow', producer: 'B',
      producedAt: at(420), idempotencyKey: `confirm-${proposal.planId}` },
    planId: proposal.planId, proposalId: proposal.proposalId, userId: proposal.userId,
    expectedPlanRevision: proposal.revision, alternativeId,
  };
}
function existing(id: string, startMin: number, endMin: number, override: Partial<TimeSlot> = {}): TimeSlot {
  return { id, date, startMin, endMin, actualStartMin: null, actualEndMin: null, content: '已有课程',
    sectionId: 'study', done: false, order: 1000, createdAt: at(400), updatedAt: at(400), deletedAt: null, ...override };
}

describe('B 草稿确认与持久化', () => {
  it('草稿不占用时间轴，保存不可变的任务快照，省略 A 原始证据', async () => {
    const h = harness();
    const request = makeRequest([task('a')]);
    const proposal = await h.planning.propose(request);
    request.tasks[0].candidate.title = '被修改';
    proposal.slots[0].content = '客户端修改';
    const record = await h.repo.get(proposal.userId, proposal.planId);
    expect(record?.status).toBe('draft');
    expect(record?.request.tasks[0].candidate.title).toBe('a');
    expect(record?.request.tasks[0]).not.toHaveProperty('evidenceSummary');
    expect(record?.request.tasks[0].candidate).not.toHaveProperty('evidence');
    expect(record?.proposal.slots[0].content).toBe('a');
    expect(await h.db.timeSlots.count()).toBe(0);
  });
  it('指定备选使用持久化权威时间、任务身份及重新计算后的分数', async () => {
    const h = harness();
    const proposal = await h.planning.propose(makeRequest([task('a')]));
    const selected = proposal.alternatives[1];
    expect(selected).toBeDefined();
    const edited = structuredClone(proposal);
    edited.score = 999;
    edited.alternatives[1].slots[0].startAt = at(0);
    edited.alternatives[1].slots[0].content = '客户端伪造';
    const result = await h.service.commit(edited, command(proposal, selected.id));
    expect(result.event.plan.status).toBe('confirmed');
    expect(result.event.plan.recommendedAlternativeId).toBe(selected.id);
    expect(result.event.plan.slots[0]).toMatchObject({ startAt: selected.slots[0].startAt, content: 'a' });
    expect(result.event.plan.score).toBeLessThanOrEqual(100);
    expect(result.event.plan.score).toBe(result.event.plan.alternatives.find((a) => a.id === selected.id)?.score);
    expect(result.timeSlots[0]).toMatchObject({ planId: proposal.planId, taskId: 'a', sourcePlanRevision: 1, userId: proposal.userId });
    expect(result.reminderPayloads[0]).toMatchObject({ planId: proposal.planId, planRevision: 1, slotId: result.timeSlots[0].id });
    expect(await h.db.timeSlots.count()).toBe(1);
    expect(await h.service.getPlan({ meta: command(proposal).meta, planId: proposal.planId, userId: proposal.userId }))
      .toEqual(result.event.plan);
  });
  it('手动编辑立即重算评分，清空备选标识并提交真实选中的时间', async () => {
    const h = harness();
    const request = makeRequest([task('a', 30, 540, 850)]);
    request.tasks[0].candidate.timeWindow.preferredStart = at(540);
    const proposal = await h.planning.propose(request);
    const edited = reviewDraft(request, proposal, [{ ...proposal.slots[0], startAt: at(800), endAt: at(830) }]);
    expect(edited.recommendedAlternativeId).toBeUndefined();
    expect(edited.score).toBeLessThan(proposal.score);
    const result = await h.service.commit(edited, command(edited));
    expect(result.event.plan.slots[0].startAt).toBe(at(800));
    expect(result.timeSlots[0].startMin).toBe(800);
    expect(result.event.plan.score).toBe(edited.score);
  });
  it('移动不能改变任务时长、ID 或删掉任务；越过休息/截止边界也不允许', async () => {
    const h = harness();
    const request = makeRequest([task('a', 30, 540, 850)]);
    const proposal = await h.planning.propose(request);
    const slot = proposal.slots[0];
    expect(() => reviewDraft(request, proposal, [])).toThrow('不能删除');
    expect(() => reviewDraft(request, proposal, [{ ...slot, taskId: 'other' }])).toThrow('不属于');
    expect(() => reviewDraft(request, proposal, [{ ...slot, endAt: slot.endAt + 60_000 }])).toThrow('时长');
    expect(() => reviewDraft(request, proposal, [{ ...slot, startAt: at(730), endAt: at(760) }])).toThrow('冲突');
    expect(() => reviewDraft(request, proposal, [{ ...slot, startAt: at(840), endAt: at(870) }])).toThrow('允许时段');
    const bad = { ...proposal, recommendedAlternativeId: undefined, slots: [{ ...slot, startAt: at(730), endAt: at(760) }] };
    await expect(h.service.commit(bad, command(bad))).rejects.toThrow('冲突');
    expect(await h.db.timeSlots.count()).toBe(0);
  });
  it('手动移位重新检查前置依赖与恢复间隔，而非仅检查时间重叠', async () => {
    const h = harness();
    const a = task('a', 30, 540, 690);
    const b = task('b', 30, 540, 690);
    b.candidate.dependencies = [{ targetId: a.candidateId, relation: 'finish_before_start', minimumGapMin: 10 }];
    const request = makeRequest([a,b]);
    request.personalContext.currentHealth = { level: 'low', fatigueRisk: 'high', confidence: 1,
      sampledAt: at(400), expiresAt: at(1439), explanation: [] };
    const proposal = await h.planning.propose(request);
    const slots = proposal.slots.map((slot) => slot.taskId === 'a'
      ? { ...slot, startAt: at(540), endAt: at(570) } : { ...slot, startAt: at(580), endAt: at(610) });
    expect(() => reviewDraft(request, proposal, slots)).toThrow('恢复间隔冲突');
    const reverse = slots.map((slot) => slot.taskId === 'a'
      ? { ...slot, startAt: at(600), endAt: at(630) } : { ...slot, startAt: at(540), endAt: at(570) });
    expect(() => reviewDraft(request, proposal, reverse)).toThrow('依赖');
  });
  it('同一幂等键和相同选择并发确认只保存一个事件和同一提醒回执', async () => {
    const h = harness();
    const proposal = await h.planning.propose(makeRequest([task('a')]));
    const cmd = command(proposal);
    const [one, two] = await Promise.all([h.service.commit(proposal, cmd), h.service.commit(proposal, cmd)]);
    expect(two).toEqual(one);
    expect(await h.db.timeSlots.count()).toBe(1);
    expect(await h.db.planningRecords.count()).toBe(1);
    // 过期之后重放也返回原结果，不重新生成提醒 ID 或覆盖已经保存的时间段。
    h.setNow(at(1440));
    const replay = await h.service.commit(proposal, { ...cmd, meta: { ...cmd.meta, requestId: 'retry' } });
    expect(replay).toEqual(one);
  });
  it('关闭并重新打开数据库，仍可取得正式计划和原幂等回执', async () => {
    const h = harness();
    const proposal = await h.planning.propose(makeRequest([task('a')]));
    const cmd = command(proposal);
    const saved = await h.service.commit(proposal, cmd);
    h.db.close();
    const reopened = new AppDatabase(h.db.name);
    try {
      const repo = new IndexedDbPlanningRepository(reopened);
      const service = new PlanCommitService(repo, h.clock, () => { throw new Error('重放不应分配ID'); });
      expect(await service.getPlan({ meta: cmd.meta, planId: proposal.planId, userId: proposal.userId })).toEqual(saved.event.plan);
      expect(await service.commitStored(cmd)).toEqual(saved);
      expect(await service.listConfirmedPlans(proposal.userId, proposal.date)).toEqual([saved.event.plan]);
      expect(await service.listConfirmedPlans('other', proposal.date)).toEqual([]);
      expect((await repo.get(proposal.userId, proposal.planId))?.request.tasks[0].candidateRevision).toBe(1);
    } finally { reopened.close(); }
  });
  it('同键不同选择或换键重复确认被拒绝，不修改已经保存的结果', async () => {
    const h = harness();
    const proposal = await h.planning.propose(makeRequest([task('a')]));
    const cmd = command(proposal);
    await h.service.commit(proposal, cmd);
    await expect(h.service.commit(proposal, { ...cmd, alternativeId: proposal.alternatives[1].id })).rejects.toThrow('冲突');
    await expect(h.service.commit(proposal, { ...cmd, meta: { ...cmd.meta, idempotencyKey: 'new-key' } })).rejects.toThrow('冲突');
    expect(await h.db.timeSlots.count()).toBe(1);
  });
  it('两个并发草稿占用同一时间，只有一个计划能够提交', async () => {
    const h = harness();
    const [a,b] = await Promise.all([
      h.planning.propose(makeRequest([task('a', 30, 540, 570)])),
      h.planning.propose(makeRequest([task('b', 30, 540, 570)])),
    ]);
    const results = await Promise.allSettled([h.service.commit(a, command(a)), h.service.commit(b, command(b))]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect(await h.db.timeSlots.count()).toBe(1);
    expect((await h.db.planningRecords.toArray()).filter((r) => r.status === 'confirmed')).toHaveLength(1);
  });
  it('候选重复生成不同计划或跨计划复用幂等键，均不能新增时间段', async () => {
    const h = harness();
    const a = await h.planning.propose(makeRequest([task('a', 30, 540, 570)]));
    const b = await h.planning.propose(makeRequest([task('a', 30, 600, 630)]));
    const c = await h.planning.propose(makeRequest([task('c', 30, 600, 630)]));
    await h.service.commit(a, command(a));
    await expect(h.service.commit(b, command(b))).rejects.toThrow('已经存在');
    await expect(h.service.commit(c, { ...command(c), meta: command(a).meta })).rejects.toThrow('幂等键');
    expect(await h.db.timeSlots.count()).toBe(1);
  });
  it('跨用户、草稿版本/方案ID错误及未知备选均拒绝', async () => {
    const h = harness();
    const proposal = await h.planning.propose(makeRequest([task('a')]));
    const cmd = command(proposal);
    await expect(h.service.commit(proposal, { ...cmd, userId: 'other' })).rejects.toThrow('找不到');
    await expect(h.service.getPlan({ meta: cmd.meta, planId: proposal.planId, userId: 'other' })).rejects.toThrow('找不到');
    await expect(h.service.commit(proposal, { ...cmd, expectedPlanRevision: 2 })).rejects.toThrow('版本');
    await expect(h.service.commit(proposal, { ...cmd, proposalId: 'fake' })).rejects.toThrow('方案');
    await expect(h.service.commit(proposal, { ...cmd, alternativeId: 'fake' })).rejects.toThrow('备选');
    expect(await h.db.timeSlots.count()).toBe(0);
  });
  it('已过期上下文、已过去的时间及生成后新增的日程会阻断正式提交', async () => {
    const h = harness();
    const request = makeRequest([task('a', 30, 540, 570)]);
    request.contextSnapshot.expiresAt = at(480);
    const a = await h.planning.propose(request);
    h.setNow(at(480));
    await expect(h.service.commit(a, command(a))).rejects.toThrow('已过期');
    h.setNow(at(541));
    const b = await h.planning.propose(makeRequest([task('b', 30, 540, 570)]));
    await expect(h.service.commit(b, command(b))).rejects.toThrow('已过去');
    h.setNow(at(420));
    const c = await h.planning.propose(makeRequest([task('c', 30, 540, 570)]));
    await h.db.timeSlots.add(existing('fixed', 540, 570));
    await expect(h.service.commit(c, command(c))).rejects.toThrow('冲突');
    expect(await h.db.timeSlots.count()).toBe(1);
    expect((await h.repo.get(c.userId, c.planId))?.status).toBe('draft');
  });
  it('阻断草稿不能靠篡改客户端 violations 变成正式计划', async () => {
    const h = harness();
    const a = task('a');
    a.candidate.conditions.needsNetwork = true;
    const request = makeRequest([a]);
    request.contextSnapshot.networkAvailable = false;
    const proposal = await h.planning.propose(request);
    await expect(h.service.commit({ ...proposal, violations: [] }, command(proposal))).rejects.toThrow('阻断性');
    expect(await h.db.timeSlots.count()).toBe(0);
  });
  it('时间段 ID 与不同日期的记录冲突时整批事务回滚，原记录不覆盖', async () => {
    const h = harness();
    const proposal = await h.planning.propose(makeRequest([task('a'), task('b')]));
    const id = proposal.slots[1].slotId;
    await h.db.timeSlots.add(existing(id, 500, 530, { date: '2027-01-14' }));
    await expect(h.service.commit(proposal, command(proposal))).rejects.toThrow('回滚');
    expect(await h.db.timeSlots.count()).toBe(1);
    expect((await h.db.timeSlots.get(id))?.date).toBe('2027-01-14');
    expect((await h.repo.get(proposal.userId, proposal.planId))?.status).toBe('draft');
  });
  it('时间轴成功写入后若计划记录写入失败，仍然全部回滚，可安全重试', async () => {
    const h = harness();
    const proposal = await h.planning.propose(makeRequest([task('a'), task('b')]));
    const spy = vi.spyOn(h.db.planningRecords, 'put').mockRejectedValueOnce(new Error('模拟写入失败'));
    try {
      await expect(h.service.commit(proposal, command(proposal))).rejects.toThrow('回滚');
      expect(await h.db.timeSlots.count()).toBe(0);
      expect((await h.repo.get(proposal.userId, proposal.planId))?.status).toBe('draft');
    } finally { spy.mockRestore(); }
    const result = await h.service.commit(proposal, command(proposal));
    expect(result.timeSlots).toHaveLength(2);
    expect(await h.db.timeSlots.count()).toBe(2);
  });
});
