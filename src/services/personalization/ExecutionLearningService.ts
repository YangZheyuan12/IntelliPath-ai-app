import type { ExecutionRecordRepository } from '@/domain/ports';
import type {
  ContractMeta,
  ContractResult,
  ExecutionLearningPort,
  RecordExecutionCommand,
} from '@/domain/contracts';

/** D 模块执行事件入口；仓储唯一索引保证同一 sourceEventId 只学习一次。 */
export class ExecutionLearningService implements ExecutionLearningPort {
  constructor(
    private readonly repository: ExecutionRecordRepository,
    private readonly createMeta: () => ContractMeta,
  ) {}

  async recordExecution(
    command: RecordExecutionCommand,
  ): Promise<ContractResult<{ stored: true }>> {
    await this.repository.putIfAbsent(command.record);
    return { ok: true, data: { stored: true }, meta: this.createMeta() };
  }
}
