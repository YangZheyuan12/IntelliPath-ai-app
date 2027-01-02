import { describe, expect, it } from 'vitest';
import {
  timeSlotAdapter,
  validatePlanCommit,
  validateReminderCommand,
  validateTaskCandidate,
  type CommitPlanCommand,
  type ReminderCommand,
} from '@/domain/contracts';
import {
  confirmedTaskCandidateFixture,
  planProposalFixture,
  reminderPayloadFixture,
} from '@/domain/contracts/__fixtures__';

const commandMeta = {
  contractVersion: '1.1.0' as const,
  requestId: 'request-1',
  correlationId: 'correlation-1',
  producedAt: 100,
  producer: 'B' as const,
  idempotencyKey: 'command-1',
};

describe('1.1.0 公共契约运行时校验', () => {
  it('拒绝逆序时间窗和缺失经纬度的已确认地点', () => {
    const issues = validateTaskCandidate({
      ...confirmedTaskCandidateFixture,
      timeWindow: { earliestStart: 300, preferredStart: 200, latestEnd: 100 },
      location: { label: '图书馆', resolution: 'user_confirmed' },
    });

    expect(issues.map((item) => item.field)).toEqual(expect.arrayContaining([
      'timeWindow.preferredStart',
      'timeWindow.latestEnd',
      'location',
    ]));
  });

  it('阻断性约束不能提交，并要求命令版本匹配', () => {
    const command: CommitPlanCommand = {
      meta: commandMeta,
      userId: planProposalFixture.userId,
      planId: planProposalFixture.planId,
      proposalId: planProposalFixture.proposalId,
      expectedPlanRevision: 99,
    };
    const issues = validatePlanCommit(command, {
      ...planProposalFixture,
      violations: [{
        code: 'time_conflict',
        taskIds: ['task-1'],
        message: '冲突',
        blocking: true,
      }],
    });

    expect(issues.map((item) => item.field)).toEqual(expect.arrayContaining([
      'expectedPlanRevision',
      'violations',
    ]));
  });

  it('提醒必须有时间或围栏，且不能用旧计划版本覆盖新载荷', () => {
    const command: ReminderCommand = {
      type: 'schedule',
      meta: commandMeta,
      expectedPlanRevision: 0,
      payload: { ...reminderPayloadFixture, triggerAt: undefined },
    };

    expect(validateReminderCommand(command).map((item) => item.field)).toEqual([
      'payload',
      'expectedPlanRevision',
    ]);
  });

  it('时间轴适配器保存 plan/task/revision 三个追溯键', () => {
    const slot = planProposalFixture.slots[0]!;
    const adapted = timeSlotAdapter({
      plan: planProposalFixture,
      slot,
      order: 1000,
      now: 200,
      toLocalMinute: () => 600,
    });

    expect(adapted).toMatchObject({
      id: slot.slotId,
      planId: planProposalFixture.planId,
      taskId: slot.taskId,
      sourcePlanRevision: planProposalFixture.revision,
      content: slot.content,
    });
  });
});
