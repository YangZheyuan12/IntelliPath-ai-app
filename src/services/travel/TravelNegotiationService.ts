import type {
  ConfirmTravelCommand,
  ConfirmedTravelProposal,
  ContractResult,
  TravelPlanRequest,
  TravelPlannerPort,
  TravelProposalSet,
} from '@/domain/contracts';

/** 把“生成候选 → 用户修改条件 → 再计算 → 确认”收口成一个可替换的应用服务。 */
export class TravelNegotiationService {
  constructor(private readonly planner: TravelPlannerPort) {}

  calculate(request: TravelPlanRequest): Promise<ContractResult<TravelProposalSet>> {
    return this.planner.proposeTravel(request);
  }

  revise(request: TravelPlanRequest, changes: Partial<Pick<TravelPlanRequest, 'allowedModes' | 'maxCost' | 'arriveBefore' | 'departureAfter'>>): Promise<ContractResult<TravelProposalSet>> {
    return this.planner.proposeTravel({ ...request, ...changes });
  }

  confirmProposal(command: ConfirmTravelCommand): Promise<ContractResult<ConfirmedTravelProposal>> {
    return this.planner.confirmTravel(command);
  }
}
