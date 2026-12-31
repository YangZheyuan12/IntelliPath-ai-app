import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QueuedExecutionAction, WidgetBridge, WidgetSnapshot } from '@/domain/widget';
import { AppDatabase } from '@/repositories/db/DexieDatabase';
import { IndexedDbWidgetRepository } from '@/repositories/IndexedDbWidgetRepository';
import { buildWidgetSnapshot, projectWidgetTask, slotInstant } from '@/services/context/widgetProjection';
import { WidgetSyncService } from '@/services/context/WidgetSyncService';
import { decideWidgetAction } from '@/services/planning/widgetActionPolicy';
import { makeSlot } from './fixtures';

const now = Date.parse('2026-12-30T04:30:00Z');
const slot = makeSlot({ id: 'widget-slot', date: '2026-12-30', startMin: 720, endMin: 780,
  timeZone: 'Asia/Shanghai', updatedAt: now - 60_000 });

function action(kind: 'complete' | 'snooze_15m' = 'complete', id = 'event-1'): QueuedExecutionAction {
  const task = projectWidgetTask(slot);
  return {
    expectedUpdatedAt: slot.updatedAt, slotDate: slot.date,
    event: { meta: {
      eventId: id, eventType: 'execution.action', contractVersion: '1.1.0', producer: 'C',
      correlationId: id, producedAt: now, occurredAt: now, aggregateId: task.planId,
      aggregateRevision: task.planRevision,
    }, userId: task.userId, planId: task.planId, slotId: slot.id, taskId: task.taskId,
    planRevision: task.planRevision, action: kind, source: 'widget' },
  };
}

describe('组件投影与 B 执行策略', () => {
  it('按计划时区导出绝对时间，保留地点/原因，兼容手工任务', () => {
    const result = buildWidgetSnapshot([{ ...slot, locationLabel: '图书馆', planningReasons: ['适合专注'] }], [], now);
    expect(result.tasks[0]).toMatchObject({ startAt: Date.parse('2026-12-30T04:00:00Z'),
      endAt: Date.parse('2026-12-30T05:00:00Z'), userId: 'local-device', location: '图书馆', reason: '适合专注' });
    expect(slotInstant({ ...slot, timeZone: undefined }, 720)).toBe(new Date(2026, 11, 30, 12).getTime());
  });

  it('完成/删除/昨天/过远未来不进入快照；无结束时间不会伪造时长', () => {
    expect(buildWidgetSnapshot([
      { ...slot, done: true }, { ...slot, deletedAt: now }, { ...slot, date: '2026-12-29' },
      { ...slot, date: '2027-01-03' },
    ], [], now).tasks).toEqual([]);
    expect(buildWidgetSnapshot([{ ...slot, endMin: 0 }], [], now).tasks[0].endAt).toBeNull();
  });

  it('坏时区和 DST 不存在的时间安全跳过，不阻断其他任务', () => {
    expect(buildWidgetSnapshot([{ ...slot, timeZone: 'Bad/Zone' }, slot], [], now).tasks).toHaveLength(1);
    expect(Number.isNaN(slotInstant({ ...slot, date: '2026-03-08', timeZone: 'America/New_York' }, 150))).toBe(true);
  });

  it('最多导出 100 项并排序，午夜失效', () => {
    const result = buildWidgetSnapshot(Array.from({ length: 110 }, (_, i) => ({ ...slot, id: `${i}`, startMin: 700 + i })), [], now);
    expect(result.tasks).toHaveLength(100);
    expect(result.tasks[0].startAt).toBeLessThan(result.tasks[99].startAt);
    expect(buildWidgetSnapshot([slot], [], Date.parse('2026-12-30T16:00:00Z')).tasks).toEqual([]);
  });

  it('完成写事实但不凭空填写实际开始时间', () => {
    const result = decideWidgetAction(action(), slot, now + 60_000);
    expect(result.slot).toMatchObject({ done: true, actualStartMin: null });
    expect(result.record).toMatchObject({ actualActionAt: now, actualEndAt: now, source: 'widget' });
    expect(result.record?.actualStartAt).toBeUndefined();
  });

  it('延后只记录执行事实和展示抑制，不移动正式时间轴', () => {
    const decision = decideWidgetAction(action('snooze_15m'), slot, now);
    expect(decision.slot).toBeUndefined();
    expect(decision.record?.action).toBe('snooze_15m');
    expect(buildWidgetSnapshot([slot], [decision.record!], now).tasks[0].deferredUntil).toBe(now + 900_000);
    expect(buildWidgetSnapshot([{ ...slot, updatedAt: now + 1 }], [decision.record!], now).tasks[0].deferredUntil).toBe(0);
  });

  it.each([
    ['改期', { ...slot, date: '2026-12-31' }], ['修改', { ...slot, updatedAt: now + 1 }],
    ['删除', { ...slot, deletedAt: now }], ['完成', { ...slot, done: true }],
    ['计划版本变化', { ...slot, sourcePlanRevision: 2 }], ['所属用户变化', { ...slot, userId: 'someone-else' }],
  ])('%s 后的旧按钮不改变时间轴', (_, changed) => {
    expect(decideWidgetAction(action(), changed, now).result).toBe('stale');
  });

  it('拒绝错误版本、来源、未来点击和跨日操作', () => {
    const event = action();
    event.event.meta.contractVersion = '0' as '1.1.0';
    expect(decideWidgetAction(event, slot, now).result).toBe('invalid');
    expect(decideWidgetAction({ ...action(), event: { ...action().event, source: 'notification' } }, slot, now).result).toBe('invalid');
    expect(decideWidgetAction(action(), slot, now - 120_000).result).toBe('invalid');
    const late = action();
    late.event.meta.occurredAt = now + 86_400_000;
    expect(decideWidgetAction(late, slot, now + 86_400_000).result).toBe('stale');
  });
});

describe('原生队列 → IndexedDB → ACK 闭环', () => {
  let db: AppDatabase;
  let repo: IndexedDbWidgetRepository;
  let queue: QueuedExecutionAction[];
  let published: WidgetSnapshot | undefined;
  let bridge: WidgetBridge;
  beforeEach(async () => {
    db = new AppDatabase(`widget-test-${Math.random()}`);
    repo = new IndexedDbWidgetRepository(db);
    await db.timeSlots.put(slot);
    queue = [action()];
    published = undefined;
    bridge = {
      readExecutionActions: vi.fn(async () => ({ actions: [...queue] })),
      publishWidget: vi.fn(async ({ snapshot }) => { published = snapshot; }),
      acknowledgeExecutionActions: vi.fn(async ({ eventIds }) => { queue = queue.filter(row => !eventIds.includes(row.event.meta.eventId)); }),
    };
  });
  afterEach(async () => { await db.delete(); });

  it('同步完成和执行记录原子落库，组件排除完成任务后 ACK', async () => {
    const result = await new WidgetSyncService(repo, bridge, () => now + 1).sync();
    expect(result).toEqual({ applied: 1, rejected: 0 });
    expect((await db.timeSlots.get(slot.id))?.done).toBe(true);
    expect(await db.executionRecords.count()).toBe(1);
    expect(published?.tasks).toEqual([]);
    expect(queue).toEqual([]);
  });

  it('ACK 失败后模拟重启重放，只记录一次', async () => {
    vi.mocked(bridge.acknowledgeExecutionActions).mockRejectedValueOnce(new Error('bridge disconnected'));
    await expect(new WidgetSyncService(repo, bridge, () => now + 1).sync()).rejects.toThrow();
    expect(queue).toHaveLength(1);
    expect(await new WidgetSyncService(repo, bridge, () => now + 2).sync()).toEqual({ applied: 0, rejected: 0 });
    expect(await db.executionRecords.count()).toBe(1);
    expect(queue).toHaveLength(0);
  });

  it('数据库事务失败时两表回滚且不 ACK', async () => {
    const write = vi.spyOn(db.timeSlots, 'put').mockRejectedValueOnce(new Error('disk full'));
    await expect(new WidgetSyncService(repo, bridge, () => now + 1).sync()).rejects.toThrow('disk full');
    write.mockRestore();
    expect((await db.timeSlots.get(slot.id))?.done).toBe(false);
    expect(await db.executionRecords.count()).toBe(0);
    expect(bridge.acknowledgeExecutionActions).not.toHaveBeenCalled();
  });

  it('发布快照失败不 ACK；重试安全', async () => {
    vi.mocked(bridge.publishWidget).mockRejectedValueOnce(new Error('native storage full'));
    const sync = new WidgetSyncService(repo, bridge, () => now + 1);
    await expect(sync.sync()).rejects.toThrow();
    expect(bridge.acknowledgeExecutionActions).not.toHaveBeenCalled();
    await sync.sync();
    expect(queue).toHaveLength(0);
  });

  it('两个并发恢复请求共享一次消费', async () => {
    const sync = new WidgetSyncService(repo, bridge, () => now);
    await Promise.all([sync.sync(), sync.sync()]);
    expect(bridge.readExecutionActions).toHaveBeenCalledTimes(1);
    expect(await db.executionRecords.count()).toBe(1);
  });

  it('旧计划按钮被明确拒绝并 ACK，不写伪执行事实', async () => {
    await db.timeSlots.update(slot.id, { updatedAt: now + 1 });
    expect(await new WidgetSyncService(repo, bridge, () => now + 2).sync()).toEqual({ applied: 0, rejected: 1 });
    expect(await db.executionRecords.count()).toBe(0);
    expect(queue).toEqual([]);
  });

  it('ACK 只移除本次读到的事件，保留中途新增的操作与其他来源', async () => {
    const notification = action('complete', 'notification');
    notification.event.source = 'notification';
    queue.push(notification);
    vi.mocked(bridge.publishWidget).mockImplementationOnce(async () => { queue.push(action('complete', 'arrived-later')); });
    await new WidgetSyncService(repo, bridge, () => now).sync();
    expect(queue.map(row => row.event.meta.eventId)).toEqual(['notification', 'arrived-later']);
  });

  it('空队列和相同数据轮询不反复写 SharedPreferences', async () => {
    queue = [];
    const sync = new WidgetSyncService(repo, bridge, () => now);
    await sync.sync(); await sync.sync();
    expect(bridge.publishWidget).toHaveBeenCalledTimes(1);
    expect(bridge.acknowledgeExecutionActions).not.toHaveBeenCalled();
  });

  it('连续暂缓、完成均保留原点击时间，已暂缓不会阻止后续完成', async () => {
    queue = [action('snooze_15m', 'snooze'), action('complete', 'complete')];
    await new WidgetSyncService(repo, bridge, () => now + 900_000).sync();
    expect(await db.executionRecords.count()).toBe(2);
    expect((await db.timeSlots.get(slot.id))?.done).toBe(true);
  });
});
