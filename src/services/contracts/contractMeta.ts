import type { ContractMeta, ContractProducer } from '@/domain/contracts';
import type { Clock } from '@/services/clock';

/** 跨模块调用元数据的唯一生成入口，便于联调追踪和测试注入固定 ID。 */
export function createContractMetaFactory(
  producer: ContractProducer,
  clock: Clock,
  newRequestId: () => string,
): (correlationId?: string) => ContractMeta {
  return (correlationId) => {
    const requestId = newRequestId();
    return {
      contractVersion: '1.1.0',
      requestId,
      correlationId: correlationId ?? requestId,
      producedAt: clock.now(),
      producer,
    };
  };
}
