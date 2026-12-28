import type { HealthStateSummary } from '@/domain/contracts';

/** 原始健康数据止步于该边界，对外只返回不可逆的摘要。 */
export interface HealthSummaryGateway {
  getSummary(at: number): Promise<HealthStateSummary | undefined>;
}
