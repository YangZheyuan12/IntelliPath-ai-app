import { create } from 'zustand';
import type { HealthStateSummary, PersonalContext, RhythmInsight } from '@/domain/contracts';
import { personalContextFixture } from '@/domain/contracts/__fixtures__';
import { rhythmInsightEngine, demoPersonalContextProvider, repos } from './bootstrap';

const CONTEXT_KEY = 'personalization.context.v1';
const INSIGHTS_KEY = 'personalization.insights.v1';

export type RhythmStrategy = Exclude<PersonalContext['strategy'], 'custom'>;
export type HealthDraft = Pick<HealthStateSummary, 'level' | 'sleepQuality' | 'fatigueRisk' | 'explanation'>;

interface PersonalizationState {
  context: PersonalContext | null;
  insights: RhythmInsight[];
  setContext: (context: PersonalContext) => void;
  setInsights: (insights: RhythmInsight[]) => void;
  loadFixture: () => Promise<void>;
  updateStrategy: (strategy: RhythmStrategy) => void;
  updateHealth: (health: HealthDraft) => void;
  generateInsights: () => Promise<number>;
  decideInsight: (insightId: string, decision: 'accepted' | 'rejected') => void;
}

const strategyPresets: Record<RhythmStrategy, Pick<PersonalContext, 'workWeight' | 'restWeight' | 'exerciseWeight' | 'socialWeight' | 'preferredFocusWindows' | 'protectedRestWindows'>> = {
  balanced: {
    workWeight: 0.4,
    restWeight: 0.25,
    exerciseWeight: 0.2,
    socialWeight: 0.15,
    preferredFocusWindows: [{ startMin: 9 * 60, endMin: 18 * 60 }],
    protectedRestWindows: [{ startMin: 12 * 60, endMin: 13 * 60 }],
  },
  work_focused: {
    workWeight: 0.55,
    restWeight: 0.2,
    exerciseWeight: 0.15,
    socialWeight: 0.1,
    preferredFocusWindows: [{ startMin: 8 * 60, endMin: 20 * 60 }],
    protectedRestWindows: [{ startMin: 12 * 60, endMin: 13 * 60 }],
  },
  life_focused: {
    workWeight: 0.3,
    restWeight: 0.35,
    exerciseWeight: 0.2,
    socialWeight: 0.15,
    preferredFocusWindows: [{ startMin: 10 * 60, endMin: 17 * 60 }],
    protectedRestWindows: [{ startMin: 12 * 60, endMin: 14 * 60 }, { startMin: 18 * 60, endMin: 20 * 60 }],
  },
};

function persistContext(context: PersonalContext): void {
  void repos.settings.set(CONTEXT_KEY, context).catch(() => undefined);
}

function persistInsights(insights: RhythmInsight[]): void {
  void repos.settings.set(INSIGHTS_KEY, insights).catch(() => undefined);
}

function syncPlanningContext(context: PersonalContext): void {
  demoPersonalContextProvider.setContext(context);
}

export const usePersonalizationStore = create<PersonalizationState>((set, get) => ({
  context: null,
  insights: [],

  setContext: (context) => {
    const next = structuredClone(context);
    set({ context: next });
    syncPlanningContext(next);
    persistContext(next);
  },

  setInsights: (insights) => {
    const next = structuredClone(insights);
    set({ insights: next });
    persistInsights(next);
  },

  async loadFixture() {
    if (get().context) return;
    const [storedContext, storedInsights] = await Promise.all([
      repos.settings.get<PersonalContext | null>(CONTEXT_KEY, null),
      repos.settings.get<RhythmInsight[]>(INSIGHTS_KEY, []),
    ]);
    if (get().context) return;
    const context = storedContext?.userId ? storedContext : { ...structuredClone(personalContextFixture), currentHealth: undefined, validUntil: Date.now() + 86_400_000 };
    // 旧版页面沿用契约样例的 user-demo，任务入口使用 demo-user。
    if (context.userId === 'user-demo') context.userId = 'demo-user';
    const insights = Array.isArray(storedInsights) ? storedInsights : [];
    set({ context, insights });
    syncPlanningContext(context);
    if (!storedContext?.userId) persistContext(context);
  },

  updateStrategy(strategy) {
    const current = get().context ?? structuredClone(personalContextFixture);
    const preset = strategyPresets[strategy];
    const next: PersonalContext = {
      ...current,
      ...structuredClone(preset),
      strategy,
      revision: current.revision + 1,
    };
    set({ context: next });
    syncPlanningContext(next);
    persistContext(next);
  },

  updateHealth(health) {
    const current = get().context ?? structuredClone(personalContextFixture);
    const sampledAt = Date.now();
    const next: PersonalContext = {
      ...current,
      revision: current.revision + 1,
      currentHealth: {
        ...health,
        confidence: 0.8,
        sampledAt,
        expiresAt: sampledAt + 24 * 60 * 60_000,
      },
    };
    set({ context: next });
    syncPlanningContext(next);
    persistContext(next);
  },

  async generateInsights() {
    await get().loadFixture();
    const records = await repos.executionRecords.listRecent(100);
    const generated = await rhythmInsightEngine.generate(records.filter((record) => record.userId === get().context?.userId));
    const previous = get().insights;
    const merged = generated.map((insight) => {
      const saved = previous.find((item) => item.id === insight.id)
        ?? previous.find((item) => item.id.startsWith('insight') && item.insightType === insight.insightType && item.status !== 'proposed');
      return saved ? { ...insight, status: saved.status } : insight;
    });
    const next = [...merged, ...previous.filter((item) => item.status !== 'proposed' && !merged.some((current) => current.id === item.id))];
    set({ insights: next });
    persistInsights(next);
    return generated.length;
  },

  decideInsight(insightId, decision) {
    const next = get().insights.map((insight) => insight.id === insightId ? { ...insight, status: decision } : insight);
    set({ insights: next });
    persistInsights(next);
  },
}));
