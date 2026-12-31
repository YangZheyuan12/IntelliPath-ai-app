import { describe, expect, it } from 'vitest';
import type { ExecutionActionEvent, TimeSlotRepository } from '@/domain';
import type { TimeSlot } from '@/domain/types';
import { TimelineExecutionApplier } from '@/services/context';

const slot: TimeSlot = {
  id: 'slot-1', date: '2026-12-31', startMin: 600, endMin: 660,
  actualStartMin: null, actualEndMin: null, content: '去图书馆', sectionId: null,
  done: false, order: 1, createdAt: 1, updatedAt: 1, deletedAt: null,
  planId: 'plan-1', taskId: 'task-1', sourcePlanRevision: 2, userId: 'user-1', timeZone: 'Asia/Shanghai',
};

function event(action: ExecutionActionEvent['action'] = 'complete'): ExecutionActionEvent {
  return {
    meta: {
      eventId: 'notification:1:complete', eventType: 'execution.action', contractVersion: '1.1.0',
      correlationId: 'flow-1', producedAt: 1_000, producer: 'C', aggregateId: 'plan-1',
      aggregateRevision: 2, occurredAt: Date.parse('2026-12-31T10:10:00+08:00'),
    },
    userId: 'user-1', planId: 'plan-1', taskId: 'task-1', planRevision: 2, action, source: 'notification',
  };
}

function repository(rows: TimeSlot[]): TimeSlotRepository {
  return {
    listByDate: async () => rows,
    listByDateRange: async () => rows,
    listAll: async () => rows,
    upsertMany: async (next) => { rows.splice(0, rows.length, ...next); },
    hardDeleteMany: async () => undefined,
  };
}

describe('TimelineExecutionApplier', () => {
  it('完成通知会把匹配时间段标记完成并记录实际结束分钟', async () => {
    const rows = [structuredClone(slot)];
    const result = await new TimelineExecutionApplier(repository(rows)).apply(event());
    expect(result).toBe('applied');
    expect(rows[0]).toMatchObject({ done: true, actualStartMin: 600, actualEndMin: 610 });
  });

  it('相同计划的已完成时间段不会再次覆盖', async () => {
    const rows = [{ ...slot, done: true }];
    expect(await new TimelineExecutionApplier(repository(rows)).apply(event())).toBe('duplicate');
  });

  it('延后和旧计划事件不修改时间轴', async () => {
    const rows = [structuredClone(slot)];
    expect(await new TimelineExecutionApplier(repository(rows)).apply(event('snooze_15m'))).toBe('ignored');
    expect(await new TimelineExecutionApplier(repository(rows)).apply({ ...event(), planRevision: 1 })).toBe('ignored');
    expect(rows[0].done).toBe(false);
  });
});
