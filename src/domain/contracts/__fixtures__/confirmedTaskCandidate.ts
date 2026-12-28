import type { ConfirmedTaskCandidate } from '../intake';

export const confirmedTaskCandidateFixture: ConfirmedTaskCandidate = {
  id: 'candidate-report-1',
  userId: 'user-demo',
  dedupeKey: 'user-demo:report-1',
  revision: 1,
  title: '完成小组报告',
  description: '根据班级群消息整理并提交报告',
  expectedDurationMin: 90,
  timeWindow: {
    earliestStart: 1_800_000_000_000,
    latestEnd: 1_800_018_000_000,
  },
  location: {
    label: '图书馆',
    latitude: 28.1705,
    longitude: 112.927,
    resolution: 'user_confirmed',
  },
  dependencies: [],
  resources: [{ type: 'computer', label: '笔记本电脑', required: true }],
  conditions: { environment: 'indoor', device: ['computer'], needsNetwork: true },
  importance: 4,
  urgency: 4,
  energyDemand: 'high',
  geofenceReminderRequested: false,
  evidence: [
    {
      sourceType: 'chat',
      sourceApp: '班级群',
      excerpt: '周五前完成小组报告',
      capturedAt: 1_799_990_000_000,
      confidence: 0.96,
    },
  ],
  extractionConfidence: 0.92,
  reviewStatus: 'confirmed',
  confirmedAt: 1_799_991_000_000,
};
