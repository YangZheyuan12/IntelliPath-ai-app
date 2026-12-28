import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { PageHeader } from '@/components/layout/PageHeader';
import { TaskCandidateCard } from '@/components/intake';
import { useIntakeStore } from '@/store/useIntakeStore';

export function TaskInboxPage() {
  const navigate = useNavigate();
  const { candidates, loading, error, loadPending, confirm, ignore } = useIntakeStore();
  useEffect(() => { void loadPending(); }, [loadPending]);

  return (
    <div className="min-h-full bg-app">
      <PageHeader title="任务收件箱" subtitle="识别结果经你确认后才会进入排程" onBack={() => navigate('/tasks')} />
      <div className="space-y-3 px-5 py-4">
        {loading && <p className="text-body text-ink-muted">加载中…</p>}
        {error && <p className="text-body text-heart">{error}</p>}
        {!loading && !error && candidates.length === 0 && <p className="rounded-card bg-surface p-4 text-body text-ink-muted">暂无待确认任务</p>}
        {candidates.map((candidate) => (
          <TaskCandidateCard key={candidate.id} candidate={candidate} onConfirm={() => void confirm(candidate.id)} onIgnore={() => void ignore(candidate.id)} />
        ))}
      </div>
    </div>
  );
}
