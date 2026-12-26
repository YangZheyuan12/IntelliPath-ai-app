# IntelliPath AI 四模块接口契约

> 文档版本：1.0.0-draft
> 适用模块：A 任务发现、B 约束排程、C 环境执行、D 个性化学习
> 本文规范模块之间交换的数据和调用方向，不规定各模块内部实现。

## 1. 模块定义与数据所有权

| 模块 | 模块名称 | 数据所有权 | 不得直接处理 |
| --- | --- | --- | --- |
| A | 任务发现与确认 | 原始信息来源、提取依据、待确认任务、用户确认结果 | 排程、定位轨迹、健康原始数据 |
| B | 约束排程与变化重排 | 计划方案、时间段、约束检查结果、重排结果 | 应用原始信息、位置和手表原始数据 |
| C | 环境感知、出行与系统执行 | 环境快照、路线候选、提醒注册状态、设备权限、用户系统操作事件 | 任务语义提取、习惯学习、最终排程决策 |
| D | 个性化、健康与成长 | 用户节奏偏好、健康摘要、执行记录、习惯建议 | 路线计算、通知注册、时间轴写入 |

同一数据只能有一个权威来源：A 管“任务是什么”，B 管“安排在何时”，C 管“环境与设备发生了什么”，D 管“这个人通常怎样”。其他模块只保存引用或短期快照。

## 2. 接口基本规则

### 2.1 交互类型

模块间只允许三种交互：

1. **Query（查询）**：请求当前快照，不改变状态，例如 B 向 D 获取 `PersonalContext`。
2. **Command（命令）**：明确要求执行副作用，例如 B 要求 C 注册提醒。
3. **Event（事件）**：已经发生的事实，例如 C 发布“用户在通知中点击完成”。

禁止一个模块直接读取或修改另一个模块的 Store、Repository 或 Android 实现类。

### 2.2 通用格式

```ts
export type EntityId = string;
export type UnixMs = number;
export type LocalDate = string;       // YYYY-MM-DD
export type MinuteOfDay = number;     // 0—1439
export type IanaTimeZone = string;    // 例如 Asia/Shanghai
export type Confidence = number;      // 0—1

export interface ContractMeta {
  contractVersion: '1.0.0';
  requestId: string;
  correlationId: string;
  producedAt: UnixMs;
  producer: 'A' | 'B' | 'C' | 'D';
}

export interface ContractError {
  code: ContractErrorCode;
  message: string;
  retryable: boolean;
  field?: string;
  details?: Record<string, unknown>;
}

export type ContractResult<T> =
  | { ok: true; data: T; meta: ContractMeta }
  | { ok: false; error: ContractError; meta: ContractMeta };
```

### 2.3 时间、空值与版本

- 跨模块时间点统一使用 Unix 毫秒时间戳，显示时结合 `timeZone` 转成本地时间。
- 一天内的时间段可以额外使用 `MinuteOfDay`，但必须同时携带 `date` 和 `timeZone`。
- 字段未知时使用 `undefined`；用户明确选择“无”时使用 `null`，两者不能混用。
- 数组没有内容时传空数组，不传 `null`。
- 每个命令和事件必须有唯一 `requestId` 或 `eventId`，消费者按该 ID 幂等处理。
- 新增可选字段属于兼容修改；删除字段、改变含义或修改枚举值必须升级主版本。

## 3. 公共基础类型

```ts
export interface SourceEvidence {
  sourceType:
    | 'manual'
    | 'share_text'
    | 'share_image'
    | 'calendar'
    | 'email'
    | 'sms'
    | 'chat'
    | 'order'
    | 'express'
    | 'campus_service';
  sourceApp?: string;
  sourceRecordId?: string;
  excerpt: string;
  capturedAt: UnixMs;
  confidence: Confidence;
}

export interface LocationRef {
  label: string;
  address?: string;
  latitude?: number;
  longitude?: number;
  placeId?: string;
  resolution: 'raw_text' | 'resolved' | 'user_confirmed';
}

export interface TimeWindow {
  earliestStart?: UnixMs;
  latestEnd?: UnixMs;
  preferredStart?: UnixMs;
}

export interface TaskDependency {
  targetId: EntityId;
  relation: 'finish_before_start' | 'start_together' | 'prefer_adjacent';
  minimumGapMin?: number;
}

export interface ResourceRequirement {
  type: 'computer' | 'network' | 'document' | 'person' | 'vehicle' | 'custom';
  label: string;
  required: boolean;
}

export interface ExecutionCondition {
  environment?: 'indoor' | 'outdoor' | 'either';
  weather?: Array<'clear' | 'cloudy' | 'rain' | 'snow' | 'any'>;
  device?: Array<'computer' | 'phone' | 'tablet' | 'none'>;
  needsNetwork?: boolean;
}
```

## 4. A 模块接口：任务发现与确认

### 4.1 A 输出给 B：`ConfirmedTaskCandidate`

未经用户确认的任务只能保留在 A 内部，B 只接受 `reviewStatus === 'confirmed'` 的对象。

```ts
export interface TaskCandidate {
  id: EntityId;
  revision: number;
  title: string;
  description?: string;
  expectedDurationMin?: number;
  timeWindow: TimeWindow;
  location?: LocationRef;
  dependencies: TaskDependency[];
  resources: ResourceRequirement[];
  conditions: ExecutionCondition;
  importance: 1 | 2 | 3 | 4 | 5;
  urgency: 1 | 2 | 3 | 4 | 5;
  energyDemand: 'low' | 'medium' | 'high';
  geofenceReminderRequested: boolean;
  evidence: SourceEvidence[];
  extractionConfidence: Confidence;
  reviewStatus: 'pending' | 'confirmed' | 'ignored';
  confirmedAt?: UnixMs;
}

export type ConfirmedTaskCandidate = TaskCandidate & {
  reviewStatus: 'confirmed';
  confirmedAt: UnixMs;
};
```

### 4.2 A → B：提交已确认任务

```ts
export interface SubmitConfirmedTasksCommand {
  meta: ContractMeta;
  tasks: ConfirmedTaskCandidate[];
}

export interface TaskIntakeReceipt {
  accepted: Array<{ candidateId: EntityId; planningTaskId: EntityId }>;
  rejected: Array<{
    candidateId: EntityId;
    reason: 'duplicate' | 'missing_required_field' | 'invalid_time_window';
    missingFields?: string[];
  }>;
}

export interface PlanningIntakePort {
  submitConfirmedTasks(
    command: SubmitConfirmedTasksCommand,
  ): Promise<ContractResult<TaskIntakeReceipt>>;
}
```

### 4.3 B → A：请求用户补充任务信息

B 发现缺少必要字段时，不自行猜测并回写 A，而是返回澄清请求。

```ts
export interface TaskClarificationRequest {
  id: EntityId;
  candidateId: EntityId;
  candidateRevision: number;
  questions: Array<{
    field: string;
    prompt: string;
    required: boolean;
    suggestedValues?: string[];
  }>;
  reason: 'cannot_schedule' | 'ambiguous_dependency' | 'missing_resource';
}

export interface TaskCandidateUpdatedEvent {
  eventId: string;
  candidate: ConfirmedTaskCandidate;
  previousRevision: number;
  occurredAt: UnixMs;
}
```

## 5. D 模块接口：个人状态与学习

### 5.1 D 输出给 B：`PersonalContext`

D 只提供摘要和建议权重，不提供原始心率、连续位置或完整睡眠记录。

```ts
export interface HealthStateSummary {
  level: 'low' | 'normal' | 'good';
  sleepQuality?: 'poor' | 'fair' | 'good';
  fatigueRisk: 'low' | 'medium' | 'high';
  confidence: Confidence;
  sampledAt: UnixMs;
  expiresAt: UnixMs;
  explanation: string[];
}

export interface PersonalContext {
  userId: EntityId;
  revision: number;
  strategy: 'balanced' | 'work_focused' | 'life_focused' | 'custom';
  workWeight: number;
  restWeight: number;
  exerciseWeight: number;
  socialWeight: number;
  preferredFocusWindows: Array<{ startMin: MinuteOfDay; endMin: MinuteOfDay }>;
  protectedRestWindows: Array<{ startMin: MinuteOfDay; endMin: MinuteOfDay }>;
  currentHealth?: HealthStateSummary;
  validUntil: UnixMs;
}

export interface PersonalContextQuery {
  meta: ContractMeta;
  userId: EntityId;
  date: LocalDate;
  timeZone: IanaTimeZone;
}

export interface PersonalContextProvider {
  getPersonalContext(
    query: PersonalContextQuery,
  ): Promise<ContractResult<PersonalContext>>;
}
```

### 5.2 D 输出给 C：提醒偏好

```ts
export interface ReminderPreferenceSnapshot {
  revision: number;
  quietWindows: Array<{ startMin: MinuteOfDay; endMin: MinuteOfDay }>;
  allowSound: boolean;
  allowVibration: boolean;
  allowGeofenceReminder: boolean;
  maximumDailyInterruptions: number;
  validUntil: UnixMs;
}
```

该接口只决定提醒表现，不决定任务时间。C 可以因为系统权限不足降低提醒强度，但不能提高到超过用户偏好的强度。

## 6. C 模块接口：环境、出行与系统执行

### 6.1 C 输出给 B：`ContextSnapshot`

```ts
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

export interface ContextProvider {
  getContext(query: ContextQuery): Promise<ContractResult<ContextSnapshot>>;
}
```

`ContextSnapshot` 是有过期时间的短期数据。B 使用前必须检查 `expiresAt`，不得把单次位置快照当作长期用户习惯。

### 6.2 B → C：请求出行候选方案

```ts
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

export interface TravelPlannerPort {
  proposeTravel(
    request: TravelPlanRequest,
  ): Promise<ContractResult<TravelProposalSet>>;

  confirmTravel(
    proposalId: EntityId,
    expectedRevision: number,
  ): Promise<ContractResult<TravelProposal>>;
}
```

C 只生成和确认出行候选；B 收到 `status === 'confirmed'` 的方案后，才可以将出发时间纳入正式计划。

### 6.3 B → C：注册、更新或取消提醒

```ts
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

export interface ReminderExecutorPort {
  execute(
    command: ReminderCommand,
  ): Promise<ContractResult<ReminderRegistration>>;
}
```

当权限不足时，C 返回 `degraded` 和原因，例如由系统通知退化为应用内提醒；不能用“成功”掩盖权限失败。

### 6.4 C 发布给 B、D：系统操作事件

```ts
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
```

B 消费 `ExecutionActionEvent` 更新任务和计划；D 消费同一事件进行行为统计。两者必须按 `eventId` 幂等，不能要求 C 分别生成两个不同事件。

## 7. B 模块接口：排程与重排

### 7.1 B 的排程输入

```ts
export interface PlanningRequest {
  meta: ContractMeta;
  date: LocalDate;
  timeZone: IanaTimeZone;
  tasks: ConfirmedTaskCandidate[];
  existingSlots: Array<{
    id: EntityId;
    startAt: UnixMs;
    endAt: UnixMs;
    movable: boolean;
  }>;
  personalContext: PersonalContext;
  contextSnapshot: ContextSnapshot;
  confirmedTravel: TravelProposal[];
}

export interface PlannedTaskSlot {
  slotId: EntityId;
  taskId: EntityId;
  startAt: UnixMs;
  endAt: UnixMs;
  location?: LocationRef;
  travelProposalId?: EntityId;
  score: number;
  reasons: string[];
  warnings: string[];
}

export interface ConstraintViolation {
  code:
    | 'time_conflict'
    | 'deadline_risk'
    | 'dependency_violation'
    | 'resource_unavailable'
    | 'condition_unsatisfied'
    | 'travel_time_insufficient'
    | 'rest_boundary_violation';
  taskIds: EntityId[];
  message: string;
  blocking: boolean;
}

export interface PlanProposal {
  proposalId: EntityId;
  revision: number;
  date: LocalDate;
  slots: PlannedTaskSlot[];
  violations: ConstraintViolation[];
  score: number;
  summaryReasons: string[];
  status: 'draft' | 'confirmed' | 'rejected' | 'superseded';
  generatedAt: UnixMs;
}
```

### 7.2 C、A 或用户变化触发 B 重排

```ts
export interface ReplanRequest {
  meta: ContractMeta;
  currentPlanId: EntityId;
  expectedPlanRevision: number;
  trigger:
    | { type: 'context_changed'; event: ContextChangedEvent }
    | { type: 'execution_action'; event: ExecutionActionEvent }
    | { type: 'task_updated'; event: TaskCandidateUpdatedEvent }
    | { type: 'user_request'; reason: string };
  keepCompletedSlots: true;
}

export interface ReplanProposal {
  proposalId: EntityId;
  basePlanId: EntityId;
  basePlanRevision: number;
  affectedTaskIds: EntityId[];
  alternatives: Array<{
    id: EntityId;
    slots: PlannedTaskSlot[];
    tradeOffs: string[];
    score: number;
  }>;
  recommendedAlternativeId?: EntityId;
  generatedAt: UnixMs;
}
```

### 7.3 B 发布给 C、D：计划提交事件

```ts
export interface PlanCommittedEvent {
  eventId: string;
  plan: PlanProposal & { status: 'confirmed' };
  reminderPayloads: ReminderPayload[];
  occurredAt: UnixMs;
}

export interface PlanChangedEvent {
  eventId: string;
  planId: EntityId;
  previousRevision: number;
  currentRevision: number;
  changedTaskIds: EntityId[];
  cancelledReminderIds: EntityId[];
  reminderPayloads: ReminderPayload[];
  occurredAt: UnixMs;
}
```

C 根据事件更新通知、组件和地理围栏；D 保存计划基线，以便比较计划时间与实际执行结果。

## 8. D 模块的执行记录与学习输出

### 8.1 C、B 输入给 D：执行记录

```ts
export interface ExecutionRecord {
  id: EntityId;
  sourceEventId: string;
  taskId: EntityId;
  planId: EntityId;
  planRevision: number;
  plannedStartAt?: UnixMs;
  plannedEndAt?: UnixMs;
  actualActionAt: UnixMs;
  actualStartAt?: UnixMs;
  actualEndAt?: UnixMs;
  action: 'complete' | 'snooze_15m' | 'replan' | 'dismiss';
  source: ExecutionActionEvent['source'];
  contextSnapshotId?: EntityId;
}

export interface ExecutionLearningPort {
  recordExecution(record: ExecutionRecord): Promise<ContractResult<{ stored: true }>>;
}
```

`ExecutionRecord` 由 D 持久化。C 提供操作事实，B 提供该操作对应的计划版本和计划时间；C 不直接计算“效率提高了多少”。

### 8.2 D 输出给用户，并间接影响下一轮 B 排程

```ts
export interface RhythmInsight {
  id: EntityId;
  insightType: 'duration_estimate' | 'focus_window' | 'snooze_pattern' | 'recovery_need';
  taskCategory?: string;
  conclusion: string;
  evidenceCount: number;
  confidence: Confidence;
  status: 'proposed' | 'accepted' | 'rejected' | 'expired';
  createdAt: UnixMs;
}

export interface PersonalContextChangedEvent {
  eventId: string;
  userId: EntityId;
  previousRevision: number;
  currentRevision: number;
  changedFields: string[];
  occurredAt: UnixMs;
}
```

D 的洞察只有在用户接受后才能进入下一版 `PersonalContext`。B 不直接读取未确认的 `RhythmInsight`。

## 9. 六组模块关系总表

| 模块关系 | 是否直接调用 | 接口或事件 | 方向 |
| --- | --- | --- | --- |
| A ↔ B | 是 | `SubmitConfirmedTasksCommand`、`TaskClarificationRequest`、`TaskCandidateUpdatedEvent` | 双向 |
| A ↔ C | MVP 不直接调用 | A 的地点文字随 `TaskCandidate` 交给 B，再由 B 请求 C 解析路线和环境 | 经 B 间接关联 |
| A ↔ D | MVP 不直接调用 | D 不读取 A 的聊天或邮件来源；未来若需要过滤偏好，另开新版本契约 | 无直接接口 |
| B ↔ C | 是 | `ContextQuery`、`TravelPlanRequest`、`ReminderCommand`、`ExecutionActionEvent`、`ContextChangedEvent` | 双向 |
| B ↔ D | 是 | `PersonalContextQuery`、`PersonalContext`、`PlanCommittedEvent`、`PlanChangedEvent` | 双向 |
| C ↔ D | 是，但只通过摘要和事件 | `ReminderPreferenceSnapshot`、`ExecutionActionEvent`，结合 B 的计划信息形成 `ExecutionRecord` | 双向 |

禁止为了“方便”新增 A 直接读取 C 定位、C 直接修改 B 时间轴、D 直接调用 C 通知等旁路。如果确需新增，先修改本文档和公共契约。

## 10. 关键流程

### 10.1 任务发现到执行

```mermaid
sequenceDiagram
    participant A as A 任务发现
    participant D as D 个性化
    participant C as C 环境执行
    participant B as B 排程

    A->>B: ConfirmedTaskCandidate
    B->>D: PersonalContextQuery
    D-->>B: PersonalContext
    B->>C: ContextQuery
    C-->>B: ContextSnapshot
    B->>C: TravelPlanRequest
    C-->>B: TravelProposalSet
    C->>B: confirmed TravelProposal
    B-->>A: TaskIntakeReceipt / Clarification
    B->>C: PlanCommittedEvent + ReminderPayload
    C-->>B: ReminderRegistration
    C-->>B: ExecutionActionEvent
    C-->>D: ExecutionActionEvent
    B-->>D: PlanChangedEvent / 计划基线
```

### 10.2 天气或位置变化后的重排

```mermaid
sequenceDiagram
    participant C as C 环境执行
    participant B as B 排程
    participant D as D 个性化

    C->>B: ContextChangedEvent
    B->>D: PersonalContextQuery
    D-->>B: 最新 PersonalContext
    B-->>B: 生成 ReplanProposal
    B-->>C: 用户确认后的 PlanChangedEvent
    C-->>C: 取消旧提醒和围栏，注册新提醒
```

## 11. 错误码

```ts
export type ContractErrorCode =
  | 'CONTRACT_VERSION_UNSUPPORTED'
  | 'VALIDATION_FAILED'
  | 'DUPLICATE_REQUEST'
  | 'STALE_REVISION'
  | 'TASK_NOT_CONFIRMED'
  | 'TASK_INFORMATION_INCOMPLETE'
  | 'PLAN_NOT_FOUND'
  | 'PLAN_CONFLICT'
  | 'LOCATION_UNRESOLVED'
  | 'CONTEXT_EXPIRED'
  | 'WEATHER_UNAVAILABLE'
  | 'ROUTE_UNAVAILABLE'
  | 'PERMISSION_DENIED'
  | 'REMINDER_SCHEDULE_FAILED'
  | 'GEOFENCE_LIMIT_REACHED'
  | 'HEALTH_DATA_STALE'
  | 'PERSONAL_CONTEXT_UNAVAILABLE'
  | 'PERSISTENCE_FAILED'
  | 'UNKNOWN_ERROR';
```

处理原则：

- `VALIDATION_FAILED`、`TASK_NOT_CONFIRMED` 不重试，返回上游让用户修改。
- `WEATHER_UNAVAILABLE`、`ROUTE_UNAVAILABLE` 可以退化为缓存或模拟结果，但必须附带 warning。
- `PERMISSION_DENIED` 不循环弹权限框，转为降级功能并说明开启入口。
- `STALE_REVISION` 必须重新读取最新对象，禁止覆盖新版本。
- `DUPLICATE_REQUEST` 视为幂等成功，不重复创建任务、通知或执行记录。

## 12. 存储与隐私边界

| 数据 | 权威保存模块 | 其他模块允许保存的内容 |
| --- | --- | --- |
| 原始聊天、邮件、截图依据 | A | 仅 `evidence` 摘要和来源引用 |
| 已确认任务 | A，B 保存排程引用 | `candidateId + revision` |
| 正式计划和时间段 | B | C 保存提醒所需最小字段，D 保存统计基线 |
| 当前定位和天气 | C | B 保存带过期时间的快照引用 |
| 连续定位轨迹 | 默认不保存 | 任何模块均不得保存 |
| 手表健康原始数据 | D 或系统健康平台 | B、C 只接收 `HealthStateSummary` |
| 提醒注册状态 | C | B 保存 `reminderId` |
| 执行统计和习惯洞察 | D | B 只接收用户确认后的 `PersonalContext` |

## 13. 代码落点建议

```text
src/domain/contracts/
  common.ts
  intake.ts
  planning.ts
  context.ts
  personalization.ts
  events.ts
  index.ts

src/domain/contracts/__fixtures__/
  confirmedTaskCandidate.ts
  personalContext.ts
  contextSnapshot.ts
  planProposal.ts
  reminderPayload.ts
  executionActionEvent.ts
```

公共契约由 B 负责修改；A、C、D 以 PR 或 Issue 提交字段需求。每个模块使用自己的适配器实现这些端口，不互相 import Store 或 Repository。

## 14. 联调验收清单

- [ ] B 拒绝所有未经确认的 `TaskCandidate`。
- [ ] A 修改任务后递增 `revision`，B 能识别旧版本。
- [ ] B 使用前检查 `ContextSnapshot.expiresAt`。
- [ ] C 只把已确认的 `TravelProposal` 交给 B 写入正式计划。
- [ ] 相同 `ReminderCommand` 重放不会创建两条通知。
- [ ] 相同 `ExecutionActionEvent` 被 B、D 重复消费不会产生重复状态或记录。
- [ ] C 权限不足时返回 `degraded`，应用仍可继续使用。
- [ ] D 不向 B、C 暴露原始健康数据。
- [ ] 天气变化触发重排后，C 取消旧提醒和旧围栏。
- [ ] 用户拒绝习惯建议时，D 不修改 `PersonalContext`。
- [ ] 四个模块均不直接读写其他模块的 Store 和 Repository。

## 15. 变更流程

1. 提出者先说明使用场景、生产者、消费者和是否破坏兼容。
2. 公共契约负责人 B 修改本文档和 `src/domain/contracts/`。
3. 每个消费者用固定 fixture 更新契约测试。
4. 所有受影响模块通过测试后才能合并到 `develop`。
5. 破坏性修改升级契约主版本，并保留一个迭代的旧版适配层。
