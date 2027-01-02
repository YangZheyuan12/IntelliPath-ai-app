import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { AppDatabase } from '@/repositories/db/DexieDatabase';
import { IndexedDbTaskCandidateRepository } from '@/repositories/IndexedDbTaskCandidateRepository';
import { IndexedDbExecutionRecordRepository } from '@/repositories/IndexedDbExecutionRecordRepository';
import { confirmedTaskCandidateFixture } from '@/domain/contracts/__fixtures__';
import type { ExecutionRecord, TaskCandidate } from '@/domain/contracts';

let counter = 0;
const opened: AppDatabase[] = [];

function createDatabase(): AppDatabase {
  const db = new AppDatabase(`intellipath-repository-${counter++}`);
  opened.push(db);
  return db;
}

afterEach(async () => {
  await Promise.all(opened.splice(0).map(async (db) => {
    db.close();
    await db.delete();
  }));
});

describe('IntelliPath IndexedDB 骨架仓储', () => {
  it('A 仓储按 reviewStatus 读取待确认任务', async () => {
    const db = createDatabase();
    const repository = new IndexedDbTaskCandidateRepository(db);
    const pending: TaskCandidate = {
      ...confirmedTaskCandidateFixture,
      id: 'pending-1',
      reviewStatus: 'pending',
      confirmedAt: undefined,
    };
    await repository.upsertMany([pending, confirmedTaskCandidateFixture]);

    expect((await repository.listPending()).map((item) => item.id)).toEqual(['pending-1']);
  });

  it('A 仓储按稳定 dedupeKey 阻止同一任务重复进入收件箱', async () => {
    const db = createDatabase();
    const repository = new IndexedDbTaskCandidateRepository(db);
    const first: TaskCandidate = {
      ...confirmedTaskCandidateFixture,
      id: 'pending-first',
      reviewStatus: 'pending',
      confirmedAt: undefined,
    };
    const duplicate: TaskCandidate = { ...first, id: 'pending-duplicate' };

    await repository.upsertMany([first, duplicate]);

    expect((await repository.listPending()).map((item) => item.id)).toEqual(['pending-first']);
  });

  it('D 仓储按 sourceEventId 幂等写入执行记录', async () => {
    const db = createDatabase();
    const repository = new IndexedDbExecutionRecordRepository(db);
    const record: ExecutionRecord = {
      id: 'record-1',
      userId: 'user-demo',
      sourceEventId: 'event-1',
      idempotencyKey: 'execution:event-1',
      taskId: 'task-1',
      planId: 'plan-1',
      planRevision: 1,
      actualActionAt: 100,
      action: 'complete',
      source: 'notification',
    };

    expect(await repository.putIfAbsent(record)).toBe(true);
    expect(await repository.putIfAbsent({ ...record, id: 'record-duplicate' })).toBe(false);
    expect(await repository.listByTask('task-1')).toHaveLength(1);
  });
});
