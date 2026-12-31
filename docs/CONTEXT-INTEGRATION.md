# 第七阶段：C 模块联调与异常处理

第七阶段把三个跨模块方向串起来，仍然不让 C 直接修改 B 的时间轴：

```text
B -> C  ReminderCommand -> ContextExecutionCoordinator -> 通知 / 组件 / 地理围栏
C -> B  ExecutionActionEvent / ContextChangedEvent
C -> D  RecordExecutionCommand(ExecutionRecord)
```

## 已实现的联调边界

`src/services/context/ContextExecutionCoordinator.ts` 是 C 的联调门面：

- `executeReminder(command)` 接收 B 的提醒命令，调用提醒执行端口；如果围栏平台不可用，保留通知注册并把结果标记为 `degraded`。
- `dispatchExecutionAction(input)` 统一处理通知、桌面组件、地理围栏和 App 内操作。事件先写入 D 的 `ExecutionLearningPort`，再发布给 B；同一个 `eventId` 重放不会重复学习。
- `ingestContextChange(previous, current)` 比较相邻环境快照，生成 `ContextChangedEvent`。严重天气变化或网络断开会标记为 `replan_required`，位置/资源变化一般标记为 `replan_recommended`。
- B 暂不可达时，事件保留在内存待发送队列，调用 `retryPendingEvents()` 重试；真实产品可将该队列替换成 IndexedDB outbox。

`MemoryContextEventBus` 是 Web/测试用事件总线。接入真实 B 时，只需替换 `publishExecutionAction` 和 `publishContextChanged` 两个 sink，不改业务服务。

已有的 `WidgetSyncService` 仍保留原生队列到 IndexedDB 的原子消费路径；它已经在事务内写入 `ExecutionRecord`，接入真实事件总线时不能再对同一事件重复写 D。通知/围栏/App 入口使用本协调器，桌面组件入口继续使用原子队列即可。

启动 Web 后进入“智能排程 → 运行 C 联调演示”，或直接打开 `#/planning/integration`，可以模拟提醒注册、完成操作、天气恶化和待发送事件重试。

## 异常策略

| 场景 | C 的行为 |
| --- | --- |
| 通知命令版本过旧 | 返回 `STALE_REVISION`，不覆盖新提醒 |
| 围栏权限拒绝 / 平台不可用 | 通知继续保留，注册结果为 `degraded` |
| B 暂时不可达 | D 先落执行记录，事件进入待发送队列并可重试 |
| 同一事件重复到达 | 通过 `eventId` 和 D 的 `sourceEventId` 幂等处理 |
| 旧环境快照晚到 | 返回 `STALE_REVISION`，不触发重排 |
| 天气恶化 / 网络断开 | 发送 `replan_required` 给 B，由 B 决定是否重排 |

## 本地验证

```powershell
npx vitest run src/services/context/__tests__/ContextExecutionCoordinator.test.ts
npm run check:layers
npm run typecheck
npm run build
```

测试覆盖 B 暂不可达重试、D 幂等记录、环境变化分级、旧快照拒绝和围栏降级。

## 真实联调前置条件

1. B 使用当前 `ReminderCommand`、`ExecutionActionEvent`、`ContextChangedEvent` 字段，不通过 Store 互读。
2. D 实现 `ExecutionLearningPort.recordExecution`，并保证 `sourceEventId` 唯一。
3. Android 侧把通知/组件/围栏点击转换为稳定 `eventId`，不要每次重试都随机生成新事件。
4. 真机验收再覆盖通知权限拒绝、后台定位拒绝、无网络、进程重启和重复围栏事件；这些不应改变 C 的业务契约。
