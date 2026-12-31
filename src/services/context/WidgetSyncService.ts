import type { WidgetBridge, WidgetRepository } from '@/domain/widget';

/** 先事务落库，再发布快照，最后 ACK；中途失败时原生队列可安全重放。 */
export class WidgetSyncService {
  private running?: Promise<{ applied: number; rejected: number }>;
  private lastFingerprint?: string;
  private lastPublishedAt = 0;

  constructor(private readonly repository: WidgetRepository, private readonly bridge: WidgetBridge,
    private readonly now: () => number) {}

  sync(): Promise<{ applied: number; rejected: number }> {
    if (this.running) return this.running;
    this.running = this.run().finally(() => { this.running = undefined; });
    return this.running;
  }

  private async run() {
    const { actions } = await this.bridge.readExecutionActions();
    let applied = 0;
    let rejected = 0;
    const eventIds: string[] = [];
    for (const action of actions) {
      // 共享队列中的通知/围栏事件留给对应消费者，不越权 ACK。
      if (action.event?.source !== 'widget') continue;
      if (!action.event.meta?.eventId) throw new Error('Widget action has no stable event id');
      const result = await this.repository.consume(action, this.now());
      if (result === 'applied') applied++;
      if (result === 'invalid' || result === 'stale') rejected++;
      if (action.event?.meta?.eventId) eventIds.push(action.event.meta.eventId);
    }
    const snapshot = await this.repository.readSnapshot(this.now());
    const fingerprint = JSON.stringify(snapshot.tasks);
    if (eventIds.length || fingerprint !== this.lastFingerprint || this.now() - this.lastPublishedAt >= 30 * 60_000) {
      await this.bridge.publishWidget({ snapshot });
      this.lastFingerprint = fingerprint;
      this.lastPublishedAt = snapshot.generatedAt;
    }
    if (eventIds.length) await this.bridge.acknowledgeExecutionActions({ eventIds });
    return { applied, rejected };
  }
}
