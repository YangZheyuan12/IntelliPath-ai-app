import type { CommitPlanCommand, PlannedTaskSlot, PlanCommittedEvent, PlanningRequest, PlanProposal, ReminderPayload } from './contracts';
import type { TimeSlot } from './types';

/** B 内部持久化模型，不扩展四模块公共 DTO。 */
export interface PlanCommitReceipt {
  event: PlanCommittedEvent;
  timeSlots: TimeSlot[];
  reminderPayloads: ReminderPayload[];
}

export interface PlanConfirmation {
  fingerprint: string;
  receipt: PlanCommitReceipt;
}

export interface PlanningRecord {
  id: string; // planId
  userId: string;
  date: string;
  status: 'draft' | 'confirmed';
  /** 不可变的生成基线，供确认复核、版本追溯及后续重排使用。 */
  request: PlanningRequest;
  proposal: PlanProposal;
  idempotencyKey?: string;
  confirmation?: PlanConfirmation;
}

export interface DraftSelection {
  fingerprint: string;
  slots: PlannedTaskSlot[];
  alternativeId?: string;
}

/**
 * 同一事务读取草稿/当前时间轴、执行纯同步复核、写入确认计划与新增槽位。
 * select/prepare 不应调用外部模块或进行异步 I/O。
 */
export interface PlanningRepository {
  addDraft(record: PlanningRecord): Promise<void>;
  get(userId: string, planId: string): Promise<PlanningRecord | undefined>;
  listConfirmedByDate(userId: string, date: string): Promise<PlanningRecord[]>;
  commit(
    command: CommitPlanCommand,
    select: (record: PlanningRecord) => DraftSelection,
    prepare: (record: PlanningRecord, selection: DraftSelection, existing: TimeSlot[]) => PlanCommitReceipt,
  ): Promise<PlanCommitReceipt>;
}
