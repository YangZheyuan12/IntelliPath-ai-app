// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  platform: 'android',
  publishWidget: vi.fn(async () => undefined),
  readExecutionActions: vi.fn(async () => ({ actions: [] })),
  acknowledgeExecutionActions: vi.fn(async () => undefined),
  getWidgetLaunch: vi.fn(async (): Promise<{ available: boolean; date?: string }> => ({ available: false })),
  addListener: vi.fn(async (_name: string, _callback: () => void) => ({ remove: vi.fn() })),
  appListener: undefined as undefined | ((state: { isActive: boolean }) => void),
  removeAppListener: vi.fn(),
  flush: vi.fn(async () => undefined),
  hasPending: vi.fn(() => false),
  observe: vi.fn(() => vi.fn()),
  readSnapshot: vi.fn(async () => ({ version: 1 as const, tasks: [], generatedAt: 1000, expiresAt: 5000 })),
  consume: vi.fn(),
  setDate: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: () => mocks.platform } }));
vi.mock('@capacitor/app', () => ({ App: { addListener: vi.fn(async (_name, callback) => {
  mocks.appListener = callback;
  return { remove: mocks.removeAppListener };
}) } }));
vi.mock('@/platform/android/context/nativeContextPlugin', () => ({ NativeContext: mocks }));
vi.mock('@/store/bootstrap', () => ({
  clock: { now: () => 1000 }, persistence: mocks, widgetRepository: mocks,
  repos: { timeSlots: { listByDate: vi.fn(async () => []) } },
}));
vi.mock('@/store/useDayStore', () => ({ useDayStore: { getState: () => ({ setDate: mocks.setDate }) } }));
vi.mock('@/store/useTimeSlotStore', () => ({ useTimeSlotStore: { getState: () => ({ date: '' }) } }));
vi.mock('@/store/useUiStore', () => ({ useUiStore: { getState: () => ({ pushToast: mocks.toast }) } }));

import { setupWidgetBridge } from '@/platform/android/context/widgetBridge';

describe('Android 组件生命周期接线', () => {
  let cleanup: (() => void) | undefined;
  beforeEach(() => {
    vi.useFakeTimers(); vi.clearAllMocks(); mocks.platform = 'android';
    mocks.hasPending.mockReturnValue(false);
    mocks.getWidgetLaunch.mockResolvedValue({ available: false });
    window.location.hash = '';
  });
  afterEach(() => { cleanup?.(); vi.useRealTimers(); });

  it.each(['web', 'ios'])('%s 不触发 Android 原生方法', async platform => {
    mocks.platform = platform;
    cleanup = setupWidgetBridge();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.readExecutionActions).not.toHaveBeenCalled();
    expect(mocks.getWidgetLaunch).not.toHaveBeenCalled();
  });

  it('启动同步、后台暂停、恢复继续，并移除监听器', async () => {
    cleanup = setupWidgetBridge();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.publishWidget).toHaveBeenCalledOnce();
    mocks.appListener?.({ isActive: false });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(mocks.readExecutionActions).toHaveBeenCalledOnce();
    mocks.appListener?.({ isActive: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.readExecutionActions).toHaveBeenCalledTimes(2);
    cleanup(); cleanup = undefined;
    expect(mocks.removeAppListener).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.readExecutionActions).toHaveBeenCalledTimes(2);
  });

  it('保存失败时不消费队列，恢复后重试；错误只提示一次', async () => {
    mocks.hasPending.mockReturnValue(true);
    cleanup = setupWidgetBridge();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(mocks.readExecutionActions).not.toHaveBeenCalled();
    expect(mocks.toast).toHaveBeenCalledOnce();
    mocks.hasPending.mockReturnValue(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.readExecutionActions).toHaveBeenCalledOnce();
  });

  it('点击组件内容打开对应日期的时间轴', async () => {
    mocks.getWidgetLaunch.mockResolvedValue({ available: true, date: '2026-12-30' });
    cleanup = setupWidgetBridge();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.setDate).toHaveBeenCalledWith('2026-12-30');
    expect(window.location.hash).toBe('#/timeline');
  });
});
