# IntelliPath AI 四人 GitHub 提交分区

## 1. 分支结构

```text
main                         可演示、可构建的稳定版本
└─ develop                  四人日常集成与联调分支
   ├─ feat/intake-discovery 成员 A：任务发现与确认
   ├─ feat/constraint-planning
   │                        成员 B：约束排程与变化重排
   ├─ feat/context-execution
   │                        成员 C：环境、出行与系统执行
   └─ feat/personal-health  成员 D：个性化、健康与成长
```

功能分支从 `develop` 创建，通过 Pull Request 合并回 `develop`。阶段验收通过后，再由版本管理员发起 `develop → main` 的 Pull Request。禁止直接向 `main` 提交功能代码。

## 2. 内容和代码分区

| 成员 | GitHub 分支 | 主要代码范围 | 主要提交前缀 |
| --- | --- | --- | --- |
| A | `feat/intake-discovery` | `services/intake`、`components/intake`、`platform/taskSources`、`platform/intakeAi`、任务收件箱页面与 Store | `feat(intake)` |
| B | `feat/constraint-planning` | `services/planning`、`components/planning`、排程与变化预演页面和 Store | `feat(planning)` |
| C | `feat/context-execution` | `services/context`、`services/travel`、`components/execution`、`components/travel`、Android 环境感知代码 | `feat(context)`、`feat(travel)` |
| D | `feat/personal-health` | `services/personalization`、`services/insights`、`platform/health`、个性化与复盘页面、执行记录仓储 | `feat(personalization)`、`feat(insights)` |

完整职责、输入输出契约和目录边界以 [`AI-SCHEDULE-COMPETITION-PROPOSAL.md`](AI-SCHEDULE-COMPETITION-PROPOSAL.md) 第六、七节为准。

## 3. 公共文件负责人

公共文件不按“谁先改谁提交”处理，而由唯一负责人汇总修改：

| 公共文件 | 负责人 | 合并方式 |
| --- | --- | --- |
| `src/domain/types.ts`、`src/domain/ports.ts` | 成员 B | 其他成员先在 PR 描述中提出契约需求 |
| `src/repositories/db/**`、`src/repositories/index.ts`、`src/store/bootstrap.ts` | 成员 D | 数据库版本和装配由 D 集中处理 |
| `android/app/src/main/AndroidManifest.xml`、`MainActivity.java` | 成员 C | A、D 提交权限和插件注册清单 |
| `src/router/AppRouter.tsx`、`src/App.tsx`、`src/navigation/**`、`package.json` | 版本管理员 | 联调或合并阶段统一修改 |

一个 PR 如果必须修改他人分区，需要在描述中写明原因并请求该分区负责人 Review。

## 4. 提交规范

采用 `type(scope): 中文说明`：

```text
feat(intake): 增加用户发起识别的任务确认卡
feat(planning): 加入电脑资源和事件依赖约束
feat(context): 增加快递站地理围栏提醒
feat(personalization): 接入睡眠摘要形成精力状态
fix(travel): 修复下雨方案未重新计算路程的问题
test(planning): 补充依赖倒置和时间冲突用例
docs(team): 更新模块间数据契约
chore(ci): 调整持续集成检查
```

每个提交只完成一个可说明的改动，不混入格式化整个项目、无关重命名或其他成员模块。禁止提交密钥、`.env`、签名文件、`node_modules`、`dist` 和本地代理工作目录。

## 5. Pull Request 规则

1. 功能分支先同步最新 `develop`，在本地解决冲突。
2. 提交前执行 `npm run verify`。
3. PR 标题沿用提交格式，并在描述中列出功能、测试、影响契约和截图。
4. 至少由一名非作者成员 Review；改动公共文件时必须包含对应负责人。
5. CI 通过且 Review 完成后再合并，优先使用 Squash Merge。
6. `develop → main` 只在连续演示链路通过后进行，并打里程碑标签，例如 `mvp-intake`、`mvp-planning`、`demo-v1`。

## 6. 推荐迭代顺序

第一阶段先跑通最短闭环：A 输出经用户确认的 `TaskCandidate`，C、D 提供模拟上下文，B 生成 `PlanProposal` 写入时间轴，C 用通知完成任务并把 `ExecutionRecord` 交给 D。

第二阶段再并行接入 AI 主动发现、地理围栏、真实天气与路线、手表健康摘要和长期学习。每个阶段结束时合并到 `develop` 做一次全链路演示，再决定是否进入 `main`。
