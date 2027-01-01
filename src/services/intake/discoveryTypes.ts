// A 分支尚无 domain/contracts，以下类型按团队 v1.1.0 裁剪。合入公共契约后改为类型导入。
export type EntityId = string;
export type UnixMs = number;
export type LocalDate = string; // YYYY-MM-DD
export type MinuteOfDay = number; // 0—1439
export type IanaTimeZone = string; // 例如 Asia/Shanghai
export type Confidence = number; // 0—1

export interface Money {
  amount: number;
  currency: string;
}

export interface ContractMeta {
  contractVersion: '1.1.0';
  requestId: string;
  correlationId: string;
  producedAt: UnixMs;
  producer: 'A' | 'B' | 'C' | 'D';
}

export interface CommandMeta extends ContractMeta {
  idempotencyKey: string;
}

export interface SourceEvidence {
  sourceType:
    | 'manual'
    | 'share_text'
    | 'share_image'
    | 'calendar'
    | 'email'
    | 'sms'
    | 'chat'
    | 'order'
    | 'express'
    | 'campus_service';
  sourceApp?: string;
  sourceRecordId?: string;
  excerpt: string;
  capturedAt: UnixMs;
  confidence: Confidence;
}

export interface LocationRef {
  label: string;
  address?: string;
  latitude?: number;
  longitude?: number;
  placeId?: string;
  resolution: 'raw_text' | 'resolved' | 'user_confirmed';
}

export interface TimeWindow {
  earliestStart?: UnixMs;
  latestEnd?: UnixMs;
  preferredStart?: UnixMs;
}

export interface TaskDependency {
  targetId: EntityId;
  relation: 'finish_before_start' | 'start_together' | 'prefer_adjacent';
  minimumGapMin?: number;
}

export interface ResourceRequirement {
  type: 'computer' | 'network';
  label: string;
  required: boolean;
}

export interface ExecutionCondition {
  environment?: 'indoor' | 'outdoor' | 'either';
  weather?: Array<'clear' | 'cloudy' | 'rain' | 'snow' | 'any'>;
  device?: Array<'computer' | 'phone' | 'tablet' | 'none'>;
  needsNetwork?: boolean;
}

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
    reason: string;
    missingFields?: string[];
  }>;
}
