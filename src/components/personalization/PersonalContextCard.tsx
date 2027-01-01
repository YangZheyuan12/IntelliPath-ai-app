import type { PersonalContext } from '@/domain/contracts';

export function PersonalContextCard({ context }: { context: PersonalContext }) {
  const strategyLabel = context.strategy === 'work_focused' ? '工作优先' : context.strategy === 'life_focused' ? '生活优先' : context.strategy === 'custom' ? '自定义' : '平衡型';
  const riskLabel = context.currentHealth?.fatigueRisk === 'high' ? '高' : context.currentHealth?.fatigueRisk === 'medium' ? '中' : context.currentHealth?.fatigueRisk === 'low' ? '低' : '未知';
  return (
    <article className="rounded-card border border-line bg-surface p-4">
      <div className="text-body font-medium text-ink">个人策略 · {strategyLabel}</div>
      <p className="mt-2 text-caption text-ink-muted">
        专注时段 {context.preferredFocusWindows.length} 个 · 疲劳风险 {riskLabel} · 版本 {context.revision}
      </p>
    </article>
  );
}
