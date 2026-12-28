import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { PageHeader } from '@/components/layout/PageHeader';
import { PlanProposalCard } from '@/components/planning';
import { usePlanningStore } from '@/store/usePlanningStore';

export function PlanningPage() {
  const navigate = useNavigate();
  const proposal = usePlanningStore((state) => state.proposal);
  const loadFixture = usePlanningStore((state) => state.loadFixture);
  useEffect(() => { if (!proposal) loadFixture(); }, [loadFixture, proposal]);
  return <div className="min-h-full bg-app"><PageHeader title="智能排程" subtitle="约束排程模块骨架" onBack={() => navigate('/timeline')} /><div className="space-y-3 px-5 py-4"><button type="button" onClick={() => navigate('/demo/shortest-loop')} className="press w-full rounded-card bg-accent py-3 text-body font-medium text-accent-fg">运行最短闭环演示</button>{proposal && <PlanProposalCard proposal={proposal} />}</div></div>;
}
