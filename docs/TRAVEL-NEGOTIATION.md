# 第六阶段：出行规划与双方协定

本阶段先用纯前端算法跑通“生成候选 → 用户改条件 → 重新计算 → 确认 → 交给 B”的最短闭环，不接真实地图、天气或多人协同后端。

## 运行入口

启动 Web 后进入“智能排程 → 协定出行方案”，或直接打开 `#/planning/travel`。

页面可修改：

- 出发地、目的地、最晚到达时间；
- 预算、天气条件、允许的交通方式；
- 是否需要同行或携带物品。
- 路程缓冲分钟数。

点击“重新计算”会生成带版本号的 `TravelProposalSet`。候选卡片会显示出发/到达时间、费用、天气风险、可靠度理由；点击“确认这个方案”后，方案状态变成 `confirmed`，并放入 `useContextStore.confirmedTravel`，作为 B 的排程约束。

## 算法边界

`src/services/travel/travelMath.ts` 是无 UI、无浏览器 API 的纯计算层：

1. 有经纬度时用 Haversine 计算直线距离；演示输入没有坐标时，用地点文本生成稳定的模拟距离。
2. 按交通方式配置速度、准备时间、基础费用和公里费用，得到预计耗时、费用和最晚出发时间。
3. 根据雨/雪和降水概率估计天气风险，降低可靠度并写入可解释理由。
4. 把路程缓冲加入预计耗时，并过滤预算、最长时长、禁用方式、最早出发约束。
5. 按耗时、费用、天气风险和可靠度排序，第一项为推荐方案。

`MockTravelPlanner` 为每个用户/任务维护当前方案集版本。重新计算会递增 `revision`；确认命令必须同时携带 `proposalSetRevision` 和 `expectedRevision`，旧候选会返回 `STALE_REVISION`，不会被误确认。

## 可替换点

- `MockWeatherGateway` → 真实天气 API 适配器；
- `MockRouteGateway` → 地图/导航路线适配器；
- `MockTravelPlanner` → 带真实路网、公交班次和价格的 `TravelPlannerPort` 实现。

这些替换不会改变 `src/domain/contracts/context.ts` 中的公共接口。当前“交给 B”只完成契约级状态交接，尚未直接改写正式 `TimeSlot`；下一步可在 B 的 `PlanningRequest.confirmedTravel` 组装处消费 `confirmedTravel`。

## 验证

```powershell
npm run check:layers
npm run typecheck
npx vitest run src/services/travel/__tests__/MockTravelPlanner.test.ts
npm run build
```

测试覆盖候选生成、预算/时长过滤、天气风险、版本递增、旧候选拒绝和确认状态。
