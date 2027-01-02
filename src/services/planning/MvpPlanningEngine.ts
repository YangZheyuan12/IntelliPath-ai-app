import type {
  PlanProposal,
  PlannedTaskSlot,
  PlanningRequest,
  ReplanProposal,
  ReplanRequest,
} from '@/domain/contracts';
import type { PlanningEngine } from './PlanningService';
import { normalizeProblem } from './engine/constraints';
import { solveBaseline } from './engine/baselineSolver';

interface Options {
  newId: (prefix: string) => string;
  now: () => number;
}

function averageScore(slots: PlannedTaskSlot[]): number {
  return slots.length ? Math.round(slots.reduce((sum, slot) => sum + slot.score, 0) / slots.length) : 0;
}

/** B 模块基础排程：规范化 DTO → 多策略约束求解 → 独立复核 → 草稿方案。 */
export class MvpPlanningEngine implements PlanningEngine {
  constructor(private readonly options: Options) {}

  async propose(request: PlanningRequest): Promise<PlanProposal> {
    const problem = normalizeProblem(request);
    const { primary, variants } = solveBaseline(problem);
    const slotIds = new Map(primary.slots.map((slot) => [slot.taskId, this.options.newId('slot')]));
    const materialize = (slots: PlannedTaskSlot[]) => slots.map((slot) => {
      const result = structuredClone(slot);
      const task = request.tasks.find((input) => input.taskId === slot.taskId)!.candidate;
      const requiresWeather = task.weatherSensitive
        || (task.conditions.weather?.length && !task.conditions.weather.includes('any'));
      if (requiresWeather && (!request.contextSnapshot.weather
        || request.contextSnapshot.weather.expiresAt < slot.endAt)) {
        result.warnings.push('天气快照未覆盖完整任务时段，执行前需重新核验');
      }
      return { ...result, slotId: slotIds.get(slot.taskId)! };
    });
    const slots = materialize(primary.slots);
    const score = averageScore(slots);
    const alternatives = variants.map((variant, index) => ({
      id: this.options.newId('alternative'),
      slots: materialize(variant),
      score: Math.max(0, averageScore(variant) - index * 3),
      tradeOffs: index === 0
        ? ['优先保证约束可行与任务覆盖率，再考虑优先级和偏好']
        : ['在相同任务集合与硬约束下提供不同的可行时间安排'],
    }));
    return {
      planId: this.options.newId('plan'),
      proposalId: this.options.newId('proposal'),
      userId: request.userId,
      revision: 1,
      date: request.date,
      timeZone: request.timeZone,
      slots,
      alternatives,
      recommendedAlternativeId: alternatives[0]?.id,
      alternativeShortfallReason: alternatives.length < 2
        ? primary.violations.some((item) => item.blocking)
          ? '存在阻断性约束，请修正任务或上下文后重新排程'
          : '当前约束和搜索范围内未找到第二个可行方案'
        : undefined,
      violations: primary.violations,
      score,
      summaryReasons: slots.length > 0
        ? ['已生成无重叠时间段并复核硬约束', ...(primary.violations.length ? ['部分任务未能安排，请查阅约束问题'] : [])]
        : ['没有可提交的时间段'],
      status: 'draft',
      generatedAt: this.options.now(),
    };
  }

  async replan(request: ReplanRequest): Promise<ReplanProposal> {
    return {
      proposalId: this.options.newId('replan'),
      userId: request.userId,
      basePlanId: request.currentPlanId,
      basePlanRevision: request.expectedPlanRevision,
      date: new Date(request.meta.producedAt).toISOString().slice(0, 10),
      timeZone: 'UTC',
      affectedTaskIds: [],
      alternatives: [],
      alternativeShortfallReason: 'MVP 重排内核尚未生成备选方案',
      generatedAt: this.options.now(),
    };
  }
}
