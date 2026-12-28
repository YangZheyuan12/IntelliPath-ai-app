import { create } from 'zustand';
import type { PersonalContext, RhythmInsight } from '@/domain/contracts';
import { personalContextFixture } from '@/domain/contracts/__fixtures__';

interface PersonalizationState {
  context: PersonalContext | null;
  insights: RhythmInsight[];
  setContext: (context: PersonalContext) => void;
  setInsights: (insights: RhythmInsight[]) => void;
  loadFixture: () => void;
}

export const usePersonalizationStore = create<PersonalizationState>((set) => ({
  context: null,
  insights: [],
  setContext: (context) => set({ context }),
  setInsights: (insights) => set({ insights }),
  loadFixture: () => set({ context: structuredClone(personalContextFixture) }),
}));
