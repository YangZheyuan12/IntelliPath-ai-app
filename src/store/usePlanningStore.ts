import { create } from 'zustand';
import type { ConfirmedTaskCandidate, PlanAlternative, PlanProposal, ReplanProposal } from '@/domain/contracts';
import type { CommittedLoopResult } from '@/services/demo';
import { localMinuteToUnix } from '@/services/planning';
import { planProposalFixture } from '@/domain/contracts/__fixtures__';
import { shortestLoopService } from './bootstrap';
import { useTimeSlotStore } from './useTimeSlotStore';
import { usePersonalizationStore } from './usePersonalizationStore';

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
  createReplanPreview: (reason: string) => ReplanProposal | null;
  applyReplanAlternative: (alternativeId: string) => void;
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
      await usePersonalizationStore.getState().loadFixture();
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

  createReplanPreview(reason) {
    const proposal = get().proposal;
    if (!proposal) return null;
    const reasonLabel = reason.trim() || '用户主动请求重新安排';
    const delayedSlots = proposal.slots.map((slot) => ({
      ...structuredClone(slot),
      startAt: slot.startAt + 15 * 60_000,
      endAt: slot.endAt + 15 * 60_000,
      reasons: [...slot.reasons, '变化预演：整体延后 15 分钟'],
    }));
    const alternatives: PlanAlternative[] = [
      {
        id: `${proposal.proposalId}:keep`,
        slots: structuredClone(proposal.slots),
        tradeOffs: [`原因：${reasonLabel}`, '保留当前安排，不改变后续节奏'],
        score: proposal.score,
      },
      {
        id: `${proposal.proposalId}:delay15`,
        slots: delayedSlots,
        tradeOffs: [`原因：${reasonLabel}`, '为当前变化预留 15 分钟缓冲', '可能压缩晚间休息时间'],
        score: Math.max(0, proposal.score - 4),
      },
    ];
    const preview: ReplanProposal = {
      proposalId: `${proposal.proposalId}:replan`,
      userId: proposal.userId,
      basePlanId: proposal.planId,
      basePlanRevision: proposal.revision,
      date: proposal.date,
      timeZone: proposal.timeZone,
      affectedTaskIds: proposal.slots.map((slot) => slot.taskId),
      alternatives,
      recommendedAlternativeId: alternatives[0]?.id,
      generatedAt: Date.now(),
    };
    set({ replanProposal: preview });
    return preview;
  },

  applyReplanAlternative(alternativeId) {
    const proposal = get().proposal;
    const replan = get().replanProposal;
    if (!proposal || !replan || proposal.status !== 'draft') return;
    const alternative = replan.alternatives.find((item) => item.id === alternativeId);
    if (!alternative) return;
    set({ proposal: { ...proposal, slots: structuredClone(alternative.slots), score: alternative.score }, replanProposal: { ...replan, recommendedAlternativeId: alternative.id } });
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
