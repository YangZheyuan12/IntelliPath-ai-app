/**
 * 成员 B 独立联调验收（无 UI / 无 A 收件箱 / 无真实 C、D 数据）。
 * 在仓库根目录运行：
 * npx vitest run src/services/planning/__tests__/BPlanningAcceptance.test.ts --reporter=verbose
 *
 * 使用真实 B 算法、端口、Dexie 仓储，底层 IndexedDB 为独立的内存模拟。
 * 固定测试时钟保证晚上、跨天、历史数据库等因素不会影响复现。
 */
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  CommitPlanCommand, CommitReplanCommand, ConfirmedTaskCandidate,
  ContextSnapshot, ContractMeta, ContractResult, EventMeta, PersonalContext,
  PlannedTaskSlot, PlanProposal, PlanningPort, PlanningRequest, PlanningTaskInput,
  ReplanProposal, ReplanRequest,
} from '@/domain/contracts';
import type { TimeSlot } from '@/domain/types';
import { currentReminders, currentRequest } from '@/domain/planningPersistence';
import { AppDatabase } from '@/repositories/db/DexieDatabase';
import { IndexedDbPlanningRepository } from '@/repositories/IndexedDbPlanningRepository';
import { MvpPlanningEngine } from '../MvpPlanningEngine';
import { PlanningService } from '../PlanningService';
import { PlanCommitService } from '../PlanCommitService';
import { PlanningPortAdapter } from '../PlanningPortAdapter';
import { ReplanService } from '../ReplanService';
import { localMinuteToUnix, unixToLocalMinute } from '../timeConversion';

const DATE = '2027-01-15';
const ZONE = 'Asia/Shanghai';
const USER = 'b-acceptance-user';
const MINUTE = 60_000;
const at = (minute: number) => localMinuteToUnix(DATE, minute, ZONE);
const minuteAt = (time: number) => unixToLocalMinute(time, DATE, ZONE);
const displayTime = (time: number) => {
  const minute = minuteAt(time);
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
};

function ok<T>(result: ContractResult<T>): T {
  if (!result.ok) throw new Error(`[B 接口失败] ${result.error.code}: ${result.error.message}`);
  return result.data;
}

function slotOf(plan: { slots: PlannedTaskSlot[] }, taskId: string): PlannedTaskSlot {
  const slot = plan.slots.find((item) => item.taskId === taskId);
  if (!slot) throw new Error(`计划缺少任务 ${taskId}`);
  return slot;
}

function logPlan(label: string, plan: Pick<PlanProposal, 'slots' | 'score'>) {
  console.log(`\n${label} | 综合评分 ${plan.score}/100 | ${plan.slots.length} 个任务`);
  for (const slot of plan.slots) {
    console.log(`  ${displayTime(slot.startAt)}–${displayTime(slot.endAt)}  ${slot.content}  (任务评分 ${slot.score.toFixed(1)})`);
  }
}

function logChange(label: string, before: PlanProposal, after: PlanProposal, ids: string[]) {
  console.log(`\n${label} | 正式计划版本 v${before.revision} → v${after.revision} | 变动任务：${ids.join(', ') || '无'}`);
  for (const next of after.slots) {
    const prev = slotOf(before, next.taskId);
    console.log(`  ${next.content}: ${displayTime(prev.startAt)}–${displayTime(prev.endAt)} → ${displayTime(next.startAt)}–${displayTime(next.endAt)}`);
  }
}

let dbSequence = 0;
const databases: AppDatabase[] = [];
afterEach(async () => {
  for (const db of databases.splice(0)) {
    db.close();
    await db.delete();
  }
});

function harness() {
  const db = new AppDatabase(`b-independent-acceptance-${++dbSequence}`);
  databases.push(db);
  let now = at(420), sequence = 0;
  const clock = { now: () => now };
  const id = (prefix: string) => `${prefix}-${++sequence}`;
  const meta = (): ContractMeta => ({
    contractVersion: '1.1.0', requestId: id('request'),
    correlationId: 'acceptance-flow', producedAt: now, producer: 'B',
  });
  const eventMeta = (producer: 'A' | 'C', type: string, aggregateId: string, revision: number): EventMeta => ({
    eventId: id('event'), eventType: type, contractVersion: '1.1.0',
    correlationId: 'acceptance-flow', producer, producedAt: now, occurredAt: now,
    aggregateId, aggregateRevision: revision,
  });
  const assemble = () => {
    const repo = new IndexedDbPlanningRepository(db);
    const replans = new ReplanService(repo, clock, id);
    const planning = new PlanningService(new MvpPlanningEngine({ newId: id, now: clock.now }), repo, replans);
    const commits = new PlanCommitService(repo, clock, id);
    const port: PlanningPort = new PlanningPortAdapter(planning, commits, replans);
    return { repo, replans, port };
  };
  const commitCommand = (draft: PlanProposal): CommitPlanCommand => ({
    meta: { ...meta(), idempotencyKey: `commit-${draft.planId}` },
    userId: USER, planId: draft.planId, proposalId: draft.proposalId,
    expectedPlanRevision: draft.revision, alternativeId: draft.recommendedAlternativeId,
  });
  const replanCommand = (base: PlanProposal, preview: ReplanProposal): CommitReplanCommand => ({
    meta: { ...meta(), idempotencyKey: `replan-${preview.proposalId}` },
    userId: USER, planId: base.planId, basePlanRevision: base.revision,
    proposalId: preview.proposalId, alternativeId: preview.recommendedAlternativeId ?? 'no-valid-alternative',
  });
  const changeRequest = (base: PlanProposal, trigger: ReplanRequest['trigger']): ReplanRequest => ({
    meta: meta(), userId: USER, currentPlanId: base.planId,
    expectedPlanRevision: base.revision, keepCompletedSlots: true, trigger,
  });
  return { db, ...assemble(), assemble, meta, eventMeta, commitCommand, replanCommand,
    changeRequest, setNow: (minute: number) => { now = at(minute); } };
}

function task(id: string, title: string, duration: number, earliest: number, deadline: number,
  attributes: Partial<ConfirmedTaskCandidate> = {}): PlanningTaskInput {
  const confirmed: ConfirmedTaskCandidate = {
    id: `candidate-${id}`, userId: USER, dedupeKey: `${USER}:${id}`,
    revision: 1, title, expectedDurationMin: duration,
    timeWindow: { earliestStart: at(earliest), latestEnd: at(deadline), preferredStart: at(earliest) },
    dependencies: [], resources: [], conditions: {},
    importance: 3, urgency: 3, energyDemand: 'medium',
    geofenceReminderRequested: false, evidence: [{
      sourceType: 'manual', excerpt: title, capturedAt: at(415), confidence: 1,
    }], extractionConfidence: 1, reviewStatus: 'confirmed', confirmedAt: at(416),
    ...attributes,
  };
  // A → B：只传确认快照和证据摘要，不把原始证据装进 candidate。
  const { evidence, ...candidate } = confirmed;
  return { taskId: id, candidateId: candidate.id, candidateRevision: candidate.revision,
    candidate, evidenceSummary: evidence.map(({ excerpt, confidence }) => ({ excerpt, confidence })) };
}

function contextAt(time: number, networkAvailable = true): ContextSnapshot {
  return { snapshotId: `context-${time}-${networkAvailable}`, userId: USER, capturedAt: time,
    expiresAt: at(1400), networkAvailable,
    permissions: { notification: 'granted', foregroundLocation: 'prompt', backgroundLocation: 'prompt' },
    availableResources: [{ type: 'computer', label: '测试电脑', available: true, confidence: 1 }] };
}

function personal(): PersonalContext {
  return { userId: USER, revision: 1, strategy: 'balanced',
    workWeight: 0.4, restWeight: 0.25, exerciseWeight: 0.2, socialWeight: 0.15,
    preferredFocusWindows: [{ startMin: 540, endMin: 720 }, { startMin: 780, endMin: 900 }],
    protectedRestWindows: [{ startMin: 720, endMin: 780 }], validUntil: at(1400) };
}

function request(meta: ContractMeta, tasks: PlanningTaskInput[]): PlanningRequest {
  return { meta, userId: USER, date: DATE, timeZone: ZONE, tasks, existingSlots: [],
    personalContext: personal(), contextSnapshot: contextAt(meta.producedAt), confirmedTravel: [] };
}

function fixedClass(): TimeSlot {
  return { id: 'fixed-class', date: DATE, startMin: 570, endMin: 600,
    actualStartMin: null, actualEndMin: null, content: '固定课程', sectionId: 'study',
    done: false, order: 1000, createdAt: at(400), updatedAt: at(400), deletedAt: null };
}

function assertNoOverlap(slots: PlannedTaskSlot[], forbidden: Array<[number, number]>) {
  const sorted = [...slots].sort((a, b) => a.startAt - b.startAt);
  expect(sorted.every((slot) => slot.endAt > slot.startAt)).toBe(true);
  for (let i = 1; i < sorted.length; i++) expect(sorted[i].startAt).toBeGreaterThanOrEqual(sorted[i - 1].endAt);
  for (const slot of sorted) {
    for (const [start, end] of forbidden) {
      expect(slot.endAt <= at(start) || slot.startAt >= at(end)).toBe(true);
    }
  }
}

describe('成员 B 独立验收 / 直接调用 PlanningPort', () => {
  it('场景一：A 批量任务 → 初始约束排程 → 确认保存 → A/C/D 连续变化重排', async () => {
    const h = harness();
    const gather = task('gather', '整理小组资料', 30, 540, 570);
    const report = task('report', '撰写实验报告', 60, 600, 720, {
      importance: 5, urgency: 5, conditions: { needsNetwork: true },
      resources: [{ type: 'computer', label: '测试电脑', required: true }],
      dependencies: [{ targetId: gather.candidateId, relation: 'finish_before_start' }],
    });
    const review = task('review', '复习高数', 30, 780, 900, { importance: 3, urgency: 2 });
    const input = request(h.meta(), [review, report, gather]);
    const fixed = fixedClass();
    await h.db.timeSlots.add(fixed);
    input.existingSlots.push({ id: fixed.id, date: DATE, startAt: at(570), endAt: at(600), movable: false });

    console.log(`\n测试日期 ${DATE} 上海时间，固定课程 09:30–10:00，午休 12:00–13:00；A/C/D 输入均为模拟数据。`);
    const draft = ok(await h.port.generatePlan(input));
    expect(draft.status).toBe('draft');
    expect(draft.slots).toHaveLength(3);
    expect(draft.violations).toEqual([]);
    expect(draft.alternatives.length).toBeGreaterThan(1);
    expect(slotOf(draft, 'gather').endAt).toBeLessThanOrEqual(slotOf(draft, 'report').startAt);
    for (const variant of draft.alternatives) assertNoOverlap(variant.slots, [[570, 600], [720, 780]]);
    expect(await h.db.timeSlots.toArray()).toEqual([fixed]);
    logPlan('[1 约束排程] 生成草稿（还没有写入正式时间轴）', draft);
    console.log(`  可选方案 ${draft.alternatives.length} 个；固定课程、午休、前置依赖均通过。`);

    const cmd = h.commitCommand(draft);
    const initialEvent = ok(await h.port.commitPlan(cmd));
    const initial = initialEvent.plan;
    expect(initial.status).toBe('confirmed');
    expect(initial.revision).toBe(1);
    expect(await h.db.timeSlots.count()).toBe(4);
    expect(ok(await h.port.commitPlan(cmd))).toEqual(initialEvent); // 重放不重复写入
    expect(await h.db.timeSlots.count()).toBe(4);
    const initialRecord = (await h.repo.get(USER, initial.planId))!;
    expect(initialRecord.confirmation!.receipt.reminderPayloads).toHaveLength(3);
    expect(currentRequest(initialRecord).tasks.every((t) => t.evidenceSummary === undefined && !('evidence' in t.candidate))).toBe(true);
    // 关闭再重新打开同一测试库，并重新装配服务，确认并非只靠 store 内存状态。
    h.db.close();
    await h.db.open();
    const reopened = h.assemble();
    expect(ok(await reopened.port.getPlan({ meta: h.meta(), userId: USER, planId: initial.planId }))).toEqual(initial);
    console.log(`[2 计划确认] v1，正式任务 3 条、固定课程 1 条、提醒载荷 3 条；重复确认和重开数据库读取通过。`);

    h.setNow(575); // 09:35：资料整理已完成
    const oldGather = slotOf(initial, 'gather');
    await h.db.timeSlots.update(oldGather.slotId, {
      done: true, actualStartMin: 540, actualEndMin: 565, updatedAt: at(565),
    });
    const completed = await h.db.timeSlots.get(oldGather.slotId);
    const update = h.changeRequest(initial, { type: 'task_updated', event: {
      meta: h.eventMeta('A', 'task.candidate.updated', report.candidateId, 2), userId: USER,
      previousRevision: 1, candidate: { ...report.candidate, evidence: [], revision: 2,
        title: '撰写实验报告（更新）', expectedDurationMin: 75 },
    }});
    const beforeA = await h.db.timeSlots.toArray();
    const previewA = ok(await reopened.port.replan(update));
    expect(previewA.alternatives.length).toBeGreaterThan(0);
    expect(await h.db.timeSlots.toArray()).toEqual(beforeA);
    const aCmd = h.replanCommand(initial, previewA);
    const aEvent = ok(await reopened.port.commitReplan(aCmd));
    expect(aEvent.currentRevision).toBe(2);
    expect(aEvent.changedTaskIds).toContain('report');
    expect(slotOf(aEvent.plan, 'report').endAt - slotOf(aEvent.plan, 'report').startAt).toBe(75 * MINUTE);
    expect(slotOf(aEvent.plan, 'gather')).toEqual(oldGather);
    expect(await h.db.timeSlots.get(oldGather.slotId)).toEqual(completed);
    expect(ok(await reopened.port.commitReplan(aCmd))).toEqual(aEvent);
    logChange('[3 A 修改任务] 报告从 60 分钟增加至 75 分钟', initial, aEvent.plan, aEvent.changedTaskIds);

    h.setNow(580);
    const offline = h.changeRequest(aEvent.plan, { type: 'context_changed', event: {
      meta: h.eventMeta('C', 'context.changed', 'offline-context', 2), userId: USER,
      changedFields: ['network'], significance: 'replan_required', current: contextAt(at(580), false),
    }});
    const beforeOffline = await h.db.timeSlots.toArray();
    const previewOffline = ok(await reopened.port.replan(offline));
    expect(previewOffline.alternatives).toEqual([]);
    expect(previewOffline.alternativeShortfallReason).toMatch(/网络/);
    expect((await reopened.port.commitReplan(h.replanCommand(aEvent.plan, previewOffline))).ok).toBe(false);
    expect(await h.db.timeSlots.toArray()).toEqual(beforeOffline);
    expect(ok(await reopened.port.getPlan({ meta: h.meta(), userId: USER, planId: initial.planId })).revision).toBe(2);
    console.log(`\n[4 C 网络断开] 正确阻止提交，原计划仍为 v2。原因：${previewOffline.alternativeShortfallReason}`);

    h.setNow(583);
    const restored = h.changeRequest(aEvent.plan, { type: 'context_changed', event: {
      meta: h.eventMeta('C', 'context.changed', 'restored-context', 3), userId: USER,
      changedFields: ['network'], significance: 'replan_required', current: contextAt(at(583), true),
    }});
    const previewRestored = ok(await reopened.port.replan(restored));
    expect(previewRestored.alternatives.length).toBeGreaterThan(0);
    const restoredEvent = ok(await reopened.port.commitReplan(h.replanCommand(aEvent.plan, previewRestored)));
    expect(restoredEvent.currentRevision).toBe(3);
    console.log('[5 C 网络恢复] 收到明确的新联网快照，重新生成可行方案并确认 v3。');

    const reportBefore = slotOf(restoredEvent.plan, 'report');
    h.setNow(585);
    const snooze = h.changeRequest(restoredEvent.plan, { type: 'execution_action', event: {
      meta: h.eventMeta('C', 'execution.action', reportBefore.taskId, 3), userId: USER,
      planId: initial.planId, planRevision: restoredEvent.plan.revision, taskId: reportBefore.taskId,
      slotId: reportBefore.slotId, action: 'snooze_15m', source: 'app',
      details: { snoozeUntil: reportBefore.startAt + 15 * MINUTE },
    }});
    const previewC = ok(await reopened.port.replan(snooze));
    expect(previewC.alternatives.length).toBeGreaterThan(0);
    const cEvent = ok(await reopened.port.commitReplan(h.replanCommand(restoredEvent.plan, previewC)));
    expect(cEvent.currentRevision).toBe(4);
    expect(slotOf(cEvent.plan, 'report').startAt).toBeGreaterThanOrEqual(reportBefore.startAt + 15 * MINUTE);
    expect(slotOf(cEvent.plan, 'report').slotId).toBe(reportBefore.slotId);
    logChange('[6 C 延后通知] 报告延后至少 15 分钟', restoredEvent.plan, cEvent.plan, cEvent.changedTaskIds);

    h.setNow(590);
    const reviewBefore = slotOf(cEvent.plan, 'review');
    const restStart = minuteAt(reviewBefore.startAt);
    // 以 D 的内部最新个人快照进入重排；冻结 ReplanRequest 没有独立 D 触发类型。
    const nextPersonal = { ...input.personalContext, revision: 2,
      protectedRestWindows: [...input.personalContext.protectedRestWindows, { startMin: restStart, endMin: restStart + 30 }] };
    const dReq = h.changeRequest(cEvent.plan, { type: 'user_request', reason: 'D 更新保护休息时段' });
    const previewD = await reopened.replans.propose(dReq, { personalContext: nextPersonal, contextSnapshot: contextAt(at(590)) });
    expect(previewD.alternatives.length).toBeGreaterThan(0);
    const dEvent = ok(await reopened.port.commitReplan(h.replanCommand(cEvent.plan, previewD)));
    expect(dEvent.currentRevision).toBe(5);
    expect(dEvent.plan.planId).toBe(initial.planId);
    expect(dEvent.changedTaskIds).toContain('review');
    assertNoOverlap(dEvent.plan.slots, [[570, 600], [720, 780], [restStart, restStart + 30]]);
    expect(await h.db.timeSlots.get(oldGather.slotId)).toEqual(completed);
    expect(await h.db.timeSlots.get(fixed.id)).toEqual(fixed);
    expect(await h.db.timeSlots.count()).toBe(4);
    logChange('[7 D 新休息时段] 调整剩余任务，保留已完成任务与固定课程', cEvent.plan, dEvent.plan, dEvent.changedTaskIds);

    const finalRecord = (await reopened.repo.get(USER, initial.planId))!;
    expect(finalRecord.confirmation!.receipt.event).toEqual(initialEvent);
    expect(finalRecord.replanHistory).toHaveLength(4);
    expect(currentReminders(finalRecord).every((reminder) => reminder.planRevision === 5)).toBe(true);
    expect(ok(await reopened.port.getPlan({ meta: h.meta(), planId: initial.planId, userId: USER })).revision).toBe(5);
    const stale = await reopened.port.replan(update);
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.error.code).toBe('STALE_REVISION');
    console.log('[8 最终复核] 正式计划 v5，4 次成功重排，旧版本请求被拒绝；原确认回执、固定课程和已完成任务均保留。');
  });

  it('场景二：时间不足时不能为低优先级任务牺牲关键任务，也不能保存阻塞草稿', async () => {
    const h = harness();
    const lowA = task('low-a', '整理桌面', 30, 540, 570, { importance: 1, urgency: 1 });
    const lowB = task('low-b', '整理照片', 30, 570, 600, { importance: 1, urgency: 1 });
    const high = task('high', '紧急实验报告', 65, 540, 610, { importance: 5, urgency: 5 });
    const draft = ok(await h.port.generatePlan(request(h.meta(), [lowA, lowB, high])));
    expect(draft.slots.map((slot) => slot.taskId)).toEqual(['high']);
    expect(draft.violations.some((violation) => violation.blocking)).toBe(true);
    logPlan('[优先级] 09:00–10:10 只有 70 分钟，保留重要紧急的 65 分钟任务', draft);
    for (const violation of draft.violations) console.log(`  ${violation.taskIds.join(', ')}: ${violation.message}`);
    const denied = await h.port.commitPlan(h.commitCommand(draft));
    expect(denied.ok).toBe(false);
    if (!denied.ok) console.log(`  正确拒绝保存阻塞计划：${denied.error.code} / ${denied.error.message}`);
    expect(await h.db.timeSlots.count()).toBe(0);
  });

  it('场景三：未确认任务、错误版本和用户隔离：B 不应出现虚构的成功记录', async () => {
    const h = harness();
    const input = request(h.meta(), [task('normal', '阅读文献', 30, 540, 660)]);
    const draft = ok(await h.port.generatePlan(input));
    const wrongUser = await h.port.getPlan({ meta: h.meta(), userId: 'other-user', planId: draft.planId });
    expect(wrongUser.ok).toBe(false);
    const wrongVersion = await h.port.commitPlan({ ...h.commitCommand(draft), expectedPlanRevision: 99 });
    expect(wrongVersion.ok).toBe(false);
    expect(await h.db.timeSlots.count()).toBe(0);
    const invalid = structuredClone(input);
    // 模拟错误的运行时 A 数据：编译期契约本来不允许 pending 通过。
    Object.assign(invalid.tasks[0].candidate, { reviewStatus: 'pending' });
    const rejected = await h.port.generatePlan(invalid);
    expect(rejected.ok).toBe(false);
    expect(await h.db.planningRecords.count()).toBe(1);
    console.log('[接口防御] 错误用户、错误计划版本、未确认任务均被拒绝；时间轴没有新增记录。');
  });
});
