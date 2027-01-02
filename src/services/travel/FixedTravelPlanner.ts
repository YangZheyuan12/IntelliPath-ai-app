import type {
  ContractMeta,
  ContractResult,
  ConfirmedTravelProposal,
  ConfirmTravelCommand,
  EntityId,
  TravelPlanRequest,
  TravelPlannerPort,
  TravelProposal,
  TravelProposalSet,
} from '@/domain/contracts';

/** C 模块联调期固定路线适配器；只有 confirmTravel 后方案才变为 confirmed。 */
export class FixedTravelPlanner implements TravelPlannerPort {
  private readonly proposals = new Map<EntityId, TravelProposal>();

  constructor(
    initial: TravelProposal[],
    private readonly createMeta: () => ContractMeta,
  ) {
    initial.forEach((proposal) => this.proposals.set(proposal.id, structuredClone(proposal)));
  }

  async proposeTravel(request: TravelPlanRequest): Promise<ContractResult<TravelProposalSet>> {
    const proposals = [...this.proposals.values()].filter(
      (item) => item.taskId === request.taskId && item.userId === request.userId,
    );
    return {
      ok: true,
      data: {
        requestId: request.meta.requestId,
        revision: Math.max(1, ...proposals.map((item) => item.revision)),
        userId: request.userId,
        proposals,
        recommendedProposalId: proposals[0]?.id,
        generatedAt: request.meta.producedAt,
        expiresAt: request.arriveBefore,
      },
      meta: request.meta,
    };
  }

  async confirmTravel(
    command: ConfirmTravelCommand,
  ): Promise<ContractResult<ConfirmedTravelProposal>> {
    const current = this.proposals.get(command.proposalId);
    if (!current || current.userId !== command.userId
      || current.revision !== command.expectedRevision) {
      return {
        ok: false,
        error: { code: 'STALE_REVISION', message: '出行方案不存在或版本已更新', retryable: false },
        meta: this.createMeta(),
      };
    }
    const confirmed = { ...current, status: 'confirmed' as const };
    this.proposals.set(command.proposalId, confirmed);
    return { ok: true, data: confirmed, meta: this.createMeta() };
  }
}
