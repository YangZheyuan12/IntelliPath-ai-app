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

/** B 模块基础排程：规范化 DTO → 多策略约束求解 → 独立复核 → 草稿方案。 */
export class MvpPlanningEngine implements PlanningEngine {
  constructor(private readonly options: Options) {}

  async propose(request: PlanningRequest): Promise<PlanProposal> {
    const problem = normalizeProblem(request);
    const { primary, variants } = solveBaseline(problem, request);
    const slotIds = new Map(primary.slots.map((slot) => [slot.taskId, this.options.newId('slot')]));
    const materialize = (slots: PlannedTaskSlot[]) => slots.map((slot) => ({
      ...structuredClone(slot), slotId: slotIds.get(slot.taskId)!,
    }));
    const slots = materialize(primary.slots);
    const score = Math.round(primary.score);
    const alternatives = variants.map((variant, index) => ({
      id: this.options.newId('alternative'),
      slots: materialize(variant.slots),
      score: Math.round(variant.score),
      tradeOffs: index === 0
        ? ['在搜索到的方案中，优先保证重要紧急任务与覆盖率，再比较综合评分']
        : [`与推荐方案综合评分相差 ${Math.round(primary.score) - Math.round(variant.score)} 分`,
          '时间安排不同，硬约束已重新复核'],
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
        ? [
          '已生成无重叠时间段并复核硬约束',
          `已安排 ${primary.taskCount}/${request.tasks.length} 项任务，综合评分 ${score}/100`,
          ...(primary.congestionPenalty > 0 ? ['连续安排时间过长已计入综合评分扣分'] : []),
          ...(primary.violations.length ? ['部分任务未能安排，请查阅约束问题'] : []),
        ]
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
