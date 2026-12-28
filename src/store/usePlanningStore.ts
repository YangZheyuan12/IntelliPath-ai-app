import { create } from 'zustand';
import type { PlanProposal, ReplanProposal } from '@/domain/contracts';
import { planProposalFixture } from '@/domain/contracts/__fixtures__';

interface PlanningState {
  proposal: PlanProposal | null;
  replanProposal: ReplanProposal | null;
  setProposal: (proposal: PlanProposal | null) => void;
  setReplanProposal: (proposal: ReplanProposal | null) => void;
  loadFixture: () => void;
}

export const usePlanningStore = create<PlanningState>((set) => ({
  proposal: null,
  replanProposal: null,
  setProposal: (proposal) => set({ proposal }),
  setReplanProposal: (replanProposal) => set({ replanProposal }),
  loadFixture: () => set({ proposal: structuredClone(planProposalFixture) }),
}));
