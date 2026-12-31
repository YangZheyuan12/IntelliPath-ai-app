import type { ExecutionRecord } from '@/domain/contracts';
import type { TimeSlot } from '@/domain/types';
import type { WidgetSnapshot, WidgetTask } from '@/domain/widget';

/** 手工时间段遵循设备本地时区，智能时间段保留计划的 IANA 时区。 */
export function slotInstant(slot: TimeSlot, minute: number): number {
  const [year, month, day] = slot.date.split('-').map(Number);
  if (!slot.timeZone) return new Date(year, month - 1, day, 0, minute).getTime();
  const target = Date.UTC(year, month - 1, day, 0, minute);
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: slot.timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  let instant = target;
  for (let i = 0; i < 3; i++) {
    const parts = Object.fromEntries(formatter.formatToParts(instant).map(p => [p.type, p.value]));
    const local = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
    const correction = target - local;
    if (!correction) return instant;
    instant += correction;
  }
  return Number.NaN; // 夏令时跳跃中不存在的本地时间不导出到组件。
}

export function projectWidgetTask(slot: TimeSlot): WidgetTask {
  return {
    slotId: slot.id, date: slot.date, userId: slot.userId ?? 'local-device',
    taskId: slot.taskId ?? slot.id, planId: slot.planId ?? `local:${slot.id}`,
    planRevision: slot.sourcePlanRevision ?? 0, updatedAt: slot.updatedAt,
    title: slot.content, startAt: slotInstant(slot, slot.startMin),
    endAt: slot.endMin > slot.startMin ? slotInstant(slot, slot.endMin) : null,
    dayEndAt: slotInstant(slot, 1440), location: slot.locationLabel || '未设置地点',
    reason: slot.planningReasons?.join('；') || '按已确认的时间轴安排', deferredUntil: 0,
  };
}

export function buildWidgetSnapshot(slots: TimeSlot[], records: ExecutionRecord[], now: number): WidgetSnapshot {
  const tasks: WidgetTask[] = [];
  for (const slot of slots) {
    if (slot.done || slot.deletedAt != null) continue;
    let task: WidgetTask;
    try { task = projectWidgetTask(slot); } catch { continue; }
    if (!Number.isFinite(task.startAt) || !Number.isFinite(task.dayEndAt) ||
        task.dayEndAt <= now || task.startAt > now + 48 * 60 * 60_000) continue;
    const last = records.filter(r => r.source === 'widget' && r.userId === task.userId &&
      r.taskId === task.taskId && r.planId === task.planId && r.planRevision === task.planRevision &&
      r.plannedStartAt === task.startAt && r.actualActionAt >= slot.updatedAt)
      .sort((a, b) => b.actualActionAt - a.actualActionAt)[0];
    if (last?.action === 'snooze_15m') task.deferredUntil = last.actualActionAt + 15 * 60_000;
    tasks.push(task);
  }
  tasks.sort((a, b) => a.startAt - b.startAt || a.slotId.localeCompare(b.slotId));
  return { version: 1, generatedAt: now, expiresAt: now + 48 * 60 * 60_000, tasks: tasks.slice(0, 100) };
}
