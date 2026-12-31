# 第三阶段：系统通知

第三阶段把 B 的 `ReminderCommand` 接到系统通知能力，入口仍然是 C 的提醒执行端口。业务层不直接依赖 Capacitor；`NotificationReminderExecutor` 只依赖 `NotificationBridge`，原生桥接集中在 `src/platform/notifications/capacitorNotificationBridge.ts`。

## 已实现

1. `@capacitor/local-notifications@8.3.2` 已安装并通过 `npx cap sync android` 接入 Android 工程。
2. 启动时注册三个通知渠道：普通、临近、风险。风险通知允许 Doze 下唤醒，三种渠道分别使用不同的系统重要等级和震动策略。
3. 每条通知携带稳定的 `reminderId → int32 notificationId`、计划版本、任务信息和动作数据，应用进程重启后可以从 `getPending()` 恢复待处理提醒。
4. 通知动作包含“完成”“延后 15 分钟”“重新排程”。完成/重新排程会先移除旧通知；延后会移除旧通知并以同一稳定 id 建立 15 分钟后的新通知。
5. 点击动作转换为 `ExecutionActionInput`，交给 `ContextExecutionCoordinator`。协调器先写 D 的 `ExecutionRecord`，再发布给 B；重复点击由事件 id 幂等去重。
6. `NotificationReminderExecutor` 对 `schedule / update / cancel` 做版本检查、幂等和异常降级。系统通知权限被拒绝时返回 `degraded + permission_denied`，应用仍可保留提醒状态，不会让排程失败。

## 运行时边界

- `main.tsx` 是唯一把 Capacitor 通知桥接接入运行时的地方；`store/bootstrap` 默认保留内存实现，因此 Node 测试和其他端仍能工作。
- 通知动作事件已经进入 B/D 的契约闭环。真正接入云端 B 时，只需替换 `ContextExecutionCoordinator` 的事件 sink；不需要改通知按钮或 Android 原生代码。
- 地理围栏本身由第五阶段的 GeofencingClient 触发；没有 `triggerAt` 的提醒不会重复排一个时间通知，而会保留“由围栏触发”的注册说明。

## 验收

```bash
npm run check:layers
npm run typecheck
npm test -- --run src/services/context/__tests__/NotificationReminderExecutor.test.ts src/platform/notifications/__tests__/notificationMapping.test.ts
npx cap sync android
```

真机上应检查：通知权限允许/拒绝两条路径、后台通知到达、完成按钮产生执行记录、延后后旧通知消失且新通知保留、重新排程动作产生 B 的 `execution.action` 事件。Android 13+ 首次运行需要允许“通知”权限；拒绝后应看到应用内降级提示而不是崩溃。
