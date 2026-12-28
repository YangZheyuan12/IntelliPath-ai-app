import type { TaskCandidate } from '@/domain/contracts';
import type { TaskSourceContent } from '@/platform/taskSources';
import type { TaskExtractionPort } from '@/services/intake';

/** AI 厂商无关的任务提取边界；实现不得直接写入 Store 或数据库。 */
export interface IntakeExtractor extends TaskExtractionPort {
  extract(contents: TaskSourceContent[]): Promise<TaskCandidate[]>;
}
