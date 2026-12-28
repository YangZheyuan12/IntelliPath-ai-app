import { registerPlugin } from '@capacitor/core';

export interface NativeContextPlugin {
  getPermissionState(): Promise<{
    notification: 'granted' | 'denied' | 'prompt';
    foregroundLocation: 'granted' | 'denied' | 'prompt';
    backgroundLocation: 'granted' | 'denied' | 'prompt';
  }>;
}

/** Android 原生能力的唯一 Web 端入口。浏览器调用时由上层选择固定上下文降级。 */
export const NativeContext = registerPlugin<NativeContextPlugin>('IntelliPathContext');
