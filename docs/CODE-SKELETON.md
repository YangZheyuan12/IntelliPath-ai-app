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

真实实现应替换 `FixedContextProvider`、`FixedTravelPlanner`、`FixedPersonalContextProvider` 与 `PlanningEngine`，调用方接口保持不变。路由、导航和依赖的公共入口仍由版本管理员统一合并。
