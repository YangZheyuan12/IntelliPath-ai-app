import { beforeEach, describe, expect, it, vi } from 'vitest';
import { personalContextFixture } from '@/domain/contracts/__fixtures__';
import type { RhythmInsight } from '@/domain/contracts';

const mocks = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), sync: vi.fn(), records: vi.fn(), generate: vi.fn() }));
vi.mock('@/store/bootstrap', () => ({
  repos: { settings: { get: mocks.get, set: mocks.set }, executionRecords: { listRecent: mocks.records } },
  demoPersonalContextProvider: { setContext: mocks.sync },
  rhythmInsightEngine: { generate: mocks.generate },
}));
import { usePersonalizationStore } from '../usePersonalizationStore';

describe('个人节奏持久化回归', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.set.mockResolvedValue(undefined);
    mocks.records.mockResolvedValue([]);
    usePersonalizationStore.setState({ context: null, insights: [] });
  });
  it('读取保存的偏好并同步排程，重复加载不覆盖会话修改', async () => {
    mocks.get.mockImplementation(async (_key, fallback) => fallback === null ? structuredClone(personalContextFixture) : []);
    await usePersonalizationStore.getState().loadFixture();
    expect(usePersonalizationStore.getState().context?.userId).toBe('demo-user');
    usePersonalizationStore.getState().updateStrategy('life_focused');
    await usePersonalizationStore.getState().loadFixture();
    expect(usePersonalizationStore.getState().context?.strategy).toBe('life_focused');
    expect(mocks.sync).toHaveBeenLastCalledWith(expect.objectContaining({ strategy: 'life_focused' }));
  });
  it('重新分析保留拒绝决定，暂时没有证据也保留决定历史', async () => {
    const insight: RhythmInsight = { id: 'user-demo:snooze_pattern', userId: 'user-demo', insightType: 'snooze_pattern', conclusion: '留出缓冲', evidenceCount: 3, confidence: 0.7, status: 'rejected', createdAt: 1 };
    usePersonalizationStore.setState({ context: personalContextFixture, insights: [insight] });
    mocks.generate.mockResolvedValue([{ ...insight, status: 'proposed', evidenceCount: 4 }]);
    await usePersonalizationStore.getState().generateInsights();
    expect(usePersonalizationStore.getState().insights[0].status).toBe('rejected');
    mocks.generate.mockResolvedValue([]);
    await usePersonalizationStore.getState().generateInsights();
    expect(usePersonalizationStore.getState().insights).toHaveLength(1);
  });
});
