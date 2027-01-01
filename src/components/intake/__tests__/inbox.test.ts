// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { DiscoveryInbox } from '../DiscoveryInbox';

vi.mock('@/store/bootstrap', () => ({
  aiService: { getConfig: async () => null },
  aiKeyStore: {},
  repos: {},
}));

test('收件箱：预览、依赖拦截、明确确认、回执', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const planning = {
    submitConfirmedTasks: vi.fn(async (command) => ({
      ok: true as const,
      data: {
        accepted: command.tasks.map((t: { id: string; revision: number }) => ({
          candidateId: t.id,
          candidateRevision: t.revision,
          taskId: 'b-' + t.id,
        })),
        rejected: [],
      },
    })),
  };
  async function settle() {
    await vi.waitFor(async () => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
      });
      expect(host.querySelector('fieldset')?.disabled).toBe(false);
    });
  }
  const click = async (text: string) => {
    const b = Array.from(host.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes(text),
    );
    expect(b).toBeTruthy();
    await act(async () => {
      b!.click();
    });
    await settle();
  };
  try {
    await act(async () => {
      root.render(createElement(DiscoveryInbox, { userId: 'ui', planning }));
    });
    await settle();
    await click('填入示例');
    await click('本地提取');
    expect(host.textContent).toContain('待过目 · 3');
    const checks = host.querySelectorAll<HTMLInputElement>(
      'section > label:first-child input[type=checkbox]',
    );
    expect(checks).toHaveLength(3);
    await act(async () => checks[1].click());
    await click('确认所选');
    expect(host.textContent).toContain('请同时勾选前置任务');
    expect(planning.submitConfirmedTasks).not.toHaveBeenCalled();
    await act(async () => checks[0].click());
    await click('确认所选');
    expect(planning.submitConfirmedTasks).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain('待过目 · 1');
    expect(host.textContent).toContain('已接收');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
