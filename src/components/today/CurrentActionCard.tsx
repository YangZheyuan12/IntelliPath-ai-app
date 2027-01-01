import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from '@/components/ui/Icon';
import { useTimeSlotStore } from '@/store/useTimeSlotStore';
import { useUiStore } from '@/store/useUiStore';
import type { TimeSlot } from '@/domain/types';

function minuteNow() {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

function timeLabel(value: number) {
  return `${Math.floor(value / 60).toString().padStart(2, '0')}:${(value % 60).toString().padStart(2, '0')}`;
}

function chooseSlot(slots: TimeSlot[], currentMinute: number) {
  const active = slots.find((slot) => !slot.done && slot.startMin <= currentMinute && slot.endMin > currentMinute);
  if (active) return { slot: active, state: 'now' as const };
  const next = slots.find((slot) => !slot.done && slot.startMin > currentMinute);
  if (next) return { slot: next, state: 'next' as const };
  return { slot: null, state: 'empty' as const };
}

export function CurrentActionCard() {
  const navigate = useNavigate();
  const slots = useTimeSlotStore((state) => state.slots).filter((slot) => slot.deletedAt === null);
  const updateSlot = useTimeSlotStore((state) => state.updateSlot);
  const executeAction = useTimeSlotStore((state) => state.executeAction);
  const pushToast = useUiStore((state) => state.pushToast);
  const [currentMinute, setCurrentMinute] = useState(minuteNow);

  useEffect(() => {
    const timer = window.setInterval(() => setCurrentMinute(minuteNow()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const { slot, state } = useMemo(() => chooseSlot(slots, currentMinute), [slots, currentMinute]);
  const start = () => {
    if (!slot) return;
    updateSlot(slot.id, { actualStartMin: currentMinute });
    pushToast(`已开始：${slot.content}`);
  };
  const complete = async () => {
    if (!slot) return;
    try {
      await executeAction(slot.id, 'complete');
      pushToast('已完成，执行记录已保存');
    } catch (error) {
      pushToast(error instanceof Error ? error.message : '完成记录失败', 'error');
    }
  };
  const snooze = async () => {
    if (!slot) return;
    try {
      await executeAction(slot.id, 'snooze_15m');
      pushToast('已延后 15 分钟，后续安排会保留');
    } catch (error) {
      pushToast(error instanceof Error ? error.message : '延后失败', 'error');
    }
  };
  const replan = async () => {
    if (!slot) return;
    try {
      await executeAction(slot.id, 'replan');
      pushToast('已记录重新安排请求');
      navigate('/planning/change-preview');
    } catch (error) {
      pushToast(error instanceof Error ? error.message : '重新安排失败', 'error');
    }
  };

  return (
    <section className={`rounded-card border p-4 ${state === 'now' ? 'border-accent/40 bg-accent-soft' : 'border-line bg-surface'}`}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2"><span className={`h-2.5 w-2.5 rounded-full ${state === 'now' ? 'bg-accent shadow-glow' : 'bg-ink-faint'}`} /><p className="text-caption font-medium text-accent">{state === 'now' ? '现在执行' : state === 'next' ? '下一件事' : '执行安排'}</p></div>
        <button type="button" className="press text-caption font-medium text-accent" onClick={() => navigate('/planning')}>查看计划</button>
      </div>
      {slot ? (
        <>
          <div className="mt-2 flex items-start justify-between gap-3"><div><h2 className="text-lead font-semibold text-ink">{slot.content}</h2><p className="mt-1 text-body text-ink-muted">{timeLabel(slot.startMin)} — {timeLabel(slot.endMin)}{slot.locationLabel ? ` · ${slot.locationLabel}` : ''}</p></div><span className="rounded-pill bg-surface px-2 py-1 text-caption text-ink-muted">{slot.actualStartMin !== null ? '进行中' : '待开始'}</span></div>
          {slot.planningReasons?.length ? <p className="mt-2 text-caption leading-5 text-ink-muted">{slot.planningReasons[0]}</p> : null}
          <div className="mt-3 grid grid-cols-2 gap-2"><button type="button" className="press rounded-card border border-line bg-surface py-2.5 text-body font-medium text-ink" onClick={start}><Icon name="sun" size={15} />开始执行</button><button type="button" className="press rounded-card bg-accent py-2.5 text-body font-medium text-accent-fg" onClick={() => void complete()}><Icon name="check" size={15} />完成</button><button type="button" className="press rounded-card border border-line bg-surface py-2.5 text-body font-medium text-ink" onClick={() => void snooze()}>延后 15 分钟</button><button type="button" className="press rounded-card border border-line bg-surface py-2.5 text-body font-medium text-ink" onClick={() => void replan()}>重新安排</button></div>
        </>
      ) : (
        <div className="mt-2 flex items-center justify-between gap-3"><p className="text-body text-ink-muted">今天还没有未完成的时间段，去计划里安排下一步。</p><button type="button" className="press rounded-pill bg-accent px-3 py-2 text-caption font-medium text-accent-fg" onClick={() => navigate('/planning')}>去安排</button></div>
      )}
    </section>
  );
}
