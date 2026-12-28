import type { SourceEvidence, TaskCandidate } from '@/domain/contracts';

export interface IntakeContent {
  sourceId: string;
  userId: string;
  text?: string;
  imageDataUrl?: string;
  evidence: SourceEvidence;
}

/** A 模块语义提取端口；平台 AI 或本地规则实现不得直接落库。 */
export interface TaskExtractionPort {
  extract(contents: IntakeContent[]): Promise<TaskCandidate[]>;
}
