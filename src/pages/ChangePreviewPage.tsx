import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PageHeader } from '@/components/layout/PageHeader';
import { usePlanningStore } from '@/store/usePlanningStore';
import { useUiStore } from '@/store/useUiStore';

function timeLabel(timestamp: number) {
  const date = new Date(timestamp);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function ChangePreviewPage() {
  const navigate = useNavigate();
  const plan = usePlanningStore((state) => state.proposal);
  const replan = usePlanningStore((state) => state.replanProposal);
  const createPreview = usePlanningStore((state) => state.createReplanPreview);
  const applyAlternative = usePlanningStore((state) => state.applyReplanAlternative);
  const pushToast = useUiStore((state) => state.pushToast);
  const [reason, setReason] = useState('临时延后当前任务');
  const [selectedId, setSelectedId] = useState<string | undefined>();

  useEffect(() => {
    if (replan?.recommendedAlternativeId) setSelectedId(replan.recommendedAlternativeId);
  }, [replan]);

  const selected = useMemo(
    () => replan?.alternatives.find((alternative) => alternative.id === selectedId),
    [replan, selectedId],
  );

  const generate = () => {
    const preview = createPreview(reason);
    if (preview) {
      setSelectedId(preview.recommendedAlternativeId);
      pushToast('变化预演已生成，正式计划尚未改变');
    }
  };

  const apply = () => {
    if (!selected) return;
    if (plan?.status !== 'draft') {
      pushToast('已确认的计划不能直接覆盖，请回到计划页重新生成草案', 'error');
      return;
    }
    if (!applyAlternative(selected.id)) {
      pushToast(usePlanningStore.getState().error ?? '无法采用当前预演方案', 'error');
      return;
    }
    pushToast('已采用预演方案，回到计划页确认后才会生效');
    navigate('/planning');
  };

  return <div className="min-h-full bg-app pb-24">
    <PageHeader title="变化预演" subtitle="确认前不会修改正式时间轴" onBack={() => navigate('/planning')} />
    <main className="space-y-4 px-5 py-4">
      <section className="rounded-card border border-line bg-surface p-4">
        <p className="text-caption font-medium text-accent">先看后果</p>
        <h2 className="mt-1 text-lead font-semibold text-ink">如果现在发生变化，后面的安排会怎样？</h2>
        <p className="mt-2 text-caption leading-5 text-ink-muted">系统会保留已经完成的事实，只对受影响的任务给出候选方案。选择方案前不会写入时间轴。</p>
        <label className="mt-4 block text-caption font-medium text-ink-muted">变化原因<select value={reason} onChange={(event) => setReason(event.target.value)} className="mt-1 w-full rounded-card border border-line bg-surface-sunken p-3 text-body text-ink outline-none focus:border-accent"><option>临时延后当前任务</option><option>天气或地点发生变化</option><option>我今天精力不足</option><option>主动压缩晚间安排</option></select></label>
        <button type="button" className="press mt-3 w-full rounded-card bg-accent py-3 text-body font-medium text-accent-fg" onClick={generate} disabled={!plan}>{plan ? '生成变化预演' : '请先生成一份计划'}</button>
      </section>

      {!replan ? <section className="rounded-card border border-dashed border-line bg-surface p-5 text-center"><p className="text-body font-medium text-ink">还没有新的变化</p><p className="mt-1 text-caption leading-5 text-ink-muted">可以从今日主页点击“重新安排”，或在这里主动生成一次预演。</p></section> : <>
        <section className="rounded-card border border-accent/30 bg-accent-soft p-4"><div className="flex items-center justify-between"><div><p className="text-caption text-accent">受影响范围</p><p className="mt-1 text-body font-semibold text-ink">{replan.affectedTaskIds.length} 个任务 · 版本 {replan.basePlanRevision}</p></div><span className="rounded-pill bg-surface px-2 py-1 text-caption text-ink-muted">未提交</span></div></section>
        <section className="space-y-2"><h2 className="px-1 text-body font-semibold text-ink">候选方案</h2>{replan.alternatives.map((alternative, index) => { const active = alternative.id === selectedId; return <button key={alternative.id} type="button" className={`press w-full rounded-card border p-3 text-left ${active ? 'border-accent bg-accent-soft' : 'border-line bg-surface'}`} onClick={() => setSelectedId(alternative.id)}><div className="flex items-center justify-between gap-2"><span className="text-body font-medium text-ink">{index === 0 ? '保留当前计划' : '延后 15 分钟'}</span><span className="text-caption text-ink-muted">评分 {Math.round(alternative.score)}</span></div><p className="mt-1 text-caption leading-5 text-ink-muted">{alternative.tradeOffs.join('；')}</p>{active && <span className="mt-2 inline-flex rounded-pill bg-accent px-2 py-1 text-caption text-accent-fg">已选</span>}</button>; })}</section>
        {selected && <section className="rounded-card border border-line bg-surface p-4"><h2 className="text-body font-semibold text-ink">时间变化</h2><div className="mt-3 space-y-2">{selected.slots.map((slot) => { const original = plan?.slots.find((item) => item.taskId === slot.taskId); return <div key={slot.slotId} className="flex items-center justify-between gap-3 rounded-card bg-surface-sunken p-3"><span className="min-w-0 truncate text-body text-ink">{slot.content}</span><span className="shrink-0 text-caption tabular-nums text-ink-muted">{original ? timeLabel(original.startAt) : '—'} → {timeLabel(slot.startAt)}</span></div>; })}</div></section>}
        <button type="button" className="press w-full rounded-card bg-accent py-3 text-body font-medium text-accent-fg" onClick={apply}>采用此预演方案</button>
      </>}
    </main>
  </div>;
}
