# 第三部分：最短闭环

入口：时间轴页右上角「智能排程」，或路由 `/demo/shortest-loop`。

## 已实现链路

1. A 使用确定性文本提取器，把用户主动粘贴的一段聊天内容转成带 `userId + dedupeKey` 的 `pending TaskCandidate` 并写入 `taskCandidates`。
2. 用户确认后，候选任务递增 `revision` 并变成 `ConfirmedTaskCandidate`。
3. D 的演示适配器输出 `PersonalContext`，C 的演示适配器输出带过期时间的 `ContextSnapshot`。
4. B 检查确认状态、用户隔离和上下文有效期，按紧急度、重要度、已有时间段、休息时间、资源及网络条件生成无重叠 `PlanProposal` 与备选方案。
5. 用户用带 `idempotencyKey + expectedPlanRevision` 的命令确认方案后，`timeSlotAdapter` 把 Unix 毫秒转换成现有 `TimeSlot` 的“日期 + 当日分钟”，并写入 `planId + taskId + sourcePlanRevision` 追溯键。
6. B 分开发出 `PlanCommittedEvent` 和 `ReminderCommand`；C 的提醒执行器在 Web/测试使用内存适配器，在原生壳中切换到系统通知适配器，并拒绝旧计划版本覆盖新提醒。
7. 演示页模拟用户从通知点击“完成”；时间轴记录实际时间，标准 `ExecutionRecord` 交给 D，按唯一 `sourceEventId` 幂等保存到 `executionRecords`。

## 当前降级边界

- 文本提取使用本地确定性规则，尚未调用真实 AI 模型。
- 个人状态、资源与网络环境使用动态模拟摘要，不读取真实手表、定位或天气数据。
- Android 系统通知已在第三阶段接入；若用户拒绝权限，会降级为应用内提醒。通知按钮产生的执行事件仍通过第七阶段协调器交给 B/D。
- 出行、地理围栏、主动发现和长期洞察属于后续阶段，不在本最短闭环内。

这些能力均位于已定义端口之后，后续替换真实适配器不需要修改闭环编排和页面流程。
