import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PageHeader } from '@/components/layout/PageHeader';
import { Icon } from '@/components/ui/Icon';
import { Sheet } from '@/components/ui/Sheet';
import { ContextOverviewCard } from '@/components/context';
import { usePlanningStore } from '@/store/usePlanningStore';
import { useUiStore } from '@/store/useUiStore';
import { useDayStore } from '@/store/useDayStore';
import { useRangeStore } from '@/store/useRangeStore';
import { monthGrid, monthLabel, toMonthKey, weekKeys, weekdayLabel } from '@/utils/date';
import type { ConstraintViolation, PlanProposal, PlannedTaskSlot, PlanningRequest } from '@/domain/contracts';
import type { TimeSlot } from '@/domain/types';
import { unixToLocalMinute } from '@/services/planning';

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

function formatMinute(value: number) {
  const hours = Math.floor(value / 60).toString().padStart(2, '0');
  const minutes = (value % 60).toString().padStart(2, '0');
  return `${hours}:${minutes}`;
}

function formatDate(dateKey: string) {
  const [, month, date] = dateKey.split('-');
  return `${Number(month)}月${Number(date)}日`;
}

function proposalNodes(proposal: PlanProposal, request?: PlanningRequest | null): CanvasNode[] {
  const tasks = proposal.slots.map((slot: PlannedTaskSlot): CanvasNode => ({
    id: slot.slotId,
    content: slot.content,
    startMin: unixToLocalMinute(slot.startAt, proposal.date, proposal.timeZone),
    endMin: unixToLocalMinute(slot.endAt, proposal.date, proposal.timeZone),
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
  const fixed: CanvasNode[] = request ? [
    ...request.existingSlots.map((slot): CanvasNode => ({
      id: `existing:${slot.id}`, content: '已有时间段', kind: 'fixed',
      startMin: unixToLocalMinute(slot.startAt, proposal.date, proposal.timeZone),
      endMin: unixToLocalMinute(slot.endAt ?? slot.startAt + 30 * 60_000, proposal.date, proposal.timeZone),
    })),
    ...request.confirmedTravel.map((route): CanvasNode => ({
      id: `travel:${route.id}`, content: '已确认出行', kind: 'travel',
      startMin: unixToLocalMinute(route.departAt, proposal.date, proposal.timeZone),
      endMin: unixToLocalMinute(route.arriveAt, proposal.date, proposal.timeZone),
    })),
  ].filter((node) => node.startMin < node.endMin) : proposal.status === 'confirmed' ? [] : demoNodes;
  return [...fixed, ...tasks].sort((a, b) => a.startMin - b.startMin);
}

function timeSlotNode(slot: TimeSlot): CanvasNode {
  return {
    id: slot.id,
    content: slot.content,
    startMin: slot.startMin,
    endMin: slot.endMin > slot.startMin ? slot.endMin : slot.startMin + 30,
    kind: 'task',
    location: slot.locationLabel,
    reasons: slot.planningReasons,
    sourceSlotId: slot.id,
  };
}

function violationLabel(code: ConstraintViolation['code']) {
  const labels: Record<ConstraintViolation['code'], string> = {
    time_conflict: '时间冲突',
    deadline_risk: '截止风险',
    dependency_violation: '依赖未满足',
    resource_unavailable: '资源不可用',
    condition_unsatisfied: '条件不满足',
    travel_time_insufficient: '出行时间不足',
    rest_boundary_violation: '休息边界冲突',
  };
  return labels[code];
}

export function PlanningPage() {
  const navigate = useNavigate();
  const proposal = usePlanningStore((state) => state.proposal);
  const loadSavedOrFixture = usePlanningStore((state) => state.loadSavedOrFixture);
  const plannedCandidate = usePlanningStore((state) => state.plannedCandidate);
  const planningRequest = usePlanningStore((state) => state.planningRequest);
  const planningLoading = usePlanningStore((state) => state.loading);
  const planningError = usePlanningStore((state) => state.error);
  const generateFromCandidate = usePlanningStore((state) => state.generateFromCandidate);
  const updateDraftSlotTime = usePlanningStore((state) => state.updateDraftSlotTime);
  const selectAlternative = usePlanningStore((state) => state.selectAlternative);
  const commitDraft = usePlanningStore((state) => state.commitDraft);
  const today = useDayStore((state) => state.date);
  const rangeSlots = useRangeStore((state) => state.slots);
  const loadRange = useRangeStore((state) => state.loadRange);
  const pushToast = useUiStore((state) => state.pushToast);
  const [mode, setMode] = useState<ViewMode>('canvas');
  const [nodes, setNodes] = useState<CanvasNode[]>([]);
  const [selected, setSelected] = useState<CanvasNode | null>(null);
  const [selectedViolation, setSelectedViolation] = useState<ConstraintViolation | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);

  useEffect(() => {
    if (!proposal) void loadSavedOrFixture(today);
  }, [loadSavedOrFixture, proposal, today]);

  useEffect(() => {
    if (proposal) setNodes(proposalNodes(proposal, planningRequest));
  }, [proposal, planningRequest]);

  const dateLabel = proposal ? formatDate(proposal.date) : '今天';
  const taskNodes = useMemo(() => nodes.filter((node) => node.kind === 'task'), [nodes]);
  const hasConflict = Boolean(proposal?.violations.some((violation) => violation.blocking));
  const viewDate = proposal?.date ?? today;
  const weekDays = useMemo(() => weekKeys(viewDate), [viewDate]);
  const monthKey = toMonthKey(viewDate);
  const calendarCells = useMemo(() => monthGrid(monthKey), [monthKey]);
  const rangeStart = mode === 'calendar' ? calendarCells[0]?.dateKey ?? viewDate : weekDays[0] ?? viewDate;
  const rangeEnd = mode === 'calendar' ? calendarCells[calendarCells.length - 1]?.dateKey ?? viewDate : weekDays[6] ?? viewDate;

  useEffect(() => {
    if (mode !== 'canvas') void loadRange(rangeStart, rangeEnd);
  }, [loadRange, mode, rangeEnd, rangeStart]);

  const displayNodesForDate = (dateKey: string): CanvasNode[] => {
    const persisted = rangeSlots.filter((slot) => slot.date === dateKey).map(timeSlotNode);
    const draft = proposal?.date === dateKey
      ? proposal.slots.filter((slot) => !persisted.some((item) => item.id === slot.slotId)).map((slot) => proposalNodes({ ...proposal, slots: [slot] }, planningRequest).find((item) => item.kind === 'task')).filter((item): item is CanvasNode => Boolean(item))
      : [];
    return [...persisted, ...draft].sort((a, b) => a.startMin - b.startMin);
  };

  const moveNode = (id: string, delta: number) => {
    const node = nodes.find((item) => item.id === id);
    if (!node || node.kind !== 'task') return;
    const duration = node.endMin - node.startMin;
    const startMin = Math.max(DAY_START, Math.min(DAY_END - duration, node.startMin + delta));
    const endMin = startMin + duration;
    if (!updateDraftSlotTime(id, startMin, endMin)) {
      pushToast(usePlanningStore.getState().error ?? '不能调整当前计划', 'error');
    } else {
      setSelected(null);
    }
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
    const changed = updateDraftSlotTime(id, startMin, startMin + duration);
    setDraggingId(null);
    if (changed) pushToast(`已吸附到 ${formatMinute(startMin)}，确认计划后生效`);
    else pushToast(usePlanningStore.getState().error ?? '不能调整当前计划', 'error');
  };

  const runAiPlan = async () => {
    if (proposal?.status === 'confirmed') {
      navigate('/planning/change-preview');
      return;
    }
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
      const committed = await commitDraft();
      if (committed.reminderRegistrations.some((registration) => registration.status !== 'scheduled')) {
        pushToast('计划已确认，部分提醒未成功注册', 'error');
      } else pushToast('计划已确认，时间段和提醒已保存');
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
        <ContextOverviewCard />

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
              <p className="text-caption font-medium text-accent">{proposal?.status === 'confirmed' ? '已确认计划' : plannedCandidate ? 'AI 排程草案' : '演示草案'}</p>
              <h2 className="mt-1 text-lead font-semibold text-ink">先看关系，再决定是否确认</h2>
              <p className="mt-1 text-caption leading-5 text-ink-muted">已根据输入的时间、资源、个人偏好和可核验条件生成安排。</p>
            </div>
            <button type="button" className="press flex min-h-tap items-center gap-1 rounded-pill bg-accent px-3 text-caption font-medium text-accent-fg" onClick={() => void runAiPlan()} disabled={aiBusy || planningLoading}><Icon name="sparkle" size={15} />{aiBusy || planningLoading ? '生成中…' : proposal?.status === 'confirmed' ? '重新安排' : plannedCandidate ? '重新排一版' : '让 AI 排一版'}</button>
          </div>
          {hasConflict && <div className="mt-3 rounded-card bg-heart-soft px-3 py-2 text-caption text-heart">有阻塞冲突，点击冲突卡查看原因</div>}
          {planningError && <div className="mt-3 rounded-card bg-heart-soft px-3 py-2 text-caption text-heart">{planningError}</div>}
        </section>

        {proposal && proposal.alternatives.length > 0 && (
          <section className="space-y-3 rounded-card border border-line bg-surface p-4">
            <div className="flex items-center justify-between gap-3">
              <div><p className="text-caption font-medium text-accent">方案对比</p><h2 className="mt-1 text-body font-semibold text-ink">选择更适合今天的节奏</h2></div>
              <span className="text-caption text-ink-muted">{proposal.alternatives.length} 个方案</span>
            </div>
            <div className="space-y-2">
              {proposal.alternatives.map((alternative, index) => {
                const active = proposal.recommendedAlternativeId === alternative.id;
                return <button key={alternative.id} type="button" className={`press w-full rounded-card border p-3 text-left ${active ? 'border-accent bg-accent-soft' : 'border-line bg-surface'}`} disabled={planningLoading || proposal.status !== 'draft'} onClick={() => { if (selectAlternative(alternative.id)) pushToast(`已采用${index === 0 ? '推荐' : '备选'}方案，确认计划后生效`); }}>
                  <div className="flex items-center justify-between gap-2"><span className="text-body font-medium text-ink">{index === 0 ? '推荐方案' : `备选方案 ${index}`}</span><span className="text-caption text-ink-muted">评分 {Math.round(alternative.score)}</span></div>
                  <p className="mt-1 text-caption leading-5 text-ink-muted">{alternative.tradeOffs.join('；') || '保持当前任务顺序'}</p>
                  {active && <span className="mt-2 inline-flex rounded-pill bg-accent px-2 py-1 text-caption text-accent-fg">当前采用</span>}
                </button>;
              })}
            </div>
          </section>
        )}

        {proposal?.violations.length ? (
          <section className="space-y-2 rounded-card border border-line bg-surface p-4">
            <div className="flex items-center justify-between"><h2 className="text-body font-semibold text-ink">需要处理的约束</h2><span className="text-caption text-ink-muted">{proposal.violations.length} 项</span></div>
            {proposal.violations.map((violation, index) => <button key={`${violation.code}-${index}`} type="button" className={`press w-full rounded-card border p-3 text-left ${violation.blocking ? 'border-heart/30 bg-heart-soft' : 'border-line bg-surface-sunken'}`} onClick={() => setSelectedViolation(violation)}>
              <div className="flex items-center justify-between gap-2"><span className={`text-body font-medium ${violation.blocking ? 'text-heart' : 'text-ink'}`}>{violationLabel(violation.code)}</span><span className="text-caption text-ink-muted">{violation.blocking ? '阻塞' : '提示'}</span></div>
              <p className="mt-1 text-caption leading-5 text-ink-muted">{violation.message}</p>
            </button>)}
          </section>
        ) : null}

        {mode !== 'canvas' ? (
          mode === 'week' ? (
            <section className="space-y-3 rounded-card border border-line bg-surface p-4">
              <div className="flex items-center justify-between"><div><p className="text-caption text-ink-muted">本周计划</p><p className="text-body font-medium text-ink">拖动编辑请回到画布</p></div><button type="button" className="press rounded-pill bg-accent-soft px-3 py-2 text-caption font-medium text-accent" onClick={() => setMode('canvas')}>回到画布</button></div>
              <div className="grid grid-cols-7 gap-1.5">
                {weekDays.map((day) => {
                  const dayNodes = displayNodesForDate(day);
                  return <div key={day} className={`min-h-[150px] rounded-card border p-2 ${day === viewDate ? 'border-accent bg-accent-soft/40' : 'border-line bg-surface-sunken/40'}`}>
                    <div className="mb-2 flex items-baseline justify-between gap-1"><span className="text-caption font-medium text-ink">{weekdayLabel(day)}</span><span className="text-caption text-ink-faint">{day.slice(8)}</span></div>
                    <div className="space-y-1.5">{dayNodes.length === 0 ? <p className="text-[11px] text-ink-faint">空闲</p> : dayNodes.map((node) => <button key={node.id} type="button" className="press w-full rounded-md bg-surface px-1.5 py-1 text-left shadow-card" onClick={() => setSelected(node)}><p className="truncate text-[11px] font-medium text-ink">{node.content}</p><p className="mt-0.5 text-[10px] text-ink-muted">{formatMinute(node.startMin)}</p></button>)}</div>
                  </div>;
                })}
              </div>
            </section>
          ) : (
            <section className="space-y-3 rounded-card border border-line bg-surface p-4">
              <div className="flex items-center justify-between"><div><p className="text-caption text-ink-muted">月历</p><p className="text-body font-medium text-ink">{monthLabel(monthKey)}</p></div><button type="button" className="press rounded-pill bg-accent-soft px-3 py-2 text-caption font-medium text-accent" onClick={() => setMode('canvas')}>回到画布</button></div>
              <div className="grid grid-cols-7 gap-1 text-center text-[11px] text-ink-muted">{['一', '二', '三', '四', '五', '六', '日'].map((day) => <span key={day} className="py-1">{day}</span>)}</div>
              <div className="grid grid-cols-7 gap-1.5">
                {calendarCells.map((cell) => { const dayNodes = displayNodesForDate(cell.dateKey); return <button key={cell.dateKey} type="button" className={`press min-h-[72px] rounded-card border p-1.5 text-left ${cell.dateKey === viewDate ? 'border-accent bg-accent-soft/50' : cell.inMonth ? 'border-line bg-surface' : 'border-transparent bg-surface-sunken/40'}`} onClick={() => dayNodes[0] && setSelected(dayNodes[0])}><div className="flex items-center justify-between"><span className={`text-caption ${cell.inMonth ? 'text-ink' : 'text-ink-faint'}`}>{cell.day}</span>{dayNodes.length > 0 && <span className="rounded-full bg-accent px-1.5 text-[10px] text-accent-fg">{dayNodes.length}</span>}</div>{dayNodes[0] && <p className="mt-2 truncate text-[10px] text-ink-muted">{dayNodes[0].content}</p>}</button>; })}
              </div>
            </section>
          )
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
                      <div draggable={node.kind === 'task' && proposal?.status === 'draft' && Boolean(plannedCandidate) && !planningLoading} onDragStart={(event) => { event.dataTransfer.setData('text/plain', node.id); setDraggingId(node.id); }} onDragEnd={() => setDraggingId(null)} onClick={() => setSelected(node)} className={`press h-full cursor-grab overflow-hidden rounded-card border p-3 shadow-card transition-opacity ${cardClass} ${isDragging ? 'opacity-40' : 'opacity-100'}`}>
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
          <button type="button" className="press rounded-card bg-accent py-3 text-body font-medium text-accent-fg disabled:opacity-50" onClick={() => void savePlan()} disabled={planningLoading || !plannedCandidate || proposal?.status !== 'draft' || hasConflict}>{proposal?.status === 'confirmed' ? '计划已确认' : hasConflict ? '先处理冲突' : planningLoading ? '保存中…' : '确认计划'}</button>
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

      <Sheet open={selectedViolation !== null} onClose={() => setSelectedViolation(null)} title={selectedViolation ? violationLabel(selectedViolation.code) : '约束详情'}>
        {selectedViolation && <div className="space-y-4 pt-4">
          <div className={`rounded-card p-3 ${selectedViolation.blocking ? 'bg-heart-soft text-heart' : 'bg-surface-sunken text-ink'}`}><p className="text-body font-medium">{selectedViolation.blocking ? '这项冲突会阻止计划提交' : '这是一条优化提示'}</p><p className="mt-1 text-caption leading-5">{selectedViolation.message}</p></div>
          {selectedViolation.taskIds.length > 0 && <div><p className="text-caption text-ink-muted">涉及任务</p><p className="mt-1 break-all text-body text-ink">{selectedViolation.taskIds.join('、')}</p></div>}
          <div className="flex gap-2"><button type="button" className="press flex-1 rounded-card border border-line py-3 text-body text-ink" onClick={() => setSelectedViolation(null)}>知道了</button><button type="button" className="press flex-1 rounded-card bg-accent py-3 text-body text-accent-fg" onClick={() => { setSelectedViolation(null); void runAiPlan(); }}>让 AI 重排</button></div>
        </div>}
      </Sheet>
    </div>
  );
}
