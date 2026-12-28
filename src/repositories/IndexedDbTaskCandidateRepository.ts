import type { TaskCandidateRepository } from '@/domain/ports';
import type { TaskCandidate } from '@/domain/contracts';
import { StorageError } from '@/domain/errors';
import type { AppDatabase } from './db/DexieDatabase';

export class IndexedDbTaskCandidateRepository implements TaskCandidateRepository {
  constructor(private readonly db: AppDatabase) {}

  async get(id: string): Promise<TaskCandidate | undefined> {
    try {
      return (await this.db.taskCandidates.get(id)) ?? undefined;
    } catch (error) {
      throw new StorageError('读取待确认任务失败', error);
    }
  }

  async listPending(): Promise<TaskCandidate[]> {
    try {
      return await this.db.taskCandidates.where('reviewStatus').equals('pending').toArray();
    } catch (error) {
      throw new StorageError('读取任务收件箱失败', error);
    }
  }

  async listAll(): Promise<TaskCandidate[]> {
    try {
      return await this.db.taskCandidates.toArray();
    } catch (error) {
      throw new StorageError('读取候选任务失败', error);
    }
  }

  async upsertMany(candidates: TaskCandidate[]): Promise<void> {
    if (candidates.length === 0) return;
    try {
      await this.db.transaction('rw', this.db.taskCandidates, async () => {
        const existing = await this.db.taskCandidates.toArray();
        const idByDedupeKey = new Map(
          existing
            .filter((candidate) => candidate.dedupeKey)
            .map((candidate) => [candidate.dedupeKey, candidate.id]),
        );
        const accepted: TaskCandidate[] = [];
        for (const candidate of candidates) {
          const existingId = idByDedupeKey.get(candidate.dedupeKey);
          if (existingId && existingId !== candidate.id) continue;
          idByDedupeKey.set(candidate.dedupeKey, candidate.id);
          accepted.push(candidate);
        }
        if (accepted.length > 0) await this.db.taskCandidates.bulkPut(accepted);
      });
    } catch (error) {
      throw new StorageError('保存候选任务失败', error);
    }
  }

  async delete(id: string): Promise<void> {
    try {
      await this.db.taskCandidates.delete(id);
    } catch (error) {
      throw new StorageError('删除候选任务失败', error);
    }
  }
}
