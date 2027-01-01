import type {
  TaskCandidate,
  SubmitConfirmedTasksCommand,
  TaskIntakeReceipt,
} from './discoveryTypes';
import { approve, merge, type IntakePort, type Report } from './discovery';

export type Batch = { command: SubmitConfirmedTasksCommand; receipt?: TaskIntakeReceipt };
export type Session = { rows: TaskCandidate[]; calendar: boolean; batches: Batch[] };
export function empty(): Session {
  return { rows: [], calendar: false, batches: [] };
}
export class ReviewSession {
  constructor(
    private db: {
      load(id: string): Promise<Session | undefined>;
      update(id: string, change: (prev?: Session) => Session): Promise<Session>;
    },
    private user: string,
  ) {}
  async load() {
    return (await this.db.load(this.user)) ?? empty();
  }
  change(fn: (s: Session) => Session) {
    return this.db.update(this.user, (s) => fn(s ?? empty()));
  }
  add(report: Report) {
    if (report.items.some((t) => t.userId !== this.user || t.reviewStatus !== 'pending'))
      throw Error('无效候选');
    return this.change((s) => ({ ...s, rows: merge(s.rows, report.items) }));
  }
  review(selected: TaskCandidate[], ignore: boolean, now: number) {
    return this.change((s) => {
      const ids = new Set(selected.map((t) => t.id));
      if (!ids.size || ids.size !== selected.length) throw Error('请选择任务');
      const edited = s.rows.map((old) => {
        const draft = selected.find((t) => t.id === old.id);
        if (!draft) return old;
        if (
          old.reviewStatus !== 'pending' ||
          old.revision !== draft.revision ||
          old.userId !== this.user
        )
          throw Error('任务已更新，请刷新');
        if (ignore) return { ...old, revision: old.revision + 1, reviewStatus: 'ignored' as const };
        return {
          ...old,
          title: draft.title.trim(),
          expectedDurationMin: draft.expectedDurationMin,
          location: draft.location,
          timeWindow: draft.timeWindow,
          geofenceReminderRequested: draft.geofenceReminderRequested,
          dependencies: draft.dependencies,
          resources: draft.resources,
          conditions: draft.conditions,
          energyDemand: draft.energyDemand,
          importance: draft.importance,
          urgency: draft.urgency,
        };
      });
      if (ignore) return { ...s, rows: edited };
      const command = approve(edited, this.user, selected, now);
      return {
        ...s,
        rows: edited.map((t) => command.tasks.find((c) => c.id === t.id) ?? t),
        batches: [{ command }, ...s.batches],
      };
    });
  }
  async deliver(id: string, port: IntakePort) {
    const batch = (await this.load()).batches.find((b) => b.command.meta.requestId === id);
    if (!batch || batch.receipt) throw Error('该批已处理或不存在');
    const result = await port.submitConfirmedTasks(batch.command);
    if (!result.ok) throw Error(result.error.message);
    const receipt = result.data;
    const received = [...receipt.accepted, ...receipt.rejected].map((r) => r.candidateId);
    if (
      received.length !== batch.command.tasks.length ||
      batch.command.tasks.some((t) => !received.includes(t.id)) ||
      receipt.accepted.some(
        (a) =>
          !batch.command.tasks.some(
            (t) => t.id === a.candidateId && a.candidateRevision === t.revision,
          ),
      )
    )
      throw Error('接收回执不完整或版本不一致');
    return this.change((s) => ({
      ...s,
      batches: s.batches.map((b) => (b.command.meta.requestId === id ? { ...b, receipt } : b)),
    }));
  }
}
