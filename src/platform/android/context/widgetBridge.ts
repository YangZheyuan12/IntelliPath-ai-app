import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { NativeContext } from './nativeContextPlugin';
import { WidgetSyncService } from '@/services/context/WidgetSyncService';
import { clock, persistence, repos, widgetRepository } from '@/store/bootstrap';
import { useDayStore } from '@/store/useDayStore';
import { useTimeSlotStore } from '@/store/useTimeSlotStore';
import { useUiStore } from '@/store/useUiStore';

/** Android 专属装配；浏览器/iOS 不调用未实现的原生方法。 */
export function setupWidgetBridge(): () => void {
  if (Capacitor.getPlatform() !== 'android') return () => undefined;
  const service = new WidgetSyncService(widgetRepository, NativeContext, () => clock.now());
  let disposed = false;
  let active = true;
  let running = false;
  let requested = false;
  let reportedError = false;
  const cleanups: Array<() => void> = [];

  const report = () => {
    if (!reportedError && !disposed) useUiStore.getState().pushToast('桌面组件同步失败，操作仍保留，稍后将重试', 'error');
    reportedError = true;
  };
  const launch = async () => {
    const target = await NativeContext.getWidgetLaunch();
    if (!target.available || disposed) return;
    if (target.date && /^\d{4}-\d{2}-\d{2}$/.test(target.date)) useDayStore.getState().setDate(target.date);
    window.location.hash = '#/timeline';
  };
  const sync = async () => {
    if (disposed || !active) return;
    requested = true;
    if (running) return;
    running = true;
    try {
      do {
        requested = false;
        // 等待已有的保存，以及这期间新增的编辑；保存失败则不消费原生操作。
        await persistence.flush('lifecycle');
        if (persistence.hasPending()) throw new Error('Timeline edits are not persisted');
        const result = await service.sync();
        if (result.applied) {
          const state = useTimeSlotStore.getState();
          if (state.date) {
            const slots = await repos.timeSlots.listByDate(state.date);
            if (useTimeSlotStore.getState() === state && !persistence.hasPending()) useTimeSlotStore.setState({ slots });
          }
          useUiStore.getState().pushToast(`已同步 ${result.applied} 条组件操作；暂缓不改变原日程`);
        }
        if (result.rejected) useUiStore.getState().pushToast(`${result.rejected} 条组件操作已过期，保留最新计划`, 'error');
        reportedError = false;
      } while (requested && !disposed && active);
    } catch { report(); }
    finally { running = false; }
  };
  cleanups.push(widgetRepository.observe(() => { void sync(); }, report));
  // 前台分屏也能及时消费桌面点击；后台交由原生组件，不运行 Web 轮询。
  const timer = window.setInterval(() => { void sync(); }, 5000);
  cleanups.push(() => window.clearInterval(timer));
  void App.addListener('appStateChange', state => {
    active = state.isActive;
    if (active) { void sync(); void launch().catch(report); }
  }).then(handle => { if (disposed) void handle.remove(); else cleanups.push(() => { void handle.remove(); }); }).catch(report);
  void NativeContext.addListener('widgetLaunch', () => { void launch().catch(report); })
    .then(handle => { if (disposed) void handle.remove(); else cleanups.push(() => { void handle.remove(); }); }).catch(report);
  void sync();
  void launch().catch(report);
  return () => { disposed = true; cleanups.forEach(cleanup => cleanup()); };
}
