import type { CommitPlanCommand, CommitReplanCommand, ReplanRequest, ReplanProposal, PlanChangedEvent, PlannedTaskSlot, PlanCommittedEvent, PlanningRequest, PlanProposal, ReminderPayload } from './contracts';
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
  replanDraft?: StoredReplanDraft;
  replanHistory?: ReplanConfirmation[];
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
  readReplanState(userId: string, planId: string): Promise<{ record: PlanningRecord; existing: TimeSlot[] }>;
  saveReplanDraft(userId: string, planId: string, draft: StoredReplanDraft): Promise<void>;
  commitReplan(command: CommitReplanCommand, prepare: (record: PlanningRecord, draft: StoredReplanDraft, existing: TimeSlot[]) => ReplanCommitReceipt): Promise<ReplanCommitReceipt>;
  commit(
    command: CommitPlanCommand,
    select: (record: PlanningRecord) => DraftSelection,
    prepare: (record: PlanningRecord, selection: DraftSelection, existing: TimeSlot[]) => PlanCommitReceipt,
  ): Promise<PlanCommitReceipt>;
}

/** 重排使用已有公共 DTO；补充输入只在 B 内部使用，后续由 A/C/D 适配器提供。 */
export interface ReplanInputs {
  personalContext?: PlanningRequest['personalContext'];
  contextSnapshot?: PlanningRequest['contextSnapshot'];
  confirmedTravel?: PlanningRequest['confirmedTravel'];
  addedTasks?: PlanningRequest['tasks'];
  cancelledTaskIds?: string[];
  delay?: { taskId: string; notBefore: number };
}

export interface StoredReplanDraft {
  proposal: ReplanProposal;
  request: PlanningRequest;
  trigger: ReplanRequest['trigger'];
  lockedTaskIds: string[];
  delay?: ReplanInputs['delay'];
  timelineFingerprint: string;
  /** 已确认的任务延后下界，后续重排不得静默撤销。 */
  notBeforeByTask?: Record<string, number>;
}

export interface ReplanCommitReceipt {
  event: PlanChangedEvent;
  /** 更新已有槽位（包括软删除），不得覆盖他人的记录。 */
  updatedSlots: TimeSlot[];
  addedSlots: TimeSlot[];
  reminderPayloads: ReminderPayload[];
}

export interface ReplanConfirmation {
  command: CommitReplanCommand;
  draft: StoredReplanDraft;
  receipt: ReplanCommitReceipt;
}

export const currentPlan = (record: PlanningRecord): PlanProposal =>
  record.replanHistory?.[record.replanHistory.length - 1]?.receipt.event.plan ?? record.confirmation?.receipt.event.plan ?? record.proposal;
export const currentRequest = (record: PlanningRecord): PlanningRequest =>
  record.replanHistory?.[record.replanHistory.length - 1]?.draft.request ?? record.request;
export const currentReminders = (record: PlanningRecord): ReminderPayload[] =>
  record.replanHistory?.[record.replanHistory.length - 1]?.receipt.reminderPayloads ?? record.confirmation?.receipt.reminderPayloads ?? [];

/** 只允许在生成时观察到的时间轴上确认，避免已完成/改动的槽位被旧预演覆盖。 */
export function timelineFingerprint(slots: readonly TimeSlot[]): string {
  return JSON.stringify([...slots].sort((a, b) => a.id.localeCompare(b.id)).map((slot) => [
    slot.id, slot.date, slot.startMin, slot.endMin, slot.actualStartMin ?? null, slot.actualEndMin ?? null,
    slot.done, slot.deletedAt ?? null, slot.updatedAt, slot.createdAt, slot.order, slot.content, slot.sectionId,
    slot.planId, slot.taskId, slot.userId, slot.sourcePlanRevision, slot.timeZone, slot.locationLabel,
    slot.seriesId, slot.planningReasons,
  ]));
}
