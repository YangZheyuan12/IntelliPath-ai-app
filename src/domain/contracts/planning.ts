import type {
  ContractMeta,
  EntityId,
  LocalDate,
  LocationRef,
  UnixMs,
  IanaTimeZone,
} from './common';
import type {
  ContextChangedEvent,
  ContextSnapshot,
  ExecutionActionEvent,
  ReminderPayload,
  TravelProposal,
} from './context';
import type { ConfirmedTaskCandidate, TaskCandidateUpdatedEvent } from './intake';
import type { PersonalContext } from './personalization';

export interface PlanningRequest {
  meta: ContractMeta;
  date: LocalDate;
  timeZone: IanaTimeZone;
  tasks: ConfirmedTaskCandidate[];
  existingSlots: Array<{
    id: EntityId;
    startAt: UnixMs;
    endAt: UnixMs;
    movable: boolean;
  }>;
  personalContext: PersonalContext;
  contextSnapshot: ContextSnapshot;
  confirmedTravel: TravelProposal[];
}

export interface PlannedTaskSlot {
  slotId: EntityId;
  taskId: EntityId;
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

export interface PlanProposal {
  proposalId: EntityId;
  revision: number;
  date: LocalDate;
  slots: PlannedTaskSlot[];
  violations: ConstraintViolation[];
  score: number;
  summaryReasons: string[];
  status: 'draft' | 'confirmed' | 'rejected' | 'superseded';
  generatedAt: UnixMs;
}

export interface ReplanRequest {
  meta: ContractMeta;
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
  basePlanId: EntityId;
  basePlanRevision: number;
  affectedTaskIds: EntityId[];
  alternatives: Array<{
    id: EntityId;
    slots: PlannedTaskSlot[];
    tradeOffs: string[];
    score: number;
  }>;
  recommendedAlternativeId?: EntityId;
  generatedAt: UnixMs;
}

export interface PlanCommittedEvent {
  eventId: string;
  plan: PlanProposal & { status: 'confirmed' };
  reminderPayloads: ReminderPayload[];
  occurredAt: UnixMs;
}

export interface PlanChangedEvent {
  eventId: string;
  planId: EntityId;
  previousRevision: number;
  currentRevision: number;
  changedTaskIds: EntityId[];
  cancelledReminderIds: EntityId[];
  reminderPayloads: ReminderPayload[];
  occurredAt: UnixMs;
}
