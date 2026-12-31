# 第五阶段：地理围栏空间提醒

## 已实现范围

第五阶段把“经过快递站等地点时提醒”做成了可替换的平台能力：纯 TypeScript 先验证规则，再由 Android 自定义 Capacitor 插件调用 Google Play services Geofencing API。围栏事件只负责发系统通知，不启动页面、不直接修改时间轴；用户后续点击通知的执行事件仍沿用统一 1.1.0 契约，由后续通知/执行消费链路处理。

主要入口：

- `src/services/context/geofencePolicy.ts`：坐标、半径、有效期、冷却时间、进入/停留类型，以及 `triggerOnce` 规则。
- `src/services/context/geofenceService.ts`：C 的平台无关门面；拒绝规则返回 `rejected`，原生权限或平台失败返回 `degraded`。
- `src/platform/android/context/geofenceBridge.ts`：Android 才创建服务，Web/iOS 返回不支持降级。
- `android/.../GeofenceManager.java`：最多 100 个围栏、SharedPreferences 恢复、注册/删除/查询和冷却状态。
- `GeofenceBroadcastReceiver`：后台事件去重、有效期校验和通知发送；用 `goAsync()` 完成短任务后结束。
- `ContextNotificationManager`：独立的 `intellipath-geofence` 通知渠道；通知权限缺失时静默降级，不崩溃。

## 权限策略

调用 `requestGeofencePermissions({ step: 'foreground' })` 时先申请前台精确定位；确认前台授权后，再用 `step: 'background'` 单独申请 Android 10+ 后台定位，最后用 `step: 'notification'` 申请 Android 13+ 通知权限。系统实际结果仍需在 App 恢复后通过 `getPermissionState()` 再确认。注册前强制要求精确前台定位、后台定位和通知权限全部可用；任一缺失会返回 `degraded` 和可展示给用户的原因。用户拒绝后台定位时，产品应退化为 App 打开时的附近任务检查，不把空间提醒伪装成已注册。

这一步没有自动跳转系统设置，也没有循环申请权限。页面应该先解释“只在用户明确开启的地点提醒任务附近提示”，用户同意后再调用权限桥接。

## 可靠性与安全边界

- 半径限制为 100–100000 米；有效期必须在当前时间之后；冷却限制为 1–1440 分钟。
- 进入/停留事件都进行有效期和冷却检查；`triggerOnce` 只触发一次。重复进出不会连续弹通知。
- 围栏状态写入 SharedPreferences，进程重启后仍保留 `lastTriggeredAt` 和 `triggered`。
- 注册上限按设备用户保守限制为 100 个；达到上限返回降级状态。
- 删除任务、过期任务或用户关闭空间提醒时，调用 `removeGeofence(ruleId)`；B 重新安排时应先删除旧 rule 再注册新 rule。
- 原生事件不假设定位精确到秒。Android 后台围栏可能延迟数分钟，因此它是“到附近提醒”，不是导航或精确打卡。
- 通知内容只使用规则里的地点标签和任务 ID，不在后台广播中读取或改写 IndexedDB。
- `PendingIntent` 指向非导出的显式 `GeofenceBroadcastReceiver`，避免其他应用伪造组件事件。

## 失败降级

| 情况 | 注册结果 | 用户可见行为 |
| --- | --- | --- |
| 坐标/半径/时间窗不合法 | `rejected` | 表单提示，不能提交 |
| 前台或后台定位拒绝 | `degraded` | 说明权限用途，退化为打开 App 时检查 |
| 通知权限拒绝 | `degraded` | 保留规则草稿，不声称会弹系统提醒 |
| 已达 100 个围栏 | `degraded` | 提示先关闭旧地点提醒 |
| Google Play services 注册失败 | `degraded` | 记录原因，保留规则供手动重试 |
| 后台事件过期/冷却中/已触发一次 | 不发通知 | 不打扰用户 |

## 验收清单

1. Android 10+ 首次打开空间提醒，确认先看到用途说明，再出现前台/后台权限申请；拒绝后台权限时显示降级状态。
2. 授权后注册一个半径 100m 以上、未来有效的快递站规则；重启 App，`listRegisteredGeofences()` 仍能返回该规则。
3. 用 Android 模拟器 Extended Controls 的位置模拟进入围栏，确认系统通知出现；重复进入 15 分钟内不重复提醒。
4. `triggerOnce=true` 的规则触发一次后再次进出不再通知；`validUntil` 到期后也不通知。
5. 删除任务或关闭提醒后调用 `removeGeofence`，模拟位置变化不再出现通知。
6. 关闭通知权限，确认注册返回降级，不出现假成功；关闭后台定位，确认不把前台定位当作后台围栏。
7. 在没有 Google Play services 的设备/模拟器上验证失败提示和 App 内附近任务降级路径。

## 构建与测试

```powershell
npm run verify
npx cap sync android
Set-Location android
.\gradlew.bat :app:assembleDebug
.\gradlew.bat :app:connectedDebugAndroidTest
```

Web 侧 `src/services/context/__tests__/geofencePolicy.test.ts` 覆盖规则边界、冷却、只触发一次、完成任务和原生降级。Android 侧需要真实 SDK、Google Play services 模拟器或设备验证系统事件；当前工作区此前未配置 Android SDK，因此不能把 APK/系统围栏验收冒充为已完成。

参考：[Android Geofencing](https://developer.android.com/develop/sensors-and-location/location/geofencing)、[Android 后台位置权限](https://developer.android.com/develop/sensors-and-location/location/permissions/background)。
