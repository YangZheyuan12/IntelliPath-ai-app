import type { PersonalContext } from '@/domain/contracts';

export function PersonalContextCard({ context }: { context: PersonalContext }) {
  return (
    <article className="rounded-card border border-line bg-surface p-4">
      <div className="text-body font-medium text-ink">个人策略 · {context.strategy}</div>
      <p className="mt-2 text-caption text-ink-muted">
        专注时段 {context.preferredFocusWindows.length} 个 · 疲劳风险 {context.currentHealth?.fatigueRisk ?? '未知'}
      </p>
    </article>
  );
}
