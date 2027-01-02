import { create } from 'zustand';
import type { ConfirmedTaskCandidate, PlanAlternative, PlanProposal, PlanningRequest, ReplanProposal } from '@/domain/contracts';
import type { CommittedLoopResult } from '@/services/demo';
import { localMinuteToUnix, reviewDraft } from '@/services/planning';
import { planProposalFixture } from '@/domain/contracts/__fixtures__';
import { planCommitService, shortestLoopService } from './bootstrap';
import { useTimeSlotStore } from './useTimeSlotStore';
import { usePersonalizationStore } from './usePersonalizationStore';

interface PlanningState {
  proposal: PlanProposal | null;
  replanProposal: ReplanProposal | null;
  plannedCandidate: ConfirmedTaskCandidate | null;
  plannedTaskId: string | null;
  planningRequest: PlanningRequest | null;
  lastCommit: CommittedLoopResult | null;
  loading: boolean;
  error: string | null;
  setProposal: (proposal: PlanProposal | null) => void;
  setReplanProposal: (proposal: ReplanProposal | null) => void;
  loadFixture: () => void;
  loadSavedOrFixture: (date: string, userId?: string) => Promise<void>;
  generateFromCandidate: (
    candidate: ConfirmedTaskCandidate,
    date: string,
    timeZone?: string,
  ) => Promise<PlanProposal>;
  updateDraftSlotTime: (slotId: string, startMin: number, endMin: number) => boolean;
  selectAlternative: (alternativeId: string) => boolean;
  createReplanPreview: (reason: string) => ReplanProposal | null;
  applyReplanAlternative: (alternativeId: string) => boolean;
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
  planningRequest: null,
  lastCommit: null,
  loading: false,
  error: null,

  setProposal: (proposal) => set({ proposal, replanProposal: null, error: null, planningRequest: null, plannedCandidate: null, plannedTaskId: null, lastCommit: null }),
  setReplanProposal: (replanProposal) => set({ replanProposal }),

  loadFixture: () => set({
    proposal: structuredClone(planProposalFixture),
    replanProposal: null,
    plannedCandidate: null,
    plannedTaskId: null,
    planningRequest: null,
    lastCommit: null,
    loading: false,
    error: null,
  }),

  async loadSavedOrFixture(date, userId = 'demo-user') {
    if (get().proposal || get().loading) return;
    set({ loading: true, error: null });
    try {
      const plans = await planCommitService.listConfirmedPlans(userId, date);
      if (plans.length) {
        set({ proposal: plans[0], loading: false, error: null });
      } else get().loadFixture();
    } catch (error) {
      get().loadFixture();
      set({ error: errorMessage(error) });
    }
  },

  async generateFromCandidate(candidate, date, timeZone = 'Asia/Shanghai') {
    if (get().loading) throw new Error('正在处理计划，请稍候');
    set({ loading: true, error: null });
    try {
      await usePersonalizationStore.getState().loadFixture();
      const planned = await shortestLoopService.planConfirmedCandidate(candidate, {
        date,
        timeZone,
        userId: candidate.userId,
      });
      set({ proposal: planned.proposal, replanProposal: null, plannedCandidate: candidate, plannedTaskId: planned.taskId, planningRequest: planned.planningRequest, lastCommit: null, loading: false, error: null });
      return planned.proposal;
    } catch (error) {
      const message = errorMessage(error);
      set({ loading: false, error: message });
      throw error;
    }
  },

  updateDraftSlotTime(slotId, startMin, endMin) {
    const { proposal, planningRequest, loading } = get();
    if (!proposal || proposal.status !== 'draft' || loading) return false;
    if (!planningRequest) {
      set({ error: '请先从已确认任务生成真实草稿，再修改时间' });
      return false;
    }
    if (![startMin, endMin].every((value) => Number.isInteger(value) && value >= 0 && value <= 1439)
      || !proposal.slots.some((slot) => slot.slotId === slotId)) {
      set({ error: '时间段或分钟范围无效' });
      return false;
    }
    const nextSlots = proposal.slots.map((slot) => slot.slotId === slotId ? {
      ...slot,
      startAt: localMinuteToUnix(proposal.date, startMin, proposal.timeZone),
      endAt: localMinuteToUnix(proposal.date, endMin, proposal.timeZone),
    } : slot);
    try {
      // 手动移动不再属于原备选，清空 alternativeId，重新校验和计算评分。
      set({ proposal: reviewDraft(planningRequest, proposal, nextSlots), replanProposal: null, error: null });
      return true;
    } catch (error) {
      set({ error: errorMessage(error) });
      return false;
    }
  },

  selectAlternative(alternativeId) {
    const { proposal, planningRequest, loading } = get();
    if (!proposal || proposal.status !== 'draft' || loading) return false;
    const alternative = proposal.alternatives.find((item) => item.id === alternativeId);
    if (!alternative) return false;
    try {
      const selected = planningRequest
        ? reviewDraft(planningRequest, proposal, alternative.slots, alternative.id)
        : { ...proposal, slots: structuredClone(alternative.slots), score: alternative.score,
          recommendedAlternativeId: alternative.id };
      set({ proposal: selected, replanProposal: null, error: null });
      return true;
    } catch (error) {
      set({ error: errorMessage(error) });
      return false;
    }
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
    if (!proposal || !replan || proposal.status !== 'draft'
      || replan.basePlanId !== proposal.planId || replan.basePlanRevision !== proposal.revision) return false;
    const alternative = replan.alternatives.find((item) => item.id === alternativeId);
    if (!alternative) return false;
    if (get().loading) return false;
    const { planningRequest } = get();
    try {
      const next = planningRequest
        ? reviewDraft(planningRequest, proposal, alternative.slots)
        : { ...proposal, slots: structuredClone(alternative.slots), score: alternative.score, recommendedAlternativeId: undefined };
      set({ proposal: next, replanProposal: { ...replan, recommendedAlternativeId: alternative.id }, error: null });
      return true;
    } catch (error) {
      set({ error: errorMessage(error) });
      return false;
    }
  },

  async commitDraft() {
    const { proposal, plannedCandidate, plannedTaskId, planningRequest, loading } = get();
    if (loading) throw new Error('正在处理计划，请稍候');
    if (proposal?.status === 'confirmed' && get().lastCommit) return get().lastCommit!;
    if (!proposal || proposal.status !== 'draft' || !plannedCandidate || !plannedTaskId || !planningRequest) {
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
        planningRequest,
      }, proposal.timeZone);
      // 先标记已确认，再刷新时间轴，刷新失败不能误报已提交的事务失败。
      set({ proposal: committed.committed.plan, replanProposal: null, lastCommit: committed, loading: false, error: null });
      try {
        await useTimeSlotStore.getState().loadDate(proposal.date);
      } catch {
        set({ error: '计划已保存，时间轴刷新失败，请重新打开页面' });
      }
      return committed;
    } catch (error) {
      const message = errorMessage(error);
      set({ loading: false, error: message });
      throw error;
    }
  },

  clearError: () => set({ error: null }),
}));
