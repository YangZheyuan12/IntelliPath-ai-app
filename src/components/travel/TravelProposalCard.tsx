import type { TravelProposal } from '@/domain/contracts';

export function TravelProposalCard({ proposal }: { proposal: TravelProposal }) {
  return (
    <article className="rounded-card border border-line bg-surface p-4">
      <div className="flex items-center justify-between text-body text-ink">
        <span>{proposal.mode} · {proposal.durationMin} 分钟</span>
        <span className="text-caption text-ink-muted">{proposal.status}</span>
      </div>
      <p className="mt-2 text-caption text-ink-muted">{proposal.reasons.join('；')}</p>
    </article>
  );
}
