import type { TimeSlotRepository } from '@/domain/ports';
import type { TimeSlot } from '@/domain/types';
import type {
  ConfirmedTaskCandidate,
  CommandMeta,
  ContextProvider,
  ContractMeta,
  ExecutionLearningPort,
  ExecutionRecord,
  IanaTimeZone,
  LocalDate,
  PersonalContextProvider,
  PlanCommittedEvent,
  PlanProposal,
  PlanningRequest,
  ReminderPayload,
  ReminderExecutorPort,
  ReminderRegistration,
  TaskCandidate,
} from '@/domain/contracts';
import { DomainError } from '@/domain/errors';
import type { Clock } from '@/services/clock';
import type { IntakeService, TaskExtractionPort } from '@/services/intake';
import type { PlanCommitService, PlanningService } from '@/services/planning';
import { localMinuteToUnix, unixToLocalMinute } from '@/services/planning';

interface Dependencies {
  clock: Clock;
  newId: (prefix: string) => string;
  createMeta: (producer: 'A' | 'B' | 'C' | 'D', correlationId?: string) => ContractMeta;
  extractor: TaskExtractionPort;
  intake: IntakeService;
  context: ContextProvider;
  personalContext: PersonalContextProvider;
  planning: PlanningService;
  planCommit: PlanCommitService;
  reminderExecutor: ReminderExecutorPort;
  executionLearning: ExecutionLearningPort;
  timeSlots: TimeSlotRepository;
}

export interface PlannedLoopResult {
  candidate: ConfirmedTaskCandidate;
  taskId: string;
  proposal: PlanProposal;
  planningRequest: PlanningRequest;
}

export interface CommittedLoopResult extends PlannedLoopResult {
  committed: PlanCommittedEvent;
  timeSlots: TimeSlot[];
  reminderRegistrations: ReminderRegistration[];
  reminderPayloads: ReminderPayload[];
}

export interface CompletedLoopResult {
  timeSlot: TimeSlot;
  executionRecord: ExecutionRecord;
}

function unwrap<T>(result: { ok: true; data: T } | { ok: false; error: { message: string } }): T {
  if (!result.ok) throw new DomainError(result.error.message);
  return result.data;
}

/**
 * 第三部分最短闭环的应用编排器。
 * 各业务能力均通过冻结契约调用；本类不读取任何模块 Store 或原生实现。
 */
export class ShortestLoopService {
  constructor(private readonly deps: Dependencies) {}

  async discoverFromText(
    text: string,
    userId = 'demo-user',
    options: { repeatableDemo?: boolean } = {},
  ): Promise<TaskCandidate> {
    const trimmed = text.trim();
    if (!trimmed) throw new DomainError('请先输入一段待识别内容');
    const now = this.deps.clock.now();
    const candidates = await this.deps.extractor.extract([{
      sourceId: this.deps.newId('source'),
      userId,
      text: trimmed,
      evidence: {
        sourceType: 'share_text',
        sourceApp: '最短闭环演示',
        excerpt: trimmed.slice(0, 160),
        capturedAt: now,
        confidence: 1,
      },
    }]);
    const candidate = candidates[0];
    if (!candidate) throw new DomainError('没有从这段内容中识别出任务');
    // 真实识别继续去重；显式演示按钮允许每次创建独立的演示任务。
    return this.deps.intake.savePending(options.repeatableDemo
      ? { ...candidate, dedupeKey: `${userId}:demo:${candidate.id}` }
      : candidate);
  }

  /** 用户主动新增任务，无需 AI 提取；与识别任务共享 A → B 确认入口。 */
  async addManualCandidate(text: string, userId = 'demo-user'): Promise<TaskCandidate> {
    const title = text.trim();
    if (!title) throw new DomainError('任务标题不能为空');
    const id = this.deps.newId('candidate');
    return this.deps.intake.savePending({
      id,
      userId,
      dedupeKey: `${userId}:manual:${id}`,
      revision: 1,
      title: title.slice(0, 80),
      description: title,
      expectedDurationMin: 60,
      timeWindow: {},
      dependencies: [],
      resources: [],
      conditions: { environment: 'either' },
      importance: 3,
      urgency: 3,
      energyDemand: 'medium',
      geofenceReminderRequested: false,
      evidence: [{ sourceType: 'manual', excerpt: title.slice(0, 160), capturedAt: this.deps.clock.now(), confidence: 1 }],
      extractionConfidence: 1,
      reviewStatus: 'pending',
    });
  }

  async approveAndPlan(input: {
    candidateId: string;
    date: LocalDate;
    timeZone: IanaTimeZone;
    userId: string;
  }): Promise<PlannedLoopResult> {
    const candidate = await this.deps.intake.approve(input.candidateId);
    return this.planConfirmedCandidate(candidate, input);
  }

  /**
   * 对已经由用户确认的候选任务生成排程草案。
   *
   * 收件箱和计划页分开时，A 会先完成确认，B 再接收 confirmed candidate。
   * 这个入口避免重复 approve，同时继续复用最短闭环的上下文、个人状态和既有时间段读取。
   */
  async planConfirmedCandidate(
    candidate: ConfirmedTaskCandidate,
    input: {
      date: LocalDate;
      timeZone: IanaTimeZone;
      userId: string;
    },
  ): Promise<PlannedLoopResult> {
    if (candidate.reviewStatus !== 'confirmed') throw new DomainError('排程只接受已确认的任务');
    if (candidate.userId !== input.userId) throw new DomainError('任务不属于当前用户');
    const correlationId = this.deps.newId('flow');
    const planningMeta = this.deps.createMeta('B', correlationId);
    const [personalResult, contextResult, existing] = await Promise.all([
      this.deps.personalContext.getPersonalContext({
        meta: planningMeta,
        userId: input.userId,
        date: input.date,
        timeZone: input.timeZone,
      }),
      this.deps.context.getContext({
        meta: planningMeta,
        userId: input.userId,
        timeZone: input.timeZone,
        at: planningMeta.producedAt,
        requiredCapabilities: ['network', 'resources'],
      }),
      this.deps.timeSlots.listByDate(input.date),
    ]);
    const personalContext = unwrap(personalResult);
    const contextSnapshot = unwrap(contextResult);
    const existingSlots = existing.map((slot) => ({
      id: slot.id,
      taskId: slot.taskId,
      planId: slot.planId,
      revision: slot.sourcePlanRevision,
      date: slot.date,
      startAt: localMinuteToUnix(slot.date, slot.startMin, slot.timeZone ?? input.timeZone),
      endAt: localMinuteToUnix(
        slot.date,
        slot.endMin > slot.startMin ? slot.endMin : slot.startMin + 30,
        slot.timeZone ?? input.timeZone,
      ),
      movable: true,
    }));
    const taskId = this.deps.newId('task');
    const { evidence, ...candidateSnapshot } = candidate;
    const planningRequest: PlanningRequest = {
      meta: planningMeta,
      userId: input.userId,
      date: input.date,
      timeZone: input.timeZone,
      tasks: [{
        taskId,
        candidateId: candidate.id,
        candidateRevision: candidate.revision,
        candidate: candidateSnapshot,
        evidenceSummary: evidence.map(({ excerpt, confidence }) => ({ excerpt, confidence })),
      }],
      existingSlots,
      personalContext,
      contextSnapshot,
      confirmedTravel: [],
    };
    const proposal = await this.deps.planning.propose(planningRequest);
    return { candidate, taskId, proposal, planningRequest };
  }

  async commitPlan(
    planned: PlannedLoopResult,
    _timeZone: IanaTimeZone,
  ): Promise<CommittedLoopResult> {
    for (const slot of planned.proposal.slots.filter((item) => item.taskId === planned.taskId)) {
      const allowedTime = planned.candidate.timeWindow;
      if (slot.startAt < (allowedTime.earliestStart ?? -Infinity) || slot.endAt > (allowedTime.latestEnd ?? Infinity)) {
        throw new DomainError('调整后的时间超出任务允许时段，请重新排程');
      }
    }
    const commitMeta: CommandMeta = {
      ...this.deps.createMeta('B'),
      idempotencyKey: `commit-plan:${planned.proposal.planId}:${planned.proposal.revision}`,
    };
    const result = await this.deps.planCommit.commit(planned.proposal, {
      meta: commitMeta,
      userId: planned.proposal.userId,
      planId: planned.proposal.planId,
      proposalId: planned.proposal.proposalId,
      alternativeId: planned.proposal.recommendedAlternativeId,
      expectedPlanRevision: planned.proposal.revision,
    });
    const reminderRegistrations: ReminderRegistration[] = [];
    for (const payload of result.reminderPayloads) {
      try {
        const registration = unwrap(await this.deps.reminderExecutor.execute({
          type: 'schedule',
          meta: {
            ...this.deps.createMeta('B', commitMeta.correlationId),
            idempotencyKey: `schedule-reminder:${payload.reminderId}:${payload.planRevision}`,
          },
          expectedPlanRevision: payload.planRevision,
          payload,
        }));
        reminderRegistrations.push(registration);
      } catch {
        // B 已原子确认计划，C 的外部提醒失败不能让页面误报保存失败。
        // 稳定的 reminderId / payload 已保存在回执中，可用同一命令重试。
        reminderRegistrations.push({
          reminderId: payload.reminderId, status: 'degraded', degradedReason: 'unknown',
          warnings: ['计划已保存，但提醒注册失败，请稍后重试'],
        });
      }
    }
    return {
      ...planned,
      proposal: result.event.plan,
      committed: result.event,
      timeSlots: result.timeSlots,
      reminderRegistrations,
      reminderPayloads: result.reminderPayloads,
    };
  }

  async completeFromNotification(
    committed: CommittedLoopResult,
    taskId: string,
    timeZone: IanaTimeZone,
  ): Promise<CompletedLoopResult> {
    const plannedSlot = committed.committed.plan.slots.find((slot) => slot.taskId === taskId);
    if (!plannedSlot) throw new DomainError('计划中找不到待完成任务');
    const slots = await this.deps.timeSlots.listByDate(committed.committed.plan.date);
    const current = slots.find((slot) => slot.id === plannedSlot.slotId);
    if (!current) throw new DomainError('时间轴中找不到已提交的时间段');
    const now = this.deps.clock.now();
    const actionMinute = unixToLocalMinute(now, current.date, timeZone);
    const actualStartMin = current.actualStartMin ?? Math.min(current.startMin, actionMinute);
    const completed: TimeSlot = {
      ...current,
      done: true,
      actualStartMin,
      actualEndMin: Math.max(actionMinute, actualStartMin),
      updatedAt: now,
    };
    await this.deps.timeSlots.upsertMany([completed]);

    const sourceEventId = `notification:${committed.committed.plan.planId}:${taskId}:complete`;
    const idempotencyKey = `execution:${sourceEventId}`;
    const executionRecord: ExecutionRecord = {
      id: `execution:${sourceEventId}`,
      userId: committed.committed.userId,
      sourceEventId,
      idempotencyKey,
      taskId,
      planId: committed.committed.plan.planId,
      planRevision: committed.committed.plan.revision,
      plannedStartAt: plannedSlot.startAt,
      plannedEndAt: plannedSlot.endAt,
      actualActionAt: now,
      actualStartAt: Math.min(localMinuteToUnix(current.date, actualStartMin, timeZone), now),
      actualEndAt: now,
      action: 'complete',
      source: 'notification',
    };
    unwrap(await this.deps.executionLearning.recordExecution({
      meta: {
        ...this.deps.createMeta('C', committed.committed.meta.correlationId),
        idempotencyKey,
      },
      record: executionRecord,
    }));

    const reminder = committed.reminderPayloads.find((item) => item.taskId === taskId);
    if (reminder) {
      unwrap(await this.deps.reminderExecutor.execute({
        type: 'cancel',
        meta: {
          ...this.deps.createMeta('B', committed.committed.meta.correlationId),
          idempotencyKey: `cancel-reminder:${reminder.reminderId}:${reminder.planRevision}`,
        },
        userId: reminder.userId,
        planId: reminder.planId,
        reminderId: reminder.reminderId,
        expectedPlanRevision: reminder.planRevision,
        reason: 'task_completed',
      }));
    }
    return { timeSlot: completed, executionRecord };
  }
}
