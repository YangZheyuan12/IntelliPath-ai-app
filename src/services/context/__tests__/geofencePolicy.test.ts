import { describe, expect, it, vi } from 'vitest';
import type { GeofenceRule } from '@/domain/contracts';
import { GeofenceService, type GeofenceBridge } from '../geofenceService';
import { shouldTriggerGeofence, validateGeofenceRule } from '../geofencePolicy';

const now = 1_700_000_000_000;
const rule: GeofenceRule = {
  id: 'gf-1', taskId: 'task-1', center: { label: '快递站', resolution: 'user_confirmed', latitude: 28.2, longitude: 112.9 },
  radiusMeters: 150, transition: 'enter', validFrom: now - 60_000, validUntil: now + 3_600_000,
  cooldownMin: 15, triggerOnce: false,
};

describe('geofencePolicy', () => {
  it('验证坐标、半径、时间窗和冷却边界', () => {
    expect(validateGeofenceRule(rule, now).ok).toBe(true);
    expect(validateGeofenceRule({ ...rule, radiusMeters: 20 }, now).code).toBe('invalid_radius');
    expect(validateGeofenceRule({ ...rule, center: { ...rule.center, latitude: 91 } }, now).code).toBe('invalid_coordinates');
    expect(validateGeofenceRule({ ...rule, validUntil: now }, now).code).toBe('invalid_window');
    expect(validateGeofenceRule({ ...rule, cooldownMin: 0 }, now).code).toBe('invalid_cooldown');
  });

  it('完成任务、triggerOnce 和冷却窗口阻止重复提醒', () => {
    expect(shouldTriggerGeofence(rule, { now })).toBe(true);
    expect(shouldTriggerGeofence(rule, { now, lastTriggeredAt: now - 1_000 })).toBe(false);
    expect(shouldTriggerGeofence(rule, { now: now + 15 * 60_000, lastTriggeredAt: now })).toBe(true);
    expect(shouldTriggerGeofence({ ...rule, triggerOnce: true }, { now, lastTriggeredAt: now - 60_000 })).toBe(false);
    expect(shouldTriggerGeofence(rule, { now, completed: true })).toBe(false);
  });

  it('规则错误不调用原生；原生权限拒绝时降级而不是崩溃', async () => {
    const bridge: GeofenceBridge & {
      registerGeofence: ReturnType<typeof vi.fn>;
    } = {
      registerGeofence: vi.fn(async () => ({ status: 'scheduled' as const, warnings: [] })),
      removeGeofence: vi.fn(async () => undefined),
      listRegisteredGeofences: vi.fn(async () => ({ rules: [] })),
    };
    const service = new GeofenceService(bridge, () => now);
    expect((await service.register({ ...rule, radiusMeters: 20 })).status).toBe('rejected');
    expect(bridge.registerGeofence).not.toHaveBeenCalled();
    bridge.registerGeofence.mockResolvedValue({ status: 'degraded' as 'scheduled', warnings: ['需要后台定位权限'] });
    expect(await service.register(rule)).toEqual({ ok: false, status: 'degraded', warnings: ['需要后台定位权限'] });
  });
});
