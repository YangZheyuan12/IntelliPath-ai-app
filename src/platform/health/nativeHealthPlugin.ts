import { registerPlugin } from '@capacitor/core';

export interface HealthProviderAvailability {
  available: boolean;
  reason?: string;
}

interface NativeHealthPlugin {
  getAvailability(): Promise<HealthProviderAvailability>;
}

/** 对应 Android health/HealthSummaryPlugin；后续只能新增摘要方法，禁止返回原始样本。 */
export const NativeHealth = registerPlugin<NativeHealthPlugin>('IntelliPathHealth');
