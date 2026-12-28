import type {
  CommandMeta,
  ContractMeta,
  ContractResult,
  EntityId,
  EventMeta,
  IanaTimeZone,
  LocalDate,
  LocationRef,
  SourceEvidence,
  UnixMs,
} from './common';
import type {
  ConfirmedTravelProposal,
  ContextChangedEvent,
  ContextSnapshot,
  ExecutionActionEvent,
} from './context';
import type { ConfirmedTaskCandidate, TaskCandidateUpdatedEvent } from './intake';
import type { PersonalContext } from './personalization';

export interface PlanningTaskInput {
  taskId: EntityId;
  candidateId: EntityId;
  candidateRevision: number;
  candidate: Omit<ConfirmedTaskCandidate, 'evidence'>;
  evidenceSummary?: Array<Pick<SourceEvidence, 'excerpt' | 'confidence'>>;
}

export interface PlanningRequest {
  meta: ContractMeta;
  userId: EntityId;
  date: LocalDate;
  timeZone: IanaTimeZone;
  tasks: PlanningTaskInput[];
  existingSlots: Array<{
    id: EntityId;
    taskId?: EntityId;
    planId?: EntityId;
    revision?: number;
    date: LocalDate;
    startAt: UnixMs;
    endAt?: UnixMs;
    movable: boolean;
  }>;
  personalContext: PersonalContext;
  contextSnapshot: ContextSnapshot;
  confirmedTravel: ConfirmedTravelProposal[];
}

export interface PlannedTaskSlot {
  slotId: EntityId;
  taskId: EntityId;
  content: string;
  sectionId?: string | null;
  startAt: UnixMs;
  endAt: UnixMs;
  location?: LocationRef;
  travelProposalId?: EntityId;
  score: number;
  reasons: string[];
  warnings: string[];
}

export interface ConstraintViolation {
  code:
    | 'time_conflict'
    | 'deadline_risk'
    | 'dependency_violation'
    | 'resource_unavailable'
    | 'condition_unsatisfied'
    | 'travel_time_insufficient'
    | 'rest_boundary_violation';
  taskIds: EntityId[];
  message: string;
  blocking: boolean;
}

export interface PlanAlternative {
  id: EntityId;
  slots: PlannedTaskSlot[];
  tradeOffs: string[];
  score: number;
}

export interface PlanProposal {
  planId: EntityId;
  proposalId: EntityId;
  userId: EntityId;
  revision: number;
  date: LocalDate;
  timeZone: IanaTimeZone;
  slots: PlannedTaskSlot[];
  alternatives: PlanAlternative[];
  recommendedAlternativeId?: EntityId;
  alternativeShortfallReason?: string;
  violations: ConstraintViolation[];
  score: number;
  summaryReasons: string[];
  status: 'draft' | 'confirmed' | 'rejected' | 'superseded';
  generatedAt: UnixMs;
}

export interface ReplanRequest {
  meta: ContractMeta;
  userId: EntityId;
  currentPlanId: EntityId;
  expectedPlanRevision: number;
  trigger:
    | { type: 'context_changed'; event: ContextChangedEvent }
    | { type: 'execution_action'; event: ExecutionActionEvent }
    | { type: 'task_updated'; event: TaskCandidateUpdatedEvent }
    | { type: 'user_request'; reason: string };
  keepCompletedSlots: true;
}

export interface ReplanProposal {
  proposalId: EntityId;
  userId: EntityId;
  basePlanId: EntityId;
  basePlanRevision: number;
  date: LocalDate;
  timeZone: IanaTimeZone;
  affectedTaskIds: EntityId[];
  alternatives: PlanAlternative[];
  recommendedAlternativeId?: EntityId;
  alternativeShortfallReason?: string;
  generatedAt: UnixMs;
}

export interface CommitPlanCommand {
  meta: CommandMeta;
  userId: EntityId;
  planId: EntityId;
  proposalId: EntityId;
  alternativeId?: EntityId;
  expectedPlanRevision: number;
}

export interface CommitReplanCommand {
  meta: CommandMeta;
  userId: EntityId;
  planId: EntityId;
  basePlanRevision: number;
  proposalId: EntityId;
  alternativeId: EntityId;
}

export interface PlanQuery {
  meta: ContractMeta;
  userId: EntityId;
  planId: EntityId;
}

export interface PlanCommittedEvent {
  meta: EventMeta;
  userId: EntityId;
  plan: PlanProposal & { status: 'confirmed' };
}

export interface PlanChangedEvent {
  meta: EventMeta;
  userId: EntityId;
  planId: EntityId;
  plan: PlanProposal & { status: 'confirmed' };
  previousRevision: number;
  currentRevision: number;
  changedTaskIds: EntityId[];
  cancelledReminderIds: EntityId[];
}

/** B 模块对外的统一排程端口。 */
export interface PlanningPort {
  generatePlan(request: PlanningRequest): Promise<ContractResult<PlanProposal>>;
  replan(request: ReplanRequest): Promise<ContractResult<ReplanProposal>>;
  commitPlan(command: CommitPlanCommand): Promise<ContractResult<PlanCommittedEvent>>;
  commitReplan(command: CommitReplanCommand): Promise<ContractResult<PlanChangedEvent>>;
  getPlan(query: PlanQuery): Promise<ContractResult<PlanProposal>>;
}
