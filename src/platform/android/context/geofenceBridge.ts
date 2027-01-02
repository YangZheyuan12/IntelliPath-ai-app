import { Capacitor } from '@capacitor/core';
import { NativeContext } from './nativeContextPlugin';
import { GeofenceService } from '@/services/context/geofenceService';

/** 仅 Android 开启地理围栏；Web/iOS 使用明确的“不支持”降级。 */
export function createGeofenceService(): GeofenceService | null {
  if (Capacitor.getPlatform() !== 'android') return null;
  return new GeofenceService(NativeContext);
}
