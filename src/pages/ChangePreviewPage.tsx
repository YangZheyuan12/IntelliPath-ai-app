import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PageHeader } from '@/components/layout/PageHeader';
import { usePlanningStore } from '@/store/usePlanningStore';
import { useUiStore } from '@/store/useUiStore';
import { useDayStore } from '@/store/useDayStore';
import { unixToLocalMinute } from '@/services/planning';
import type { PlanProposal } from '@/domain/contracts';

function timeLabel(timestamp: number, plan: PlanProposal) {
  const minute = unixToLocalMinute(timestamp, plan.date, plan.timeZone);
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

export function ChangePreviewPage() {
  const navigate = useNavigate();
  const plan = usePlanningStore((state) => state.proposal);
  const replan = usePlanningStore((state) => state.replanProposal);
  const createPreview = usePlanningStore((state) => state.createReplanPreview);
  const applyAlternative = usePlanningStore((state) => state.applyReplanAlternative);
  const loading = usePlanningStore((state) => state.loading);
  const error = usePlanningStore((state) => state.error);
  const loadSaved = usePlanningStore((state) => state.loadSavedOrFixture);
  const date = useDayStore((state) => state.date);
  const pushToast = useUiStore((state) => state.pushToast);
  const [reason, setReason] = useState('重新评估后续任务');
  const [delayTaskId, setDelayTaskId] = useState('');
  const [selectedId, setSelectedId] = useState<string | undefined>();

  useEffect(() => { if (!plan) void loadSaved(date); }, [plan, loadSaved, date]);
  useEffect(() => { setSelectedId(replan?.recommendedAlternativeId); }, [replan]);
  const selected = useMemo(() => replan?.alternatives.find((item) => item.id === selectedId), [replan, selectedId]);

  const generate = async () => {
    const preview = await createPreview(reason, delayTaskId || undefined);
    if (preview?.alternatives.length) pushToast('预演已生成，正式计划尚未改变');
    else if (!preview) pushToast(usePlanningStore.getState().error ?? '重排失败', 'error');
  };
  const apply = async () => {
    if (!selected || !await applyAlternative(selected.id)) {
      pushToast(usePlanningStore.getState().error ?? '无法确认当前重排方案', 'error');
      return;
    }
    const warning = usePlanningStore.getState().error;
    if (warning) pushToast(warning, 'error');
    else pushToast('已确认新计划版本并更新提醒');
    navigate('/planning');
  };

  return <div className="min-h-full bg-app pb-24">
    <PageHeader title="变化预演" subtitle="确认前不会修改正式时间轴" onBack={() => navigate('/planning')} />
    <main className="space-y-4 px-5 py-4">
      <section className="rounded-card border border-line bg-surface p-4">
        <h2 className="text-lead font-semibold text-ink">重新安排剩余任务</h2>
        <p className="mt-2 text-caption leading-5 text-ink-muted">保留已完成、已开始的任务，优先减少对原计划的移动。当前闭环使用演示环境和本地个人偏好。</p>
        <label className="mt-4 block text-caption font-medium text-ink-muted">变化原因
          <input value={reason} onChange={(event) => { setReason(event.target.value); usePlanningStore.getState().setReplanProposal(null); }} disabled={loading}
            className="mt-1 w-full rounded-card border border-line bg-surface-sunken p-3 text-body text-ink" />
        </label>
        <label className="mt-3 block text-caption font-medium text-ink-muted">延后任务 15 分钟（可选）
          <select value={delayTaskId} disabled={loading} onChange={(event) => { setDelayTaskId(event.target.value); usePlanningStore.getState().setReplanProposal(null); }}
            className="mt-1 w-full rounded-card border border-line bg-surface-sunken p-3 text-body text-ink">
            <option value="">不指定，重新评估剩余任务</option>
            {plan?.slots.map((slot) => <option key={slot.taskId} value={slot.taskId}>{slot.content} · {timeLabel(slot.startAt, plan)}</option>)}
          </select>
        </label>
        <button type="button" className="press mt-3 w-full rounded-card bg-accent py-3 text-body font-medium text-accent-fg disabled:opacity-50"
          onClick={() => void generate()} disabled={plan?.status !== 'confirmed' || loading}>{loading ? '处理中…' : plan?.status === 'confirmed' ? '生成变化预演' : '请先确认正式计划'}</button>
        {error && <p className="mt-3 text-caption text-heart" role="alert">{error}</p>}
      </section>
      {replan && <>
        <section className="rounded-card border border-accent/30 bg-accent-soft p-4">
          <p className="text-body font-semibold text-ink">涉及 {replan.affectedTaskIds.length} 项任务 · 基准版本 {replan.basePlanRevision}</p>
          <p className="mt-1 text-caption text-ink-muted">确认后升级至版本 {replan.basePlanRevision + 1}</p>
        </section>
        {replan.alternativeShortfallReason && <p className="rounded-card bg-surface-sunken p-3 text-caption text-ink-muted">{replan.alternativeShortfallReason}</p>}
        <section className="space-y-2"><h2 className="px-1 text-body font-semibold text-ink">可行方案</h2>
          {replan.alternatives.map((alternative, index) => <button key={alternative.id} type="button" disabled={loading}
            className={`press w-full rounded-card border p-3 text-left ${alternative.id === selectedId ? 'border-accent bg-accent-soft' : 'border-line bg-surface'}`}
            onClick={() => setSelectedId(alternative.id)}>
            <div className="flex items-center justify-between gap-2"><span className="text-body font-medium text-ink">{index === 0 ? '推荐方案' : `备选方案 ${index}`}</span><span className="text-caption text-ink-muted">剩余任务评分 {alternative.score}</span></div>
            <p className="mt-1 text-caption leading-5 text-ink-muted">{alternative.tradeOffs.join('；')}</p>
          </button>)}
        </section>
        {selected && plan && <section className="rounded-card border border-line bg-surface p-4">
          <h2 className="text-body font-semibold text-ink">计划差异</h2>
          <div className="mt-3 space-y-2">{selected.slots.map((slot) => {
            const original = plan.slots.find((item) => item.taskId === slot.taskId);
            const changed = original && (original.startAt !== slot.startAt || original.endAt !== slot.endAt || original.content !== slot.content);
            return <div key={slot.slotId} className="flex items-center justify-between gap-3 rounded-card bg-surface-sunken p-3">
              <span className="min-w-0 truncate text-body text-ink">{slot.content}</span>
              <span className="shrink-0 text-caption tabular-nums text-ink-muted">{original ? changed ?
                `${timeLabel(original.startAt, plan)}–${timeLabel(original.endAt, plan)} → ${timeLabel(slot.startAt, plan)}–${timeLabel(slot.endAt, plan)}`
                : '保持不变' : `新增 ${timeLabel(slot.startAt, plan)}`}</span>
            </div>;
          })}
          {plan.slots.filter((slot) => !selected.slots.some((item) => item.taskId === slot.taskId)).map((slot) =>
            <div key={slot.slotId} className="rounded-card bg-surface-sunken p-3 text-caption text-heart">{slot.content} · 取消</div>)}
          </div>
        </section>}
        <button type="button" disabled={!selected || loading}
          className="press w-full rounded-card bg-accent py-3 text-body font-medium text-accent-fg disabled:opacity-50" onClick={() => void apply()}>确认并保存新计划</button>
      </>}
    </main>
  </div>;
}
