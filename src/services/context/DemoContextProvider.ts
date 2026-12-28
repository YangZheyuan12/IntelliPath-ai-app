import type {
  ContextProvider,
  ContextQuery,
  ContextSnapshot,
  ContractResult,
} from '@/domain/contracts';

/** 最短闭环的动态 C 模块上下文：每次查询都生成未过期快照。 */
export class DemoContextProvider implements ContextProvider {
  async getContext(query: ContextQuery): Promise<ContractResult<ContextSnapshot>> {
    return {
      ok: true,
      data: {
        snapshotId: `context-${query.meta.requestId}`,
        userId: query.userId,
        capturedAt: query.at,
        expiresAt: query.at + 30 * 60_000,
        networkAvailable: true,
        permissions: {
          notification: 'granted',
          foregroundLocation: 'prompt',
          backgroundLocation: 'prompt',
        },
        availableResources: [
          { type: 'computer', label: '演示电脑', available: true, confidence: 1 },
          { type: 'network', label: '校园网络', available: true, confidence: 1 },
        ],
      },
      meta: query.meta,
    };
  }
}
