import 'fake-indexeddb/auto';
import { beforeEach, afterAll, test, expect, vi } from 'vitest';
import { IntakeSessionRepository } from '@/repositories/IndexedDbTaskCandidateRepository.session';
import { ReviewSession, empty } from '@/services/intake/reviewSession';
import { interpret, localDrafts } from '@/services/intake/discovery';

const db = new IntakeSessionRepository();
const session = new ReviewSession(db, 'first');
const text = '打印资料。归还图书。';
const report = interpret('first', { text, kind: 'manual', capturedAt: 1 }, localDrafts(text));
beforeEach(async () => {
  await session.change(empty);
  await session.add(report);
});
afterAll(() => db.close());

test('跨实例恢复、隔离用户、忽略后重放不复活', async () => {
  const other = new ReviewSession(db, 'second');
  expect((await other.load()).rows).toHaveLength(0);
  await session.review(report.items, true, 1);
  await session.add(report);
  expect((await new ReviewSession(db, 'first').load()).rows.map((t) => t.reviewStatus)).toEqual([
    'ignored',
    'ignored',
  ]);
});
test('并发确认只创建一批，失败后复用幂等键并保存部分回执', async () => {
  const attempts = await Promise.allSettled([
    session.review(report.items, false, 2),
    session.review(report.items, false, 2),
  ]);
  expect(attempts.filter((t) => t.status === 'fulfilled')).toHaveLength(1);
  const { batches } = await session.load();
  expect(batches).toHaveLength(1);
  const { tasks, meta } = batches[0].command;
  const submitConfirmedTasks = vi
    .fn()
    .mockRejectedValueOnce(Error('timeout'))
    .mockResolvedValueOnce({
      ok: true,
      data: {
        accepted: [{ candidateId: tasks[0].id, candidateRevision: 2, taskId: 't1' }],
        rejected: [{ candidateId: tasks[1].id, reason: 'duplicate' }],
      },
    });
  await expect(session.deliver(meta.requestId, { submitConfirmedTasks })).rejects.toThrow(
    'timeout',
  );
  const state = await session.deliver(meta.requestId, { submitConfirmedTasks });
  expect(submitConfirmedTasks.mock.calls[0][0]).toEqual(submitConfirmedTasks.mock.calls[1][0]);
  expect(state.batches[0].receipt?.rejected[0].reason).toBe('duplicate');
  await expect(session.deliver(meta.requestId, { submitConfirmedTasks })).rejects.toThrow();
});
