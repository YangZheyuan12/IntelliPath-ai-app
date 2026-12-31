import type {
  Confidence,
  CommandMeta,
  ContractMeta,
  ContractResult,
  EntityId,
  LocationRef,
  ResourceRequirement,
  UnixMs,
  EventMeta,
  IanaTimeZone,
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
  userId: EntityId;
  capturedAt: UnixMs;
  expiresAt: UnixMs;
  currentLocation?: LocationRef;
  locationCapturedAt?: UnixMs;
  locationAccuracyMeters?: number;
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
  userId: EntityId;
  timeZone: IanaTimeZone;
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
  userId: EntityId;
  timeZone: IanaTimeZone;
  taskId: EntityId;
  origin: LocationRef;
  destination: LocationRef;
  arriveBefore: UnixMs;
  allowedModes: Array<'walk' | 'bike' | 'bus' | 'drive'>;
  maxCost?: number;
  currency?: string;
  departureAfter?: UnixMs;
  constraints?: {
      avoidModes?: Array<'walk' | 'bike' | 'bus' | 'drive'>;
      maxDurationMin?: number;
      bufferMin?: number;
      avoidTolls?: boolean;
    notes?: string[];
  };
  weather?: WeatherContext;
  companionRequired: boolean;
  conversationId?: EntityId;
}

export interface TravelProposal {
  id: EntityId;
  userId: EntityId;
  requestId: string;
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

export type ConfirmedTravelProposal = TravelProposal & { status: 'confirmed' };

export interface TravelProposalSet {
  requestId: string;
  revision: number;
  userId: EntityId;
  proposals: TravelProposal[];
  recommendedProposalId?: EntityId;
  generatedAt: UnixMs;
  expiresAt: UnixMs;
}

/** B 调用、C 实现的出行规划端口。 */
export interface TravelPlannerPort {
  proposeTravel(request: TravelPlanRequest): Promise<ContractResult<TravelProposalSet>>;
  confirmTravel(
    command: ConfirmTravelCommand,
  ): Promise<ContractResult<ConfirmedTravelProposal>>;
}

export interface ConfirmTravelCommand {
  meta: CommandMeta;
  userId: EntityId;
  proposalId: EntityId;
  proposalSetRevision: number;
  expectedRevision: number;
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
  userId: EntityId;
  planId: EntityId;
  slotId?: EntityId;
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
  | {
      type: 'schedule';
      meta: CommandMeta;
      expectedPlanRevision: number;
      payload: ReminderPayload;
    }
  | {
      type: 'update';
      meta: CommandMeta;
      expectedPlanRevision: number;
      payload: ReminderPayload;
    }
  | {
      type: 'cancel';
      meta: CommandMeta;
      userId: EntityId;
      planId: EntityId;
      reminderId: EntityId;
      expectedPlanRevision: number;
      reason: string;
    };

export interface ReminderRegistration {
  reminderId: EntityId;
  status: 'scheduled' | 'degraded' | 'cancelled';
  platformRegistrationId?: string;
  effectiveTriggerAt?: UnixMs;
  warnings: string[];
  degradedReason?:
    | 'permission_denied'
    | 'platform_limit'
    | 'unsupported_trigger'
    | 'unknown';
}

/** B 调用、C 实现的提醒执行端口。 */
export interface ReminderExecutorPort {
  execute(command: ReminderCommand): Promise<ContractResult<ReminderRegistration>>;
}

export interface ExecutionActionEvent {
  meta: EventMeta;
  userId: EntityId;
  planId: EntityId;
  slotId?: EntityId;
  taskId: EntityId;
  reminderId?: EntityId;
  planRevision: number;
  action: 'complete' | 'snooze_15m' | 'replan' | 'dismiss';
  source: 'notification' | 'widget' | 'geofence' | 'app';
  details?: {
    snoozeUntil?: UnixMs;
    reason?: string;
    actualStartAt?: UnixMs;
    actualEndAt?: UnixMs;
  };
}

export interface ContextChangedEvent {
  meta: EventMeta;
  userId: EntityId;
  previousSnapshotId?: EntityId;
  current: ContextSnapshot;
  changedFields: Array<'location' | 'weather' | 'network' | 'permissions' | 'resources'>;
  significance: 'minor' | 'replan_recommended' | 'replan_required';
}
