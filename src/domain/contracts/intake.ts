import type {
  Confidence,
  ContractMeta,
  ContractResult,
  EntityId,
  ExecutionCondition,
  LocationRef,
  ResourceRequirement,
  SourceEvidence,
  TaskDependency,
  TimeWindow,
  UnixMs,
} from './common';

/** A 识别出的任务；只有 confirmed 状态可以提交给 B。 */
export interface TaskCandidate {
  id: EntityId;
  revision: number;
  title: string;
  description?: string;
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
  meta: ContractMeta;
  tasks: ConfirmedTaskCandidate[];
}

export interface TaskIntakeReceipt {
  accepted: Array<{ candidateId: EntityId; planningTaskId: EntityId }>;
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
  id: EntityId;
  candidateId: EntityId;
  candidateRevision: number;
  questions: Array<{
    field: string;
    prompt: string;
    required: boolean;
    suggestedValues?: string[];
  }>;
  reason: 'cannot_schedule' | 'ambiguous_dependency' | 'missing_resource';
}

export interface TaskCandidateUpdatedEvent {
  eventId: string;
  candidate: ConfirmedTaskCandidate;
  previousRevision: number;
  occurredAt: UnixMs;
}
