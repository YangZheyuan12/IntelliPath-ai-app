import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ContextSnapshot, ReminderCommand, WeatherContext } from '@/domain/contracts';
import { PageHeader } from '@/components/layout/PageHeader';
import { newId } from '@/services/idService';
import { contextEventBus, contextExecutionCoordinator } from '@/store/bootstrap';

function makeSnapshot(condition: WeatherContext['condition'], capturedAt: number): ContextSnapshot {
  return {
    snapshotId: newId('snapshot'),
    userId: 'demo-user',
    capturedAt,
    expiresAt: capturedAt + 30 * 60_000,
    currentLocation: { label: '宿舍', latitude: 28.2, longitude: 112.9, resolution: 'resolved' },
    weather: { condition, precipitationProbability: condition === 'rain' ? 0.9 : 0.05, observedAt: capturedAt, expiresAt: capturedAt + 60 * 60_000 },
    networkAvailable: condition !== 'rain',
    permissions: { notification: 'granted', foregroundLocation: 'granted', backgroundLocation: 'prompt' },
    availableResources: [{ type: 'network', label: '校园网络', available: condition !== 'rain', confidence: 1 }],
  };
}

export function ContextIntegrationPage() {
  const navigate = useNavigate();
  const [snapshot, setSnapshot] = useState<ContextSnapshot>(() => makeSnapshot('clear', Date.now()));
  const [logs, setLogs] = useState<string[]>([]);
  const append = (message: string) => setLogs((current) => [message, ...current].slice(0, 8));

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
    append(result.ok ? `B→C 提醒已注册：${result.data.status}` : `提醒失败：${result.error.message}`);
  };

  const dispatchAction = async () => {
    const result = await contextExecutionCoordinator.dispatchExecutionAction({
      eventId: newId('event'), userId: 'demo-user', planId: 'demo-plan', taskId: 'demo-task',
      planRevision: 1, action: 'complete', source: 'app', contextSnapshotId: snapshot.snapshotId,
      details: { actualEndAt: Date.now() },
    });
    append(result.ok ? `C→B 执行事件已发送；C→D 已记录（${contextEventBus.executionActions.length} 条）` : `执行事件待重试：${result.error.message}`);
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
    <div className="min-h-full bg-app">
      <PageHeader title="C 联调演示" subtitle="B → C → D 的契约闭环" onBack={() => navigate('/planning')} />
      <div className="space-y-3 px-5 py-4">
        <div className="rounded-card border border-line bg-surface p-4 text-caption text-ink-muted">当前快照：{snapshot.weather?.condition === 'rain' ? '下雨 / 网络不稳定' : '晴朗 / 网络正常'}。所有按钮只写入本地模拟适配器，不会请求真实服务。</div>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => void scheduleReminder()} className="press rounded-card bg-accent py-3 text-caption font-medium text-accent-fg">模拟 B 下发提醒</button>
          <button type="button" onClick={() => void dispatchAction()} className="press rounded-card bg-accent/10 py-3 text-caption font-medium text-accent">模拟完成操作</button>
          <button type="button" onClick={() => void changeContext()} className="press rounded-card border border-line bg-surface py-3 text-caption font-medium text-ink">模拟天气恶化</button>
          <button type="button" onClick={() => void retry()} className="press rounded-card border border-line bg-surface py-3 text-caption font-medium text-ink">重试待发送事件</button>
        </div>
        <section className="rounded-card border border-line bg-surface p-4">
          <div className="text-body font-medium text-ink">事件日志</div>
          <div className="mt-2 space-y-2">{logs.length === 0 ? <p className="text-caption text-ink-muted">点击上面的按钮开始模拟联调。</p> : logs.map((log, index) => <p key={`${log}-${index}`} className="text-caption text-ink-muted">{log}</p>)}</div>
        </section>
      </div>
    </div>
  );
}
