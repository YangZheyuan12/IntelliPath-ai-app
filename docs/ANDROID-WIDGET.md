# 第四阶段：Android 桌面行动组件

## 范围与状态

本次实现 C 规划中的“第四阶段：实现桌面组件”。使用现有 Java、Capacitor 自定义插件、`AppWidgetProvider + RemoteViews`，没有引入 Compose/Glance 或新 npm 依赖。只在 Android 原生壳启用；Web/PWA/iOS 不注册该能力。

组件展示当前任务、剩余时间、地点、推荐原因和下一项任务，提供“完成”和“暂缓 15 分钟”两个按钮。点组件内容打开对应日期的时间轴。未首次同步、空计划、暂缓和快照过期都有提示。

**“暂缓”是暂缓组件展示，不是把正式日程整体后移。** 立即隐藏该任务 15 分钟，并记录 `snooze_15m` 执行事实；原生非精确刷新到来后重新展示。B 的正式重排仍由事件总线处理；系统通知已在第三阶段接入，组件与通知共用 `ExecutionActionEvent` 契约，但两个入口各自负责消费自己的原生队列。

代码及 Web 自动化验证完成；Android APK 编译、设备端 instrumented tests 与不同桌面启动器的视觉/交互验收须使用完整 Android SDK 和设备完成，不能由 Web 单测代替。

## 数据流与边界

```text
时间轴/智能计划 → IndexedDB（本地真相源）
                     ↓ liveQuery / 启动 / 恢复 / 前台轮询
WidgetSyncService → IntelliPathContext.publishWidget
                     ↓
SharedPreferences snapshot → ActionWidgetProvider → RemoteViews
                                               ↑
按钮 → immutable PendingIntent → WidgetActionReceiver
                     ↓ commit() 成功才显示“已记录”
SharedPreferences actions（持久化 outbox）
                     ↓ App 恢复读取
B 的 widgetActionPolicy → IndexedDB 单事务：TimeSlot + ExecutionRecord
                     ↓ 发布新快照成功
按 eventId ACK，保留读取之后新到的事件
```

- `src/domain/widget.ts` 是平台传输信封，不修改冻结的 `ExecutionActionEvent` / `ExecutionRecord` 1.1.0 契约。
- `src/services/context/widgetProjection.ts`：纯展示投影；不移动时间轴。
- `src/services/planning/widgetActionPolicy.ts`：B 决定是否接受操作；验证 slot、用户、计划、版本和 `expectedUpdatedAt`。完成修改 `done`，暂缓只产生执行事实。
- `src/repositories/IndexedDbWidgetRepository.ts`：两个现有表在一个事务中写入，避免“完成了但没有执行记录”。唯一 `sourceEventId` 防止 ACK 丢失后的重复消费。D 可从原有执行记录仓储读取事实，不新建另一份统计表。
- `src/platform/android/context/widgetBridge.ts`：装配 Android 插件、App 恢复、Store 刷新；Web/iOS 立即返回。前台每 5 秒检测队列，后台不进行 Web 轮询。同内容快照不会反复写原生存储，最多每 30 分钟更新有效期。
- 原生 `context/ExecutionActionStore` 可供后续通知/围栏入队。当前消费者只 ACK `source=widget`，不会误吞未来的其他来源事件。

`TimeSlot` 仅新增可选非索引展示字段：`userId`、`timeZone`、`locationLabel`、`planningReasons`，由智能计划适配器保留。数据库仍为 v12，不需要迁表。旧手工任务使用 `local-device` 作用域、`local:<slotId>` 计划 ID 和版本 0；这表示当前本机资料，不意味着已经实现云端多账号隔离。

同时让 `PersistenceService.flush()` 等待正在进行的保存，防止 App 恢复时组件同步赶在旧的 UI 保存之前；写失败恢复脏记录时不覆盖用户刚输入的新版本。

## 展示与可靠性规则

- 快照最多包含未来 48 小时范围内的 100 个未完成任务，按开始时间排序；昨天的任务不继续留在组件。
- 有多个进行中任务时显示最近开始的一项；没有进行中任务时显示今天最近结束但未完成的一项。未来任务显示在“下一项”，不会提前成为可操作的当前任务。
- 智能任务保留计划时区；旧手工任务遵循设备时区。切换设备时区后应重新打开 App 同步。未设置结束时间显示文字，不伪造倒计时。
- `Chronometer` 在桌面更新剩余时间。任务切换、暂缓到期、午夜和快照到期使用非精确闹钟，另有 30 分钟周期更新。设备休眠/省电策略可能延迟切换，不宣称精确提醒。
- 原生快照 48 小时过期；没有可用快照时要求打开 App，同步失败不展示虚假的完成成功。
- 点击“完成”立即从组件隐藏；点击“暂缓”立即在组件抑制 15 分钟。离线队列不会因发布新快照而被清空，设备重启可继续读取，打开 App 后再写入 IndexedDB。
- 用户修改/删除/完成/改版后的旧按钮被拒绝，并在 App 同步时提示“操作已过期”；不覆盖新计划。
- 执行记录使用原生点击时间，不用恢复 App 的时间冒充实际执行时间；不会根据一次点击推断实际开始时间。
- 原生队列最多 1000 条，满队列报错要求打开 App，不静默丢弃旧事件。损坏数据报错保留原存储；不自动清空。
- 接收器不导出，按钮使用显式组件和不可变 PendingIntent。操作按钮不启动 Activity；只有用户点击组件内容才打开 App。
- “划掉最近任务/正常进程回收”可用于离线验收；系统设置中的“强行停止”会禁用应用组件/后台调度，不作为正常后台场景承诺。

## 构建与自动化

在仓库根目录执行：

```powershell
npm run verify
npx cap sync android
Set-Location android
.\gradlew.bat :app:assembleDebug
# 需要连接设备或启动模拟器：
.\gradlew.bat :app:connectedDebugAndroidTest
```

环境需要 Java 21、Android SDK Platform 36 和相应构建工具。`android/local.properties` 的 `sdk.dir` 或 `ANDROID_HOME` 应指向本机 SDK，不能提交本机绝对路径或签名密钥。

测试位置：

- `src/services/__tests__/widgetExecution.test.ts`：时区、空态、快照上限、陈旧操作、原子回滚、重放去重、ACK 保留新事件、发布失败重试、暂缓不改日程。
- `src/platform/__tests__/widgetBridge.test.ts`：Android 启动与恢复、后台暂停、Web/iOS 无原生调用、写入失败不消费、组件打开时间轴。
- `src/services/__tests__/persistenceService.test.ts`：并发保存等待与失败恢复的新版本保留。
- `android/app/src/androidTest/java/com/yangzheyuan/dailyschedule/context/ExecutionActionStoreTest.java`：无 WebView 写盘、重复点击、暂缓到期、快照更新不清队列、选择性 ACK、旧按钮拒绝。使用测试 APK 的存储，不清理正式 App 的数据。

## 真机验收清单

1. 安装构建后的 APK，打开一次。在时间轴添加当前进行中的任务及稍后开始的一项；智能计划可额外验证地点与原因。
2. 长按桌面 → 小组件 → **IntelliPath 行动组件** → 拖到桌面；确认当前任务、倒计时、地点、原因、下一项、两个按钮可见。窄屏、大字体和深色系统模式也要检查可读性及按钮是否被截断。
3. 在 App 编辑当前任务标题/时间、完成、删除或提交新计划，返回桌面确认刷新；也检查显示的是今天，而不是 App 正在查看的历史日期。
4. 正常退出 App/从最近任务中划掉，点击“完成”：立即隐藏，显示待同步计数。再打开 App，确认时间轴已完成且只有一条对应的执行记录。再次打开不增加记录。
5. 点击“暂缓 15 分钟”：任务立即隐藏，原时间轴时间不变。到期恢复展示；打开 App 后可查询 `source=widget, action=snooze_15m` 的记录。
6. 离线点击后重启设备再打开 App，确认队列仍可同步；删除全部当前任务，确认空态和按钮隐藏。
7. 使用至少两个不同启动器测试缩放、多实例与倒计时；不对休眠中的非精确调度要求秒级准时。

## 参考

- [Android App Widgets 概览](https://developer.android.com/develop/ui/views/appwidgets/overview)
- [组件更新机制及后台处理限制](https://developer.android.com/develop/ui/views/appwidgets/advanced)
