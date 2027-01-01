import type { TimeSlotRepository } from '@/domain/ports';
import type { TimeSlot } from '@/domain/types';
import {
  assertContractValid,
  timeSlotAdapter,
  validatePlanCommit,
  type CommitPlanCommand,
  PlanCommittedEvent,
  PlanProposal,
  ReminderPayload,
} from '@/domain/contracts';
import { DomainError } from '@/domain/errors';
import type { Clock } from '@/services/clock';
import { unixToLocalMinute, localMinuteToUnix } from './timeConversion';

export interface PlanCommitResult {
  event: PlanCommittedEvent;
  timeSlots: TimeSlot[];
  reminderPayloads: ReminderPayload[];
}

/** 把 B 的确认方案适配为旧时间轴模型，并生成给 C 的提醒契约。 */
export class PlanCommitService {
  constructor(
    private readonly repository: TimeSlotRepository,
    private readonly clock: Clock,
    private readonly newId: (prefix: string) => string,
  ) {}

  async commit(
    proposal: PlanProposal,
    command: CommitPlanCommand,
  ): Promise<PlanCommitResult> {
    if (proposal.status !== 'draft') throw new DomainError('只有草稿方案可以提交');
    if (proposal.slots.length === 0) throw new DomainError('方案没有可写入的时间段');
    if (proposal.violations.some((violation) => violation.blocking)) {
      throw new DomainError('方案仍有阻断性约束，不能写入时间轴');
    }
    assertContractValid(validatePlanCommit(command, proposal));

    const existing = await this.repository.listByDate(proposal.date);
    const dayStart = localMinuteToUnix(proposal.date, 0, proposal.timeZone);
    const dayEnd = dayStart + 86_400_000;
    const occupied = existing.filter((slot) => !slot.deletedAt).map((slot) => ({
      startAt: localMinuteToUnix(slot.date, slot.startMin, slot.timeZone ?? proposal.timeZone),
      endAt: localMinuteToUnix(slot.date, slot.endMin > slot.startMin ? slot.endMin : slot.startMin + 30, slot.timeZone ?? proposal.timeZone),
    }));
    for (const slot of proposal.slots) {
      if (!Number.isFinite(slot.startAt) || !Number.isFinite(slot.endAt) || slot.startAt < dayStart || slot.endAt > dayEnd || slot.endAt <= slot.startAt) {
        throw new DomainError('时间段无效或跨出当前日期，请重新调整');
      }
      if (occupied.some((range) => slot.startAt < range.endAt && slot.endAt > range.startAt)) {
        throw new DomainError('方案与现有日程或其他事项冲突，请重新排程');
      }
      occupied.push({ startAt: slot.startAt, endAt: slot.endAt });
    }
    const maxOrder = existing.reduce((max, slot) => Math.max(max, slot.order), 0);
    const now = this.clock.now();
    const timeSlots: TimeSlot[] = proposal.slots.map((slot, index) => timeSlotAdapter({
      plan: proposal,
      slot,
      order: maxOrder + (index + 1) * 1000,
      now,
      toLocalMinute: unixToLocalMinute,
    }));
    await this.repository.upsertMany(timeSlots);

    const reminderPayloads: ReminderPayload[] = proposal.slots.map((slot) => ({
      reminderId: this.newId('reminder'),
      userId: proposal.userId,
      planId: proposal.planId,
      slotId: slot.slotId,
      taskId: slot.taskId,
      planRevision: proposal.revision,
      title: slot.content,
      body: '计划即将开始，可直接完成、延后或请求重排。',
      triggerAt: Math.max(now, slot.startAt - 10 * 60_000),
      urgency: 'near',
      actions: ['complete', 'snooze_15m', 'replan'],
    }));
    const confirmedPlan = { ...proposal, status: 'confirmed' as const };
    return {
      timeSlots,
      reminderPayloads,
      event: {
        meta: {
          eventId: this.newId('event'),
          eventType: 'plan.committed',
          contractVersion: '1.1.0',
          correlationId: command.meta.correlationId,
          producedAt: now,
          producer: 'B',
          aggregateId: proposal.planId,
          aggregateRevision: proposal.revision,
          occurredAt: now,
        },
        userId: proposal.userId,
        plan: confirmedPlan,
      },
    };
  }
}
