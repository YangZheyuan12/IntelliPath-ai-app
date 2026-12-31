import type { ExecutionActionEvent, ExecutionRecord } from './contracts';
import type { TimeSlot } from './types';

/** 平台传输信封，不修改已冻结的跨模块 1.1.0 契约。 */
export interface QueuedExecutionAction {
  event: ExecutionActionEvent;
  slotDate: string;
  expectedUpdatedAt: number;
}

export interface WidgetTask {
  slotId: string;
  date: string;
  userId: string;
  taskId: string;
  planId: string;
  planRevision: number;
  updatedAt: number;
  title: string;
  startAt: number;
  endAt: number | null;
  dayEndAt: number;
  location: string;
  reason: string;
  deferredUntil: number;
}

export interface WidgetSnapshot {
  version: 1;
  generatedAt: number;
  expiresAt: number;
  tasks: WidgetTask[];
}

export type WidgetActionResult = 'applied' | 'duplicate' | 'stale' | 'invalid';
export interface WidgetActionDecision {
  result: WidgetActionResult;
  slot?: TimeSlot;
  record?: ExecutionRecord;
}

export interface WidgetRepository {
  readSnapshot(now: number): Promise<WidgetSnapshot>;
  consume(action: QueuedExecutionAction, now: number): Promise<WidgetActionResult>;
  observe(onChange: () => void, onError: (error: unknown) => void): () => void;
}

export interface WidgetBridge {
  publishWidget(options: { snapshot: WidgetSnapshot }): Promise<void>;
  readExecutionActions(): Promise<{ actions: QueuedExecutionAction[] }>;
  acknowledgeExecutionActions(options: { eventIds: string[] }): Promise<void>;
}
