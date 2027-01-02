import type { TimeSlot } from '@/domain/types';
import { currentPlan, type DraftSelection, type PlanCommitReceipt, type PlanningRecord, type PlanningRepository } from '@/domain/planningPersistence';
import {
  timeSlotAdapter, validatePlanCommit,
  type CommitPlanCommand, type PlanProposal, type PlanQuery, type ReminderPayload,
} from '@/domain/contracts';
import { DomainError } from '@/domain/errors';
import type { Clock } from '@/services/clock';
import { unixToLocalMinute, localMinuteToUnix } from './timeConversion';
import { reviewDraft, selectDraftSlots } from './DraftReview';

export type PlanCommitResult = PlanCommitReceipt;

/** B 模块初次计划确认；不执行 C 的提醒、不读取 A/D 的真实服务。 */
export class PlanCommitService {
  constructor(
    private readonly repository: PlanningRepository,
    private readonly clock: Clock,
    private readonly newId: (prefix: string) => string,
  ) {}

  async getPlan(query: PlanQuery): Promise<PlanProposal> {
    if (query.meta.contractVersion !== '1.1.0') throw new DomainError('不支持的契约版本');
    const record = await this.repository.get(query.userId, query.planId);
    if (!record) throw new DomainError('找不到当前用户的计划');
    return currentPlan(record);
  }

  async listConfirmedPlans(userId: string, date: string): Promise<PlanProposal[]> {
    const records = await this.repository.listConfirmedByDate(userId, date);
    return records.flatMap((record) => record.confirmation ? [record.replanHistory?.[record.replanHistory.length - 1]?.receipt.event ?? record.confirmation.receipt.event] : [])
      .sort((a, b) => b.meta.producedAt - a.meta.producedAt || a.plan.planId.localeCompare(b.plan.planId))
      .map((event) => event.plan);
  }

  /** 跨模块命令不需要自行构造整份草稿；选择原始推荐或指定的已存备选。 */
  async commitStored(command: CommitPlanCommand): Promise<PlanCommitResult> {
    const record = await this.repository.get(command.userId, command.planId);
    if (!record) throw new DomainError('找不到当前用户的排程草稿');
    return this.commit(record.proposal, command);
  }

  async commit(proposal: PlanProposal, command: CommitPlanCommand): Promise<PlanCommitResult> {
    if (command.meta.contractVersion !== '1.1.0' || typeof command.meta.idempotencyKey !== 'string' || !command.meta.idempotencyKey.trim()) {
      throw new DomainError('确认命令版本或幂等键无效');
    }
    if (proposal.status !== 'draft') throw new DomainError('只有草稿方案可以提交');
    // 提前复制 UI 数据，事务处理期间不允许外部修改选择。
    const submitted = structuredClone(proposal);
    const input = structuredClone(command);
    return this.repository.commit(input,
      (record) => this.select(record, submitted, input),
      (record, selection, existing) => this.prepare(record, selection, existing, input),
    );
  }

  private select(record: PlanningRecord, submitted: PlanProposal, command: CommitPlanCommand): DraftSelection {
    const original = record.proposal;
    const issues = validatePlanCommit(command, original);
    if (issues.length) throw new DomainError(issues.map((issue) => issue.message).join('；'));
    if (submitted.planId !== original.planId || submitted.proposalId !== original.proposalId
      || submitted.revision !== original.revision || submitted.userId !== original.userId
      || submitted.date !== original.date || submitted.timeZone !== original.timeZone) {
      throw new DomainError('提交的草稿与已保存方案不一致或版本过期');
    }
    if (new Set(record.request.tasks.map((task) => task.candidateId)).size !== record.request.tasks.length) {
      throw new DomainError('草稿包含重复候选任务，不能确认');
    }
    // alternativeId 是用户明确选择的原始备选。手动调整时须清空 alternativeId。
    // 永远不信任客户端传来的评分、标题、约束或替换后的 alternatives。
    const alternative = command.alternativeId === undefined ? undefined
      : original.alternatives.find((item) => item.id === command.alternativeId);
    if (command.alternativeId !== undefined && !alternative) throw new DomainError('找不到指定备选方案');
    const slots = selectDraftSlots(original, alternative?.slots ?? submitted.slots);
    const fingerprint = JSON.stringify([
      command.planId, command.proposalId, command.expectedPlanRevision, command.alternativeId ?? null,
      [...slots].sort((a, b) => a.taskId.localeCompare(b.taskId))
        .map((slot) => [slot.slotId, slot.taskId, slot.startAt, slot.endAt]),
    ]);
    return { fingerprint, slots, alternativeId: alternative?.id };
  }

  private prepare(record: PlanningRecord, selection: DraftSelection, existing: TimeSlot[],
    command: CommitPlanCommand): PlanCommitResult {
    const now = this.clock.now();
    const { request, proposal } = record;
    if (request.contextSnapshot.expiresAt <= now || request.personalContext.validUntil <= now) {
      throw new DomainError('排程上下文已过期，请刷新后重新排程');
    }
    if (selection.slots.some((slot) => slot.startAt < now)) throw new DomainError('任务开始时间已过去，请重新排程');
    // 原始草稿的约束仍须满足，不允许提交时放宽。
    reviewDraft(request, proposal, selection.slots, selection.alternativeId);
    // 再按事务内最新时间轴及实际确认时间复核。确认不新增 5 分钟准备时间，
    // 但不得写入已过去的任务；重新计算健康有效性和评分。
    const active = existing.filter((slot) => slot.deletedAt == null);
    const current = {
      ...request,
      meta: { ...request.meta, producedAt: now },
      existingSlots: active.map((slot) => ({
        id: slot.id, taskId: slot.taskId, planId: slot.planId, revision: slot.sourcePlanRevision,
        date: slot.date,
        startAt: localMinuteToUnix(slot.date, slot.startMin, slot.timeZone ?? proposal.timeZone),
        endAt: localMinuteToUnix(slot.date, slot.endMin > slot.startMin ? slot.endMin : slot.startMin + 30,
          slot.timeZone ?? proposal.timeZone),
        movable: false,
      })),
    };
    const reviewed = reviewDraft(current, proposal, selection.slots, selection.alternativeId, 0);
    const confirmedPlan = { ...reviewed, status: 'confirmed' as const };
    const maxOrder = active.reduce((max, slot) => Math.max(max, slot.order), 0);
    const timeSlots = reviewed.slots.map((slot, index) => timeSlotAdapter({
      plan: confirmedPlan, slot, order: maxOrder + (index + 1) * 1000, now, toLocalMinute: unixToLocalMinute,
    }));
    const reminderPayloads: ReminderPayload[] = reviewed.slots.map((slot) => ({
      reminderId: this.newId('reminder'), userId: reviewed.userId,
      planId: reviewed.planId, slotId: slot.slotId, taskId: slot.taskId,
      planRevision: reviewed.revision, title: slot.content,
      body: '计划即将开始，可直接完成、延后或请求重排。',
      triggerAt: Math.max(now, slot.startAt - 10 * 60_000), urgency: 'near',
      actions: ['complete', 'snooze_15m', 'replan'],
    }));
    return {
      timeSlots, reminderPayloads,
      event: {
        meta: {
          eventId: this.newId('event'), eventType: 'plan.committed', contractVersion: '1.1.0',
          correlationId: command.meta.correlationId, producedAt: now, producer: 'B',
          aggregateId: reviewed.planId, aggregateRevision: reviewed.revision, occurredAt: now,
        },
        userId: reviewed.userId, plan: confirmedPlan,
      },
    };
  }
}
