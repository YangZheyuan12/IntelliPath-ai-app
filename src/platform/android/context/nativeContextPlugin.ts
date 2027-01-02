import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { WidgetBridge } from '@/domain/widget';
import type { GeofenceBridge } from '@/services/context/geofenceService';

export interface NativeContextPlugin extends WidgetBridge, GeofenceBridge {
  getWidgetLaunch(): Promise<{ available: boolean; date?: string }>;
  addListener(event: 'widgetLaunch', listener: () => void): Promise<PluginListenerHandle>;
  getPermissionState(): Promise<{
    notification: 'granted' | 'denied' | 'prompt';
    foregroundLocation: 'granted' | 'denied' | 'prompt';
    backgroundLocation: 'granted' | 'denied' | 'prompt';
  }>;
  requestGeofencePermissions(options?: { step?: 'foreground' | 'background' | 'notification' }): Promise<{
    foregroundLocation: 'granted' | 'denied' | 'prompt';
    backgroundLocation: 'granted' | 'denied' | 'prompt';
    notification: 'granted' | 'denied' | 'prompt';
    requested: boolean;
  }>;
}

/** Android 原生能力的唯一 Web 端入口。浏览器调用时由上层选择固定上下文降级。 */
export const NativeContext = registerPlugin<NativeContextPlugin>('IntelliPathContext');
