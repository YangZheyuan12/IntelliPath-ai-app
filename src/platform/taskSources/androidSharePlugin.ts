import { registerPlugin } from '@capacitor/core';

export interface LaunchSharePayload {
  available: boolean;
  mimeType?: string;
  text?: string;
  uri?: string;
}

interface IntakeSharePlugin {
  getLaunchShare(): Promise<LaunchSharePayload>;
}

/** 对应 Android intake/IntakeSharePlugin；语义提取仍由 A 模块的 IntakeExtractor 完成。 */
export const NativeIntakeShare = registerPlugin<IntakeSharePlugin>('IntelliPathIntake');
