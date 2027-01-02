import type { ReminderRegistration } from '@/domain/contracts';

export function ExecutionStatusCard({ registration }: { registration: ReminderRegistration }) {
  const label = registration.status === 'scheduled' ? '已注册' : registration.status === 'degraded' ? '降级执行' : '已取消';
  return (
    <article className="rounded-card border border-line bg-surface p-4">
      <div className="text-body font-medium text-ink">系统提醒 · {label}</div>
      <p className="mt-1 text-caption text-ink-muted">{registration.reminderId}</p>
      {registration.warnings.map((warning) => <p key={warning} className="mt-2 text-caption text-heart">{warning}</p>)}
    </article>
  );
}
