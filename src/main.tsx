import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { setupNativeBridge } from '@/platform/capacitorBridge';
import { setupWidgetBridge } from '@/platform/android/context/widgetBridge';
import { CapacitorNotificationBridge, setupNotificationBridge } from '@/platform/notifications/capacitorNotificationBridge';
import { contextExecutionCoordinator, reminderExecutor } from '@/store/bootstrap';
import { NotificationReminderExecutor } from '@/services/context';
import { repos } from '@/store/bootstrap';
import { usePlanningStore } from '@/store/usePlanningStore';
import { useTimeSlotStore } from '@/store/useTimeSlotStore';
import { registerServiceWorker } from '@/platform/pwaBridge';
import './styles/index.css';

const container = document.getElementById('root');
if (!container) throw new Error('找不到 #root 挂载点');

// 原生壳（Capacitor）内的能力绑定：切后台落盘 / 状态栏配色 / 键盘工具条。
// 在浏览器里 setupNativeBridge() 立刻返回空操作，不影响 Web 构建。
setupNativeBridge();
const cleanupWidgetBridge = setupWidgetBridge();
if (import.meta.hot) import.meta.hot.dispose(cleanupWidgetBridge);

// 系统通知只在此处接入 Capacitor；测试不导入 main，仍由 bootstrap 的内存适配器承接。
const notificationBridge = new CapacitorNotificationBridge();
const notificationExecutor = new NotificationReminderExecutor(notificationBridge);
reminderExecutor.setDelegate(notificationExecutor);

async function handleNotificationAction(input: Parameters<typeof contextExecutionCoordinator.dispatchExecutionAction>[0]) {
  const result = await contextExecutionCoordinator.dispatchExecutionAction(input);
  if (!result.ok) return result;
  if (input.action === 'complete') {
    // B 的本地时间轴投影已由 bootstrap sink 更新；刷新当前日期让前台页面立即看到完成态。
    const slots = await repos.timeSlots.listAll();
    const slot = slots.find((item) => item.taskId === input.taskId && item.planId === input.planId);
    if (slot && useTimeSlotStore.getState().date === slot.date) void useTimeSlotStore.getState().loadDate(slot.date);
  }
  if (input.action === 'replan') {
    // 本地闭环先展示变化预演；接入真实 B 后由同一 execution.action 事件替换为正式 proposal。
    usePlanningStore.getState().setReplanProposal({
      proposalId: `notification-replan:${input.eventId ?? input.reminderId ?? input.taskId}`,
      userId: input.userId,
      basePlanId: input.planId,
      basePlanRevision: input.planRevision,
      date: new Date().toISOString().slice(0, 10),
      timeZone: 'Asia/Shanghai',
      affectedTaskIds: [input.taskId],
      alternatives: [],
      alternativeShortfallReason: '已收到重新排程请求，等待 B 生成候选方案',
      generatedAt: Date.now(),
    });
    window.location.hash = '#/planning/change-preview';
  }
  return result;
}
const cleanupNotificationBridge = setupNotificationBridge(
  notificationBridge,
  handleNotificationAction,
);
if (import.meta.hot) import.meta.hot.dispose(cleanupNotificationBridge);

// 浏览器里的离线缓存（Service Worker）。原生壳内不注册 —— 见 pwaBridge 的说明。
registerServiceWorker();

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
