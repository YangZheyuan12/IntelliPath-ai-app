import { describe, expect, it } from 'vitest';
import type { PlanningRequest, PlanningTaskInput, PlannedTaskSlot } from '@/domain/contracts';
import { confirmedTaskCandidateFixture, contextSnapshotFixture, personalContextFixture } from '@/domain/contracts/__fixtures__';
import { MvpPlanningEngine } from '../MvpPlanningEngine';
import { PlanningService } from '../PlanningService';
import { normalizeProblem } from '../engine/constraints';
import { scoreTaskPriority, buildPriorities } from '../engine/TaskPriorityScorer';
import { scoreCandidateSlot, createSlotScoringContext, SLOT_WEIGHTS } from '../engine/CandidateSlotScorer';
import { scorePlan, scoreCongestion } from '../engine/PlanScorer';
import { checkPlacements } from '../engine/baselineSolver';
import { localMinuteToUnix } from '../timeConversion';

const date = '2027-01-15';
const timeZone = 'Asia/Shanghai';
const at = (min: number) => localMinuteToUnix(date, min, timeZone);
function task(id: string, duration = 30, timeWindow: PlanningTaskInput['candidate']['timeWindow'] = {}): PlanningTaskInput {
  const candidate: PlanningTaskInput['candidate'] = {
    ...structuredClone(confirmedTaskCandidateFixture),
    id: `candidate-${id}`, title: id, expectedDurationMin: duration, timeWindow,
    importance: 3, urgency: 3, energyDemand: 'medium', resources: [], conditions: {},
    dependencies: [], location: undefined, weatherSensitive: false,
  };
  return { taskId: id, candidateId: candidate.id, candidateRevision: candidate.revision, candidate };
}
function request(tasks: PlanningTaskInput[]): PlanningRequest {
  return {
    meta: { contractVersion: '1.1.0', requestId: 'req', correlationId: 'corr', producedAt: at(420), producer: 'B' },
    userId: 'user-demo', date, timeZone, tasks, existingSlots: [], confirmedTravel: [],
    contextSnapshot: { ...structuredClone(contextSnapshotFixture), capturedAt: at(420), expiresAt: at(1439),
      weather: { condition: 'clear', observedAt: at(420), expiresAt: at(1439) } },
    personalContext: { ...structuredClone(personalContextFixture), validUntil: at(1439),
      currentHealth: undefined, preferredFocusWindows: [{ startMin: 540, endMin: 690 }],
      protectedRestWindows: [{ startMin: 720, endMin: 780 }] },
  };
}
function setup(input: PlanningRequest) {
  const problem = normalizeProblem(input);
  const context = createSlotScoringContext(input, problem);
  return { problem, context, priorities: buildPriorities(problem.tasks, input.meta.producedAt) };
}
function score(input: PlanningRequest, id: string, minute: number) {
  const { problem, context } = setup(input);
  return scoreCandidateSlot(problem.tasks.find((item) => item.input.taskId === id)!, at(minute), context, new Map());
}
async function plan(input: PlanningRequest) {
  let id = 0;
  return new PlanningService(new MvpPlanningEngine({ newId: (prefix) => `${prefix}-${++id}`,
    now: () => input.meta.producedAt })).propose(input);
}
function slot(taskId: string, startMin: number, endMin: number): PlannedTaskSlot {
  return { taskId, slotId: taskId, content: taskId, startAt: at(startMin), endAt: at(endMin),
    score: 0, reasons: [], warnings: [] };
}

describe('任务优先级评分', () => {
  it('重要、紧急、真实截止压力分别单调提高优先级，无截止不构造假截止', () => {
    const low = task('low');
    const important = task('important');
    important.candidate.importance = 5;
    const urgent = task('urgent');
    urgent.candidate.urgency = 5;
    const deadline = task('deadline', 30, { latestEnd: at(480) });
    const input = request([low, important, urgent, deadline]);
    const { problem } = setup(input);
    const scores = new Map(problem.tasks.map((t) => [t.input.taskId, scoreTaskPriority(t, input.meta.producedAt)]));
    expect(scores.get('important')!.score).toBeGreaterThan(scores.get('low')!.score);
    expect(scores.get('urgent')!.score).toBeGreaterThan(scores.get('low')!.score);
    expect(scores.get('deadline')!.score).toBeGreaterThan(scores.get('low')!.score);
    expect(scores.get('low')!.deadlinePressure).toBe(0);
  });
  it('多级前置继承重要紧急任务的顺序优先级，但自身候选评分不被篡改', () => {
    const a = task('a');
    const b = task('b');
    const c = task('c', 30, { latestEnd: at(630) });
    b.candidate.dependencies = [{ targetId: a.candidateId, relation: 'finish_before_start' }];
    c.candidate.dependencies = [{ targetId: b.taskId, relation: 'finish_before_start' }];
    c.candidate.importance = 5;
    c.candidate.urgency = 5;
    const { priorities } = setup(request([a, b, c]));
    expect(priorities.get('a')!.orderingCritical).toBe(true);
    expect(priorities.get('a')!.orderingScore).toBe(priorities.get('c')!.score);
    expect(priorities.get('a')!.orderingLatestStart).toBe(at(540));
    expect(priorities.get('a')!.critical).toBe(false);
    expect(priorities.get('a')!.importanceUrgency).toBe(60);
  });
  it('非法重要性/紧急性显式阻断，不悄悄得到有效得分', async () => {
    const a = task('invalid');
    a.candidate.importance = 9 as 5;
    const result = await plan(request([a]));
    expect(result.slots).toHaveLength(0);
    expect(result.score).toBe(0);
    expect(result.violations).toContainEqual(expect.objectContaining({ blocking: true, code: 'condition_unsatisfied' }));
  });
});

describe('候选时间六维评分', () => {
  it('遵循团队 30/20/15/15/10/10 权重，手算与程序一致', () => {
    const a = task('a', 30, { latestEnd: at(660), preferredStart: at(540) });
    a.candidate.importance = 5;
    a.candidate.urgency = 5;
    const value = score(request([a]), 'a', 540);
    expect(Object.values(SLOT_WEIGHTS).reduce((sum, weight) => sum + weight, 0)).toBeCloseTo(1);
    expect(value.components).toEqual({ deadline: 100, priority: 100, energy: 50, preference: 100, travel: 50, history: 50 });
    expect(value.score).toBeCloseTo(82.5);
  });
  it('截止前有足够缓冲的候选优于临近截止，缺少截止仍为中性', () => {
    const a = task('a', 30, { latestEnd: at(660) });
    const input = request([a]);
    expect(score(input, 'a', 540).components.deadline).toBe(100);
    expect(score(input, 'a', 630).components.deadline).toBe(0);
    a.candidate.timeWindow = {};
    expect(score(input, 'a', 630).components.deadline).toBe(50);
  });
  it('有效低精力摘要倾向低耗能任务，并按置信度向中性收缩', () => {
    const a = task('a');
    const b = task('b');
    a.candidate.energyDemand = 'low';
    b.candidate.energyDemand = 'high';
    const input = request([a, b]);
    input.personalContext.currentHealth = {
      level: 'low', fatigueRisk: 'high', confidence: 0.5,
      sampledAt: at(410), expiresAt: at(700), explanation: [],
    };
    expect(score(input, 'a', 540).components.energy).toBe(75);
    expect(score(input, 'b', 540).components.energy).toBe(35);
    input.personalContext.currentHealth.confidence = 0;
    expect(score(input, 'a', 540).components.energy).toBe(50);
    expect(score(input, 'b', 540).components.energy).toBe(50);
  });
  it('过期、未来采样或未覆盖执行时段的健康摘要不能得分', () => {
    const input = request([task('a')]);
    const health = input.personalContext.currentHealth = {
      level: 'good', fatigueRisk: 'low', confidence: 1, sampledAt: at(400), expiresAt: at(560), explanation: [],
    };
    expect(score(input, 'a', 540).components.energy).toBe(50);
    health.expiresAt = at(420);
    expect(score(input, 'a', 540).components.energy).toBe(50);
    health.expiresAt = at(700);
    health.sampledAt = at(430);
    expect(score(input, 'a', 540).components.energy).toBe(50);
  });
  it('合并重叠的专注窗口，部分重合按比例，过期 D 偏好中性', () => {
    const a = task('a', 60);
    const input = request([a]);
    input.personalContext.preferredFocusWindows = [{ startMin: 540, endMin: 570 }, { startMin: 550, endMin: 590 }];
    expect(score(input, 'a', 520).components.preference).toBeCloseTo(40 / 60 * 100);
    expect(score(input, 'a', 540).components.preference).toBeCloseTo(50 / 60 * 100);
    input.personalContext.validUntil = at(420);
    expect(score(input, 'a', 540).components.preference).toBe(50);
    a.candidate.timeWindow.preferredStart = at(540);
    expect(score(input, 'a', 540).components.preference).toBe(100);
  });
  it('已确认出行比较到达后的等待时间，缺失路线、历史不伪造数据', () => {
    const input = request([task('a')]);
    expect(score(input, 'a', 540).components.travel).toBe(50);
    expect(score(input, 'a', 540).components.history).toBe(50);
    input.confirmedTravel.push({ id: 'route', requestId: 'r', userId: input.userId, taskId: 'a',
      revision: 1, status: 'confirmed', departAt: at(510), arriveAt: at(540), durationMin: 30,
      mode: 'walk', weatherRisk: 'low', reliability: 1, reasons: [] });
    expect(score(input, 'a', 540).components.travel).toBe(100);
    expect(score(input, 'a', 600).components.travel).toBe(50);
  });
  it('天气快照不覆盖任务时段产生不确定性扣分和解释', () => {
    const a = task('a');
    a.candidate.conditions.weather = ['clear'];
    const input = request([a]);
    input.contextSnapshot.weather!.expiresAt = at(570);
    const covered = score(input, 'a', 540);
    const uncovered = score(input, 'a', 570);
    expect(covered.penalty).toBe(0);
    expect(uncovered.penalty).toBe(2);
    expect(uncovered.warnings).toContain('天气快照未覆盖完整任务时段，执行前需重新核验');
  });
});

describe('方案评分、搜索与硬约束', () => {
  it('休息间隔不足 15 分钟的长连续工作块软扣分，合格休息重置', () => {
    expect(scoreCongestion([slot('a', 540, 610), slot('b', 610, 680)])).toBeCloseTo(20 / 30);
    expect(scoreCongestion([slot('a', 540, 610), slot('b', 625, 695)])).toBe(0);
    expect(scoreCongestion([slot('a', 0, 1000)])).toBe(8);
  });
  it('在容量不足的草稿中优先保留重要紧急任务，而不是用两个低优任务替代', async () => {
    const high = task('high', 65, { earliestStart: at(540), latestEnd: at(610) });
    high.candidate.importance = 5;
    high.candidate.urgency = 5;
    const a = task('a', 30, { earliestStart: at(540), latestEnd: at(570) });
    const b = task('b', 30, { earliestStart: at(570), latestEnd: at(600) });
    const result = await plan(request([a, b, high]));
    expect(result.slots.map((s) => s.taskId)).toEqual(['high']);
    expect(result.violations.some((issue) => issue.blocking)).toBe(true);
    expect(result.score).toBeLessThanOrEqual(34);
    expect(result.alternatives).toHaveLength(1);
  });
  it('优先级再高也无法抵消缺资源，未安排任务降低全局评分', async () => {
    const high = task('high');
    high.candidate.importance = 5;
    high.candidate.urgency = 5;
    high.candidate.conditions.needsNetwork = true;
    const input = request([high, task('ok')]);
    input.contextSnapshot.networkAvailable = false;
    const result = await plan(input);
    expect(result.slots.map((s) => s.taskId)).toEqual(['ok']);
    expect(result.violations).toContainEqual(expect.objectContaining({ code: 'condition_unsatisfied', blocking: true }));
    expect(result.score).toBe(Math.round(result.slots[0].score / 2));
  });
  it('结果及备选的真实评分与重新计算一致，按得分排序、逐项复核硬约束', async () => {
    const a = task('a', 40, { earliestStart: at(530), preferredStart: at(580), latestEnd: at(690) });
    const b = task('b', 25, { latestEnd: at(870) });
    b.candidate.dependencies = [{ targetId: a.taskId, relation: 'finish_before_start', minimumGapMin: 10 }];
    const input = request([a, b]);
    input.existingSlots = [{ id: 'class', date, startAt: at(600), endAt: at(630), movable: false }];
    const { problem, context, priorities } = setup(input);
    const result = await plan(input);
    expect(result.violations).toEqual([]);
    expect(result.alternatives.length).toBeGreaterThanOrEqual(2);
    expect(result.recommendedAlternativeId).toBe(result.alternatives[0].id);
    expect(result.score).toBe(result.alternatives[0].score);
    expect(result.slots).toEqual(result.alternatives[0].slots);
    for (const alternative of result.alternatives) {
      expect(checkPlacements(problem, alternative.slots)).toBe(true);
      const recalculated = scorePlan(alternative.slots, context, priorities);
      expect(alternative.score).toBe(Math.round(recalculated.score));
      expect(alternative.slots.map((s) => s.score)).toEqual(recalculated.slots.map((s) => s.score));
      expect(alternative.slots.every((s) => s.score >= 0 && s.score <= 100)).toBe(true);
    }
    expect(result.alternatives.map((a) => a.score)).toEqual([...result.alternatives].map((a) => a.score).sort((x, y) => y - x));
    expect(new Set(result.alternatives.map((a) => JSON.stringify(a.slots.map((s) => [s.taskId, s.startAt])))).size)
      .toBe(result.alternatives.length);
  });
  it('Beam 保留非最高局部评分的时间分支，避免三种贪心都无法排完的陷阱', async () => {
    // A 先排 09:00–10:30 时 B 最晚必须 10:20 开始，无解；
    // A 的最晚开始 10:00 也早于 B，因此最早截止策略同样先排 A。
    // 将 A 后移到 10:00，B 可先排 09:10–09:40，两项均可完成。
    const a = task('a', 90, { earliestStart: at(540), preferredStart: at(540), latestEnd: at(690) });
    a.candidate.importance = 5;
    a.candidate.urgency = 5;
    const b = task('b', 30, { earliestStart: at(550), latestEnd: at(650) });
    const input = request([a, b]);
    const result = await plan(input);
    expect(result.violations).toEqual([]);
    expect(result.slots.map((s) => s.taskId)).toEqual(['b', 'a']);
    expect(checkPlacements(normalizeProblem(input), result.slots)).toBe(true);
  });
  it('同输入完全确定，改变任务数组顺序不会改变时间方案和评分，不修改请求', async () => {
    const input = request([task('c'), task('b'), task('a')]);
    const original = structuredClone(input);
    const first = await plan(input);
    expect(input).toEqual(original);
    const second = await plan({ ...input, tasks: [...input.tasks].reverse() });
    expect(second.slots).toEqual(first.slots);
    expect(second.alternatives).toEqual(first.alternatives);
    expect(second.score).toBe(first.score);
  });
  it('大于 Beam 搜索阈值时回退多策略贪心，仍复核所有时间约束', async () => {
    const input = request(Array.from({ length: 19 }, (_, i) => task(`t-${i.toString().padStart(2,'0')}`, 10)));
    const result = await plan(input);
    expect(result.slots).toHaveLength(19);
    expect(result.violations).toEqual([]);
    expect(checkPlacements(normalizeProblem(input), result.slots)).toBe(true);
  });
});
