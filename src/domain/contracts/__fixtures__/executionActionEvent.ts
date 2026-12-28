import type { ExecutionActionEvent } from '../context';

export const executionActionEventFixture: ExecutionActionEvent = {
  meta: {
    eventId: 'execution-demo-1',
    eventType: 'execution.actioned',
    contractVersion: '1.1.0',
    correlationId: 'correlation-demo-1',
    producedAt: 1_800_005_300_000,
    producer: 'C',
    aggregateId: 'plan-demo-1',
    aggregateRevision: 1,
    occurredAt: 1_800_005_300_000,
  },
  userId: 'user-demo',
  planId: 'plan-demo-1',
  slotId: 'slot-report-1',
  taskId: 'candidate-report-1',
  reminderId: 'reminder-report-1',
  planRevision: 1,
  action: 'complete',
  source: 'notification',
};
