import type { GeofenceRule } from '@/domain/contracts';
import { validateGeofenceRule } from './geofencePolicy';

export interface GeofenceBridge {
  registerGeofence(options: { rule: GeofenceRule }): Promise<{ status: 'scheduled' | 'degraded'; warnings: string[] }>;
  removeGeofence(options: { ruleId: string }): Promise<void>;
  listRegisteredGeofences(): Promise<{ rules: GeofenceRule[] }>;
}

export interface GeofenceServiceResult {
  ok: boolean;
  status: 'scheduled' | 'degraded' | 'rejected';
  warnings: string[];
}

/** C 的业务门面：规则验证和平台降级集中在这里，组件/页面不直接调用 Android。 */
export class GeofenceService {
  constructor(private readonly bridge: GeofenceBridge, private readonly now: () => number = Date.now) {}

  async register(rule: GeofenceRule): Promise<GeofenceServiceResult> {
    const validation = validateGeofenceRule(rule, this.now());
    if (!validation.ok) return { ok: false, status: 'rejected', warnings: [validation.message ?? '围栏规则无效'] };
    try {
      const result = await this.bridge.registerGeofence({ rule });
      return { ok: result.status === 'scheduled', status: result.status, warnings: result.warnings };
    } catch (error) {
      return { ok: false, status: 'degraded', warnings: [error instanceof Error ? error.message : '围栏注册失败'] };
    }
  }

  async remove(taskOrRuleId: string): Promise<void> {
    await this.bridge.removeGeofence({ ruleId: taskOrRuleId });
  }

  list(): Promise<{ rules: GeofenceRule[] }> {
    return this.bridge.listRegisteredGeofences();
  }
}
