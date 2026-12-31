import type {
  ContextChangedEvent,
  ContextSnapshot,
  ContractMeta,
  ContractResult,
  ExecutionActionEvent,
  ExecutionRecord,
  ExecutionLearningPort,
  ReminderCommand,
  ReminderExecutorPort,
  ReminderRegistration,
} from '@/domain/contracts';
import { newId as defaultNewId } from '@/services/idService';
import type { GeofenceService } from './geofenceService';

export interface ExecutionActionInput {
  eventId?: string;
  idempotencyKey?: string;
  correlationId?: string;
  userId: string;
  planId: string;
  slotId?: string;
  taskId: string;
  reminderId?: string;
  planRevision: number;
  action: ExecutionActionEvent['action'];
  source: ExecutionActionEvent['source'];
  plannedStartAt?: number;
  plannedEndAt?: number;
  contextSnapshotId?: string;
  details?: ExecutionActionEvent['details'];
}

export interface ContextExecutionSinks {
  /** B 的 ContextChangedEvent 接收端；实际接入时替换为 B 的事件总线。 */
  publishContextChanged?: (event: ContextChangedEvent) => Promise<void>;
  /** B 的 ExecutionActionEvent 接收端；实际接入时替换为 B 的事件总线。 */
  publishExecutionAction?: (event: ExecutionActionEvent) => Promise<void>;
}

export interface ContextExecutionCoordinatorOptions {
  reminderExecutor: ReminderExecutorPort;
  executionLearning: ExecutionLearningPort;
  createMeta: (correlationId?: string) => ContractMeta;
  now?: () => number;
  newId?: (prefix: string) => string;
  geofenceService?: GeofenceService;
  sinks?: ContextExecutionSinks;
}

export interface ActionDispatchData {
  event: ExecutionActionEvent;
  record: ExecutionRecord;
  stored: true;
}

export interface PendingEventCounts {
  executionActions: number;
  contextChanges: number;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function sameLocation(left: ContextSnapshot['currentLocation'], right: ContextSnapshot['currentLocation']): boolean {
  if (!left || !right) return left === right;
  return left.label === right.label
    && left.address === right.address
    && left.latitude === right.latitude
    && left.longitude === right.longitude
    && left.placeId === right.placeId;
}

function sameWeather(left: ContextSnapshot['weather'], right: ContextSnapshot['weather']): boolean {
  if (!left || !right) return left === right;
  return left.condition === right.condition
    && left.temperatureC === right.temperatureC
    && left.precipitationProbability === right.precipitationProbability;
}

function changedFields(previous: ContextSnapshot | undefined, current: ContextSnapshot): ContextChangedEvent['changedFields'] {
  if (!previous) {
    return [
      ...(current.currentLocation ? ['location' as const] : []),
      ...(current.weather ? ['weather' as const] : []),
      'network',
      'permissions',
      'resources',
    ];
  }
  const fields: ContextChangedEvent['changedFields'] = [];
  if (!sameLocation(previous.currentLocation, current.currentLocation)) fields.push('location');
  if (!sameWeather(previous.weather, current.weather)) fields.push('weather');
  if (previous.networkAvailable !== current.networkAvailable) fields.push('network');
  if (JSON.stringify(previous.permissions) !== JSON.stringify(current.permissions)) fields.push('permissions');
  if (JSON.stringify(previous.availableResources) !== JSON.stringify(current.availableResources)) fields.push('resources');
  return fields;
}

export function classifyContextChange(
  previous: ContextSnapshot | undefined,
  current: ContextSnapshot,
  fields = changedFields(previous, current),
): ContextChangedEvent['significance'] {
  if (fields.length === 0) return 'minor';
  const previousWeather = previous?.weather?.condition;
  const severeWeather = current.weather?.condition === 'rain'
    || current.weather?.condition === 'snow';
  const weatherBecameSevere = severeWeather && previousWeather !== current.weather?.condition;
  const networkLost = previous?.networkAvailable === true && !current.networkAvailable;
  if (weatherBecameSevere || networkLost) return 'replan_required';
  if (fields.some((field) => field === 'location' || field === 'weather' || field === 'resources')) {
    return 'replan_recommended';
  }
  return 'minor';
}

/**
 * C 模块的联调编排器：平台能力只进入这里，随后按契约分别交给 B 和 D。
 * 它不直接读 Store/Repository，也不替 B 修改时间轴。
 */
export class ContextExecutionCoordinator {
  private readonly now: () => number;
  private readonly newId: (prefix: string) => string;
  private readonly sinks: ContextExecutionSinks;
  private readonly handledActions = new Map<string, ActionDispatchData>();
  private readonly pendingActions = new Map<string, ActionDispatchData>();
  private readonly pendingContexts = new Map<string, ContextChangedEvent>();
  private readonly geofencesByReminder = new Map<string, string>();

  constructor(private readonly options: ContextExecutionCoordinatorOptions) {
    this.now = options.now ?? Date.now;
    this.newId = options.newId ?? defaultNewId;
    this.sinks = options.sinks ?? {};
  }

  /** 执行 B 的提醒命令；围栏失败时保留通知并降级，不让整条计划崩溃。 */
  async executeReminder(command: ReminderCommand): Promise<ContractResult<ReminderRegistration>> {
    const result = await this.options.reminderExecutor.execute(command);
    if (!result.ok) return result;

    const warnings = [...result.data.warnings];
    let registration: ReminderRegistration = { ...result.data, warnings };
    if (command.type !== 'cancel' && command.payload.geofence && this.options.geofenceService) {
      const geofenceResult = await this.options.geofenceService.register(command.payload.geofence);
      if (geofenceResult.status === 'scheduled') {
        this.geofencesByReminder.set(command.payload.reminderId, command.payload.geofence.id);
      } else {
        registration = {
          ...registration,
          status: 'degraded',
          degradedReason: geofenceResult.status === 'rejected' ? 'unsupported_trigger' : 'unknown',
          warnings: [...warnings, ...geofenceResult.warnings],
        };
      }
    }
    if (command.type === 'cancel' && this.options.geofenceService) {
      const ruleId = this.geofencesByReminder.get(command.reminderId);
      if (ruleId) {
        try {
          await this.options.geofenceService.remove(ruleId);
          this.geofencesByReminder.delete(command.reminderId);
        } catch (error) {
          registration = {
            ...registration,
            warnings: [...registration.warnings, error instanceof Error ? error.message : '围栏取消失败'],
          };
        }
      }
    }
    return { ok: true, data: registration, meta: result.meta };
  }

  /** 接收通知、组件或围栏点击，先交给 D 记录，再把同一事件交给 B。 */
  async dispatchExecutionAction(input: ExecutionActionInput): Promise<ContractResult<ActionDispatchData>> {
    const eventId = input.eventId ?? this.newId('event');
    const correlationId = input.correlationId ?? eventId;
    const existing = this.handledActions.get(eventId);
    if (existing) return { ok: true, data: clone(existing), meta: this.options.createMeta(correlationId) };

    const eventMeta = this.createEventMeta({
      eventId,
      eventType: 'execution.action',
      correlationId,
      aggregateId: input.planId,
      aggregateRevision: input.planRevision,
    });
    const event: ExecutionActionEvent = {
      meta: eventMeta,
      userId: input.userId,
      planId: input.planId,
      slotId: input.slotId,
      taskId: input.taskId,
      reminderId: input.reminderId,
      planRevision: input.planRevision,
      action: input.action,
      source: input.source,
      details: input.details,
    };
    const idempotencyKey = input.idempotencyKey ?? `execution:${eventId}`;
    const record: ExecutionRecord = {
      id: this.newId('execution'),
      userId: input.userId,
      sourceEventId: eventId,
      idempotencyKey,
      taskId: input.taskId,
      planId: input.planId,
      planRevision: input.planRevision,
      plannedStartAt: input.plannedStartAt,
      plannedEndAt: input.plannedEndAt,
      actualActionAt: this.now(),
      actualStartAt: input.details?.actualStartAt,
      actualEndAt: input.details?.actualEndAt,
      action: input.action,
      source: input.source,
      contextSnapshotId: input.contextSnapshotId,
    };
    const stored = await this.options.executionLearning.recordExecution({
      meta: { ...this.options.createMeta(correlationId), idempotencyKey },
      record,
    });
    if (!stored.ok) return stored;

    const data: ActionDispatchData = { event, record, stored: true };
    try {
      await this.sinks.publishExecutionAction?.(clone(event));
    } catch (error) {
      this.pendingActions.set(eventId, data);
      return {
        ok: false,
        error: {
          code: 'PERSISTENCE_FAILED',
          message: error instanceof Error ? error.message : '执行事件暂未送达 B',
          retryable: true,
        },
        meta: this.options.createMeta(correlationId),
      };
    }
    this.handledActions.set(eventId, data);
    return { ok: true, data, meta: this.options.createMeta(correlationId) };
  }

  /** 比较相邻快照，生成并发送给 B 的 ContextChangedEvent。 */
  async ingestContextChange(
    previous: ContextSnapshot | undefined,
    current: ContextSnapshot,
    correlationId = current.snapshotId,
  ): Promise<ContractResult<ContextChangedEvent | null>> {
    const meta = this.options.createMeta(correlationId);
    if (previous && current.capturedAt < previous.capturedAt) {
      return {
        ok: false,
        error: { code: 'STALE_REVISION', message: '较旧的环境快照不能覆盖当前状态', retryable: false },
        meta,
      };
    }
    const fields = changedFields(previous, current);
    if (fields.length === 0) return { ok: true, data: null, meta };
    const event = this.createContextEvent(previous, current, fields, correlationId);
    try {
      await this.sinks.publishContextChanged?.(clone(event));
    } catch (error) {
      this.pendingContexts.set(event.meta.eventId, event);
      return {
        ok: false,
        error: {
          code: 'PERSISTENCE_FAILED',
          message: error instanceof Error ? error.message : '环境变化事件暂未送达 B',
          retryable: true,
        },
        meta,
      };
    }
    return { ok: true, data: event, meta };
  }

  pendingEvents(): PendingEventCounts {
    return { executionActions: this.pendingActions.size, contextChanges: this.pendingContexts.size };
  }

  async retryPendingEvents(): Promise<PendingEventCounts> {
    for (const [eventId, data] of this.pendingActions) {
      try {
        await this.sinks.publishExecutionAction?.(clone(data.event));
        this.pendingActions.delete(eventId);
        this.handledActions.set(eventId, data);
      } catch {
        // 保留在内存队列中，下一次 App 恢复或联机时继续重试。
      }
    }
    for (const [eventId, event] of this.pendingContexts) {
      try {
        await this.sinks.publishContextChanged?.(clone(event));
        this.pendingContexts.delete(eventId);
      } catch {
        // 保留在内存队列中，避免丢失重排信号。
      }
    }
    return this.pendingEvents();
  }

  private createEventMeta(input: {
    eventId: string;
    eventType: string;
    correlationId: string;
    aggregateId: string;
    aggregateRevision: number;
  }) {
    const meta = this.options.createMeta(input.correlationId);
    return {
      eventId: input.eventId,
      eventType: input.eventType,
      contractVersion: meta.contractVersion,
      correlationId: meta.correlationId,
      producedAt: meta.producedAt,
      producer: 'C' as const,
      aggregateId: input.aggregateId,
      aggregateRevision: input.aggregateRevision,
      occurredAt: this.now(),
    };
  }

  private createContextEvent(
    previous: ContextSnapshot | undefined,
    current: ContextSnapshot,
    fields: ContextChangedEvent['changedFields'],
    correlationId: string,
  ): ContextChangedEvent {
    return {
      meta: this.createEventMeta({
        eventId: this.newId('event'),
        eventType: 'context.changed',
        correlationId,
        aggregateId: current.snapshotId,
        aggregateRevision: current.capturedAt,
      }),
      userId: current.userId,
      previousSnapshotId: previous?.snapshotId,
      current: clone(current),
      changedFields: fields,
      significance: classifyContextChange(previous, current, fields),
    };
  }
}

/** Web/测试环境的最小事件总线，真实联调时替换为 B 的消息适配器。 */
export class MemoryContextEventBus {
  readonly executionActions: ExecutionActionEvent[] = [];
  readonly contextChanges: ContextChangedEvent[] = [];

  async publishExecutionAction(event: ExecutionActionEvent): Promise<void> {
    this.executionActions.push(clone(event));
  }

  async publishContextChanged(event: ContextChangedEvent): Promise<void> {
    this.contextChanges.push(clone(event));
  }
}
