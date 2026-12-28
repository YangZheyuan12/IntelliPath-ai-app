import { describe, expect, it, vi } from 'vitest';
import { PlanningService, type PlanningEngine } from '@/services/planning';
import {
  confirmedTaskCandidateFixture,
  contextSnapshotFixture,
  personalContextFixture,
  planProposalFixture,
} from '@/domain/contracts/__fixtures__';
import type { PlanningRequest } from '@/domain/contracts';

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
