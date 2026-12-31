import { describe, expect, it } from 'vitest';
import type { CommandMeta, TravelPlanRequest } from '@/domain/contracts';
import { MockTravelPlanner } from '../MockTravelPlanner';

const meta = {
  contractVersion: '1.1.0' as const,
  requestId: 'request-1',
  correlationId: 'request-1',
  producedAt: 1_700_000_000_000,
  producer: 'C' as const,
};

function request(overrides: Partial<TravelPlanRequest> = {}): TravelPlanRequest {
  return {
    meta,
    userId: 'user-1',
    timeZone: 'Asia/Shanghai',
    taskId: 'task-1',
    origin: { label: '宿舍', resolution: 'raw_text' },
    destination: { label: '图书馆', resolution: 'raw_text' },
    arriveBefore: meta.producedAt + 90 * 60_000,
    allowedModes: ['walk', 'bike', 'bus', 'drive'],
    maxCost: 10,
    currency: 'CNY',
    companionRequired: false,
    weather: {
      condition: 'rain',
      precipitationProbability: 0.8,
      observedAt: meta.producedAt,
      expiresAt: meta.producedAt + 60 * 60_000,
    },
    ...overrides,
  };
}

describe('MockTravelPlanner', () => {
  it('按约束生成多个候选并将天气风险写入理由', async () => {
    const planner = new MockTravelPlanner();
    const result = await planner.proposeTravel(request({ allowedModes: ['walk', 'bus', 'drive'] }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.proposals.length).toBe(3);
    expect(result.data.recommendedProposalId).toBe(result.data.proposals[0].id);
    expect(result.data.proposals.find((proposal) => proposal.mode === 'walk')?.weatherRisk).toBe('high');
    expect(result.data.proposals[0].reasons[0]).toContain('优先推荐');
  });

  it('预算、最长时长和禁用方式会过滤候选', async () => {
    const planner = new MockTravelPlanner();
    const result = await planner.proposeTravel(request({
      allowedModes: ['walk', 'bike', 'bus', 'drive'],
      maxCost: 0,
      constraints: { avoidModes: ['walk'], maxDurationMin: 1 },
    }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.proposals).toEqual([]);
  });

  it('重新计算会递增版本，旧候选不能确认', async () => {
    const planner = new MockTravelPlanner();
    const first = await planner.proposeTravel(request());
    expect(first.ok).toBe(true);
    if (!first.ok || first.data.proposals.length === 0) return;
    const proposal = first.data.proposals[0];
    const second = await planner.proposeTravel(request({ meta: { ...meta, requestId: 'request-2', correlationId: 'request-2' } }));
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.data.revision).toBe(first.data.revision + 1);

    const command: CommandMeta = { ...meta, requestId: 'confirm-1', correlationId: 'request-1', idempotencyKey: 'idem-1' };
    const stale = await planner.confirmTravel({
      meta: command,
      userId: 'user-1',
      proposalId: proposal.id,
      proposalSetRevision: first.data.revision,
      expectedRevision: proposal.revision,
    });
    expect(stale.ok).toBe(false);
    if (stale.ok) return;
    expect(stale.error.code).toBe('STALE_REVISION');
  });

  it('确认当前候选后返回 confirmed，供 B 作为排程约束', async () => {
    const planner = new MockTravelPlanner();
    const proposed = await planner.proposeTravel(request());
    expect(proposed.ok).toBe(true);
    if (!proposed.ok || proposed.data.proposals.length === 0) return;
    const proposal = proposed.data.proposals[0];
    const result = await planner.confirmTravel({
      meta: { ...meta, requestId: 'confirm-2', correlationId: proposal.requestId, idempotencyKey: 'idem-2' },
      userId: 'user-1',
      proposalId: proposal.id,
      proposalSetRevision: proposed.data.revision,
      expectedRevision: proposal.revision,
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.status).toBe('confirmed');
  });

  it('把路程缓冲计入出发时间和解释理由', async () => {
    const planner = new MockTravelPlanner();
    const result = await planner.proposeTravel(request({
      allowedModes: ['bus'],
      constraints: { bufferMin: 5 },
    }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.proposals[0].reasons.some((reason) => reason.includes('5 分钟路程缓冲'))).toBe(true);
  });
});
