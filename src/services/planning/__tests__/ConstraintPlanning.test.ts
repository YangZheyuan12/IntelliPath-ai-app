import { describe, expect, it } from 'vitest';
import type { PlanningRequest, PlanningTaskInput } from '@/domain/contracts';
import {
  confirmedTaskCandidateFixture, contextSnapshotFixture, personalContextFixture,
} from '@/domain/contracts/__fixtures__';
import { MvpPlanningEngine } from '../MvpPlanningEngine';
import { PlanningService } from '../PlanningService';
import { localMinuteToUnix } from '../timeConversion';
import { candidateStarts, freeRanges, MINUTE } from '../engine/timeRanges';

const date = '2027-01-15';
const timeZone = 'Asia/Shanghai';
const at = (minute: number) => localMinuteToUnix(date, minute, timeZone);
function task(id: string, duration = 30, window: PlanningTaskInput['candidate']['timeWindow'] = {}): PlanningTaskInput {
  const candidate = {
    ...structuredClone(confirmedTaskCandidateFixture), id: `candidate-${id}`, title: id,
    expectedDurationMin: duration, timeWindow: window, dependencies: [], resources: [],
    location: undefined, conditions: {}, urgency: 3 as const, importance: 3 as const,
  };
  return { taskId: id, candidateId: candidate.id, candidateRevision: candidate.revision, candidate };
}
function request(tasks: PlanningTaskInput[]): PlanningRequest {
  const producedAt = at(7 * 60);
  return {
    meta: { contractVersion: '1.1.0', requestId: 'r', correlationId: 'c', producer: 'B', producedAt },
    userId: 'user-demo', date, timeZone, tasks,
    existingSlots: [],
    personalContext: {
      ...structuredClone(personalContextFixture),
      preferredFocusWindows: [{ startMin: 540, endMin: 690 }],
      protectedRestWindows: [{ startMin: 720, endMin: 780 }],
      currentHealth: undefined,
    },
    contextSnapshot: { ...structuredClone(contextSnapshotFixture), capturedAt: producedAt,
      expiresAt: at(1439), weather: { condition: 'clear', observedAt: producedAt, expiresAt: at(1439) } },
    confirmedTravel: [],
  };
}
async function plan(input: PlanningRequest) {
  let i = 0;
  return new PlanningService(new MvpPlanningEngine({ newId: (prefix) => `${prefix}-${++i}`, now: () => input.meta.producedAt })).propose(input);
}
describe('基础约束排程', () => {
  it('合并相交日程、允许相接边界，候选保留非 15 分钟整点及精确时长', () => {
    const busy = [{ startAt: at(540), endAt: at(560) }, { startAt: at(550), endAt: at(570) }];
    expect(freeRanges({ startAt: at(530), endAt: at(580) }, busy)).toEqual([
      { startAt: at(530), endAt: at(540) }, { startAt: at(570), endAt: at(580) },
    ]);
    expect(candidateStarts({ startAt: at(531), endAt: at(540) }, 9 * MINUTE, busy)).toEqual([at(531)]);
  });
  it('专注时段是软偏好；紧迫早间任务可提前且不把 8 分钟变成 15 分钟', async () => {
    const input = request([task('early', 8, { earliestStart: at(482), latestEnd: at(490) })]);
    const result = await plan(input);
    expect(result.violations).toEqual([]);
    expect(result.slots[0]).toMatchObject({ startAt: at(482), endAt: at(490) });
    expect(result.alternatives).toHaveLength(1);
  });
  it('明确 preferredStart 优先于专注时段，输入不被修改', async () => {
    const input = request([task('preferred', 30, { preferredStart: at(850) })]);
    const original = structuredClone(input);
    const result = await plan(input);
    expect(result.slots[0].startAt).toBe(at(850));
    expect(input).toEqual(original);
  });
  it('不移动既有日程（即使 movable=true），保护午休以及跨午夜休息', async () => {
    const input = request([task('bounded', 40, { earliestStart: at(660), latestEnd: at(900) })]);
    input.existingSlots.push({ id: 'fixed', date, startAt: at(660), endAt: at(720), movable: true });
    const result = await plan(input);
    expect(result.slots[0].startAt).toBeGreaterThanOrEqual(at(780));
    const night = request([task('night', 30, { earliestStart: at(1380) })]);
    night.personalContext.protectedRestWindows = [{ startMin: 1380, endMin: 420 }];
    expect((await plan(night)).violations).toContainEqual(expect.objectContaining({ blocking: true, code: 'deadline_risk' }));
  });
  it('前置依赖接受 candidateId 和已解析 taskId；高紧急度不能跳过前置', async () => {
    const a = task('a', 30);
    const b = task('b', 20);
    const c = task('c', 20);
    b.candidate.urgency = 5;
    b.candidate.dependencies = [{ targetId: a.candidateId, relation: 'finish_before_start', minimumGapMin: 12 }];
    c.candidate.dependencies = [{ targetId: b.taskId, relation: 'finish_before_start' }];
    const result = await plan(request([c, b, a]));
    expect(result.violations).toEqual([]);
    expect(result.slots.map((slot) => slot.taskId)).toEqual(['a', 'b', 'c']);
    expect(result.slots[1].startAt).toBeGreaterThanOrEqual(result.slots[0].endAt + 12 * MINUTE);
    expect(result.slots[2].startAt).toBeGreaterThanOrEqual(result.slots[1].endAt);
  });
  it('前置任务可来自已有时间轴，缺少目标则显式阻断', async () => {
    const b = task('b');
    b.candidate.dependencies = [{ targetId: 'existing-task', relation: 'finish_before_start', minimumGapMin: 10 }];
    const input = request([b]);
    input.existingSlots.push({ id: 'existing', taskId: 'existing-task', date, startAt: at(540), endAt: at(600), movable: false });
    expect((await plan(input)).slots[0].startAt).toBeGreaterThanOrEqual(at(610));
    input.existingSlots = [];
    const unknown = await plan(input);
    expect(unknown.slots).toHaveLength(0);
    expect(unknown.violations[0]).toMatchObject({ code: 'dependency_violation', blocking: true, taskIds: ['b'] });
  });
  it('环依赖、自依赖、同起冲突：不能伪造可提交方案', async () => {
    const a = task('a');
    const b = task('b');
    a.candidate.dependencies = [{ targetId: b.taskId, relation: 'finish_before_start' }];
    b.candidate.dependencies = [{ targetId: a.taskId, relation: 'finish_before_start' }];
    const cycle = await plan(request([a, b]));
    expect(cycle.slots).toHaveLength(0);
    expect(cycle.violations).toContainEqual(expect.objectContaining({ code: 'dependency_violation', blocking: true }));
    b.candidate.dependencies = [{ targetId: b.taskId, relation: 'finish_before_start' }];
    expect((await plan(request([a, b]))).slots).toHaveLength(0);
    a.candidate.dependencies = [{ targetId: b.taskId, relation: 'start_together' }];
    b.candidate.dependencies = [];
    const simultaneous = await plan(request([a, b]));
    expect(simultaneous.violations).toContainEqual(expect.objectContaining({ code: 'dependency_violation', blocking: true }));
  });
  it('前置任务缺资源后，依赖任务不能继续安排；未知时长不猜测', async () => {
    const a = task('a');
    a.candidate.resources = [{ type: 'document', label: '指定材料', required: true }];
    const b = task('b');
    b.candidate.dependencies = [{ targetId: a.taskId, relation: 'finish_before_start' }];
    const c = task('c');
    delete c.candidate.expectedDurationMin;
    const result = await plan(request([a, b, c]));
    expect(result.slots).toHaveLength(0);
    expect(result.violations.map((v) => v.code)).toEqual(expect.arrayContaining([
      'resource_unavailable', 'dependency_violation', 'condition_unsatisfied',
    ]));
  });
  it('明确天气、网络、指定资源不满足时阻断，而非强行排程', async () => {
    const a = task('weather');
    a.candidate.conditions.weather = ['clear'];
    const b = task('network');
    b.candidate.conditions.needsNetwork = true;
    const c = task('resource');
    c.candidate.resources = [{ type: 'document', label: '材料 A', required: true }];
    const input = request([a, b, c]);
    input.contextSnapshot.weather!.condition = 'rain';
    input.contextSnapshot.networkAvailable = false;
    input.contextSnapshot.availableResources.push({ type: 'document', label: '材料 B', available: true, confidence: 1 });
    const result = await plan(input);
    expect(result.slots).toHaveLength(0);
    expect(result.violations.filter((v) => v.blocking)).toHaveLength(3);
  });
  it('已确认出行占用区间并限制任务到达时间', async () => {
    const input = request([task('a', 30, { earliestStart: at(540) })]);
    input.confirmedTravel = [{
      id: 'route', userId: input.userId, requestId: 'travel-r', taskId: 'a', revision: 1,
      mode: 'walk', departAt: at(540), arriveAt: at(565), durationMin: 25,
      weatherRisk: 'low', reliability: 1, reasons: [], status: 'confirmed',
    }];
    const result = await plan(input);
    expect(result.violations).toEqual([]);
    expect(result.slots[0]).toMatchObject({ travelProposalId: 'route' });
    expect(result.slots[0].startAt).toBeGreaterThanOrEqual(at(565));
  });
  it('多策略避免宽松高优先级任务占满紧截止窗口，所有备选满足硬约束', async () => {
    const high = task('high', 60, { earliestStart: at(540), latestEnd: at(660) });
    high.candidate.urgency = 5;
    const tight = task('tight', 60, { earliestStart: at(540), latestEnd: at(600) });
    const result = await plan(request([high, tight]));
    expect(result.violations).toEqual([]);
    expect(result.slots.map((slot) => slot.taskId)).toEqual(['tight', 'high']);
    for (const alternative of result.alternatives) {
      expect(alternative.slots[0].endAt).toBeLessThanOrEqual(at(600));
      expect(alternative.slots[1].startAt).toBeGreaterThanOrEqual(alternative.slots[0].endAt);
      expect(alternative.slots[1].endAt).toBeLessThanOrEqual(at(660));
    }
  });
  it('过往计划日期不再生成时间段；今天从请求后的准备时间开始', async () => {
    const input = request([task('a')]);
    input.meta.producedAt = at(600) + 30_000;
    expect((await plan(input)).slots[0].startAt).toBeGreaterThanOrEqual(at(606));
    input.date = '2027-01-14';
    const result = await plan(input);
    expect(result.slots).toHaveLength(0);
    expect(result.violations[0]).toMatchObject({ code: 'deadline_risk', blocking: true });
  });
  it('偏好相邻是软约束，存在可行空档时靠近已排目标', async () => {
    const a = task('a', 30, { earliestStart: at(540), latestEnd: at(570) });
    a.candidate.urgency = 5;
    const b = task('b', 30);
    b.candidate.dependencies = [{ targetId: a.taskId, relation: 'prefer_adjacent', minimumGapMin: 5 }];
    const result = await plan(request([a, b]));
    expect(result.violations).toEqual([]);
    expect(result.slots[1].startAt).toBe(at(575));
  });
  it('所有备选去重、任务标识稳定，并标注天气快照不能覆盖未来时段', async () => {
    const a = task('a', 30, { preferredStart: at(850) });
    a.candidate.conditions.weather = ['clear'];
    const input = request([a]);
    input.contextSnapshot.weather!.expiresAt = at(800);
    const result = await plan(input);
    expect(result.alternatives.length).toBeGreaterThanOrEqual(2);
    const times = result.alternatives.map((alternative) => alternative.slots[0].startAt);
    expect(new Set(times).size).toBe(times.length);
    expect(result.alternatives.every((alternative) => alternative.slots[0].slotId === result.slots[0].slotId)).toBe(true);
    expect(result.slots[0].warnings).toContain('天气快照未覆盖完整任务时段，执行前需重新核验');
  });
  it('拒绝重复 taskId，避免计划与持久化映射歧义', async () => {
    await expect(plan(request([task('a'), task('a')]))).rejects.toThrow('重复 taskId');
  });
});
