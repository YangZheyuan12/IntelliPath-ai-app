import type { TaskCandidate } from '@/domain/contracts';
import type { IntakeExtractor } from './types';

interface Options {
  newId: () => string;
  defaultDurationMin?: number;
}

function normalizeTitle(text: string): string {
  const firstLine = text.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? '';
  return firstLine.replace(/^[\s•·*-]+/, '').slice(0, 80);
}

function stableDedupeKey(userId: string, text: string): string {
  const normalized = text.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
  let hash = 2166136261;
  for (let index = 0; index < normalized.length; index += 1) {
    hash ^= normalized.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `${userId}:${(hash >>> 0).toString(16)}`;
}

/**
 * 最短闭环使用的确定性提取器：把用户主动粘贴的一段文字变成待确认任务。
 * 后续接入真实模型时替换此实现，IntakeService 与页面无需改动。
 */
export class RuleBasedIntakeExtractor implements IntakeExtractor {
  private readonly defaultDurationMin: number;

  constructor(private readonly options: Options) {
    this.defaultDurationMin = options.defaultDurationMin ?? 60;
  }

  async extract(contents: Parameters<IntakeExtractor['extract']>[0]): Promise<TaskCandidate[]> {
    return contents.flatMap((content) => {
      const text = content.text?.trim() ?? '';
      if (!text) return [];
      return [{
        id: this.options.newId(),
        userId: content.userId,
        dedupeKey: stableDedupeKey(content.userId, text),
        revision: 1,
        title: normalizeTitle(text),
        description: text,
        expectedDurationMin: this.defaultDurationMin,
        // 原文没有明确日期时不擅自制造截止时间，由 B 根据用户选定日期安排。
        timeWindow: {},
        dependencies: [],
        resources: [],
        conditions: { environment: 'either', device: ['phone', 'computer'], needsNetwork: false },
        importance: 3,
        urgency: 3,
        energyDemand: 'medium',
        geofenceReminderRequested: false,
        evidence: [content.evidence],
        extractionConfidence: 0.75,
        reviewStatus: 'pending',
      } satisfies TaskCandidate];
    });
  }
}
