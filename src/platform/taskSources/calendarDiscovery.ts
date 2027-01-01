import type { TimeSlotRepository } from '@/domain/ports';
import { interpret, localDay, redact, type Report } from '@/services/intake/discovery';

// 只读取用户允许的本机时间轴。提取准备工作，不重复创建日历事件本身。
export async function upcoming(
  slots: Pick<TimeSlotRepository, 'listByDateRange'>,
  user: string,
  now: number,
  allowed: boolean,
): Promise<Report> {
  const report: Report = { items: [], warnings: [] };
  if (!allowed) return report;
  for (const slot of await slots.listByDateRange(localDay(now), localDay(now + 6 * 86400000))) {
    const before = Date.parse(slot.date + 'T00:00:00+08:00') + slot.startMin * 60000;
    if (slot.deletedAt != null || slot.done || !Number.isFinite(before) || before <= now) continue;
    const text = redact(slot.content);
    const clauses =
      text.match(
        /(?:课前|会前|提前|记得|请|需)(?:要)?(?:打印|准备|携带|带上|提交|预习|阅读)[^。；，\n]{1,70}/g,
      ) ?? [];
    for (const quote of clauses) {
      if (/取消|无需|不用|已经|不必|改期|延期/.test(text)) continue;
      const part = interpret(
        user,
        { kind: 'calendar', record: slot.id, text, capturedAt: now, before },
        { tasks: [{ key: 'prep', title: quote, quote, confidence: 0.8 }] },
      );
      report.items.push(...part.items);
    }
  }
  return report;
}
