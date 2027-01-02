import type { ExecutionRecord, RhythmInsight } from '@/domain/contracts';
import type { InsightEngine } from './types';

const MIN_EVIDENCE = 3;

/**
 * 本地、可解释的节奏洞察引擎。
 *
 * 这不是医疗或黑盒模型：只读取已记录的执行动作，只有达到最小证据数才给出
 * “待确认”建议。后续接入真实学习模型时仍复用 InsightEngine 契约。
 */
export class RhythmInsightEngine implements InsightEngine {
  async generate(records: ExecutionRecord[]): Promise<RhythmInsight[]> {
    const unique = [...new Map(records.map((record) => [record.sourceEventId, record])).values()];
    const completed = unique.filter(
      (record) => record.action === 'complete' && record.plannedStartAt !== undefined && record.plannedEndAt !== undefined && record.actualStartAt !== undefined && record.actualEndAt !== undefined
        && record.plannedEndAt > record.plannedStartAt && record.actualEndAt > record.actualStartAt,
    );
    const snoozed = unique.filter((record) => record.action === 'snooze_15m');
    const result: RhythmInsight[] = [];
    const userId = records[0]?.userId ?? 'user-demo';
    const createdAt = Date.now();

    if (completed.length >= MIN_EVIDENCE) {
      const planned = completed.reduce((sum, record) => sum + (record.plannedEndAt! - record.plannedStartAt!), 0) / completed.length;
      const actual = completed.reduce((sum, record) => sum + (record.actualEndAt! - record.actualStartAt!), 0) / completed.length;
      const ratio = actual / Math.max(planned, 1);
      const direction = ratio >= 1.15 ? '比计划平均多花一些时间' : ratio <= 0.85 ? '通常会比计划更快完成' : '与计划时长比较接近';
      result.push({
        id: `${userId}:duration_estimate`,
        userId,
        insightType: 'duration_estimate',
        conclusion: `你最近 ${completed.length} 次完成记录${direction}，下次可以把缓冲预留在事项卡片里。`,
        evidenceCount: completed.length,
        confidence: Math.min(0.95, 0.5 + completed.length * 0.08),
        status: 'proposed',
        createdAt,
      });

      const hours = completed.map((record) => new Date(record.actualStartAt!).getHours());
      const focusHour = hours.sort((a, b) => hours.filter((hour) => hour === b).length - hours.filter((hour) => hour === a).length)[0];
      const evidenceCount = hours.filter((hour) => hour === focusHour).length;
      if (focusHour !== undefined && evidenceCount >= MIN_EVIDENCE) {
        result.push({
          id: `${userId}:focus_window:${focusHour}`,
          userId,
          insightType: 'focus_window',
          conclusion: `有 ${evidenceCount} 次已完成任务在 ${String(focusHour).padStart(2, '0')}:00 左右开始，可作为安排专注事项的参考；这不代表该时段效率更高。`,
          evidenceCount,
          confidence: Math.min(0.9, 0.45 + completed.length * 0.07),
          status: 'proposed',
          createdAt,
        });
      }
    }

    if (snoozed.length >= MIN_EVIDENCE) {
      result.push({
        id: `${userId}:snooze_pattern`,
        userId,
        insightType: 'snooze_pattern',
        conclusion: `最近有 ${snoozed.length} 次事项被延后 15 分钟，可能需要更大的准备缓冲或更少的连续安排。`,
        evidenceCount: snoozed.length,
        confidence: Math.min(0.9, 0.5 + snoozed.length * 0.06),
        status: 'proposed',
        createdAt,
      });
    }

    return result;
  }
}
