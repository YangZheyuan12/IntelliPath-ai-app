import type { TaskCandidateRepository } from '@/domain/ports';
import {
  assertContractValid,
  validateTaskCandidate,
  type ConfirmedTaskCandidate,
  type TaskClarificationResponse,
  type TaskCandidate,
} from '@/domain/contracts';
import { DomainError } from '@/domain/errors';
import type { Clock } from '@/services/clock';

/** A 模块的最小业务入口：候选任务持久化与人工确认。语义提取将在此入口前完成。 */
export class IntakeService {
  constructor(
    private readonly repository: TaskCandidateRepository,
    private readonly clock: Clock,
  ) {}

  listPending(): Promise<TaskCandidate[]> {
    return this.repository.listPending();
  }

  save(candidates: TaskCandidate[]): Promise<void> {
    candidates.forEach((candidate) => assertContractValid(validateTaskCandidate(candidate)));
    return this.repository.upsertMany(candidates);
  }

  /**
   * 返回真正写入数据库的待确认对象。仓储可能按 dedupeKey 丢弃新 ID，
   * 因此不能直接把提取器返回的对象交给页面。
   */
  async savePending(candidate: TaskCandidate): Promise<TaskCandidate> {
    if (candidate.reviewStatus !== 'pending') throw new DomainError('只接受待确认的新任务');
    await this.save([candidate]);
    const stored = await this.repository.get(candidate.id)
      ?? (await this.repository.listAll()).find((item) =>
        item.userId === candidate.userId && item.dedupeKey === candidate.dedupeKey);
    if (!stored || stored.userId !== candidate.userId) {
      throw new DomainError('任务未成功保存，请重新添加');
    }
    if (stored.reviewStatus !== 'pending') {
      throw new DomainError(stored.reviewStatus === 'confirmed'
        ? '相同事项已经确认，请勿重复识别；如需再次安排，请手动添加新任务'
        : '相同事项已经忽略；如需重新安排，请手动添加新任务');
    }
    return stored;
  }

  /**
   * 用户在「待过目」阶段补充或修正识别结果。
   *
   * 这里复用 Clarification 契约允许的字段，避免 UI 自己拼出一套与 A/B
   * 不兼容的编辑模型；每次保存都递增 revision，后续确认和排程会拿到
   * 最新快照。
   */
  async update(
    id: string,
    updates: TaskClarificationResponse['updates'],
  ): Promise<TaskCandidate> {
    const candidate = await this.repository.get(id);
    if (!candidate) throw new DomainError('待确认任务不存在');
    const updated: TaskCandidate = {
      ...candidate,
      ...updates,
      revision: candidate.revision + 1,
    };
    assertContractValid(validateTaskCandidate(updated));
    await this.repository.upsertMany([updated]);
    return updated;
  }

  async approve(id: string): Promise<ConfirmedTaskCandidate> {
    const candidate = await this.repository.get(id);
    if (!candidate) throw new DomainError('待确认任务不存在');
    if (!candidate.title.trim()) throw new DomainError('任务标题不能为空');
    assertContractValid(validateTaskCandidate(candidate));

    const confirmed: ConfirmedTaskCandidate = {
      ...candidate,
      revision: candidate.revision + 1,
      reviewStatus: 'confirmed',
      confirmedAt: this.clock.now(),
    };
    await this.repository.upsertMany([confirmed]);
    return confirmed;
  }

  async ignore(id: string): Promise<void> {
    const candidate = await this.repository.get(id);
    if (!candidate) return;
    await this.repository.upsertMany([
      { ...candidate, revision: candidate.revision + 1, reviewStatus: 'ignored' },
    ]);
  }
}
