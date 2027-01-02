# Member B — 第三阶段：计划确认与保存

## 目标与边界

基于第一阶段硬约束排程、第二阶段优先级/候选时间/整计划评分，在现有最短闭环中实现“草稿 → 用户选择或调整 → 复核 → 原子确认 → 重启可读取”。本阶段不实现动态重排、不接入新的 A/C/D 服务、不修改 v1.1.0 公共契约。

## 数据流

1. `PlanningService.propose(request)` 生成方案，通过注入的 `PlanningRepository` 持久化原始请求和草稿。存储前去除候选的证据摘要及运行时原始证据字段。引擎仍为纯计算；生产 bootstrap 注入 IndexedDB 仓储。
2. 页面可选择已生成的备选方案，或者在画布上移动时间；后者必须保持任务集合、任务 ID、slot ID、原始时长不变。调用 `reviewDraft` 复用已有硬约束与评分逻辑，失败时保持原草稿。
3. `PlanCommitService.commit(proposal, command)` 读取客户端本地的已存草稿（不是信任 UI 发来的评分或约束）。通过 `CommitPlanCommand` 验证 userId、planId、proposalId、expectedPlanRevision、contractVersion、alternativeId 和幂等键。如果显式指定 alternativeId，使用仓储中原始备选；如果没有，使用提交草稿的时间选择并复核。仅命令调用可用 `commitStored(command)`，无 alternativeId 时使用原始推荐草稿。
4. 仓储在同一 Dexie 读写事务中检查幂等记录、当前时间轴、重新验证原始输入及现时约束，再保存：
   - `PlanningRecord` 状态 confirmed、完整确认回执、原始请求与草稿；
   - 新增的 `TimeSlot[]`（不覆盖其他条目）；
   - 回执里的 `PlanCommittedEvent` 与稳定的 `ReminderPayload[]`。
5. 事务成功后，既有最短闭环向提醒执行端发送回执的 payload。提醒执行失败属于降级，不回滚已确认的计划。重复使用原确认命令及选择会返回同一回执、事件 ID、槽位 ID、提醒 ID。
6. 计划页面将 confirmed 方案设为当前状态，并刷新时间轴。启动时查询当天已确认计划，展示最近一份；时间轴仍显示所有已保存的时间段。

## 规则与异常

- 不确认含阻断性约束或缺少任务的草稿；不允许时间窗、休息、资源、出行、依赖、恢复间隔、时间轴冲突以及时长变化。
- 确认时检查真实当前时间和上下文有效期。已过去的任务、过期上下文需重新生成。复核不额外叠加生成阶段的 5 分钟准备时间。
- 同一用户/同一幂等键/同一选择可安全重放；相同键不同内容、已确认计划的新确认命令或同一候选的第二份初次计划被拒绝。
- 并发确认冲突由 IndexedDB 事务内读取最新时间轴阻止，任何一项写入失败时整体回滚。
- UI 手动调整只存在本次页面内存，确认结果才是正式保存的版本；演示 fixture 不可作为真实方案写入数据库。
- 初次确认仍使用生成方案的 revision（1），不是新版本。后续重排才更新 revision。

## 存储与接口

`planningRecords` 为新增 B 内部表，数据库从 v12 升级至 v13。迁移仅增加表和索引，不清除 A、D 或时间轴旧表。团队合并前需协调数据库版本，已打开 v13 的旧数据库不应直接用 v12 程序覆盖或降级。

内部类型见 `src/domain/planningPersistence.ts`，实现见 `src/repositories/IndexedDbPlanningRepository.ts`。服务提供 `getPlan(query: PlanQuery)`、`listConfirmedPlans(userId, date)`、`commitStored(command: CommitPlanCommand)`，为后续公共 PlanningPort 适配及重排提供基础；本阶段保留既有 DTO 和最短闭环，尚未实现完整跨模块 ContractResult 端口。

## 验证

```sh
npx vitest run src/services/planning src/services/demo/__tests__/ShortestLoopService.test.ts src/repositories/__tests__/dbMigration.test.ts
npm run verify
```

重点测试：持久化原始草稿、正确选择备选、手动修改复核和重评分、幂等重放、跨实例读取、候选/版本/用户校验、并发冲突、事务回滚、v12→v13迁移及提醒失败降级。

## 后续工作

- 第四阶段：从已保存的正式计划及其 revision 处理变化事件，保留已完成/进行中/固定任务，按影响范围重新排程；用户确认新方案后原子更新原计划及时间轴，而非新建重复的初次计划。
- 未实现草稿编辑恢复、完整历史计划选择界面、C 端可靠投递/后台重试、云同步与已有备份导出对 planningRecords 的支持。当前架构可复用稳定提醒回执，但不存在跨 IndexedDB 与 Android 的分布式原子事务。
- A 候选变化及 C/D 新环境/个人快照实时感知在后续联调实现；本阶段确认依赖已存快照及其有效期和事务内时间轴。
