import type { RhythmInsight } from '@/domain/contracts';

export function RhythmInsightCard({ insight, onDecision }: { insight: RhythmInsight; onDecision?: (decision: 'accepted' | 'rejected') => void }) {
  const statusLabel = insight.status === 'accepted' ? '已采纳' : insight.status === 'rejected' ? '已拒绝' : insight.status === 'expired' ? '已过期' : '待确认';
  return (
    <article className="rounded-card border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-3"><div className="text-body font-medium text-ink">{insight.conclusion}</div><span className={`shrink-0 rounded-pill px-2 py-1 text-micro ${insight.status === 'accepted' ? 'bg-accent-soft text-accent' : insight.status === 'rejected' ? 'bg-surface-sunken text-ink-faint' : 'bg-accent-soft text-accent'}`}>{statusLabel}</span></div>
      <p className="mt-2 text-caption text-ink-muted">{insight.evidenceCount} 条证据 · 置信度 {Math.round(insight.confidence * 100)}%</p>
      {insight.status === 'proposed' && onDecision && <div className="mt-3 flex gap-2"><button type="button" className="press flex-1 min-h-[38px] rounded-card bg-accent text-caption font-medium text-accent-fg" onClick={() => onDecision('accepted')}>采纳建议</button><button type="button" className="press flex-1 min-h-[38px] rounded-card border border-line text-caption text-ink-muted" onClick={() => onDecision('rejected')}>暂不使用</button></div>}
    </article>
  );
}
