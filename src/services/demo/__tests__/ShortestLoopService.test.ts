import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContractProducer } from '@/domain/contracts';
import type { TimeSlot } from '@/domain/types';
import { AppDatabase } from '@/repositories/db/DexieDatabase';
import { IndexedDbTaskCandidateRepository } from '@/repositories/IndexedDbTaskCandidateRepository';
import { IndexedDbExecutionRecordRepository } from '@/repositories/IndexedDbExecutionRecordRepository';
import { IndexedDbPlanningRepository } from '@/repositories/IndexedDbPlanningRepository';
import { IndexedDbTimeSlotRepository } from '@/repositories/IndexedDbTimeSlotRepository';
import { createFixedClock } from '@/services/clock';
import { IntakeService } from '@/services/intake';
import { RuleBasedIntakeExtractor } from '@/platform/intakeAi';
import { DemoContextProvider, MemoryReminderExecutor } from '@/services/context';
import {
  DemoPersonalContextProvider,
  ExecutionLearningService,
} from '@/services/personalization';
import {
  MvpPlanningEngine,
  PlanCommitService,
  PlanningService,
} from '@/services/planning';
import { createContractMetaFactory } from '@/services/contracts';
import { ShortestLoopService } from '@/services/demo';

let dbCounter = 0;
const databases: AppDatabase[] = [];

afterEach(async () => {
  await Promise.all(databases.splice(0).map(async (db) => {
    db.close();
    await db.delete();
  }));
});

function createHarness(failReminder = false) {
  const now = Date.parse('2026-12-26T02:00:00Z'); // 上海时间 10:00
  const clock = createFixedClock(now);
  const db = new AppDatabase(`shortest-loop-${dbCounter++}`);
  databases.push(db);
  const candidates = new IndexedDbTaskCandidateRepository(db);
  const executions = new IndexedDbExecutionRecordRepository(db);
  const timeSlots = new IndexedDbTimeSlotRepository(db);
  const plans = new IndexedDbPlanningRepository(db);
  let id = 0;
  const newId = (prefix: string) => `${prefix}-${++id}`;
  const metaFactories: Record<ContractProducer, ReturnType<typeof createContractMetaFactory>> = {
    A: createContractMetaFactory('A', clock, () => newId('request')),
    B: createContractMetaFactory('B', clock, () => newId('request')),
    C: createContractMetaFactory('C', clock, () => newId('request')),
    D: createContractMetaFactory('D', clock, () => newId('request')),
  };
  const createMeta = (producer: ContractProducer, correlationId?: string) =>
    metaFactories[producer](correlationId);
  const intake = new IntakeService(candidates, clock);
  const reminders = new MemoryReminderExecutor();
  if (failReminder) vi.spyOn(reminders, 'execute').mockRejectedValueOnce(new Error('模拟原生提醒失败'));
  const service = new ShortestLoopService({
    clock,
    newId,
    createMeta,
    extractor: new RuleBasedIntakeExtractor({ newId: () => newId('candidate') }),
    intake,
    context: new DemoContextProvider(),
    personalContext: new DemoPersonalContextProvider(),
    planning: new PlanningService(new MvpPlanningEngine({ newId, now: () => now }), plans),
    planCommit: new PlanCommitService(plans, clock, newId),
    reminderExecutor: reminders,
    executionLearning: new ExecutionLearningService(executions, () => createMeta('D')),
    timeSlots,
  });
  return { service, candidates, executions, timeSlots, now, plans };
}

describe('第三部分最短闭环', () => {
  it('重复识别未确认文本时返回实际在库的 ID，而非被去重丢弃的新 ID', async () => {
    const { service, candidates } = createHarness();
    const text = '周五前在图书馆完成小组报告，需要电脑和网络。';
    const first = await service.discoverFromText(text, 'student-1');
    const second = await service.discoverFromText(text, 'student-1');
    expect(second.id).toBe(first.id);
    expect(await candidates.get(second.id)).toEqual(second);
    expect(await candidates.listPending()).toHaveLength(1);
    const planned = await service.approveAndPlan({ candidateId: second.id, date: '2026-12-26', timeZone: 'Asia/Shanghai', userId: 'student-1' });
    expect(planned.proposal.slots).toHaveLength(1);
  });
  it('重复识别已确认或已忽略的原文，不展示不存在的新任务', async () => {
    const { service, candidates } = createHarness();
    const confirmed = await service.discoverFromText('已经确认的内容', 'student-1');
    await service.approveAndPlan({ candidateId: confirmed.id, date: '2026-12-26', timeZone: 'Asia/Shanghai', userId: 'student-1' });
    await expect(service.discoverFromText('已经确认的内容', 'student-1')).rejects.toThrow('已经确认');
    const ignored = await service.discoverFromText('已经忽略的内容', 'student-1');
    await candidates.upsertMany([{ ...ignored, reviewStatus: 'ignored' }]);
    await expect(service.discoverFromText('已经忽略的内容', 'student-1')).rejects.toThrow('已经忽略');
    expect(await candidates.listAll()).toHaveLength(2);
    expect(await candidates.listPending()).toHaveLength(0);
  });

  it('显式重复演示不会被旧已确认任务去重，两个独立计划均可保存', async () => {
    const { service, candidates, timeSlots } = createHarness();
    const text = '周五前在图书馆完成小组报告，需要电脑和网络。';
    const old = await service.discoverFromText(text, 'student-1');
    const input = { date: '2026-12-26', timeZone: 'Asia/Shanghai', userId: 'student-1' };
    await service.commitPlan(await service.approveAndPlan({ ...input, candidateId: old.id }), input.timeZone);
    const firstDemo = await service.discoverFromText(text, input.userId, { repeatableDemo: true });
    const secondDemo = await service.discoverFromText(text, input.userId, { repeatableDemo: true });
    expect(new Set([old.id, firstDemo.id, secondDemo.id]).size).toBe(3);
    expect(await candidates.get(firstDemo.id)).toEqual(firstDemo);
    expect(await candidates.get(secondDemo.id)).toEqual(secondDemo);
    await service.commitPlan(await service.approveAndPlan({ ...input, candidateId: firstDemo.id }), input.timeZone);
    expect(await timeSlots.listByDate(input.date)).toHaveLength(2);
  });

  it('手动新建无需识别，可重复创建同名任务并确认、排程、保存', async () => {
    const { service, candidates, timeSlots } = createHarness();
    await expect(service.addManualCandidate('   ', 'student-1')).rejects.toThrow('不能为空');
    const first = await service.addManualCandidate('复习高数', 'student-1');
    const second = await service.addManualCandidate('复习高数', 'student-1');
    expect(second.id).not.toBe(first.id);
    expect(await candidates.get(first.id)).toEqual(first);
    expect(await candidates.get(second.id)).toEqual(second);
    expect(first.evidence[0].sourceType).toBe('manual');
    const input = { date: '2026-12-26', timeZone: 'Asia/Shanghai', userId: 'student-1' };
    const planned = await service.approveAndPlan({ ...input, candidateId: first.id });
    expect(planned.proposal.slots).toHaveLength(1);
    expect(planned.proposal.violations).toEqual([]);
    await service.commitPlan(planned, input.timeZone);
    expect(await timeSlots.listByDate(input.date)).toMatchObject([{ content: '复习高数' }]);
  });

  it('拖动后超出截止时间不写入，同一确认命令重复提交返回原回执', async () => {
    const harness = createHarness();
    const candidate = await harness.service.discoverFromText('复习课程', 'student-1');
    const planned = await harness.service.approveAndPlan({ candidateId: candidate.id, date: '2026-12-26', timeZone: 'Asia/Shanghai', userId: 'student-1' });
    const invalid = structuredClone(planned);
    invalid.candidate.timeWindow.latestEnd = invalid.proposal.slots[0].endAt - 1;
    await expect(harness.service.commitPlan(invalid, 'Asia/Shanghai')).rejects.toThrow('允许时段');
    expect(await harness.timeSlots.listByDate('2026-12-26')).toHaveLength(0);
    const committed = await harness.service.commitPlan(planned, 'Asia/Shanghai');
    const replay = await harness.service.commitPlan(planned, 'Asia/Shanghai');
    expect(replay.committed).toEqual(committed.committed);
    expect(replay.reminderPayloads).toEqual(committed.reminderPayloads);
    expect(await harness.timeSlots.listByDate('2026-12-26')).toHaveLength(1);
  });
  it('提醒注册失败不能回滚已确认计划，用同一回执安全重试提醒', async () => {
    const harness = createHarness(true);
    const candidate = await harness.service.discoverFromText('复习课程', 'student-1');
    const planned = await harness.service.approveAndPlan({ candidateId: candidate.id,
      date: '2026-12-26', timeZone: 'Asia/Shanghai', userId: 'student-1' });
    const first = await harness.service.commitPlan(planned, 'Asia/Shanghai');
    expect(first.committed.plan.status).toBe('confirmed');
    expect(first.reminderRegistrations[0].status).toBe('degraded');
    expect((await harness.plans.get('student-1', planned.proposal.planId))?.status).toBe('confirmed');
    const second = await harness.service.commitPlan(planned, 'Asia/Shanghai');
    expect(second.committed).toEqual(first.committed);
    expect(second.reminderPayloads).toEqual(first.reminderPayloads);
    expect(second.reminderRegistrations[0].status).toBe('scheduled');
    expect(await harness.timeSlots.listByDate('2026-12-26')).toHaveLength(1);
  });
  it('聊天识别 → 人工确认 → 排程 → 时间轴 → 通知完成 → 执行记录', async () => {
    const harness = createHarness();
    const candidate = await harness.service.discoverFromText('完成小组报告，整理材料后提交。', 'student-1');

    expect(candidate.reviewStatus).toBe('pending');
    expect(await harness.candidates.listPending()).toHaveLength(1);

    const planned = await harness.service.approveAndPlan({
      candidateId: candidate.id,
      date: '2026-12-26',
      timeZone: 'Asia/Shanghai',
      userId: 'student-1',
    });
    expect(planned.candidate.reviewStatus).toBe('confirmed');
    expect(planned.proposal.slots).toHaveLength(1);
    expect(planned.proposal.violations).toEqual([]);

    const committed = await harness.service.commitPlan(planned, 'Asia/Shanghai');
    expect(committed.reminderRegistrations[0]?.status).toBe('scheduled');
    expect(await harness.timeSlots.listByDate('2026-12-26')).toMatchObject([
      { id: planned.proposal.slots[0]?.slotId, content: '完成小组报告，整理材料后提交。', done: false },
    ]);

    const completed = await harness.service.completeFromNotification(
      committed,
      committed.taskId,
      'Asia/Shanghai',
    );
    expect(completed.timeSlot.done).toBe(true);
    expect(completed.executionRecord.action).toBe('complete');
    expect(await harness.executions.listByTask(committed.taskId)).toHaveLength(1);

    // 通知事件被系统重放也不会学习两次。
    await harness.service.completeFromNotification(committed, committed.taskId, 'Asia/Shanghai');
    expect(await harness.executions.listByTask(committed.taskId)).toHaveLength(1);
  });

  it('排程会避开现有时间段', async () => {
    const harness = createHarness();
    const existing: TimeSlot = {
      id: 'existing',
      date: '2026-12-26',
      startMin: 10 * 60,
      endMin: 11 * 60,
      actualStartMin: null,
      actualEndMin: null,
      content: '已有课程',
      sectionId: 'study',
      done: false,
      order: 1000,
      createdAt: harness.now,
      updatedAt: harness.now,
      deletedAt: null,
    };
    await harness.timeSlots.upsertMany([existing]);
    const candidate = await harness.service.discoverFromText('复习课程内容', 'student-1');
    const planned = await harness.service.approveAndPlan({
      candidateId: candidate.id,
      date: '2026-12-26',
      timeZone: 'Asia/Shanghai',
      userId: 'student-1',
    });

    const slot = planned.proposal.slots[0];
    expect(slot).toBeDefined();
    expect(slot?.startAt).toBeGreaterThanOrEqual(Date.parse('2026-12-26T03:00:00Z'));
  });
});
