import type {
  Confidence,
  CommandMeta,
  ContractResult,
  EntityId,
  ExecutionCondition,
  LocationRef,
  Money,
  ResourceRequirement,
  SourceEvidence,
  TaskDependency,
  TimeWindow,
  UnixMs,
  EventMeta,
} from './common';

/** A 识别出的任务；只有 confirmed 状态可以提交给 B。 */
export interface TaskCandidate {
  id: EntityId;
  userId: EntityId;
  dedupeKey: string;
  revision: number;
  title: string;
  description?: string;
  people?: string[];
  carryItems?: string[];
  amount?: Money;
  weatherSensitive?: boolean;
  expectedDurationMin?: number;
  timeWindow: TimeWindow;
  location?: LocationRef;
  dependencies: TaskDependency[];
  resources: ResourceRequirement[];
  conditions: ExecutionCondition;
  importance: 1 | 2 | 3 | 4 | 5;
  urgency: 1 | 2 | 3 | 4 | 5;
  energyDemand: 'low' | 'medium' | 'high';
  geofenceReminderRequested: boolean;
  evidence: SourceEvidence[];
  extractionConfidence: Confidence;
  reviewStatus: 'pending' | 'confirmed' | 'ignored';
  confirmedAt?: UnixMs;
}

export type ConfirmedTaskCandidate = TaskCandidate & {
  reviewStatus: 'confirmed';
  confirmedAt: UnixMs;
};

export interface SubmitConfirmedTasksCommand {
  meta: CommandMeta;
  tasks: ConfirmedTaskCandidate[];
}

export interface TaskIntakeReceipt {
  accepted: Array<{
    candidateId: EntityId;
    taskId: EntityId;
    candidateRevision: number;
  }>;
  rejected: Array<{
    candidateId: EntityId;
    reason: 'duplicate' | 'missing_required_field' | 'invalid_time_window';
    missingFields?: string[];
  }>;
}

/** A 调用、B 实现的任务接收端口。 */
export interface PlanningIntakePort {
  submitConfirmedTasks(
    command: SubmitConfirmedTasksCommand,
  ): Promise<ContractResult<TaskIntakeReceipt>>;
}

export interface TaskClarificationRequest {
  meta: CommandMeta;
  id: EntityId;
  userId: EntityId;
  candidateId: EntityId;
  candidateRevision: number;
  questions: Array<{
    field: string;
    prompt: string;
    required: boolean;
    suggestedValues?: string[];
  }>;
  reason: 'cannot_schedule' | 'ambiguous_dependency' | 'missing_resource';
  expiresAt: UnixMs;
}

export interface TaskClarificationResponse {
  meta: CommandMeta;
  requestId: EntityId;
  userId: EntityId;
  candidateId: EntityId;
  expectedRevision: number;
  updates: Partial<Pick<
    TaskCandidate,
    | 'title' | 'description' | 'people' | 'carryItems' | 'amount'
    | 'weatherSensitive' | 'expectedDurationMin' | 'timeWindow'
    | 'location' | 'dependencies' | 'resources' | 'conditions'
    | 'importance' | 'urgency' | 'energyDemand'
  >>;
}

export interface ClarificationPort {
  requestClarification(
    request: TaskClarificationRequest,
  ): Promise<ContractResult<{ accepted: true }>>;
  applyClarification(
    response: TaskClarificationResponse,
  ): Promise<ContractResult<{ candidate: ConfirmedTaskCandidate }>>;
}

export interface TaskCandidateUpdatedEvent {
  meta: EventMeta;
  userId: EntityId;
  candidate: ConfirmedTaskCandidate;
  previousRevision: number;
}
