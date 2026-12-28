import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { PageHeader } from '@/components/layout/PageHeader';
import { PersonalContextCard } from '@/components/personalization';
import { RhythmInsightCard } from '@/components/insights';
import { usePersonalizationStore } from '@/store/usePersonalizationStore';

export function InsightsPage() {
  const navigate = useNavigate();
  const { context, insights, loadFixture } = usePersonalizationStore();
  useEffect(() => { if (!context) loadFixture(); }, [context, loadFixture]);
  return <div className="min-h-full bg-app"><PageHeader title="成长复盘" subtitle="只使用健康摘要与执行事实" onBack={() => navigate('/me')} /><div className="space-y-3 px-5 py-4">{context && <PersonalContextCard context={context} />}{insights.map((insight) => <RhythmInsightCard key={insight.id} insight={insight} />)}{insights.length === 0 && <p className="text-body text-ink-muted">积累足够执行记录后将在这里生成可确认的习惯建议。</p>}</div></div>;
}
