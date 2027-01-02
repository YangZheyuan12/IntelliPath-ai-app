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
import type { PlanningRepository } from '@/domain/planningPersistence';
import type { ReplanService } from './ReplanService';

/** B 模块的算法插槽。真实约束求解器与固定测试求解器都实现同一接口。 */
export interface PlanningEngine {
  propose(request: PlanningRequest): Promise<PlanProposal>;
  replan(request: ReplanRequest): Promise<ReplanProposal>;
}

/** B 模块统一入口，先执行跨模块契约守卫，再调用可替换的排程内核。 */
export class PlanningService {
  constructor(private readonly engine: PlanningEngine, private readonly repository?: PlanningRepository,
    private readonly replanner?: ReplanService) {}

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
    const snapshot = structuredClone(request);
    if (this.repository) {
      for (const task of snapshot.tasks) {
        if (task.candidateId !== task.candidate.id || task.candidateRevision !== task.candidate.revision) {
          throw new DomainError('任务候选标识或版本与确认快照不一致');
        }
      }
    }
    const proposal = await this.engine.propose(snapshot);
    if (this.repository) {
      // 保存 B 实际需要的确认快照，不复制 A 的原始证据摘要。
      for (const task of snapshot.tasks) {
        delete task.evidenceSummary;
        // 运行时 DTO 可能携带额外 evidence 字段（例如测试 fixture）。
        delete (task.candidate as { evidence?: unknown }).evidence;
      }
      if (proposal.userId !== snapshot.userId || proposal.date !== snapshot.date
        || proposal.timeZone !== snapshot.timeZone || proposal.status !== 'draft') {
        throw new DomainError('排程内核返回的草稿与请求不一致');
      }
      await this.repository.addDraft({
        id: proposal.planId, userId: snapshot.userId, date: snapshot.date,
        status: 'draft', request: snapshot, proposal: structuredClone(proposal),
      });
    }
    return proposal;
  }

  replan(request: ReplanRequest): Promise<ReplanProposal> {
    return this.replanner ? this.replanner.propose(request) : this.engine.replan(request);
  }
}
