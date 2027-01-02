import { useNavigate } from 'react-router-dom';
import { PageHeader } from '@/components/layout/PageHeader';
import { TaskCandidateCard } from '@/components/intake';
import { PlanProposalCard } from '@/components/planning';
import { ExecutionStatusCard } from '@/components/execution';
import { useShortestLoopStore } from '@/store/useShortestLoopStore';

function Step({ number, title, done }: { number: number; title: string; done: boolean }) {
  return <div className="flex items-center gap-2 text-caption"><span className={`flex h-6 w-6 items-center justify-center rounded-pill ${done ? 'bg-accent text-accent-fg' : 'bg-surface-sunken text-ink-muted'}`}>{done ? '✓' : number}</span><span className={done ? 'text-ink' : 'text-ink-muted'}>{title}</span></div>;
}

export function ShortestLoopPage() {
  const navigate = useNavigate();
  const state = useShortestLoopStore();
  const stageIndex = ['idle', 'discovered', 'planned', 'committed', 'completed'].indexOf(state.stage);

  return (
    <div className="min-h-full bg-app">
      <PageHeader title="最短闭环演示" subtitle="任务发现 → 排程 → 时间轴 → 通知完成 → 学习记录" onBack={() => navigate('/planning')} />
      <div className="space-y-4 px-5 py-4">
        <div className="grid grid-cols-2 gap-2 rounded-card border border-line bg-surface p-3">
          <Step number={1} title="识别任务" done={stageIndex >= 1} />
          <Step number={2} title="确认并排程" done={stageIndex >= 2} />
          <Step number={3} title="写入并提醒" done={stageIndex >= 3} />
          <Step number={4} title="通知完成" done={stageIndex >= 4} />
        </div>

        <section className="space-y-2">
          <label className="text-caption text-ink-muted" htmlFor="loop-source">聊天或分享内容</label>
          <textarea id="loop-source" value={state.inputText} onChange={(event) => state.setInputText(event.target.value)} disabled={state.busy || stageIndex > 0} className="min-h-24 w-full resize-none rounded-card border border-line bg-surface p-3 text-body text-ink outline-none focus:border-accent disabled:opacity-60" />
          <div className="flex items-center gap-3">
            <label className="text-caption text-ink-muted" htmlFor="loop-date">排程日期</label>
            <input id="loop-date" type="date" value={state.date} onChange={(event) => state.setDate(event.target.value)} disabled={state.busy || stageIndex > 1} className="rounded-card border border-line bg-surface px-3 py-2 text-body text-ink" />
          </div>
          {state.stage === 'idle' && <button type="button" disabled={state.busy} onClick={() => void state.discover()} className="press w-full rounded-card bg-accent py-3 text-body font-medium text-accent-fg disabled:opacity-50">{state.busy ? '识别中…' : '1. 识别潜在任务'}</button>}
        </section>

        {state.candidate && <TaskCandidateCard candidate={state.candidate} onConfirm={state.stage === 'discovered' ? () => void state.approveAndPlan() : undefined} />}

        {state.planned && <section className="space-y-2"><PlanProposalCard proposal={state.planned.proposal} />{state.stage === 'planned' && <button type="button" disabled={state.busy} onClick={() => void state.commit()} className="press w-full rounded-card bg-accent py-3 text-body font-medium text-accent-fg disabled:opacity-50">3. 确认方案并写入时间轴</button>}</section>}

        {state.committed && <section className="space-y-2">{state.committed.reminderRegistrations.map((registration) => <ExecutionStatusCard key={registration.reminderId} registration={registration} />)}{state.stage === 'committed' && <button type="button" disabled={state.busy} onClick={() => void state.complete()} className="press w-full rounded-card bg-accent py-3 text-body font-medium text-accent-fg disabled:opacity-50">4. 模拟从通知点击“完成”</button>}</section>}

        {state.executionRecord && <section className="rounded-card border border-line bg-surface p-4"><div className="text-body font-medium text-ink">闭环已完成</div><p className="mt-2 text-caption leading-5 text-ink-muted">时间轴已标记完成，ExecutionRecord 已交给 D 模块保存。事件：{state.executionRecord.sourceEventId}</p><button type="button" onClick={() => navigate('/timeline')} className="press mt-3 rounded-card bg-accent px-4 py-2 text-body text-accent-fg">查看时间轴结果</button></section>}
        {state.error && <p className="rounded-card bg-surface p-3 text-body text-heart">{state.error}</p>}
        {stageIndex > 0 && <button type="button" onClick={state.reset} className="press w-full rounded-card border border-line py-2.5 text-body text-ink-soft">重新演示</button>}
      </div>
    </div>
  );
}
