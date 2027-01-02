import { describe, expect, it, vi } from 'vitest';
import { PlanningService, type PlanningEngine } from '@/services/planning';
import {
  confirmedTaskCandidateFixture,
  contextSnapshotFixture,
  personalContextFixture,
  planProposalFixture,
} from '@/domain/contracts/__fixtures__';
import type { PlanningRequest } from '@/domain/contracts';
import { MvpPlanningEngine } from '../MvpPlanningEngine';

function makeRequest(): PlanningRequest {
  return {
    meta: {
      contractVersion: '1.1.0',
      requestId: 'request-1',
      correlationId: 'correlation-1',
      producedAt: contextSnapshotFixture.capturedAt,
      producer: 'B',
    },
    userId: 'user-demo',
    date: '2027-01-15',
    timeZone: 'Asia/Shanghai',
    tasks: [{
      taskId: 'task-report-1',
      candidateId: confirmedTaskCandidateFixture.id,
      candidateRevision: confirmedTaskCandidateFixture.revision,
      candidate: confirmedTaskCandidateFixture,
    }],
    existingSlots: [],
    personalContext: personalContextFixture,
    contextSnapshot: contextSnapshotFixture,
    confirmedTravel: [],
  };
}

describe('PlanningService 契约守卫', () => {
  it('高疲劳时任务间保留恢复时间；过期摘要不参与', async () => {
    const request = structuredClone(makeRequest());
    for (const item of request.tasks) {
      item.candidate.resources = [];
      item.candidate.conditions.needsNetwork = false;
      item.candidate.timeWindow = {};
      item.candidate.expectedDurationMin = 30;
    }
    request.tasks.push({ ...structuredClone(request.tasks[0]), taskId: 'second' });
    request.personalContext.currentHealth = { level: 'low', fatigueRisk: 'high', confidence: 0.8, sampledAt: request.meta.producedAt, expiresAt: request.meta.producedAt + 86_400_000, explanation: [] };
    const engine = new MvpPlanningEngine({ newId: (prefix) => prefix, now: () => request.meta.producedAt });
    const fatigued = await engine.propose(request);
    expect(fatigued.slots).toHaveLength(2);
    expect(fatigued.slots[1].startAt - fatigued.slots[0].endAt).toBeGreaterThanOrEqual(15 * 60_000);
    request.personalContext.currentHealth.expiresAt = request.meta.producedAt;
    const expired = await engine.propose(request);
    expect(expired.slots[1].startAt).toBe(expired.slots[0].endAt);
  });

  it('整体延后方案也必须遵守任务截止时间', async () => {
    const request = structuredClone(makeRequest());
    request.tasks[0].candidate.resources = [];
    request.tasks[0].candidate.timeWindow = {};
    const engine = new MvpPlanningEngine({ newId: (prefix) => prefix, now: () => request.meta.producedAt });
    const first = await engine.propose(request);
    request.tasks[0].candidate.timeWindow.latestEnd = first.slots[0].endAt;
    expect((await engine.propose(request)).alternatives).toHaveLength(1);
  });
  it('有效输入才会进入排程内核', async () => {
    const engine: PlanningEngine = {
      propose: vi.fn().mockResolvedValue(planProposalFixture),
      replan: vi.fn(),
    };
    const service = new PlanningService(engine);
    expect(await service.propose(makeRequest())).toEqual(planProposalFixture);
    expect(engine.propose).toHaveBeenCalledOnce();
  });

  it('过期环境快照不会进入排程内核', async () => {
    const engine: PlanningEngine = { propose: vi.fn(), replan: vi.fn() };
    const service = new PlanningService(engine);
    const request = makeRequest();
    request.meta = { ...request.meta, producedAt: request.contextSnapshot.expiresAt };
    await expect(service.propose(request)).rejects.toThrow('环境快照已过期');
    expect(engine.propose).not.toHaveBeenCalled();
  });
});
