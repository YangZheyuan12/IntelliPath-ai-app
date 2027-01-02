# B 模块第四阶段：动态变化重排（v1.1.0）

## 开发基线与范围

增量以第三阶段（正式计划确认与保存）为基线，提交目标 **feat/constraint-planning**。本阶段只修改 B 的业务核、仓储和现有计划/变化预演界面，不修改四模块公共 TypeScript DTO、不连接真实 A/C/D 服务、不增加数据库索引或 Dexie 版本。现有 v13 planningRecords 增加非索引可选字段 replanDraft / replanHistory，旧正式记录无需回填。

## 业务过程

1. 读取当前用户的正式计划（不是原始未确认草稿），核对 planId、expectedPlanRevision、事件用户和版本。
2. 使用已保存的任务、当前时间轴、最新 C/D 快照，以及 A 更新后的候选任务。识别已完成、已开始、已过去的任务及其他计划/固定占用；不可覆盖执行事实。未完成但已过期的前置任务不当成完成；仍在执行且超过预计结束须先记录结束。
3. 将历史/锁定任务转换为固定占用（在有实际起止记录时使用实际区间）；对剩余任务复用既有 normalizeProblem / checkPlacements 和评分器。保留已确认出行及必须休息、截止时间、资源、依赖等硬约束。如果地点或天气变化导致既有未来出行需要复核，须明确提供新的确认路线。
4. 稳定性求解：对可移动任务的原始开始时间增加候选锚点，在已有任务覆盖/关键任务保证的同级情况下，优先最小化变化的既有任务数，再比较起止移动量与综合评分。候选排序也尽量避开其他尚未安排任务的旧时间。保留原方案作为可行候选。搜索仍受原 Beam Search 宽度与任务上限约束，不保证全局最优；所有剩余任务必须能完整排程，否则不给可提交备选，不擅自删除低优先级任务。
5. 生成最多三个 ReplanProposal.alternatives、affectedTaskIds、tradeOffs；确认前只保存预演，不写正式时间轴。affectedTaskIds 是备选方案发生变化的任务并集，加上已知变化/阻断任务，不表示全部都会移动。评分是剩余任务的综合质量，无待安排任务时不打分（0 表示没有剩余任务）。
6. 用户选择后，CommitReplanCommand 只接受已保存的备选 ID。在 IndexedDB 同一写事务内检查用户、版本、最新预演、幂等键以及时间轴指纹，并重新检查有效期、当前时间和硬约束。预演之后完成、移动、添加、删除时间段都会要求重新预演。成功时保持 planId 不变，revision + 1，复用已有 taskId / slotId；新增任务新 slotId，取消任务软删除，锁定任务保留计划时间、完成状态和执行实际记录；未完成锁定任务只更新版本标记。正式回执写入 replanHistory，初次确认回执仍可按原命令重放。
7. PlanChangedEvent 含 previousRevision、currentRevision、changedTaskIds、cancelledReminderIds；内部回执提供新增提醒 payload。现有 UI 在提交后通过已装配 ReminderExecutorPort 取消旧提醒、注册新版本未来提醒；C 失败只提示降级，不回滚正式计划。没有自动后台可靠投递/跨事务回滚。

## 接口对照（不改变公共契约）

| 调用者 | 输入 | 成员 B 处理 |
|---|---|---|
| A | ReplanRequest.trigger.task_updated (TaskCandidateUpdatedEvent) | 验证候选上一 revision，更新已确认候选、移除原始 evidence、重新校验时长/时间窗/依赖 |
| C | ReplanRequest.trigger.context_changed | 验证用户、事件时间、快照时间；新上下文作为硬约束输入 |
| C | ReplanRequest.trigger.execution_action | 匹配当前 planId/revision/taskId/slotId；complete 需要先保存完成状态；snooze_15m 可延后尚未执行的任务；dismiss 不触发重排 |
| 用户 | ReplanRequest.trigger.user_request | 评估剩余任务，或内部 delay 指定任务的新的最早可开始时间 |
| D | ReplanInputs.personalContext | 内部注入用户匹配、未过期且不回退 revision 的快照，以休息窗口、健康摘要、偏好评分重新求解 |
| A 新增/取消 | ReplanInputs.addedTasks / cancelledTaskIds | 内部适配入口，要求新增候选已确认、标识唯一；取消不能移除历史、锁定或正在执行的任务 |
| C 出行 | ReplanInputs.confirmedTravel | 内部适配入口，环境/地点变化涉及旧路线时提供新 ID 或新 revision 的确认路线 |

公共 PlanningPort 已由 PlanningPortAdapter 实现五个方法：generatePlan、replan、commitPlan、commitReplan、getPlan；返回 ContractResult，供联调使用。正式装配导出 src/store/bootstrap.ts 的 planningPort 与 replanService。公共 ReplanRequest v1.1.0 还没有独立 D 快照变化、A 新增/取消字段，因此这些入口暂由内部 ReplanInputs 提供，后续由团队适配器对接，而非修改契约。已有候选接收 PlanningIntakePort 的独立实现/消息消费联调不在本阶段。

## 测试步骤

```sh
npx vitest run src/services/planning src/services/demo/__tests__/ShortestLoopService.test.ts src/repositories/__tests__/dbMigration.test.ts
npm run verify
```

手动验证：从任务页确认真实候选、生成并保存计划；进入「计划 → 重新安排/变化预演」，选择延后任务或重新评估，查看真实备选与差异；预演前后时间轴不改变，确认后计划版本递增；刷新页面应读取最新确认版本。已有演示草案不能直接重排为正式计划。

## 边界和下一步联调

- 当前单日时间轴和上海/UTC 时间转换沿用上一阶段，暂不自动跨日延期。无法完整排程时由用户/A/C/D 提供新约束再求解。
- 使用有限搜索及稳定性代价，不承诺数学全局最优。计划历史/回执保存在本地 v13 表，没有同步/备份导出或历史选择 UI。
- 当前 UI 手动预演沿用原最短闭环的演示 C/D 适配器，未读取真实位置/天气/手表数据；不订阅真实事件总线。A 的新增/取消、D 更新和 C 最新路线由协作适配器注入。
- 现有时间轴其他写入者的非事务 read/modify/write（例如跨模块执行动作）需在联调时进一步统一乐观并发版本守卫；B 的确认事务自身不会用已观察到的旧时间轴提交。
- 取消/注册提醒的命令使用稳定 ID 及幂等键；没有自动重试任务、历史提醒的可靠重放/外部系统版本持久保证。恢复/补投应先检查当前正式 revision，不能重放已经被后续版本覆盖的提醒计划。
