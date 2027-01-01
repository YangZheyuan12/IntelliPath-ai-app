import type { ExecutionRecord, RhythmInsight } from '@/domain/contracts';
import { newId } from '@/services/idService';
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
    const completed = records.filter(
      (record) => record.action === 'complete' && record.plannedStartAt !== undefined && record.plannedEndAt !== undefined && record.actualEndAt !== undefined,
    );
    const snoozed = records.filter((record) => record.action === 'snooze_15m');
    const result: RhythmInsight[] = [];
    const userId = records[0]?.userId ?? 'user-demo';
    const createdAt = Date.now();

    if (completed.length >= MIN_EVIDENCE) {
      const planned = completed.reduce((sum, record) => sum + (record.plannedEndAt! - record.plannedStartAt!), 0) / completed.length;
      // 当前闭环在用户点“完成”时一定有 actualEndAt；若没有单独的开始事件，
      // 用计划开始作为保守估计，避免完成记录永远无法进入洞察样本。
      const actual = completed.reduce((sum, record) => sum + (record.actualEndAt! - (record.actualStartAt ?? record.plannedStartAt!)), 0) / completed.length;
      const ratio = actual / Math.max(planned, 1);
      const direction = ratio >= 1.15 ? '比计划平均多花一些时间' : ratio <= 0.85 ? '通常会比计划更快完成' : '与计划时长比较接近';
      result.push({
        id: newId('insight'),
        userId,
        insightType: 'duration_estimate',
        conclusion: `你最近 ${completed.length} 次完成记录${direction}，下次可以把缓冲预留在事项卡片里。`,
        evidenceCount: completed.length,
        confidence: Math.min(0.95, 0.5 + completed.length * 0.08),
        status: 'proposed',
        createdAt,
      });

      const hours = completed.map((record) => new Date(record.actualActionAt).getHours());
      const focusHour = hours.sort((a, b) => hours.filter((hour) => hour === b).length - hours.filter((hour) => hour === a).length)[0];
      if (focusHour !== undefined) {
        result.push({
          id: newId('insight'),
          userId,
          insightType: 'focus_window',
          conclusion: `你在 ${String(focusHour).padStart(2, '0')}:00 左右完成任务较稳定，建议把需要专注的事项优先放到这个时段。`,
          evidenceCount: completed.length,
          confidence: Math.min(0.9, 0.45 + completed.length * 0.07),
          status: 'proposed',
          createdAt,
        });
      }
    }

    if (snoozed.length >= MIN_EVIDENCE) {
      result.push({
        id: newId('insight'),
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
