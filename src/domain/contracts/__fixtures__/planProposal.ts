import type { PlanProposal } from '../planning';

export const planProposalFixture: PlanProposal = {
  planId: 'plan-demo-1',
  proposalId: 'proposal-demo-1',
  userId: 'user-demo',
  revision: 1,
  date: '2027-01-15',
  timeZone: 'Asia/Shanghai',
  slots: [
    {
      slotId: 'slot-report-1',
      taskId: 'candidate-report-1',
      content: '完成小组报告',
      sectionId: 'study',
      startAt: 1_800_000_000_000,
      endAt: 1_800_005_400_000,
      location: {
        label: '图书馆',
        latitude: 28.1705,
        longitude: 112.927,
        resolution: 'user_confirmed',
      },
      score: 88,
      reasons: ['位于偏好专注时段', '电脑和网络可用'],
      warnings: [],
    },
  ],
  alternatives: [],
  alternativeShortfallReason: '夹具仅覆盖主方案',
  violations: [],
  score: 88,
  summaryReasons: ['优先安排高重要度且临近截止的任务'],
  status: 'draft',
  generatedAt: 1_799_991_100_000,
};
