import type {
  Confidence,
  CommandMeta,
  ContractMeta,
  ContractResult,
  EntityId,
  IanaTimeZone,
  LocalDate,
  MinuteOfDay,
  UnixMs,
  EventMeta,
} from './common';
import type { ExecutionActionEvent } from './context';

export interface HealthStateSummary {
  level: 'low' | 'normal' | 'good';
  sleepQuality?: 'poor' | 'fair' | 'good';
  fatigueRisk: 'low' | 'medium' | 'high';
  confidence: Confidence;
  sampledAt: UnixMs;
  expiresAt: UnixMs;
  explanation: string[];
}

export interface PersonalContext {
  userId: EntityId;
  revision: number;
  strategy: 'balanced' | 'work_focused' | 'life_focused' | 'custom';
  workWeight: number;
  restWeight: number;
  exerciseWeight: number;
  socialWeight: number;
  preferredFocusWindows: Array<{ startMin: MinuteOfDay; endMin: MinuteOfDay }>;
  protectedRestWindows: Array<{ startMin: MinuteOfDay; endMin: MinuteOfDay }>;
  currentHealth?: HealthStateSummary;
  validUntil: UnixMs;
}

export interface PersonalContextQuery {
  meta: ContractMeta;
  userId: EntityId;
  date: LocalDate;
  timeZone: IanaTimeZone;
}

/** B 调用、D 实现的个人状态端口。 */
export interface PersonalContextProvider {
  getPersonalContext(query: PersonalContextQuery): Promise<ContractResult<PersonalContext>>;
}

export interface ReminderPreferenceSnapshot {
  userId: EntityId;
  timeZone: IanaTimeZone;
  revision: number;
  quietWindows: Array<{ startMin: MinuteOfDay; endMin: MinuteOfDay }>;
  allowSound: boolean;
  allowVibration: boolean;
  allowGeofenceReminder: boolean;
  maximumDailyInterruptions: number;
  validUntil: UnixMs;
}

export interface ReminderPreferenceQuery {
  meta: ContractMeta;
  userId: EntityId;
  date: LocalDate;
  timeZone: IanaTimeZone;
}

export interface ReminderPreferenceProvider {
  getReminderPreferences(
    query: ReminderPreferenceQuery,
  ): Promise<ContractResult<ReminderPreferenceSnapshot>>;
}

export interface ExecutionRecord {
  id: EntityId;
  userId: EntityId;
  sourceEventId: string;
  idempotencyKey: string;
  taskId: EntityId;
  planId: EntityId;
  planRevision: number;
  plannedStartAt?: UnixMs;
  plannedEndAt?: UnixMs;
  actualActionAt: UnixMs;
  actualStartAt?: UnixMs;
  actualEndAt?: UnixMs;
  action: ExecutionActionEvent['action'];
  source: ExecutionActionEvent['source'];
  contextSnapshotId?: EntityId;
}

/** C/B 调用、D 实现的执行学习端口。 */
export interface ExecutionLearningPort {
  recordExecution(
    command: RecordExecutionCommand,
  ): Promise<ContractResult<{ stored: true }>>;
}

export interface RecordExecutionCommand {
  meta: CommandMeta;
  record: ExecutionRecord;
}

export interface RhythmInsight {
  id: EntityId;
  userId: EntityId;
  insightType: 'duration_estimate' | 'focus_window' | 'snooze_pattern' | 'recovery_need';
  taskCategory?: string;
  conclusion: string;
  evidenceCount: number;
  confidence: Confidence;
  status: 'proposed' | 'accepted' | 'rejected' | 'expired';
  createdAt: UnixMs;
}

export interface RhythmInsightDecisionCommand {
  meta: CommandMeta;
  userId: EntityId;
  insightId: EntityId;
  decision: 'accepted' | 'rejected';
}

export interface RhythmInsightPort {
  decideInsight(
    command: RhythmInsightDecisionCommand,
  ): Promise<ContractResult<RhythmInsight>>;
}

export interface PersonalContextChangedEvent {
  meta: EventMeta;
  userId: EntityId;
  context: PersonalContext;
  previousRevision: number;
  currentRevision: number;
  changedFields: string[];
}
