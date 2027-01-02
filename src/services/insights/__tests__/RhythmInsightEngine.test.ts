import { describe, expect, it } from 'vitest';
import type { ExecutionRecord } from '@/domain/contracts';
import { RhythmInsightEngine } from '../RhythmInsightEngine';

function record(index: number, action: ExecutionRecord['action'] = 'complete'): ExecutionRecord {
  const plannedStartAt = 1_800_000_000_000 + index * 86_400_000;
  return {
    id: `execution-${index}`,
    userId: 'user-demo',
    sourceEventId: `event-${index}`,
    idempotencyKey: `key-${index}`,
    taskId: `task-${index}`,
    planId: 'plan-demo',
    planRevision: 1,
    plannedStartAt,
    plannedEndAt: plannedStartAt + 30 * 60_000,
    actualActionAt: plannedStartAt + 35 * 60_000,
    actualStartAt: plannedStartAt,
    actualEndAt: action === 'complete' ? plannedStartAt + 35 * 60_000 : undefined,
    action,
    source: 'app',
  };
}

describe('RhythmInsightEngine', () => {
  it('只有达到三条完成记录才提出时长与专注时段建议', async () => {
    const engine = new RhythmInsightEngine();
    const insights = await engine.generate([record(1), record(2), record(3)]);
    expect(insights.map((item) => item.insightType)).toEqual(['duration_estimate', 'focus_window']);
    expect(insights.every((item) => item.status === 'proposed')).toBe(true);
  });

  it('三次延后会生成延后模式建议', async () => {
    const insights = await new RhythmInsightEngine().generate([record(1, 'snooze_15m'), record(2, 'snooze_15m'), record(3, 'snooze_15m')]);
    expect(insights).toHaveLength(1);
    expect(insights[0].insightType).toBe('snooze_pattern');
  });

  it('证据不足时保持空结果，不制造洞察', async () => {
    expect(await new RhythmInsightEngine().generate([record(1), record(2)])).toEqual([]);
  });

  it('缺少真实开始时间时不能推断实际用时', async () => {
    const rows = [record(1), record(2), record(3)].map((row) => ({ ...row, actualStartAt: undefined }));
    expect(await new RhythmInsightEngine().generate(rows)).toEqual([]);
  });

  it('重放同一事件不能凑足证据，重复分析的标识稳定', async () => {
    const engine = new RhythmInsightEngine();
    expect(await engine.generate([record(1), record(1), record(1)])).toEqual([]);
    const rows = [record(1), record(2), record(3)];
    expect((await engine.generate(rows)).map((item) => item.id)).toEqual((await engine.generate(rows)).map((item) => item.id));
  });
});
