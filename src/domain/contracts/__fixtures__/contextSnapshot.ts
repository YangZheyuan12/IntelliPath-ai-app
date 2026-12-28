import type { ContextSnapshot } from '../context';

export const contextSnapshotFixture: ContextSnapshot = {
  snapshotId: 'context-demo-1',
  userId: 'user-demo',
  capturedAt: 1_799_991_000_000,
  expiresAt: 1_800_001_800_000,
  currentLocation: {
    label: '中南大学新校区',
    latitude: 28.1705,
    longitude: 112.927,
    resolution: 'resolved',
  },
  weather: {
    condition: 'cloudy',
    temperatureC: 18,
    precipitationProbability: 0.2,
    observedAt: 1_799_991_000_000,
    expiresAt: 1_800_001_800_000,
  },
  networkAvailable: true,
  permissions: {
    notification: 'granted',
    foregroundLocation: 'granted',
    backgroundLocation: 'prompt',
  },
  availableResources: [
    { type: 'computer', label: '笔记本电脑', available: true, confidence: 1 },
  ],
};
