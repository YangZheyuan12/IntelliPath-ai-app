import type { ExecutionRecordRepository } from '@/domain/ports';
import type { ExecutionRecord } from '@/domain/contracts';
import { StorageError } from '@/domain/errors';
import type { AppDatabase } from './db/DexieDatabase';

export class IndexedDbExecutionRecordRepository implements ExecutionRecordRepository {
  constructor(private readonly db: AppDatabase) {}

  async getBySourceEvent(sourceEventId: string): Promise<ExecutionRecord | undefined> {
    try {
      return (await this.db.executionRecords.where('sourceEventId').equals(sourceEventId).first()) ?? undefined;
    } catch (error) {
      throw new StorageError('读取执行记录失败', error);
    }
  }

  async listByTask(taskId: string): Promise<ExecutionRecord[]> {
    try {
      return await this.db.executionRecords.where('taskId').equals(taskId).sortBy('actualActionAt');
    } catch (error) {
      throw new StorageError('读取任务执行记录失败', error);
    }
  }

  async listRecent(limit = 50): Promise<ExecutionRecord[]> {
    try {
      const rows = await this.db.executionRecords.orderBy('actualActionAt').reverse().toArray();
      return rows.slice(0, limit);
    } catch (error) {
      throw new StorageError('读取最近执行记录失败', error);
    }
  }

  async putIfAbsent(record: ExecutionRecord): Promise<boolean> {
    try {
      return await this.db.transaction('rw', this.db.executionRecords, async () => {
        const existing = await this.db.executionRecords
          .where('sourceEventId')
          .equals(record.sourceEventId)
          .first();
        if (existing) return false;
        await this.db.executionRecords.add(record);
        return true;
      });
    } catch (error) {
      throw new StorageError('保存执行记录失败', error);
    }
  }
}
