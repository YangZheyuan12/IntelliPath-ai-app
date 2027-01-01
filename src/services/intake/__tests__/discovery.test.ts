import { describe, test, expect, vi, afterEach } from 'vitest';
import {
  approve,
  deadline,
  interpret,
  localDrafts,
  merge,
  redact,
  type Source,
} from '../discovery';
import { upcoming } from '@/platform/taskSources/calendarDiscovery';
import { analyze } from '@/platform/intakeAi/discoveryModel';
import type { TimeSlot } from '@/domain/types';

const now = Date.parse('2027-01-01T12:00+08:00');
const source: Source = {
  kind: 'share_text',
  text: '先用电脑修改实验报告，改好后明晚9点前联网提交实验报告。明天19点前去东门驿站取快递。',
  capturedAt: now,
  sentAt: now,
};
const local = (s: Source = source) => interpret('u', s, localDrafts(s.text));
const base = { key: 'one', quote: '修改实验报告', title: '修改报告', confidence: 0.8 };
afterEach(() => vi.unstubAllGlobals());
describe('任务发现', () => {
  test('多任务、地点、资源、截止时间与前置关系', () => {
    const { items } = local();
    expect(items).toHaveLength(3);
    expect(items[0].conditions.device).toEqual(['computer']);
    expect(items[1].dependencies[0].targetId).toBe(items[0].id);
    expect(items[1].conditions.needsNetwork).toBe(true);
    expect(items[1].timeWindow.latestEnd).toBe(Date.parse('2027-01-02T21:00+08:00'));
    expect(items[2].location?.label).toBe('东门驿站');
    expect(items.every((t) => t.reviewStatus === 'pending')).toBe(true);
  });
  test('广告、闲聊、他人任务、完成与取消', () => {
    const r = local({
      ...source,
      text: '哈哈。小王负责打印作业。限时优惠领取优惠券。已经提交作业。会议取消。',
    });
    expect(r.items).toHaveLength(0);
    expect(r.warnings).toHaveLength(1);
  });
  test('按原消息时间跨年，日期缺失及越界不捏造', () => {
    expect(deadline('明天17:10前交作业', Date.parse('2026-12-31T21:00+08:00'))).toBe(
      Date.parse('2027-01-01T17:10+08:00'),
    );
    expect(deadline('明天17:10前交作业')).toBeUndefined();
    expect(deadline('2027-02-29 12:00前')).toBeUndefined();
    expect(deadline('今晚25点前', now)).toBeUndefined();
    expect(deadline('明晚九点半前提交报告', now)).toBe(Date.parse('2027-01-02T21:30+08:00'));
  });
  test('模型多给日期和确认字段无效，坏条目不拖累其他条目', () => {
    const r = interpret('u', source, {
      tasks: [
        { ...base, reviewStatus: 'confirmed', confirmedAt: 1, deadline: '2099-02-01T12:00+08:00' },
        { ...base, key: '2', quote: '编造' },
      ],
    });
    expect(r.items).toHaveLength(1);
    expect(r.items[0].reviewStatus).toBe('pending');
    expect(r.items[0].timeWindow).toEqual({});
    expect(r.warnings.length).toBeGreaterThan(0);
  });
  test('模型换编号也能去重，同一证据重放稳定，新增来源保留', () => {
    const a = interpret('u', source, { tasks: [base] }).items;
    const b = interpret(
      'u',
      { ...source, kind: 'share_image' },
      { tasks: [{ ...base, key: 'other' }] },
    ).items;
    const rows = merge(merge(a, b), b);
    expect(rows).toHaveLength(1);
    expect(rows[0].evidence).toHaveLength(2);
    expect(rows[0].revision).toBe(2);
  });
  test('不同来源记录的两个包裹不会合并', () => {
    const a = local({ ...source, record: 'p1' }).items;
    const b = local({ ...source, record: 'p2' }).items;
    expect(merge(a, b)).toHaveLength(4);
  });
  test('缺失依赖与循环关系隔离', () => {
    const r = interpret('u', source, {
      tasks: [
        { ...base, after: 'b' },
        { ...base, key: 'b', after: 'one' },
        { ...base, key: 'c', after: 'missing' },
      ],
    });
    expect(r.items).toEqual([]);
    expect(r.warnings).toHaveLength(1);
  });
  test('拦截跨用户、重复选择、过期版本和孤立任务', () => {
    const { items } = local();
    expect(() => approve(items, 'x', items, now)).toThrow();
    expect(() => approve(items, 'u', [items[0], items[0]], now)).toThrow();
    expect(() => approve(items, 'u', [{ ...items[0], revision: 2 }], now)).toThrow();
    expect(() => approve(items, 'u', [items[1]], now)).toThrow(/前置/);
    const cmd = approve(items, 'u', items.slice(0, 2), now);
    expect(cmd.tasks).toHaveLength(2);
    expect(cmd.tasks[0].confirmedAt).toBe(now);
    expect(items[0].confirmedAt).toBeUndefined();
  });
  test('云端要求显式同意，屏蔽取件码和手机号', async () => {
    const config = {
      provider: 'openai-compatible' as const,
      baseUrl: 'https://example.invalid/v1',
      model: 'test',
    };
    const mock = vi.fn(
      async (_url: string, _options: RequestInit) =>
        new Response(JSON.stringify({ choices: [{ message: { content: '{"tasks":[]}' } }] })),
    );
    vi.stubGlobal('fetch', mock);
    const signal = new AbortController().signal;
    const input = { ...source, text: '取件码 5600-8888，联系电话13800138000' };
    await expect(analyze('u', input, config, 'fake', false, signal)).rejects.toThrow();
    expect(mock).not.toHaveBeenCalled();
    await analyze('u', input, config, 'fake', true, signal);
    expect(mock.mock.calls[0][1].body).not.toMatch(/5600|13800138/);
    expect(redact(input.text)).toContain('[已隐藏]');
  });
  test('授权后仅提取本机待准备事项，课程开始前截止', async () => {
    const slots = {
      listByDateRange: vi.fn(async () => [
        {
          id: 's',
          content: '物理实验；课前打印实验单',
          date: '2027-01-02',
          startMin: 480,
          deletedAt: null,
          done: false,
        } as TimeSlot,
      ]),
    };
    await upcoming(slots, 'u', now, false);
    expect(slots.listByDateRange).not.toHaveBeenCalled();
    const { items } = await upcoming(slots, 'u', now, true);
    expect(items).toHaveLength(1);
    expect(items[0].timeWindow.latestEnd).toBe(Date.parse('2027-01-02T08:00+08:00'));
  });
});
