import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PageHeader } from '@/components/layout/PageHeader';
import { Icon } from '@/components/ui/Icon';
import { Sheet } from '@/components/ui/Sheet';
import { usePlanningStore } from '@/store/usePlanningStore';
import { useUiStore } from '@/store/useUiStore';
import { useDayStore } from '@/store/useDayStore';
import type { PlanProposal, PlannedTaskSlot } from '@/domain/contracts';

type ViewMode = 'canvas' | 'week' | 'calendar';
type CanvasNode = {
  id: string;
  content: string;
  startMin: number;
  endMin: number;
  kind: 'task' | 'fixed' | 'travel';
  location?: string;
  resource?: string;
  reasons?: string[];
  warnings?: string[];
  sourceSlotId?: string;
};

const DAY_START = 7 * 60;
const DAY_END = 22 * 60;
const PX_PER_MIN = 1.04;

function minutesFromTimestamp(value: number) {
  const date = new Date(value);
  return date.getHours() * 60 + date.getMinutes();
}

function formatMinute(value: number) {
  const hours = Math.floor(value / 60).toString().padStart(2, '0');
  const minutes = (value % 60).toString().padStart(2, '0');
  return `${hours}:${minutes}`;
}

function formatDate(dateKey: string) {
  const [, month, date] = dateKey.split('-');
  return `${Number(month)}月${Number(date)}日`;
}

function proposalNodes(proposal: PlanProposal): CanvasNode[] {
  const tasks = proposal.slots.map((slot: PlannedTaskSlot): CanvasNode => ({
    id: slot.slotId,
    content: slot.content,
    startMin: minutesFromTimestamp(slot.startAt),
    endMin: minutesFromTimestamp(slot.endAt),
    kind: 'task',
    location: slot.location?.label,
    resource: slot.reasons.find((reason) => reason.includes('电脑')) ? '电脑 + 网络' : undefined,
    reasons: slot.reasons,
    warnings: slot.warnings,
    sourceSlotId: slot.slotId,
  }));

  // 关系层示例：固定课表和移动中的出行缓冲，不是第二套任务数据。
  const demoNodes: CanvasNode[] = [
    { id: 'fixed-class', content: '数据结构 · 固定课程', startMin: 8 * 60, endMin: 9 * 60 + 40, kind: 'fixed', location: '教学楼 A203' },
    { id: 'travel-library', content: '步行到图书馆', startMin: 9 * 60 + 40, endMin: 10 * 60, kind: 'travel', location: '教学楼 → 图书馆' },
  ];
  return [...demoNodes, ...tasks].sort((a, b) => a.startMin - b.startMin);
}

export function PlanningPage() {
  const navigate = useNavigate();
  const proposal = usePlanningStore((state) => state.proposal);
  const loadFixture = usePlanningStore((state) => state.loadFixture);
  const plannedCandidate = usePlanningStore((state) => state.plannedCandidate);
  const planningLoading = usePlanningStore((state) => state.loading);
  const planningError = usePlanningStore((state) => state.error);
  const generateFromCandidate = usePlanningStore((state) => state.generateFromCandidate);
  const updateDraftSlotTime = usePlanningStore((state) => state.updateDraftSlotTime);
  const commitDraft = usePlanningStore((state) => state.commitDraft);
  const today = useDayStore((state) => state.date);
  const pushToast = useUiStore((state) => state.pushToast);
  const [mode, setMode] = useState<ViewMode>('canvas');
  const [nodes, setNodes] = useState<CanvasNode[]>([]);
  const [selected, setSelected] = useState<CanvasNode | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);

  useEffect(() => {
    if (!proposal) loadFixture();
  }, [loadFixture, proposal]);

  useEffect(() => {
    if (proposal) setNodes(proposalNodes(proposal));
  }, [proposal]);

  const dateLabel = proposal ? formatDate(proposal.date) : '今天';
  const taskNodes = useMemo(() => nodes.filter((node) => node.kind === 'task'), [nodes]);
  const hasConflict = Boolean(proposal?.violations.some((violation) => violation.blocking));

  const moveNode = (id: string, delta: number) => {
    const node = nodes.find((item) => item.id === id);
    if (!node || node.kind !== 'task') return;
    const duration = node.endMin - node.startMin;
    const startMin = Math.max(DAY_START, Math.min(DAY_END - duration, node.startMin + delta));
    const endMin = startMin + duration;
    setNodes((current) => current.map((item) => {
      if (item.id !== id || item.kind !== 'task') return item;
      return { ...item, startMin, endMin };
    }));
    updateDraftSlotTime(id, startMin, endMin);
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    const id = event.dataTransfer.getData('text/plain');
    const rect = event.currentTarget.getBoundingClientRect();
    const rawMinute = DAY_START + (event.clientY - rect.top) / PX_PER_MIN;
    const snappedMinute = Math.round(rawMinute / 15) * 15;
    const node = nodes.find((item) => item.id === id);
    if (!node || node.kind !== 'task') return;
    const duration = node.endMin - node.startMin;
    const startMin = Math.max(DAY_START, Math.min(DAY_END - duration, snappedMinute));
    setNodes((current) => current.map((item) => item.id === id ? { ...item, startMin, endMin: startMin + duration } : item));
    updateDraftSlotTime(id, startMin, startMin + duration);
    setDraggingId(null);
    pushToast(`已吸附到 ${formatMinute(startMin)}，确认计划后生效`);
  };

  const runAiPlan = async () => {
    if (!plannedCandidate) {
      pushToast('请先在任务页确认一项任务', 'error');
      navigate('/tasks');
      return;
    }
    setAiBusy(true);
    try {
      await generateFromCandidate(plannedCandidate, proposal?.date ?? today);
      pushToast('AI 已按地点、电脑资源和你的精力时段重新排版');
    } catch (error) {
      pushToast(error instanceof Error ? error.message : '生成计划失败', 'error');
    } finally {
      setAiBusy(false);
    }
  };

  const savePlan = async () => {
    try {
      await commitDraft();
      pushToast('计划已确认，时间段和提醒已保存');
    } catch (error) {
      pushToast(error instanceof Error ? error.message : '保存计划失败', 'error');
    }
  };

  return (
    <div className="min-h-full bg-app pb-28">
      <PageHeader
        title="计划"
        subtitle={`${dateLabel} · 画布上的每一张卡，都是可调整的安排`}
        right={<button type="button" className="press rounded-pill bg-accent-soft px-3 py-2 text-caption font-medium text-accent" onClick={() => navigate('/planning/change-preview')}>变化预演</button>}
      />

      <main className="space-y-4 px-5 py-4">
        <div className="flex rounded-pill bg-surface-sunken p-1" role="tablist" aria-label="计划视图">
          {([
            ['canvas', '画布'],
            ['week', '周视图'],
            ['calendar', '日历'],
          ] as const).map(([value, label]) => (
            <button key={value} type="button" role="tab" aria-selected={mode === value} className={`min-h-[38px] flex-1 rounded-pill text-caption ${mode === value ? 'bg-surface text-ink shadow-card' : 'text-ink-muted'}`} onClick={() => setMode(value)}>{label}</button>
          ))}
        </div>

        <section className="rounded-card border border-line bg-surface p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-caption font-medium text-accent">AI 排程草案</p>
              <h2 className="mt-1 text-lead font-semibold text-ink">先看关系，再决定是否确认</h2>
              <p className="mt-1 text-caption leading-5 text-ink-muted">已考虑固定课程、地点移动、电脑资源和你的专注时段。</p>
            </div>
            <button type="button" className="press flex min-h-tap items-center gap-1 rounded-pill bg-accent px-3 text-caption font-medium text-accent-fg" onClick={() => void runAiPlan()} disabled={aiBusy || planningLoading}><Icon name="sparkle" size={15} />{aiBusy || planningLoading ? '生成中…' : plannedCandidate ? '重新排一版' : '让 AI 排一版'}</button>
          </div>
          {hasConflict && <div className="mt-3 rounded-card bg-heart-soft px-3 py-2 text-caption text-heart">有阻塞冲突，点击冲突卡查看原因</div>}
          {planningError && <div className="mt-3 rounded-card bg-heart-soft px-3 py-2 text-caption text-heart">{planningError}</div>}
        </section>

        {mode !== 'canvas' ? (
          <section className="rounded-card border border-dashed border-line bg-surface p-5 text-center">
            <p className="text-lead font-medium text-ink">{mode === 'week' ? '周视图' : '日历视图'}正在接入同一份计划数据</p>
            <p className="mt-1 text-body text-ink-muted">先在画布拖拽调整，切换视图时会保持同一套时间段。</p>
            <button type="button" className="press mt-4 rounded-pill bg-accent-soft px-4 py-2 text-body font-medium text-accent" onClick={() => setMode('canvas')}>回到画布</button>
          </section>
        ) : (
          <section className="overflow-hidden rounded-card border border-line bg-surface" data-no-swipe>
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <div><p className="text-caption text-ink-muted">拖动卡片调整时间</p><p className="text-body font-medium text-ink">07:00 — 22:00</p></div>
              <span className="rounded-pill bg-surface-sunken px-2 py-1 text-caption text-ink-muted">15 分钟吸附</span>
            </div>
            <div className="relative h-[936px] overflow-y-auto" onDragOver={(event) => event.preventDefault()} onDrop={handleDrop}>
              <div className="absolute left-0 top-0 w-14 border-r border-line bg-surface-sunken/40" style={{ height: `${(DAY_END - DAY_START) * PX_PER_MIN}px` }}>
                {Array.from({ length: 16 }, (_, index) => {
                  const minute = DAY_START + index * 60;
                  return <span key={minute} className="absolute right-2 text-caption text-ink-faint" style={{ top: `${index * 60 * PX_PER_MIN + 4}px` }}>{formatMinute(minute)}</span>;
                })}
              </div>
              <div className="absolute left-14 right-0 top-0" style={{ height: `${(DAY_END - DAY_START) * PX_PER_MIN}px` }}>
                {Array.from({ length: 16 }, (_, index) => <div key={index} className="absolute left-0 right-0 border-t border-dashed border-line/70" style={{ top: `${index * 60 * PX_PER_MIN}px` }} />)}
                <div className="absolute left-[42%] top-[156px] h-[150px] w-px bg-accent/30" aria-hidden />
                {nodes.map((node) => {
                  const top = (node.startMin - DAY_START) * PX_PER_MIN;
                  const height = Math.max(52, (node.endMin - node.startMin) * PX_PER_MIN);
                  const isDragging = draggingId === node.id;
                  const cardClass = node.kind === 'fixed' ? 'border-ink-faint bg-surface-sunken text-ink-muted' : node.kind === 'travel' ? 'border-accent/30 bg-accent-soft text-accent' : 'border-accent/40 bg-accent text-accent-fg';
                  return (
                    <div key={node.id} className="absolute left-3 right-3" style={{ top, height }}>
                      <div draggable={node.kind === 'task'} onDragStart={(event) => { event.dataTransfer.setData('text/plain', node.id); setDraggingId(node.id); }} onDragEnd={() => setDraggingId(null)} onClick={() => setSelected(node)} className={`press h-full cursor-grab overflow-hidden rounded-card border p-3 shadow-card transition-opacity ${cardClass} ${isDragging ? 'opacity-40' : 'opacity-100'}`}>
                        <div className="flex items-start justify-between gap-2"><div className="min-w-0"><p className="truncate text-body font-medium">{node.content}</p><p className="mt-1 text-caption opacity-80">{formatMinute(node.startMin)} — {formatMinute(node.endMin)}</p></div>{node.kind === 'task' && <Icon name="grip" size={16} />}</div>
                        {node.location && <p className="mt-2 truncate text-caption opacity-80">{node.kind === 'travel' ? '↗ ' : '⌖ '}{node.location}</p>}
                      </div>
                    </div>
                  );
                })}
                {taskNodes.length > 0 && <div className="absolute left-6 top-[272px] flex items-center gap-1 text-caption text-accent"><span className="h-px w-8 bg-accent" /><span>地点关系 → 先移动，再开始任务</span></div>}
              </div>
            </div>
          </section>
        )}

        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="press rounded-card border border-line bg-surface py-3 text-body font-medium text-ink" onClick={() => navigate('/planning/travel')}>协定出行</button>
          <button type="button" className="press rounded-card bg-accent py-3 text-body font-medium text-accent-fg disabled:opacity-50" onClick={() => void savePlan()} disabled={planningLoading || proposal?.status === 'confirmed'}>{proposal?.status === 'confirmed' ? '计划已确认' : planningLoading ? '保存中…' : '确认计划'}</button>
        </div>
      </main>

      <Sheet open={selected !== null} onClose={() => setSelected(null)} title={selected?.content}>
        {selected && <div className="space-y-4 pt-4">
          <div className="rounded-card bg-surface-sunken p-3"><p className="text-caption text-ink-muted">安排时间</p><p className="mt-1 text-lead font-semibold text-ink">{formatMinute(selected.startMin)} — {formatMinute(selected.endMin)}</p></div>
          {selected.location && <div><p className="text-caption text-ink-muted">地点</p><p className="mt-1 text-body text-ink">{selected.location}</p></div>}
          {selected.resource && <div><p className="text-caption text-ink-muted">所需资源</p><p className="mt-1 text-body text-ink">{selected.resource}</p></div>}
          {selected.reasons && <div><p className="text-caption text-ink-muted">为什么这样排</p><ul className="mt-1 space-y-1 text-body text-ink-soft">{selected.reasons.map((reason) => <li key={reason}>· {reason}</li>)}</ul></div>}
          {selected.warnings?.length ? <div className="rounded-card bg-heart-soft p-3 text-body text-heart">{selected.warnings.join('；')}</div> : null}
          {selected.kind === 'task' && <div className="flex gap-2"><button type="button" className="press flex-1 rounded-card border border-line py-3 text-body text-ink" onClick={() => moveNode(selected.id, -15)}>提前 15 分钟</button><button type="button" className="press flex-1 rounded-card bg-accent py-3 text-body text-accent-fg" onClick={() => { moveNode(selected.id, 15); setSelected(null); }}>推迟 15 分钟</button></div>}
        </div>}
      </Sheet>
    </div>
  );
}
