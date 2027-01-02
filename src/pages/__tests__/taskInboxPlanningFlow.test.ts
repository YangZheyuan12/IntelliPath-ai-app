// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { TaskInboxHubPage } from '@/pages/TaskInboxHubPage';
import { PlanningPage } from '@/pages/PlanningPage';
import { clock, repos, shortestLoopService } from '@/store/bootstrap';
import { useDayStore } from '@/store/useDayStore';
import { useIntakeStore } from '@/store/useIntakeStore';
import { usePlanningStore } from '@/store/usePlanningStore';
import { useUiStore } from '@/store/useUiStore';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DATE = '2026-12-26';
const TIME_ZONE = 'Asia/Shanghai';
const DEMO = '周五前在图书馆完成小组报告，需要电脑和网络。';
let root: Root | undefined;
let container: HTMLDivElement | undefined;

function PlanWithReturn() {
  const navigate = useNavigate();
  return createElement('div', null,
    createElement('button', { onClick: () => navigate('/tasks') }, '测试返回任务页'),
    createElement(PlanningPage));
}

async function renderInbox() {
  vi.spyOn(clock, 'now').mockReturnValue(Date.parse('2026-12-26T02:00:00Z'));
  useDayStore.setState({ date: DATE });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(MemoryRouter,
      { initialEntries: ['/tasks'], future: { v7_startTransition: true, v7_relativeSplatPath: true } },
      createElement(Routes, null,
        createElement(Route, { path: '/tasks', element: createElement(TaskInboxHubPage) }),
        createElement(Route, { path: '/planning', element: createElement(PlanWithReturn) }))));
  });
}

/** 真实 IndexedDB 异步事务完成后，等 React 将状态提交到 DOM。 */
async function until(assertion: () => void) {
  let error: unknown;
  for (let i = 0; i < 100; i += 1) {
    try { assertion(); return; }
    catch (caught) { error = caught; }
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
  }
  throw error;
}

function button(label: string): HTMLButtonElement {
  const found = Array.from(container!.querySelectorAll('button'))
    .find((item) => item.textContent?.trim() === label);
  if (!found) throw new Error(`找不到按钮：${label}`);
  return found;
}

async function click(label: string) {
  await until(() => expect(button(label).disabled).toBe(false));
  await act(async () => { button(label).click(); });
}

async function confirmAndSave(title: string) {
  await click('确认并排程');
  await until(() => {
    expect(usePlanningStore.getState().proposal?.status).toBe('draft');
    expect(usePlanningStore.getState().plannedCandidate?.title).toBe(title);
    expect(usePlanningStore.getState().proposal?.slots).toHaveLength(1);
    expect(button('确认计划').disabled).toBe(false);
  });
  await click('确认计划');
  await until(() => expect(usePlanningStore.getState().proposal?.status).toBe('confirmed'));
  expect((await repos.timeSlots.listByDate(DATE)).map((slot) => slot.content)).toContain(title);
  expect(useUiStore.getState().toasts.filter((toast) => toast.tone === 'error')).toEqual([]);
}

afterEach(async () => {
  await act(async () => { root?.unmount(); });
  container?.remove();
  vi.restoreAllMocks();
});

describe('任务页 → B 排程 → 确认并保存（真实服务和仓储）', () => {
  it('旧演示记录已确认时可再次演示，手动添加也进入同一确认排程链路', async () => {
    await renderInbox();
    await until(() => expect(useIntakeStore.getState().loading).toBe(false));
    // 模拟上一次运行已有相同原文且已确认，旧代码会丢弃新生成的候选 ID。
    const old = await shortestLoopService.discoverFromText(DEMO);
    await shortestLoopService.approveAndPlan({ candidateId: old.id, date: DATE, timeZone: TIME_ZONE, userId: 'demo-user' });
    await act(async () => { await useIntakeStore.getState().loadPending(); });
    await click('生成演示识别结果');
    await until(() => expect(useIntakeStore.getState().candidates).toHaveLength(1));
    const candidate = useIntakeStore.getState().candidates[0];
    expect(candidate.id).not.toBe(old.id);
    expect(await repos.taskCandidates.get(candidate.id)).toEqual(candidate);
    await confirmAndSave(DEMO);

    await click('测试返回任务页');
    await click('手动添加');
    const textarea = container!.querySelector<HTMLTextAreaElement>('#manual-task')!;
    expect(textarea).toBeTruthy();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, '复习高数');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click('添加到待过目');
    await until(() => expect(useIntakeStore.getState().candidates).toHaveLength(1));
    const manual = useIntakeStore.getState().candidates[0];
    expect(manual.evidence[0].sourceType).toBe('manual');
    expect(await repos.taskCandidates.get(manual.id)).toEqual(manual);
    await confirmAndSave('复习高数');
    expect(await repos.timeSlots.listByDate(DATE)).toHaveLength(2);
  });
});
