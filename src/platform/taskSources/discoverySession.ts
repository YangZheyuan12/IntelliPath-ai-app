import { IntakeSessionRepository } from '@/repositories/IndexedDbTaskCandidateRepository.session';
import { ReviewSession } from '@/services/intake/reviewSession';

const database = new IntakeSessionRepository();
export function createSession(userId: string) {
  return new ReviewSession(database, userId);
}
