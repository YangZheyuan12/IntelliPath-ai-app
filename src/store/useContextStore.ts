import { create } from 'zustand';
import type { ConfirmedTravelProposal, ContextSnapshot, ReminderRegistration, TravelProposal } from '@/domain/contracts';
import { contextSnapshotFixture } from '@/domain/contracts/__fixtures__';

interface ContextState {
  snapshot: ContextSnapshot | null;
  travelProposals: TravelProposal[];
  confirmedTravel: ConfirmedTravelProposal | null;
  reminders: ReminderRegistration[];
  setSnapshot: (snapshot: ContextSnapshot) => void;
  setTravelProposals: (travelProposals: TravelProposal[]) => void;
  setConfirmedTravel: (confirmedTravel: ConfirmedTravelProposal | null) => void;
  setReminders: (reminders: ReminderRegistration[]) => void;
  loadFixture: () => void;
}

export const useContextStore = create<ContextState>((set) => ({
  snapshot: null,
  travelProposals: [],
  confirmedTravel: null,
  reminders: [],
  setSnapshot: (snapshot) => set({ snapshot }),
  setTravelProposals: (travelProposals) => set({ travelProposals }),
  setConfirmedTravel: (confirmedTravel) => set({ confirmedTravel }),
  setReminders: (reminders) => set({ reminders }),
  loadFixture: () => set({ snapshot: structuredClone(contextSnapshotFixture) }),
}));
