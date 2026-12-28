import type {
  ContractResult,
  PersonalContext,
  PersonalContextProvider,
  PersonalContextQuery,
} from '@/domain/contracts';

/** D 模块联调期固定个人上下文；真实偏好与健康摘要接入后替换该实现。 */
export class FixedPersonalContextProvider implements PersonalContextProvider {
  constructor(private readonly context: PersonalContext) {}

  async getPersonalContext(
    query: PersonalContextQuery,
  ): Promise<ContractResult<PersonalContext>> {
    return { ok: true, data: structuredClone(this.context), meta: query.meta };
  }
}
