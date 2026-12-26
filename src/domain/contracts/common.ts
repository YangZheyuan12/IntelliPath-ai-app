/** 四模块公共契约版本。破坏性变更必须升级主版本。 */
export type ContractVersion = '1.0.0';

export type ContractProducer = 'A' | 'B' | 'C' | 'D';
export type EntityId = string;
export type UnixMs = number;
export type LocalDate = string;
export type MinuteOfDay = number;
export type IanaTimeZone = string;
export type Confidence = number;

/** 每次跨模块调用携带的追踪与版本信息。 */
export interface ContractMeta {
  contractVersion: ContractVersion;
  requestId: string;
  correlationId: string;
  producedAt: UnixMs;
  producer: ContractProducer;
}

export type ContractErrorCode =
  | 'CONTRACT_VERSION_UNSUPPORTED'
  | 'VALIDATION_FAILED'
  | 'DUPLICATE_REQUEST'
  | 'STALE_REVISION'
  | 'TASK_NOT_CONFIRMED'
  | 'TASK_INFORMATION_INCOMPLETE'
  | 'PLAN_NOT_FOUND'
  | 'PLAN_CONFLICT'
  | 'LOCATION_UNRESOLVED'
  | 'CONTEXT_EXPIRED'
  | 'WEATHER_UNAVAILABLE'
  | 'ROUTE_UNAVAILABLE'
  | 'PERMISSION_DENIED'
  | 'REMINDER_SCHEDULE_FAILED'
  | 'GEOFENCE_LIMIT_REACHED'
  | 'HEALTH_DATA_STALE'
  | 'PERSONAL_CONTEXT_UNAVAILABLE'
  | 'PERSISTENCE_FAILED'
  | 'UNKNOWN_ERROR';

export interface ContractError {
  code: ContractErrorCode;
  message: string;
  retryable: boolean;
  field?: string;
  details?: Record<string, unknown>;
}

export type ContractResult<T> =
  | { ok: true; data: T; meta: ContractMeta }
  | { ok: false; error: ContractError; meta: ContractMeta };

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
  type: 'computer' | 'network' | 'document' | 'person' | 'vehicle' | 'custom';
  label: string;
  required: boolean;
}

export interface ExecutionCondition {
  environment?: 'indoor' | 'outdoor' | 'either';
  weather?: Array<'clear' | 'cloudy' | 'rain' | 'snow' | 'any'>;
  device?: Array<'computer' | 'phone' | 'tablet' | 'none'>;
  needsNetwork?: boolean;
}
