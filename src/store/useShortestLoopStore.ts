import { create } from 'zustand';
import type { ExecutionRecord, TaskCandidate } from '@/domain/contracts';
import type { TimeSlot } from '@/domain/types';
import type {
  CommittedLoopResult,
  PlannedLoopResult,
} from '@/services/demo';
import { todayKey } from '@/utils/date';
import { shortestLoopService } from './bootstrap';
import { useDayStore } from './useDayStore';
import { useTimeSlotStore } from './useTimeSlotStore';

export type ShortestLoopStage = 'idle' | 'discovered' | 'planned' | 'committed' | 'completed';

interface ShortestLoopState {
  inputText: string;
  date: string;
  stage: ShortestLoopStage;
  busy: boolean;
  error: string | null;
  candidate: TaskCandidate | null;
  planned: PlannedLoopResult | null;
  committed: CommittedLoopResult | null;
  completedSlot: TimeSlot | null;
  executionRecord: ExecutionRecord | null;
  setInputText: (inputText: string) => void;
  setDate: (date: string) => void;
  discover: () => Promise<void>;
  approveAndPlan: () => Promise<void>;
  commit: () => Promise<void>;
  complete: () => Promise<void>;
  reset: () => void;
}

const initialText = '完成小组报告，整理班级群中的材料并在今晚提交。';

async function refreshTimeline(date: string): Promise<void> {
  if (useDayStore.getState().date !== date) {
    useDayStore.getState().setDate(date);
  }
  await useTimeSlotStore.getState().loadDate(date);
}

export const useShortestLoopStore = create<ShortestLoopState>((set, get) => ({
  inputText: initialText,
  date: todayKey(),
  stage: 'idle',
  busy: false,
  error: null,
  candidate: null,
  planned: null,
  committed: null,
  completedSlot: null,
  executionRecord: null,
  setInputText: (inputText) => set({ inputText }),
  setDate: (date) => set({ date }),

  async discover() {
    set({ busy: true, error: null });
    try {
      const candidate = await shortestLoopService.discoverFromText(get().inputText, 'demo-user', { repeatableDemo: true });
      set({ candidate, stage: 'discovered', busy: false, planned: null, committed: null, completedSlot: null, executionRecord: null });
    } catch (error) {
      set({ busy: false, error: error instanceof Error ? error.message : '识别失败' });
    }
  },

  async approveAndPlan() {
    const candidate = get().candidate;
    if (!candidate) return;
    set({ busy: true, error: null });
    try {
      const planned = await shortestLoopService.approveAndPlan({
        candidateId: candidate.id,
        date: get().date,
        timeZone: 'Asia/Shanghai',
        userId: 'demo-user',
      });
      set({ candidate: planned.candidate, planned, stage: 'planned', busy: false });
    } catch (error) {
      set({ busy: false, error: error instanceof Error ? error.message : '排程失败' });
    }
  },

  async commit() {
    const planned = get().planned;
    if (!planned) return;
    set({ busy: true, error: null });
    try {
      const committed = await shortestLoopService.commitPlan(planned, 'Asia/Shanghai');
      await refreshTimeline(get().date);
      set({ committed, stage: 'committed', busy: false });
    } catch (error) {
      set({ busy: false, error: error instanceof Error ? error.message : '提交计划失败' });
    }
  },

  async complete() {
    const committed = get().committed;
    if (!committed) return;
    set({ busy: true, error: null });
    try {
      const result = await shortestLoopService.completeFromNotification(
        committed,
        committed.taskId,
        'Asia/Shanghai',
      );
      await refreshTimeline(get().date);
      set({ completedSlot: result.timeSlot, executionRecord: result.executionRecord, stage: 'completed', busy: false });
    } catch (error) {
      set({ busy: false, error: error instanceof Error ? error.message : '完成任务失败' });
    }
  },

  reset() {
    set({
      inputText: initialText,
      date: todayKey(),
      stage: 'idle',
      busy: false,
      error: null,
      candidate: null,
      planned: null,
      committed: null,
      completedSlot: null,
      executionRecord: null,
    });
  },
}));
