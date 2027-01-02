import type { TaskCandidate } from '@/domain/contracts';

interface Props {
  candidate: TaskCandidate;
  onConfirm?: () => void;
  onIgnore?: () => void;
  onDetails?: () => void;
  confirmText?: string;
  disabled?: boolean;
}

export function TaskCandidateCard({ candidate, onConfirm, onIgnore, onDetails, confirmText = '确认任务', disabled = false }: Props) {
  return (
    <article className="rounded-card border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-body font-medium text-ink">{candidate.title}</h2>
          <p className="mt-1 text-caption text-ink-muted">
            识别置信度 {Math.round(candidate.extractionConfidence * 100)}% · 版本 {candidate.revision}
          </p>
        </div>
        <span className="rounded-pill bg-accent-soft px-2 py-1 text-caption text-accent">
          {candidate.reviewStatus === 'pending' ? '待确认' : candidate.reviewStatus === 'confirmed' ? '已确认' : '已忽略'}
        </span>
      </div>
      {candidate.description && <p className="mt-3 text-body leading-6 text-ink-soft">{candidate.description}</p>}
      {onDetails && <button type="button" className="press mt-3 text-body font-medium text-accent" disabled={disabled} onClick={onDetails}>查看 / 编辑详情</button>}
      {candidate.reviewStatus === 'pending' && (onConfirm || onIgnore) && (
        <div className="mt-4 flex gap-2">
          {onIgnore && <button type="button" className="press flex-1 rounded-card border border-line py-2 text-body text-ink-soft" disabled={disabled} onClick={onIgnore}>忽略</button>}
          {onConfirm && <button type="button" className="press flex-1 rounded-card bg-accent py-2 text-body text-accent-fg" disabled={disabled} onClick={onConfirm}>{confirmText}</button>}
        </div>
      )}
    </article>
  );
}
