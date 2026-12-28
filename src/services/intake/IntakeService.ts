import type { TaskCandidateRepository } from '@/domain/ports';
import {
  assertContractValid,
  validateTaskCandidate,
  type ConfirmedTaskCandidate,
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
