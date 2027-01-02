import type { TravelProposal } from '@/domain/contracts';

const modeLabels: Record<TravelProposal['mode'], string> = { walk: '步行', bike: '骑行', bus: '公交', drive: '驾车' };
const riskLabels: Record<TravelProposal['weatherRisk'], string> = { low: '天气低风险', medium: '天气中风险', high: '天气高风险' };

export function TravelProposalCard({
  proposal,
  selected = false,
  onSelect,
  onConfirm,
}: {
  proposal: TravelProposal;
  selected?: boolean;
  onSelect?: () => void;
  onConfirm?: () => void;
}) {
  const content = (
    <>
      <div className="flex items-center justify-between text-body text-ink">
        <span>{modeLabels[proposal.mode]} · {proposal.durationMin} 分钟</span>
        <span className="text-caption text-ink-muted">{proposal.status === 'confirmed' ? '已确认' : proposal.status === 'proposed' ? '候选' : proposal.status}</span>
      </div>
      <div className="mt-1 flex gap-3 text-caption text-ink-muted">
        <span>{new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' }).format(proposal.departAt)} 出发</span>
        <span>¥{(proposal.estimatedCost ?? 0).toFixed(1)}</span>
        <span>{riskLabels[proposal.weatherRisk]}</span>
      </div>
      <p className="mt-2 text-caption text-ink-muted">{proposal.reasons.join('；')}</p>
      {onConfirm && proposal.status === 'proposed' && <button type="button" onClick={(event) => { event.stopPropagation(); onConfirm(); }} className="press mt-3 rounded-pill bg-accent px-3 py-1.5 text-caption font-medium text-accent-fg">确认这个方案</button>}
    </>
  );
  return (
    <article className={`rounded-card border bg-surface p-4 ${selected ? 'border-accent ring-1 ring-accent/30' : 'border-line'}`} onClick={onSelect}>
      {content}
    </article>
  );
}
