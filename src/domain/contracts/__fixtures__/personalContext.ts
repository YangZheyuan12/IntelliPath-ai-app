import type { PersonalContext } from '../personalization';

export const personalContextFixture: PersonalContext = {
  userId: 'user-demo',
  revision: 1,
  strategy: 'balanced',
  workWeight: 0.4,
  restWeight: 0.25,
  exerciseWeight: 0.2,
  socialWeight: 0.15,
  preferredFocusWindows: [{ startMin: 540, endMin: 690 }],
  protectedRestWindows: [{ startMin: 720, endMin: 780 }],
  currentHealth: {
    level: 'normal',
    sleepQuality: 'fair',
    fatigueRisk: 'medium',
    confidence: 0.8,
    sampledAt: 1_799_990_000_000,
    expiresAt: 1_800_076_400_000,
    explanation: ['睡眠略少，安排中等强度任务'],
  },
  validUntil: 1_800_076_400_000,
};
