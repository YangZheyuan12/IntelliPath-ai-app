import type { CommitPlanCommand, CommitReplanCommand } from '@/domain/contracts';
import { currentPlan, currentRequest, timelineFingerprint, type DraftSelection, type PlanCommitReceipt, type PlanningRecord, type PlanningRepository, type StoredReplanDraft, type ReplanCommitReceipt } from '@/domain/planningPersistence';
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

  async readReplanState(userId: string, planId: string) {
    try {
      return await this.db.transaction('r', this.db.planningRecords, this.db.timeSlots, async () => {
        const record = await this.db.planningRecords.get(planId);
        if (!record || record.userId !== userId || record.status !== 'confirmed' || !record.confirmation) {
          throw new DomainError('找不到当前用户的正式计划');
        }
        return { record, existing: await this.db.timeSlots.where('date').equals(record.date).toArray() };
      });
    } catch (error) {
      if (error instanceof DomainError) throw error;
      throw new StorageError('读取重排基线失败', error);
    }
  }

  async saveReplanDraft(userId: string, planId: string, draft: StoredReplanDraft): Promise<void> {
    try {
      await this.db.transaction('rw', this.db.planningRecords, this.db.timeSlots, async () => {
        const record = await this.db.planningRecords.get(planId);
        if (!record || record.userId !== userId || record.status !== 'confirmed'
          || currentPlan(record).revision !== draft.proposal.basePlanRevision) throw new DomainError('计划版本已变化，请重新生成预演');
        const existing = await this.db.timeSlots.where('date').equals(record.date).toArray();
        if (timelineFingerprint(existing) !== draft.timelineFingerprint) throw new DomainError('时间轴已变化，请重新生成预演');
        await this.db.planningRecords.put({ ...record, replanDraft: draft });
      });
    } catch (error) {
      if (error instanceof DomainError) throw error;
      throw new StorageError('保存重排预演失败', error);
    }
  }

  async commitReplan(command: CommitReplanCommand,
    prepare: (record: PlanningRecord, draft: StoredReplanDraft, existing: TimeSlot[]) => ReplanCommitReceipt): Promise<ReplanCommitReceipt> {
    try {
      return await this.db.transaction('rw', this.db.planningRecords, this.db.timeSlots, async () => {
        const record = await this.db.planningRecords.get(command.planId);
        if (!record || record.userId !== command.userId || record.status !== 'confirmed' || !record.confirmation) {
          throw new DomainError('找不到当前用户的正式计划');
        }
        const records = await this.db.planningRecords.where('[userId+status]').equals([command.userId, 'confirmed']).toArray();
        const replay = records.flatMap((row) => row.replanHistory ?? [])
          .find((entry) => entry.command.meta.idempotencyKey === command.meta.idempotencyKey);
        if (replay) {
          const old = replay.command;
          if (old.planId === command.planId && old.proposalId === command.proposalId
            && old.basePlanRevision === command.basePlanRevision && old.alternativeId === command.alternativeId) return replay.receipt;
          throw new DomainError('重排幂等键已用于不同的确认命令');
        }
        if (records.some((row) => row.idempotencyKey === command.meta.idempotencyKey)) throw new DomainError('幂等键已用于初次确认');
        const draft = record.replanDraft;
        if (!draft || draft.proposal.proposalId !== command.proposalId
          || currentPlan(record).revision !== command.basePlanRevision
          || draft.proposal.basePlanRevision !== command.basePlanRevision) throw new DomainError('重排方案已过期或版本不匹配');
        const ids = new Set(draft.request.tasks.map((task) => task.candidateId));
        if (records.some((row) => row.id !== record.id && currentRequest(row).tasks.some((task) => ids.has(task.candidateId)))) {
          throw new DomainError('任务已经存在于其他正式计划');
        }
        const existing = await this.db.timeSlots.where('date').equals(record.date).toArray();
        if (timelineFingerprint(existing) !== draft.timelineFingerprint) throw new DomainError('时间轴已变化，请重新生成预演');
        const receipt = prepare(record, draft, existing);
        await this.db.timeSlots.bulkPut(receipt.updatedSlots);
        await this.db.timeSlots.bulkAdd(receipt.addedSlots);
        await this.db.planningRecords.put({ ...record, replanDraft: undefined,
          replanHistory: [...(record.replanHistory ?? []), { command, draft, receipt }] });
        return receipt;
      });
    } catch (error) {
      if (error instanceof DomainError) throw error;
      throw new StorageError('重排确认失败，事务已回滚', error);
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
        if (duplicate || (await this.db.planningRecords.where('[userId+status]').equals([command.userId, 'confirmed']).toArray()).some((row) => row.replanHistory?.some((entry) => entry.command.meta.idempotencyKey === command.meta.idempotencyKey))) throw new DomainError('确认幂等键已被其他计划使用');
        // 一个已确认候选只能初次安排一次。修改原计划交给重排，而非创建第二份日程。
        const candidateIds = new Set(record.request.tasks.map((task) => task.candidateId));
        const confirmed = await this.db.planningRecords.where('[userId+status]').equals([command.userId, 'confirmed']).toArray();
        if (confirmed.some((row) => currentRequest(row).tasks.some((task) => candidateIds.has(task.candidateId)))) {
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
