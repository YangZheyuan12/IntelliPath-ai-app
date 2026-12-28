import type {
  ContractResult,
  PersonalContext,
  PersonalContextProvider,
  PersonalContextQuery,
} from '@/domain/contracts';

/** 最短闭环的动态 D 模块上下文，不读取或暴露任何原始健康数据。 */
export class DemoPersonalContextProvider implements PersonalContextProvider {
  async getPersonalContext(
    query: PersonalContextQuery,
  ): Promise<ContractResult<PersonalContext>> {
    return {
      ok: true,
      data: {
        userId: query.userId,
        revision: 1,
        strategy: 'balanced',
        workWeight: 0.4,
        restWeight: 0.25,
        exerciseWeight: 0.2,
        socialWeight: 0.15,
        preferredFocusWindows: [{ startMin: 8 * 60, endMin: 22 * 60 }],
        protectedRestWindows: [{ startMin: 12 * 60, endMin: 13 * 60 }],
        currentHealth: {
          level: 'normal',
          fatigueRisk: 'low',
          confidence: 0.8,
          sampledAt: query.meta.producedAt,
          expiresAt: query.meta.producedAt + 24 * 60 * 60_000,
          explanation: ['演示模式使用稳定的中等精力摘要'],
        },
        validUntil: query.meta.producedAt + 24 * 60 * 60_000,
      },
      meta: query.meta,
    };
  }
}
