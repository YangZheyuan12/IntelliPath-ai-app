import type { LocationRef } from './common';
import type { ReminderCommand, TravelProposalSet } from './context';
import type { TaskCandidate } from './intake';
import type { PersonalContext } from './personalization';
import type { CommitPlanCommand, PlanProposal, ReplanProposal } from './planning';

export interface ValidationIssue {
  field: string;
  message: string;
}

function requiredText(value: string, field: string, issues: ValidationIssue[]): void {
  if (!value.trim()) issues.push({ field, message: '不能为空' });
}

function confidence(value: number, field: string, issues: ValidationIssue[]): void {
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    issues.push({ field, message: '必须在 0 到 1 之间' });
  }
}

function location(value: LocationRef | undefined, field: string, issues: ValidationIssue[]): void {
  if (!value) return;
  const hasLatitude = value.latitude !== undefined;
  const hasLongitude = value.longitude !== undefined;
  if (hasLatitude !== hasLongitude) {
    issues.push({ field, message: '经纬度必须成对提供' });
  }
  if ((value.resolution === 'resolved' || value.resolution === 'user_confirmed')
    && (!hasLatitude || !hasLongitude)) {
    issues.push({ field, message: '已解析或用户确认的地点必须包含经纬度' });
  }
  if (hasLatitude && (value.latitude! < -90 || value.latitude! > 90)) {
    issues.push({ field: `${field}.latitude`, message: '纬度必须在 -90 到 90 之间' });
  }
  if (hasLongitude && (value.longitude! < -180 || value.longitude! > 180)) {
    issues.push({ field: `${field}.longitude`, message: '经度必须在 -180 到 180 之间' });
  }
}

/** A/B 入口共同使用的候选任务运行时守卫。 */
export function validateTaskCandidate(
  candidate: TaskCandidate | Omit<TaskCandidate, 'evidence'>,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  requiredText(candidate.id, 'id', issues);
  requiredText(candidate.userId, 'userId', issues);
  requiredText(candidate.dedupeKey, 'dedupeKey', issues);
  requiredText(candidate.title, 'title', issues);
  if (!Number.isInteger(candidate.revision) || candidate.revision < 1) {
    issues.push({ field: 'revision', message: '必须是大于等于 1 的整数' });
  }
  const { earliestStart, preferredStart, latestEnd } = candidate.timeWindow;
  if (earliestStart !== undefined && preferredStart !== undefined && earliestStart > preferredStart) {
    issues.push({ field: 'timeWindow.preferredStart', message: '不能早于 earliestStart' });
  }
  if (preferredStart !== undefined && latestEnd !== undefined && preferredStart > latestEnd) {
    issues.push({ field: 'timeWindow.latestEnd', message: '不能早于 preferredStart' });
  }
  if (earliestStart !== undefined && latestEnd !== undefined && earliestStart > latestEnd) {
    issues.push({ field: 'timeWindow.latestEnd', message: '不能早于 earliestStart' });
  }
  location(candidate.location, 'location', issues);
  confidence(candidate.extractionConfidence, 'extractionConfidence', issues);
  if ('evidence' in candidate) {
    candidate.evidence.forEach((item, index) => confidence(
      item.confidence,
      `evidence[${index}].confidence`,
      issues,
    ));
  }
  return issues;
}

/** D 输出个人权重前的运行时守卫。 */
export function validatePersonalContext(context: PersonalContext): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const weights = [
    ['workWeight', context.workWeight],
    ['restWeight', context.restWeight],
    ['exerciseWeight', context.exerciseWeight],
    ['socialWeight', context.socialWeight],
  ] as const;
  for (const [field, value] of weights) confidence(value, field, issues);
  for (const [field, windows] of [
    ['preferredFocusWindows', context.preferredFocusWindows],
    ['protectedRestWindows', context.protectedRestWindows],
  ] as const) {
    windows.forEach((period, index) => {
      if (!Number.isInteger(period.startMin) || period.startMin < 0 || period.startMin > 1439) {
        issues.push({ field: `${field}[${index}].startMin`, message: '必须在 0 到 1439 之间' });
      }
      if (!Number.isInteger(period.endMin) || period.endMin < 0 || period.endMin > 1439) {
        issues.push({ field: `${field}[${index}].endMin`, message: '必须在 0 到 1439 之间' });
      }
    });
  }
  if (context.currentHealth) confidence(
    context.currentHealth.confidence,
    'currentHealth.confidence',
    issues,
  );
  return issues;
}

/** 计划提交时同时校验命令版本和阻断约束。 */
export function validatePlanCommit(
  command: CommitPlanCommand,
  plan: PlanProposal,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (command.userId !== plan.userId) issues.push({ field: 'userId', message: '与计划用户不一致' });
  if (command.planId !== plan.planId) issues.push({ field: 'planId', message: '与计划不一致' });
  if (command.proposalId !== plan.proposalId) issues.push({ field: 'proposalId', message: '与方案不一致' });
  if (command.expectedPlanRevision !== plan.revision) {
    issues.push({ field: 'expectedPlanRevision', message: '与当前计划版本不一致' });
  }
  if (plan.violations.some((item) => item.blocking)) {
    issues.push({ field: 'violations', message: '存在阻断性约束，不能提交计划' });
  }
  if (plan.alternatives.length < 2 && !plan.alternativeShortfallReason?.trim()) {
    issues.push({ field: 'alternativeShortfallReason', message: '少于两个备选方案时必须说明原因' });
  }
  return issues;
}

export function validateReplanProposal(proposal: ReplanProposal): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (proposal.alternatives.length < 2 && !proposal.alternativeShortfallReason?.trim()) {
    issues.push({ field: 'alternativeShortfallReason', message: '少于两个备选方案时必须说明原因' });
  }
  if (proposal.recommendedAlternativeId
    && !proposal.alternatives.some((item) => item.id === proposal.recommendedAlternativeId)) {
    issues.push({ field: 'recommendedAlternativeId', message: '必须引用当前备选方案' });
  }
  return issues;
}

export function validateTravelProposalSet(set: TravelProposalSet): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (set.expiresAt <= set.generatedAt) {
    issues.push({ field: 'expiresAt', message: '必须晚于 generatedAt' });
  }
  set.proposals.forEach((proposal, index) => {
    confidence(proposal.reliability, `proposals[${index}].reliability`, issues);
    if (proposal.userId !== set.userId) {
      issues.push({ field: `proposals[${index}].userId`, message: '与方案集用户不一致' });
    }
    if (proposal.requestId !== set.requestId) {
      issues.push({ field: `proposals[${index}].requestId`, message: '与方案集请求不一致' });
    }
  });
  return issues;
}

export function validateReminderCommand(command: ReminderCommand): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (command.type === 'cancel') return issues;
  if (command.payload.triggerAt === undefined && command.payload.geofence === undefined) {
    issues.push({ field: 'payload', message: 'triggerAt 和 geofence 至少提供一个' });
  }
  if (command.expectedPlanRevision !== command.payload.planRevision) {
    issues.push({ field: 'expectedPlanRevision', message: '与提醒载荷计划版本不一致' });
  }
  location(command.payload.geofence?.center, 'payload.geofence.center', issues);
  if (command.payload.geofence
    && command.payload.geofence.validUntil <= command.payload.geofence.validFrom) {
    issues.push({ field: 'payload.geofence.validUntil', message: '必须晚于 validFrom' });
  }
  return issues;
}

export function assertContractValid(issues: ValidationIssue[]): void {
  if (issues.length > 0) {
    throw new Error(issues.map((issue) => `${issue.field}: ${issue.message}`).join('；'));
  }
}
