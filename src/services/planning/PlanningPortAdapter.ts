import type { ContractMeta, ContractResult, ContractErrorCode, PlanningPort,
  PlanningRequest, ReplanRequest, CommitPlanCommand, CommitReplanCommand, PlanQuery } from '@/domain/contracts';
import { DomainError, StorageError } from '@/domain/errors';
import type { PlanningService } from './PlanningService';
import type { PlanCommitService } from './PlanCommitService';
import type { ReplanService } from './ReplanService';

/** 冻结的 v1.1.0 端口适配；不调用 A/C/D，也不负责外部事件投递。 */
export class PlanningPortAdapter implements PlanningPort {
  constructor(private readonly planning: PlanningService, private readonly commits: PlanCommitService,
    private readonly replans: ReplanService) {}

  private async result<T>(meta: ContractMeta, work: () => Promise<T>): Promise<ContractResult<T>> {
    if (meta.contractVersion !== '1.1.0') return {
      ok: false, meta, error: { code: 'CONTRACT_VERSION_UNSUPPORTED', message: '不支持的契约版本', retryable: false },
    };
    try { return { ok: true, data: await work(), meta }; }
    catch (error) {
      const message = error instanceof DomainError || error instanceof StorageError ? error.message : '排程处理失败';
      let code: ContractErrorCode = error instanceof StorageError ? 'PERSISTENCE_FAILED'
        : error instanceof DomainError ? 'VALIDATION_FAILED' : 'UNKNOWN_ERROR';
      // 保留既有初次确认服务的 DomainError，不破坏其调用者；常见冲突映射到冻结错误码。
      if (error instanceof DomainError) {
        if (/找不到当前用户/.test(message)) code = 'PLAN_NOT_FOUND';
        else if (/版本|过期或|过期.*预演/.test(message)) code = 'STALE_REVISION';
        else if (/有效的环境|上下文已过期/.test(message)) code = 'CONTEXT_EXPIRED';
        else if (/时间轴已变化|冲突|不一致/.test(message)) code = 'PLAN_CONFLICT';
        else if (/硬约束|阻断|可确认的重排备选/.test(message)) code = 'PLAN_BLOCKED';
        else if (/幂等键/.test(message)) code = 'DUPLICATE_REQUEST';
      }
      return { ok: false, meta, error: { code, message, retryable: error instanceof StorageError } };
    }
  }

  generatePlan(request: PlanningRequest) { return this.result(request.meta, () => this.planning.propose(request)); }
  replan(request: ReplanRequest) { return this.result(request.meta, () => this.replans.propose(request)); }
  commitPlan(command: CommitPlanCommand) { return this.result(command.meta, async () => (await this.commits.commitStored(command)).event); }
  commitReplan(command: CommitReplanCommand) { return this.result(command.meta, async () => (await this.replans.commit(command)).event); }
  getPlan(query: PlanQuery) { return this.result(query.meta, () => this.commits.getPlan(query)); }
}
