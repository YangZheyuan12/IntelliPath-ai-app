import type { RhythmInsight } from '@/domain/contracts';

export function RhythmInsightCard({ insight }: { insight: RhythmInsight }) {
  return (
    <article className="rounded-card border border-line bg-surface p-4">
      <div className="text-body font-medium text-ink">{insight.conclusion}</div>
      <p className="mt-2 text-caption text-ink-muted">{insight.evidenceCount} 条证据 · 置信度 {Math.round(insight.confidence * 100)}%</p>
    </article>
  );
}
