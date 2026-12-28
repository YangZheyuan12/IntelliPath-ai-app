import type { ExecutionRecord, RhythmInsight } from '@/domain/contracts';

/** D 模块成长洞察算法插槽。骨架阶段只定义输入输出，不绑定具体学习算法。 */
export interface InsightEngine {
  generate(records: ExecutionRecord[]): Promise<RhythmInsight[]>;
}
