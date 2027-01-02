import { create } from 'zustand';
import type { ConfirmedTaskCandidate, TaskCandidate, TaskClarificationResponse } from '@/domain/contracts';
import { IntakeService } from '@/services/intake';
import { clock, repos, shortestLoopService } from './bootstrap';

const intakeService = new IntakeService(repos.taskCandidates, clock);

interface IntakeState {
  candidates: TaskCandidate[];
  loading: boolean;
  error: string | null;
  loadPending: () => Promise<void>;
  confirm: (id: string) => Promise<ConfirmedTaskCandidate>;
  ignore: (id: string) => Promise<void>;
  updateCandidate: (
    id: string,
    updates: TaskClarificationResponse['updates'],
  ) => Promise<TaskCandidate>;
  discoverFromText: (text: string, options?: { repeatableDemo?: boolean }) => Promise<TaskCandidate>;
  addManualCandidate: (text: string) => Promise<TaskCandidate>;
}

export const useIntakeStore = create<IntakeState>((set) => ({
  candidates: [],
  loading: false,
  error: null,
  async loadPending() {
    set({ loading: true, error: null });
    try {
      set({ candidates: await intakeService.listPending(), loading: false });
    } catch (error) {
      set({ loading: false, error: error instanceof Error ? error.message : '加载失败' });
    }
  },
  async confirm(id) {
    const confirmed = await intakeService.approve(id);
    set((state) => ({ candidates: state.candidates.filter((item) => item.id !== id) }));
    return confirmed;
  },
  async ignore(id) {
    await intakeService.ignore(id);
    set((state) => ({ candidates: state.candidates.filter((item) => item.id !== id) }));
  },
  async updateCandidate(id, updates) {
    const updated = await intakeService.update(id, updates);
    set((state) => ({
      candidates: state.candidates.map((item) => item.id === id ? updated : item),
    }));
    return updated;
  },
  async discoverFromText(text, options) {
    const candidate = await shortestLoopService.discoverFromText(text, 'demo-user', options);
    set((state) => ({ candidates: [candidate, ...state.candidates.filter((item) => item.id !== candidate.id)] }));
    return candidate;
  },
  async addManualCandidate(text) {
    const candidate = await shortestLoopService.addManualCandidate(text, 'demo-user');
    set((state) => ({ candidates: [candidate, ...state.candidates.filter((item) => item.id !== candidate.id)] }));
    return candidate;
  },
}));
