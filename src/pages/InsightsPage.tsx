import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { PageHeader } from '@/components/layout/PageHeader';
import { PersonalContextCard } from '@/components/personalization';
import { RhythmInsightCard } from '@/components/insights';
import { usePersonalizationStore } from '@/store/usePersonalizationStore';
import { useUiStore } from '@/store/useUiStore';

export function InsightsPage() {
  const navigate = useNavigate();
  const pushToast = useUiStore((s) => s.pushToast);
  const { context, insights, loadFixture, generateInsights, decideInsight } = usePersonalizationStore();
  useEffect(() => { if (!context) void loadFixture(); }, [context, loadFixture]);
  const handleGenerate = async () => {
    try {
      const count = await generateInsights();
      pushToast(count > 0 ? `已更新 ${count} 条建议，保留已有决定` : '证据不足：用时分析需要实际开始与结束记录');
    } catch {
      pushToast('读取执行记录失败，请重试', 'error');
    }
  };
  return <div className="min-h-full bg-app"><PageHeader title="成长复盘" subtitle="只使用健康摘要与执行事实" onBack={() => navigate('/me')} /><div className="space-y-3 px-5 py-4">{context && <PersonalContextCard context={context} />}<section className="rounded-card border border-accent/25 bg-accent-soft p-4"><p className="text-body font-medium text-ink">把决定权留给你</p><p className="mt-1 text-caption leading-5 text-ink-muted">系统只在积累至少 3 条相似执行记录后提出建议，采纳或拒绝都会被记住。</p><button type="button" className="press mt-3 rounded-pill bg-accent px-3 py-2 text-caption font-medium text-accent-fg" onClick={() => void handleGenerate()}>重新分析最近记录</button></section>{insights.map((insight) => <RhythmInsightCard key={insight.id} insight={insight} onDecision={(decision) => { decideInsight(insight.id, decision); pushToast(decision === 'accepted' ? '已采纳这条节奏建议' : '已标记为暂不使用'); }} />)}{insights.length === 0 && <p className="rounded-card border border-line bg-surface p-4 text-body leading-6 text-ink-muted">积累足够执行记录后将在这里生成可确认的习惯建议。完成、延后和重排都会成为分析证据。</p>}</div></div>;
}
