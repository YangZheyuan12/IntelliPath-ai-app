import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { PageHeader } from '@/components/layout/PageHeader';
import { ContextOverviewCard } from '@/components/context';
import { PlanProposalCard } from '@/components/planning';
import { usePlanningStore } from '@/store/usePlanningStore';

export function PlanningPage() {
  const navigate = useNavigate();
  const proposal = usePlanningStore((state) => state.proposal);
  const loadFixture = usePlanningStore((state) => state.loadFixture);
  useEffect(() => { if (!proposal) loadFixture(); }, [loadFixture, proposal]);
  return <div className="min-h-full bg-app"><PageHeader title="智能排程" subtitle="约束排程模块骨架" onBack={() => navigate('/timeline')} /><div className="space-y-3 px-5 py-4"><ContextOverviewCard /><button type="button" onClick={() => navigate('/planning/travel')} className="press w-full rounded-card border border-accent bg-accent/10 py-3 text-body font-medium text-accent">协定出行方案</button><button type="button" onClick={() => navigate('/planning/integration')} className="press w-full rounded-card border border-line bg-surface py-3 text-body font-medium text-ink">运行 C 联调演示</button><button type="button" onClick={() => navigate('/demo/shortest-loop')} className="press w-full rounded-card bg-accent py-3 text-body font-medium text-accent-fg">运行最短闭环演示</button>{proposal && <PlanProposalCard proposal={proposal} />}</div></div>;
}
