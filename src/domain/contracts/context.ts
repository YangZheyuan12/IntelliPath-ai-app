import type {
  Confidence,
  ContractMeta,
  ContractResult,
  EntityId,
  LocationRef,
  ResourceRequirement,
  UnixMs,
} from './common';

export interface WeatherContext {
  condition: 'clear' | 'cloudy' | 'rain' | 'snow' | 'unknown';
  temperatureC?: number;
  precipitationProbability?: number;
  observedAt: UnixMs;
  expiresAt: UnixMs;
}

export interface ContextPermissionState {
  notification: 'granted' | 'denied' | 'prompt';
  foregroundLocation: 'granted' | 'denied' | 'prompt';
  backgroundLocation: 'granted' | 'denied' | 'prompt';
}

export interface ContextSnapshot {
  snapshotId: EntityId;
  capturedAt: UnixMs;
  expiresAt: UnixMs;
  currentLocation?: LocationRef;
  weather?: WeatherContext;
  networkAvailable: boolean;
  permissions: ContextPermissionState;
  availableResources: Array<{
    type: ResourceRequirement['type'];
    label: string;
    available: boolean;
    confidence: Confidence;
  }>;
}

export interface ContextQuery {
  meta: ContractMeta;
  at: UnixMs;
  destination?: LocationRef;
  requiredCapabilities: Array<'location' | 'weather' | 'network' | 'resources'>;
}

/** B 调用、C 实现的环境上下文端口。 */
export interface ContextProvider {
  getContext(query: ContextQuery): Promise<ContractResult<ContextSnapshot>>;
}

export interface TravelPlanRequest {
  meta: ContractMeta;
  taskId: EntityId;
  origin: LocationRef;
  destination: LocationRef;
  arriveBefore: UnixMs;
  allowedModes: Array<'walk' | 'bike' | 'bus' | 'drive'>;
  maxCost?: number;
  weather?: WeatherContext;
  companionRequired: boolean;
}

export interface TravelProposal {
  id: EntityId;
  taskId: EntityId;
  revision: number;
  mode: 'walk' | 'bike' | 'bus' | 'drive';
  departAt: UnixMs;
  arriveAt: UnixMs;
  durationMin: number;
  estimatedCost?: number;
  distanceMeters?: number;
  weatherRisk: 'low' | 'medium' | 'high';
  reliability: Confidence;
  reasons: string[];
  status: 'proposed' | 'confirmed' | 'rejected' | 'expired';
}

export interface TravelProposalSet {
  requestId: string;
  proposals: TravelProposal[];
  recommendedProposalId?: EntityId;
  generatedAt: UnixMs;
  expiresAt: UnixMs;
}

/** B 调用、C 实现的出行规划端口。 */
export interface TravelPlannerPort {
  proposeTravel(request: TravelPlanRequest): Promise<ContractResult<TravelProposalSet>>;
  confirmTravel(
    proposalId: EntityId,
    expectedRevision: number,
  ): Promise<ContractResult<TravelProposal>>;
}

export interface GeofenceRule {
  id: EntityId;
  taskId: EntityId;
  center: LocationRef & { latitude: number; longitude: number };
  radiusMeters: number;
  transition: 'enter' | 'dwell';
  validFrom: UnixMs;
  validUntil: UnixMs;
  cooldownMin: number;
  triggerOnce: boolean;
}

export interface ReminderPayload {
  reminderId: EntityId;
  taskId: EntityId;
  planRevision: number;
  title: string;
  body: string;
  triggerAt?: UnixMs;
  urgency: 'normal' | 'near' | 'risk';
  actions: Array<'complete' | 'snooze_15m' | 'replan'>;
  geofence?: GeofenceRule;
}

export type ReminderCommand =
  | { type: 'schedule'; payload: ReminderPayload }
  | { type: 'update'; payload: ReminderPayload }
  | { type: 'cancel'; reminderId: EntityId; reason: string };

export interface ReminderRegistration {
  reminderId: EntityId;
  status: 'scheduled' | 'degraded' | 'cancelled';
  platformRegistrationId?: string;
  effectiveTriggerAt?: UnixMs;
  warnings: string[];
}

/** B 调用、C 实现的提醒执行端口。 */
export interface ReminderExecutorPort {
  execute(command: ReminderCommand): Promise<ContractResult<ReminderRegistration>>;
}

export interface ExecutionActionEvent {
  eventId: string;
  taskId: EntityId;
  reminderId?: EntityId;
  planRevision: number;
  action: 'complete' | 'snooze_15m' | 'replan' | 'dismiss';
  source: 'notification' | 'widget' | 'geofence' | 'app';
  occurredAt: UnixMs;
  idempotencyKey: string;
}

export interface ContextChangedEvent {
  eventId: string;
  previousSnapshotId?: EntityId;
  current: ContextSnapshot;
  changedFields: Array<'location' | 'weather' | 'network' | 'permissions' | 'resources'>;
  significance: 'minor' | 'replan_recommended' | 'replan_required';
  occurredAt: UnixMs;
}
