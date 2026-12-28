import { useNavigate } from 'react-router-dom';
import { PageHeader } from '@/components/layout/PageHeader';
import { usePlanningStore } from '@/store/usePlanningStore';

export function ChangePreviewPage() {
  const navigate = useNavigate();
  const proposal = usePlanningStore((state) => state.replanProposal);
  return <div className="min-h-full bg-app"><PageHeader title="变化预演" subtitle="确认前不会修改正式时间轴" onBack={() => navigate('/planning')} /><div className="px-5 py-4 text-body text-ink-muted">{proposal ? `${proposal.affectedTaskIds.length} 个任务受影响` : '等待环境、执行或任务变化触发重排'}</div></div>;
}
