import type {
  ContextProvider,
  ContextQuery,
  ContextSnapshot,
  ContractResult,
} from '@/domain/contracts';

/** 联调期固定环境适配器；真实定位与天气接入后只替换此端口实现。 */
export class FixedContextProvider implements ContextProvider {
  constructor(private readonly snapshot: ContextSnapshot) {}

  async getContext(query: ContextQuery): Promise<ContractResult<ContextSnapshot>> {
    return { ok: true, data: structuredClone(this.snapshot), meta: query.meta };
  }
}
