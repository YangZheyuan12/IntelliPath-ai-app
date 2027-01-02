import type { GeofenceRule } from '@/domain/contracts';

export type GeofenceValidationCode =
  | 'invalid_coordinates'
  | 'invalid_radius'
  | 'invalid_window'
  | 'invalid_cooldown'
  | 'unsupported_transition';

export interface GeofenceValidation {
  ok: boolean;
  code?: GeofenceValidationCode;
  message?: string;
}

/** 平台无关的地理围栏约束。Android 的 100m 下限在这里提前反馈，避免注册后才失败。 */
export function validateGeofenceRule(rule: GeofenceRule, now = Date.now()): GeofenceValidation {
  if (!rule.id || !rule.taskId || !Number.isFinite(rule.center.latitude) ||
      !Number.isFinite(rule.center.longitude) || rule.center.latitude < -90 ||
      rule.center.latitude > 90 || rule.center.longitude < -180 || rule.center.longitude > 180) {
    return { ok: false, code: 'invalid_coordinates', message: '围栏中心坐标无效' };
  }
  if (!Number.isFinite(rule.radiusMeters) || rule.radiusMeters < 100 || rule.radiusMeters > 100_000) {
    return { ok: false, code: 'invalid_radius', message: '围栏半径应为 100–100000 米' };
  }
  if (!Number.isFinite(rule.validFrom) || !Number.isFinite(rule.validUntil) || rule.validUntil <= rule.validFrom || rule.validUntil <= now) {
    return { ok: false, code: 'invalid_window', message: '围栏有效期已过或时间窗无效' };
  }
  if (!Number.isFinite(rule.cooldownMin) || rule.cooldownMin < 1 || rule.cooldownMin > 24 * 60) {
    return { ok: false, code: 'invalid_cooldown', message: '围栏冷却时间应为 1–1440 分钟' };
  }
  if (rule.transition !== 'enter' && rule.transition !== 'dwell') {
    return { ok: false, code: 'unsupported_transition', message: '仅支持进入或停留触发' };
  }
  return { ok: true };
}

export function shouldTriggerGeofence(
  rule: GeofenceRule,
  state: { now: number; lastTriggeredAt?: number; completed?: boolean },
): boolean {
  const validation = validateGeofenceRule(rule, state.now);
  if (!validation.ok || state.now < rule.validFrom || state.completed || rule.triggerOnce && state.lastTriggeredAt != null) return false;
  if (state.lastTriggeredAt != null && state.now - state.lastTriggeredAt < rule.cooldownMin * 60_000) return false;
  return true;
}

export function geofenceDegradedReason(
  permissions: { foregroundLocation: string; backgroundLocation: string; notification: string },
): 'permission_denied' | 'notification_denied' | undefined {
  if (permissions.foregroundLocation !== 'granted' || permissions.backgroundLocation !== 'granted') return 'permission_denied';
  if (permissions.notification !== 'granted') return 'notification_denied';
  return undefined;
}
