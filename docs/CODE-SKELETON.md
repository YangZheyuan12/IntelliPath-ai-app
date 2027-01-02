# IntelliPath 四模块代码骨架

本骨架对应《AI-SCHEDULE-COMPETITION-PROPOSAL》第 7 节和《MODULE-INTERFACE-CONTRACTS》1.1.0 第 13 节。公共契约保持在 `src/domain/contracts/`，成员模块不得直接读取其他模块的 Store、Repository 或 Android 实现。

## 已提供的并行开发入口

| 模块 | 业务入口 | UI / Store | 平台入口 |
| --- | --- | --- | --- |
| A 任务发现 | `services/intake` | `TaskInboxPage`、`useIntakeStore` | `platform/taskSources`、`platform/intakeAi`、Android `intake` |
| B 约束排程 | `services/planning` | `PlanningPage`、`ChangePreviewPage`、`usePlanningStore` | `PlanningEngine` 算法插槽 |
| C 环境执行 | `services/context`、`services/travel` | `useContextStore`、execution / travel 组件 | weather / routes / Android `context` |
| D 个性化学习 | `services/personalization`、`services/insights` | `InsightsPage`、`usePersonalizationStore` | health / Android `health` |

## 数据与联调

- `src/domain/contracts/__fixtures__/` 提供六组确定性固定数据，四个模块可在真实能力接入前独立开发。
- `validation.ts` 是跨模块运行时不变量的统一入口；`timeSlotAdapter.ts` 是计划时间戳写入既有 `TimeSlot` 的唯一转换边界。
- IndexedDB v12 新增 `taskCandidates` 和 `executionRecords`；前者由 A 维护，后者由 D 维护。
- A 生成带用户作用域的稳定 `dedupeKey`，仓储在事务内阻止同一任务重复进入待过目列表。
- `executionRecords.sourceEventId` 是唯一索引，同一系统操作事件重复消费不会产生两条学习记录。
- `/intake`、`/planning`、`/planning/change-preview`、`/insights` 已注册为骨架路由，暂不改变现有底部五 Tab。
- Android 已声明文字/图片分享入口以及通知、前台定位、后台定位权限；骨架插件只返回分享内容、权限状态和健康平台可用性，不在本阶段采集定位或健康原始数据。

## 下一阶段替换点

C 模块第三阶段已增加 Android 系统通知：三类通知渠道、完成/延后/重排动作、pending 恢复、权限降级和执行事件转发。实现边界与验收见 [SYSTEM-NOTIFICATIONS.md](SYSTEM-NOTIFICATIONS.md)。

C 模块第四阶段已增加 Android 桌面行动组件：原生快照、持久化操作队列、B 执行策略与 IndexedDB 原子消费。实现边界、构建命令和真机验收见 [ANDROID-WIDGET.md](ANDROID-WIDGET.md)。

C 模块第五阶段已增加地理围栏规则验证、Android GeofencingClient 注册/删除/查询、后台广播接收器和通知降级。实现边界、权限分阶段申请及真机验收见 [ANDROID-GEOFENCE.md](ANDROID-GEOFENCE.md)。

C 模块第六阶段已增加出行规划与双方协定的纯前端最短闭环：方案比较、预算/时间/天气过滤、用户修改后重新计算、版本化确认，以及向 B 传递 `confirmedTravel`。入口和算法边界见 [TRAVEL-NEGOTIATION.md](TRAVEL-NEGOTIATION.md)。当前不接真实地图/天气，也不直接写入正式 `TimeSlot`。

C 模块第七阶段已增加 `ContextExecutionCoordinator`：统一接收 B 的 `ReminderCommand`，将通知/组件/围栏操作生成的 `ExecutionActionEvent` 同时交给 B 和 D，并把环境快照变化分级为 `ContextChangedEvent`。异常降级、事件幂等和 B 暂不可达重试见 [CONTEXT-INTEGRATION.md](CONTEXT-INTEGRATION.md)。

真实实现应替换 `FixedContextProvider`、`FixedTravelPlanner`、`FixedPersonalContextProvider` 与 `PlanningEngine`，调用方接口保持不变。路由、导航和依赖的公共入口仍由版本管理员统一合并。
