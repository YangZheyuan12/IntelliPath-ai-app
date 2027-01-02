import type { SourceEvidence } from '@/domain/contracts';
import type { IntakeContent } from '@/services/intake';

export type TaskSourceContent = IntakeContent;

/** A 模块的数据源适配边界；聊天、分享与截图接入分别实现此接口。 */
export interface TaskSourceAdapter {
  readonly sourceType: SourceEvidence['sourceType'];
  read(): Promise<TaskSourceContent[]>;
}
