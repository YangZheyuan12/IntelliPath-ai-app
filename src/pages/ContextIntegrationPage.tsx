import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ContextSnapshot, ReminderCommand, WeatherContext } from '@/domain/contracts';
import { PageHeader } from '@/components/layout/PageHeader';
import { Icon } from '@/components/ui/Icon';
import { ContextOverviewCard } from '@/components/context';
import { ExecutionStatusCard } from '@/components/execution';
import { newId } from '@/services/idService';
import { contextEventBus, contextExecutionCoordinator } from '@/store/bootstrap';
import { useContextStore } from '@/store/useContextStore';

const MODE_LABELS = { walk: '步行', bike: '骑行', bus: '公交', drive: '驾车' } as const;

function makeSnapshot(condition: WeatherContext['condition'], capturedAt: number): ContextSnapshot {
  return {
    snapshotId: newId('snapshot'),
    userId: 'demo-user',
    capturedAt,
    expiresAt: capturedAt + 30 * 60_000,
    currentLocation: { label: '宿舍', latitude: 28.2, longitude: 112.9, resolution: 'resolved' },
    weather: {
      condition,
      precipitationProbability: condition === 'rain' ? 0.9 : 0.05,
      observedAt: capturedAt,
      expiresAt: capturedAt + 60 * 60_000,
    },
    networkAvailable: condition !== 'rain',
    permissions: { notification: 'granted', foregroundLocation: 'granted', backgroundLocation: 'prompt' },
    availableResources: [{ type: 'network', label: '校园网络', available: condition !== 'rain', confidence: 1 }],
  };
}

export function ContextIntegrationPage() {
  const navigate = useNavigate();
  const storedSnapshot = useContextStore((state) => state.snapshot);
  const setSnapshot = useContextStore((state) => state.setSnapshot);
  const reminders = useContextStore((state) => state.reminders);
  const setReminders = useContextStore((state) => state.setReminders);
  const confirmedTravel = useContextStore((state) => state.confirmedTravel);
  const fallbackSnapshot = useMemo(() => makeSnapshot('clear', Date.now()), []);
  const snapshot = storedSnapshot ?? fallbackSnapshot;
  const [logs, setLogs] = useState<string[]>([]);
  const append = (message: string) => setLogs((current) => [message, ...current].slice(0, 8));

  useEffect(() => {
    if (!storedSnapshot) setSnapshot(fallbackSnapshot);
  }, [fallbackSnapshot, setSnapshot, storedSnapshot]);

  const scheduleReminder = async () => {
    const reminderId = newId('reminder');
    const command: ReminderCommand = {
      type: 'schedule',
      meta: {
        contractVersion: '1.1.0', requestId: newId('request'), correlationId: reminderId,
        producedAt: Date.now(), producer: 'B', idempotencyKey: `schedule:${reminderId}`,
      },
      expectedPlanRevision: 1,
      payload: {
        reminderId, userId: 'demo-user', planId: 'demo-plan', taskId: 'demo-task', planRevision: 1,
        title: '去图书馆', body: '计划即将开始', triggerAt: Date.now() + 60_000,
        urgency: 'near', actions: ['complete', 'snooze_15m', 'replan'],
      },
    };
    const result = await contextExecutionCoordinator.executeReminder(command);
    if (result.ok) {
      setReminders([...useContextStore.getState().reminders, result.data]);
      append(`B→C 提醒已注册：${result.data.status}`);
    } else {
      append(`提醒失败：${result.error.message}`);
    }
  };

  const dispatchAction = async (source: 'app' | 'widget', action: 'complete' | 'snooze_15m') => {
    const result = await contextExecutionCoordinator.dispatchExecutionAction({
      eventId: newId('event'), userId: 'demo-user', planId: 'demo-plan', taskId: 'demo-task',
      planRevision: 1, action, source, contextSnapshotId: snapshot.snapshotId,
      details: action === 'complete'
        ? { actualEndAt: Date.now() }
        : { snoozeUntil: Date.now() + 15 * 60_000 },
    });
    append(result.ok
      ? `${source === 'widget' ? '组件' : 'App'}→B ${action === 'complete' ? '完成' : '暂缓'}事件已发送；C→D 已记录（${contextEventBus.executionActions.length} 条）`
      : `执行事件待重试：${result.error.message}`);
  };

  const changeContext = async () => {
    const current = makeSnapshot('rain', Math.max(Date.now(), snapshot.capturedAt + 1));
    const result = await contextExecutionCoordinator.ingestContextChange(snapshot, current);
    setSnapshot(current);
    append(result.ok
      ? result.data ? `C→B 环境事件：${result.data.significance}（${result.data.changedFields.join('、')}）` : '环境没有变化'
      : `环境事件待重试：${result.error.message}`);
  };

  const retry = async () => {
    const pending = await contextExecutionCoordinator.retryPendingEvents();
    append(`重试完成：待发送执行事件 ${pending.executionActions}，环境事件 ${pending.contextChanges}`);
  };

  return (
    <div className="min-h-full bg-app pb-28">
      <PageHeader
        title="环境与执行"
        subtitle="通知 · 桌面组件 · 空间提醒"
        onBack={() => navigate('/planning')}
        right={<span className="rounded-pill bg-accent-soft px-2 py-1 text-caption text-accent">Web 模拟</span>}
      />
      <div className="space-y-4 px-5 py-4">
        <ContextOverviewCard compact showActions={false} />

        <section className="rounded-card border border-line bg-surface p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-caption font-medium text-accent">执行通道</p>
              <h2 className="mt-1 text-lead font-semibold text-ink">同一个动作，多种入口</h2>
            </div>
            <Icon name="sync" size={19} className="text-accent" />
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {[
              ['App 内操作', '完成 / 暂缓 / 重排', '当前可用'],
              ['系统通知', '定时提醒 + 动作按钮', 'Web 降级'],
              ['桌面组件', '完成 / 暂缓 15 分钟', '仅 Android'],
              ['空间提醒', '到附近再提醒', '仅 Android'],
            ].map(([title, detail, status]) => (
              <div key={title} className="rounded-card bg-surface-sunken p-3">
                <p className="text-caption font-medium text-ink">{title}</p>
                <p className="mt-1 text-[11px] leading-4 text-ink-muted">{detail}</p>
                <span className="mt-2 inline-flex rounded-pill bg-surface px-2 py-1 text-[11px] text-accent">{status}</span>
              </div>
            ))}
          </div>
          <p className="mt-3 text-caption leading-5 text-ink-faint">浏览器只模拟契约和状态流转；Android 真机才会弹系统通知、挂载桌面组件或监听地理围栏。</p>
        </section>

        {confirmedTravel && (
          <section className="rounded-card border border-accent/30 bg-accent-soft p-4">
            <div className="flex items-center justify-between gap-3">
              <div><p className="text-caption font-medium text-accent">已确认出行约束</p><p className="mt-1 text-body font-medium text-ink">{MODE_LABELS[confirmedTravel.mode]} · {new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' }).format(confirmedTravel.departAt)} 出发</p></div>
              <button type="button" className="press rounded-pill bg-surface px-3 py-2 text-caption font-medium text-accent" onClick={() => navigate('/planning/travel')}>修改</button>
            </div>
            <p className="mt-2 text-caption text-ink-muted">这条约束已交给 B 排程，C 不直接改写正式时间轴。</p>
          </section>
        )}

        {reminders.length > 0 && (
          <section className="space-y-2">
            <div className="flex items-center justify-between"><h2 className="text-body font-semibold text-ink">提醒注册状态</h2><span className="text-caption text-ink-muted">{reminders.length} 条</span></div>
            {reminders.slice().reverse().map((registration) => <ExecutionStatusCard key={registration.reminderId} registration={registration} />)}
          </section>
        )}

        <section className="rounded-card border border-line bg-surface p-4">
          <div className="text-body font-medium text-ink">本地模拟入口</div>
          <p className="mt-1 text-caption leading-5 text-ink-muted">这些按钮使用真实 C 协调器，只把结果写入本地模拟适配器，不请求服务端。</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" onClick={() => void scheduleReminder()} className="press rounded-card bg-accent py-3 text-caption font-medium text-accent-fg">模拟 B 下发提醒</button>
            <button type="button" onClick={() => void changeContext()} className="press rounded-card border border-line bg-surface py-3 text-caption font-medium text-ink">模拟天气恶化</button>
            <button type="button" onClick={() => void dispatchAction('app', 'complete')} className="press rounded-card bg-accent/10 py-3 text-caption font-medium text-accent">App 完成</button>
            <button type="button" onClick={() => void dispatchAction('widget', 'complete')} className="press rounded-card bg-accent/10 py-3 text-caption font-medium text-accent">组件完成</button>
            <button type="button" onClick={() => void dispatchAction('widget', 'snooze_15m')} className="press rounded-card border border-line bg-surface py-3 text-caption font-medium text-ink">组件暂缓 15 分钟</button>
            <button type="button" onClick={() => void retry()} className="press rounded-card border border-line bg-surface py-3 text-caption font-medium text-ink">重试待发送事件</button>
          </div>
        </section>

        <section className="rounded-card border border-line bg-surface p-4">
          <div className="text-body font-medium text-ink">事件日志</div>
          <div className="mt-2 space-y-2">{logs.length === 0 ? <p className="text-caption text-ink-muted">点击上面的按钮开始模拟 C 执行链路。</p> : logs.map((log, index) => <p key={`${log}-${index}`} className="text-caption text-ink-muted">{log}</p>)}</div>
        </section>
      </div>
    </div>
  );
}
