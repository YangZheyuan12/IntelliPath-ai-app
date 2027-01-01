import { create } from 'zustand';
import type { ConfirmedTaskCandidate, PlanProposal, ReplanProposal } from '@/domain/contracts';
import type { CommittedLoopResult } from '@/services/demo';
import { localMinuteToUnix } from '@/services/planning';
import { planProposalFixture } from '@/domain/contracts/__fixtures__';
import { shortestLoopService } from './bootstrap';
import { useTimeSlotStore } from './useTimeSlotStore';

interface PlanningState {
  proposal: PlanProposal | null;
  replanProposal: ReplanProposal | null;
  plannedCandidate: ConfirmedTaskCandidate | null;
  plannedTaskId: string | null;
  lastCommit: CommittedLoopResult | null;
  loading: boolean;
  error: string | null;
  setProposal: (proposal: PlanProposal | null) => void;
  setReplanProposal: (proposal: ReplanProposal | null) => void;
  loadFixture: () => void;
  generateFromCandidate: (
    candidate: ConfirmedTaskCandidate,
    date: string,
    timeZone?: string,
  ) => Promise<PlanProposal>;
  updateDraftSlotTime: (slotId: string, startMin: number, endMin: number) => void;
  selectAlternative: (alternativeId: string) => void;
  commitDraft: () => Promise<CommittedLoopResult>;
  clearError: () => void;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : '计划处理失败';
}

export const usePlanningStore = create<PlanningState>((set, get) => ({
  proposal: null,
  replanProposal: null,
  plannedCandidate: null,
  plannedTaskId: null,
  lastCommit: null,
  loading: false,
  error: null,

  setProposal: (proposal) => set({ proposal, error: null }),
  setReplanProposal: (replanProposal) => set({ replanProposal }),

  loadFixture: () => set({
    proposal: structuredClone(planProposalFixture),
    plannedCandidate: null,
    plannedTaskId: null,
    lastCommit: null,
    loading: false,
    error: null,
  }),

  async generateFromCandidate(candidate, date, timeZone = 'Asia/Shanghai') {
    set({ loading: true, error: null, plannedCandidate: candidate, plannedTaskId: null, lastCommit: null });
    try {
      const planned = await shortestLoopService.planConfirmedCandidate(candidate, {
        date,
        timeZone,
        userId: candidate.userId,
      });
      set({ proposal: planned.proposal, plannedTaskId: planned.taskId, loading: false, error: null });
      return planned.proposal;
    } catch (error) {
      const message = errorMessage(error);
      set({ loading: false, error: message });
      throw error;
    }
  },

  updateDraftSlotTime(slotId, startMin, endMin) {
    const proposal = get().proposal;
    if (!proposal || proposal.status !== 'draft') return;
    const nextSlots = proposal.slots.map((slot) => slot.slotId === slotId
      ? {
        ...slot,
        startAt: localMinuteToUnix(proposal.date, startMin, proposal.timeZone),
        endAt: localMinuteToUnix(proposal.date, endMin, proposal.timeZone),
        reasons: [...slot.reasons.filter((reason) => !reason.startsWith('手动调整')), `手动调整到 ${String(Math.floor(startMin / 60)).padStart(2, '0')}:${String(startMin % 60).padStart(2, '0')}`],
      }
      : slot);
    set({ proposal: { ...proposal, slots: nextSlots } });
  },

  selectAlternative(alternativeId) {
    const proposal = get().proposal;
    if (!proposal || proposal.status !== 'draft') return;
    const alternative = proposal.alternatives.find((item) => item.id === alternativeId);
    if (!alternative) return;
    set({
      proposal: {
        ...proposal,
        slots: structuredClone(alternative.slots),
        score: alternative.score,
        recommendedAlternativeId: alternative.id,
      },
    });
  },

  async commitDraft() {
    const { proposal, plannedCandidate, plannedTaskId } = get();
    if (!proposal || !plannedCandidate || !plannedTaskId) {
      const error = new Error('请先从任务收件箱确认一项任务，再保存计划');
      set({ error: error.message });
      throw error;
    }
    set({ loading: true, error: null });
    try {
      const committed = await shortestLoopService.commitPlan({
        candidate: plannedCandidate,
        taskId: plannedTaskId,
        proposal,
      }, proposal.timeZone);
      await useTimeSlotStore.getState().loadDate(proposal.date);
      set({ proposal: committed.committed.plan, lastCommit: committed, loading: false, error: null });
      return committed;
    } catch (error) {
      const message = errorMessage(error);
      set({ loading: false, error: message });
      throw error;
    }
  },

  clearError: () => set({ error: null }),
}));
