import type { PlanProposal } from '@/domain/contracts';

export function PlanProposalCard({ proposal }: { proposal: PlanProposal }) {
  return (
    <article className="rounded-card border border-line bg-surface p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-body font-medium text-ink">{proposal.date} 计划方案</h2>
        <span className="text-caption text-accent">评分 {proposal.score}</span>
      </div>
      <p className="mt-2 text-caption text-ink-muted">
        {proposal.slots.length} 个时间段 · {proposal.violations.length} 个约束提示
      </p>
      <ul className="mt-3 space-y-2">
        {proposal.slots.map((slot) => (
          <li key={slot.slotId} className="rounded-card bg-surface-sunken px-3 py-2 text-body text-ink-soft">
            {new Date(slot.startAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            {' – '}
            {new Date(slot.endAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            <span className="ml-2 text-caption text-ink-muted">{slot.taskId}</span>
          </li>
        ))}
      </ul>
    </article>
  );
}
