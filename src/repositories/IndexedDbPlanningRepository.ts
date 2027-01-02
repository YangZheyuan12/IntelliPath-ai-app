import type { CommitPlanCommand } from '@/domain/contracts';
import type { DraftSelection, PlanCommitReceipt, PlanningRecord, PlanningRepository } from '@/domain/planningPersistence';
import type { TimeSlot } from '@/domain/types';
import { DomainError, StorageError } from '@/domain/errors';
import type { AppDatabase } from './db/DexieDatabase';

export class IndexedDbPlanningRepository implements PlanningRepository {
  constructor(private readonly db: AppDatabase) {}

  async addDraft(record: PlanningRecord): Promise<void> {
    try {
      await this.db.planningRecords.add(record);
    } catch (error) {
      throw new StorageError('保存排程草稿失败', error);
    }
  }

  async get(userId: string, planId: string): Promise<PlanningRecord | undefined> {
    try {
      const record = await this.db.planningRecords.get(planId);
      return record?.userId === userId ? record : undefined;
    } catch (error) {
      throw new StorageError('读取计划失败', error);
    }
  }

  async listConfirmedByDate(userId: string, date: string): Promise<PlanningRecord[]> {
    try {
      return await this.db.planningRecords.where('[userId+date]').equals([userId, date])
        .filter((record) => record.status === 'confirmed').toArray();
    } catch (error) {
      throw new StorageError('读取当日正式计划失败', error);
    }
  }

  async commit(
    command: CommitPlanCommand,
    select: (record: PlanningRecord) => DraftSelection,
    prepare: (record: PlanningRecord, selection: DraftSelection, existing: TimeSlot[]) => PlanCommitReceipt,
  ): Promise<PlanCommitReceipt> {
    try {
      return await this.db.transaction('rw', this.db.planningRecords, this.db.timeSlots, async () => {
        const record = await this.db.planningRecords.get(command.planId);
        if (!record || record.userId !== command.userId) throw new DomainError('找不到当前用户的排程草稿');
        const selection = select(record);
        if (record.status === 'confirmed') {
          if (record.idempotencyKey === command.meta.idempotencyKey
            && record.confirmation?.fingerprint === selection.fingerprint) return record.confirmation.receipt;
          throw new DomainError('计划已确认，重复提交或提交内容冲突');
        }
        // 同用户不同计划不能复用同一个幂等键（数据库唯一复合索引兜底）。
        const duplicate = await this.db.planningRecords.where('[userId+idempotencyKey]')
          .equals([command.userId, command.meta.idempotencyKey]).first();
        if (duplicate) throw new DomainError('确认幂等键已被其他计划使用');
        // 一个已确认候选只能初次安排一次。修改原计划交给重排，而非创建第二份日程。
        const candidateIds = new Set(record.request.tasks.map((task) => task.candidateId));
        const confirmed = await this.db.planningRecords.where('[userId+status]').equals([command.userId, 'confirmed']).toArray();
        if (confirmed.some((row) => row.request.tasks.some((task) => candidateIds.has(task.candidateId)))) {
          throw new DomainError('任务已经存在于已确认计划，请通过重排调整');
        }

        // 同一次写事务内读取时间轴，杜绝两个确认请求先各自检查、再同时写入的竞态。
        const existing = await this.db.timeSlots.where('date').equals(record.date).toArray();
        const receipt = prepare(record, selection, existing);
        // 不可覆盖任何已有的槽位 ID（包括其他日期、软删除或其他计划）。
        await this.db.timeSlots.bulkAdd(receipt.timeSlots);
        await this.db.planningRecords.put({
          ...record,
          status: 'confirmed',
          idempotencyKey: command.meta.idempotencyKey,
          confirmation: { fingerprint: selection.fingerprint, receipt },
        });
        return receipt;
      });
    } catch (error) {
      if (error instanceof DomainError) throw error;
      throw new StorageError('计划确认写入失败，事务已回滚', error);
    }
  }
}
