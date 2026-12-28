import type {
  PlanProposal,
  PlanningRequest,
  ReplanProposal,
  ReplanRequest,
} from '@/domain/contracts';
import {
  assertContractValid,
  validatePersonalContext,
  validateTaskCandidate,
} from '@/domain/contracts';
import { DomainError } from '@/domain/errors';

/** B 模块的算法插槽。真实约束求解器与固定测试求解器都实现同一接口。 */
export interface PlanningEngine {
  propose(request: PlanningRequest): Promise<PlanProposal>;
  replan(request: ReplanRequest): Promise<ReplanProposal>;
}

/** B 模块统一入口，先执行跨模块契约守卫，再调用可替换的排程内核。 */
export class PlanningService {
  constructor(private readonly engine: PlanningEngine) {}

  async propose(request: PlanningRequest): Promise<PlanProposal> {
    if (request.tasks.some((task) => task.candidate.reviewStatus !== 'confirmed')) {
      throw new DomainError('排程只接受用户已确认的任务');
    }
    for (const task of request.tasks) {
      if (task.candidate.userId !== request.userId) throw new DomainError('任务不属于当前用户');
      assertContractValid(validateTaskCandidate(task.candidate));
    }
    if (request.contextSnapshot.userId !== request.userId
      || request.personalContext.userId !== request.userId) {
      throw new DomainError('上下文不属于当前用户');
    }
    assertContractValid(validatePersonalContext(request.personalContext));
    if (request.contextSnapshot.expiresAt <= request.meta.producedAt) {
      throw new DomainError('环境快照已过期，请刷新后再排程');
    }
    return this.engine.propose(request);
  }

  replan(request: ReplanRequest): Promise<ReplanProposal> {
    return this.engine.replan(request);
  }
}
