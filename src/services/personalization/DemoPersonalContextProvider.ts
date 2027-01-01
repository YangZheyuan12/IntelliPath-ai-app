import type {
  ContractResult,
  PersonalContext,
  PersonalContextProvider,
  PersonalContextQuery,
} from '@/domain/contracts';

/** 最短闭环的动态 D 模块上下文，不读取或暴露任何原始健康数据。 */
export class DemoPersonalContextProvider implements PersonalContextProvider {
  private context: PersonalContext | null = null;

  /** 由“我的”页更新的本地上下文；下一次排程会读取到同一份快照。 */
  setContext(context: PersonalContext): void {
    this.context = structuredClone(context);
  }

  async getPersonalContext(
    query: PersonalContextQuery,
  ): Promise<ContractResult<PersonalContext>> {
    const current = this.context ?? {
      userId: query.userId,
      revision: 1,
      strategy: 'balanced' as const,
      workWeight: 0.4,
      restWeight: 0.25,
      exerciseWeight: 0.2,
      socialWeight: 0.15,
      preferredFocusWindows: [{ startMin: 8 * 60, endMin: 22 * 60 }],
      protectedRestWindows: [{ startMin: 12 * 60, endMin: 13 * 60 }],
      currentHealth: {
        level: 'normal' as const,
        fatigueRisk: 'low' as const,
        confidence: 0.8,
        sampledAt: query.meta.producedAt,
        expiresAt: query.meta.producedAt + 24 * 60 * 60_000,
        explanation: ['演示模式使用稳定的中等精力摘要'],
      },
      validUntil: query.meta.producedAt + 24 * 60 * 60_000,
    } satisfies PersonalContext;

    return {
      ok: true,
      data: {
        ...structuredClone(current),
        userId: query.userId,
        validUntil: query.meta.producedAt + 86_400_000,
        currentHealth: current.currentHealth && current.currentHealth.expiresAt > query.meta.producedAt ? structuredClone(current.currentHealth) : undefined,
      },
      meta: query.meta,
    };
  }
}
