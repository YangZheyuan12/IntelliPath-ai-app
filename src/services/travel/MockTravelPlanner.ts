import type {
  ConfirmTravelCommand,
  ConfirmedTravelProposal,
  ContractResult,
  TravelPlanRequest,
  TravelPlannerPort,
  TravelProposalSet,
} from '@/domain/contracts';
import { newId } from '@/services/idService';
import { buildTravelProposal, scoreTravelProposal, type TravelMode } from './travelMath';

interface CurrentProposalSet {
  set: TravelProposalSet;
  request: TravelPlanRequest;
}

/** 纯前端的排程演示器：约束过滤、候选排序、版本检查都在本地完成。 */
export class MockTravelPlanner implements TravelPlannerPort {
  private readonly currentSets = new Map<string, CurrentProposalSet>();

  async proposeTravel(request: TravelPlanRequest): Promise<ContractResult<TravelProposalSet>> {
    const key = `${request.userId}:${request.taskId}`;
    const previous = this.currentSets.get(key);
    const revision = (previous?.set.revision ?? 0) + 1;
    const avoidModes = new Set(request.constraints?.avoidModes ?? []);
    const allowedModes = [...new Set(request.allowedModes)].filter((mode) => !avoidModes.has(mode));
    const candidates = allowedModes
      .map((mode) => buildTravelProposal({ request, mode, revision, id: newId('travel') }))
      .filter((proposal) => (
        (request.maxCost === undefined || (proposal.estimatedCost ?? 0) <= request.maxCost)
        && (request.constraints?.maxDurationMin === undefined || proposal.durationMin <= request.constraints.maxDurationMin)
        && (request.departureAfter === undefined || proposal.departAt >= request.departureAfter)
      ))
      .sort((left, right) => scoreTravelProposal(left, request) - scoreTravelProposal(right, request));
    const proposals = candidates.map((proposal, index) => ({
      ...proposal,
      reasons: index === 0 ? ['综合时间、费用与天气后优先推荐', ...proposal.reasons] : proposal.reasons,
    }));
    const set: TravelProposalSet = {
      requestId: request.meta.requestId,
      revision,
      userId: request.userId,
      proposals,
      recommendedProposalId: proposals[0]?.id,
      generatedAt: request.meta.producedAt,
      expiresAt: request.arriveBefore,
    };
    this.currentSets.set(key, { set, request });
    return { ok: true, data: set, meta: request.meta };
  }

  async confirmTravel(command: ConfirmTravelCommand): Promise<ContractResult<ConfirmedTravelProposal>> {
    const matching = [...this.currentSets.values()].find((item) => item.set.userId === command.userId
      && item.set.revision === command.proposalSetRevision);
    const proposal = matching?.set.proposals.find((item) => item.id === command.proposalId);
    if (!matching || !proposal || proposal.revision !== command.expectedRevision || proposal.status !== 'proposed') {
      return {
        ok: false,
        error: { code: 'STALE_REVISION', message: '出行方案不存在或版本已更新，请重新计算', retryable: true },
        meta: command.meta,
      };
    }
    const confirmed = { ...proposal, status: 'confirmed' as const };
    matching.set.proposals = matching.set.proposals.map((item) => item.id === confirmed.id ? confirmed : item);
    return { ok: true, data: confirmed, meta: command.meta };
  }
}

export function isTravelMode(value: string): value is TravelMode {
  return value === 'walk' || value === 'bike' || value === 'bus' || value === 'drive';
}
