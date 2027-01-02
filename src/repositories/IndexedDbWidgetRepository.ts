import { liveQuery } from 'dexie';
import type { QueuedExecutionAction, WidgetActionResult, WidgetRepository } from '@/domain/widget';
import { buildWidgetSnapshot } from '@/services/context/widgetProjection';
import { decideWidgetAction } from '@/services/planning/widgetActionPolicy';
import type { AppDatabase } from './db/DexieDatabase';

export class IndexedDbWidgetRepository implements WidgetRepository {
  constructor(private readonly db: AppDatabase) {}

  async readSnapshot(now: number) {
    const firstDate = new Date(now - 24 * 60 * 60_000).toISOString().slice(0, 10);
    const lastDate = new Date(now + 3 * 24 * 60 * 60_000).toISOString().slice(0, 10);
    const [slots, records] = await Promise.all([
      this.db.timeSlots.where('date').between(firstDate, lastDate, true, true).toArray(),
      this.db.executionRecords.where('actualActionAt').above(now - 16 * 60_000).toArray(),
    ]);
    return buildWidgetSnapshot(slots, records, now);
  }

  async consume(queued: QueuedExecutionAction, now: number): Promise<WidgetActionResult> {
    if (!queued?.event?.meta?.eventId) return 'invalid';
    return this.db.transaction('rw', this.db.timeSlots, this.db.executionRecords, async () => {
      const existing = await this.db.executionRecords.where('sourceEventId').equals(queued.event.meta.eventId).first();
      if (existing) return 'duplicate';
      const slot = queued.event.slotId ? await this.db.timeSlots.get(queued.event.slotId) : undefined;
      const decision = decideWidgetAction(queued, slot, now);
      if (decision.record) await this.db.executionRecords.add(decision.record);
      if (decision.slot) await this.db.timeSlots.put(decision.slot);
      return decision.result;
    });
  }

  observe(onChange: () => void, onError: (error: unknown) => void) {
    const subscription = liveQuery(async () => {
      // 监听实际落库，包括批量导入/删除/计划提交，不依赖当前 UI 日期。
      await this.db.timeSlots.toArray();
      await this.db.executionRecords.count();
    }).subscribe({ next: onChange, error: onError });
    return () => subscription.unsubscribe();
  }
}
