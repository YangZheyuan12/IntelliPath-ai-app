import Dexie from 'dexie';
import type { Session } from '@/services/intake/reviewSession';

// 独立于团队主库的 A 模块暂存区，便于在还没有 v12 主库的分支运行。
// 同一事务保存确认结果和待发命令，避免多个页面同时确认产生重复批次。
export class IntakeSessionRepository {
  private db = new Dexie('IntelliPathIntake');
  constructor() {
    this.db.version(1).stores({ inboxes: 'userId' });
  }
  async load(userId: string): Promise<Session | undefined> {
    return (await this.db.table('inboxes').get(userId))?.value;
  }
  async update(userId: string, change: (prev?: Session) => Session) {
    const table = this.db.table('inboxes');
    return this.db.transaction('rw', table, async () => {
      const value = change(await this.load(userId));
      if (!value.calendar && !value.rows.length && !value.batches.length)
        await table.delete(userId);
      else await table.put({ userId, value });
      return value;
    });
  }
  close() {
    this.db.close();
  }
}
