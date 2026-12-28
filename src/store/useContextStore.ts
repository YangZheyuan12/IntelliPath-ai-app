import { create } from 'zustand';
import type { ContextSnapshot, ReminderRegistration, TravelProposal } from '@/domain/contracts';
import { contextSnapshotFixture } from '@/domain/contracts/__fixtures__';

interface ContextState {
  snapshot: ContextSnapshot | null;
  travelProposals: TravelProposal[];
  reminders: ReminderRegistration[];
  setSnapshot: (snapshot: ContextSnapshot) => void;
  setTravelProposals: (travelProposals: TravelProposal[]) => void;
  setReminders: (reminders: ReminderRegistration[]) => void;
  loadFixture: () => void;
}

export const useContextStore = create<ContextState>((set) => ({
  snapshot: null,
  travelProposals: [],
  reminders: [],
  setSnapshot: (snapshot) => set({ snapshot }),
  setTravelProposals: (travelProposals) => set({ travelProposals }),
  setReminders: (reminders) => set({ reminders }),
  loadFixture: () => set({ snapshot: structuredClone(contextSnapshotFixture) }),
}));
