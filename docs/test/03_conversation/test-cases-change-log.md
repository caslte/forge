# 本次测试用例变更说明：CV-S14 目标可见面（v6.36）

- 日期：2026-12-18
- 关联返工单：`C:\works\ai_work\_pm\forge\goal-rework-list-20261218.md`（R01 / R02）
- 关联 PRD：`docs/prd/03_conversation.md` → CV-S14 目标可见面，AC-CV-056~067
- 边界：仅测试设计（docs/test/**），未改任何测试代码、未改产品代码
- 适用模块：03 对话与消息（含 TOOL details 透传的模块 04 回归）

## ① 改了哪些用例 / 文档

| 文件 | 变更 | 新增用例 ID |
|---|---|---|
| `03_conversation/coverage-matrix.md` | 文件最前面新增第 0 步三张门禁表：数据关系网（5 实体）、验证关系网（AC-CV-056~064 共 9 条，其中写入类 7 条，连带验证覆盖率 100%）、边界假设契约（BC-CV-005~009，均标注单测/fixture 或 e2e 测试路径、无「假设」） | — |
| `03_conversation/coverage-matrix.md` | 新增「CV-S14 主流程 / 状态机 / 设置 / 终局」覆盖基线 9 条 AC（AC-CV-056~064），逐条填必测、Unit/API/E2E ID、关联验证 ID、边界契约 ID、核心断言 | AC-CV-056~064 |
| `03_conversation/coverage-matrix.md` | 新增 unit 设计 9 条、api 设计 4 条、e2e 索引 9 条 | U-CV-026~034、A-CV-017~020、GOAL-E2E-001~008、SETTINGS-E2E-001 |
| `03_conversation/coverage-matrix.md` | 几何段占位编号 `AC-GOAL-GEO-001~003` 回填为正式 `AC-CV-065~067`；U-GOAL-GEO-001 关联 AC 同步改写；补关联验证 ID / 边界契约 ID 列 | AC-CV-065~067 |
| `03_conversation/e2e.md` | 新增「CV-S14 目标可见面全路径」9 条 E2E 用例正文（前置数据 / 操作 / UI+负向断言 / 证据 / 自动化等级）并更新覆盖汇总表；GEOM 关联 AC 由 CV-S12 改为 CV-S14 | GOAL-E2E-001~008、SETTINGS-E2E-001 |
| `index.md` | 模块 03 状态、展开文档、覆盖率汇总备注补 CV-S14 与本次变更说明 | — |

## ② 为什么改

- QA 只读评审 P0-1：`coverage-matrix.md` 此前只补了「浮窗几何」3 条 AC，缺数据关系网 / 验证关系网 / 本次测试用例变更说明，按用户硬规矩「缺变更说明直接退回」。本次把第 0 步门禁两张关系网 + 边界契约表补齐，并把变更说明独立成文。
- R02 配套：PRD 此前无 goal 功能点正文，CV-S12 编号被 ask_user_question 占用的同时又被 goal 索引引用（撞号）。PRD 已新增未占用编号 CV-S14 + AC-CV-056~067，测试设计必须同步引用新编号、回填几何段的 `AC-GOAL-GEO-*` 占位，禁止自造编号。
- 覆盖缺口：v6.36 已实现的 goal 可见面（入口 / 目标模式 / 状态位 / 操作浮窗 / 编辑 / 暂停恢复清除 / 设置 / 终局 details / 几何）此前无测试设计。本次按 PRD 功能点逐条落到 unit / api / e2e，重点覆盖 QA 的 3 个 P0（状态机与入口、设置读写、终局 details 断链）及相关 P1。

## ③ 哪些是回归项（本次未改、但共享同一份数据 / 通道，优先级不低于 P1）

| 回归用例 | 关联功能 | 共享数据 / 通道 | 回归理由 |
|---|---|---|---|
| U-CV-028（goalStatus 12 例） | 状态位解析 | pi-goal 状态串 `formatStatus` | 新增用量摘要（AC-CV-062）复用同一解析函数，不能改坏既有 9 种状态串解析 |
| U-CV-029（goalPhase 13 例） | 相位与菜单动作 | goal.status 枚举 | 修 waiting 映射（P1-2）时不能破坏 active/paused/blocked/complete 既有映射 |
| U-CV-030（goalChipLabel 6 例） | 状态位文案 | `GoalBadgeView` | 编辑回填（AC-CV-060）复用同一视图对象 |
| U-CV-034（goalToolDetails 7 例） | 终局卡片证据行 | `tool.completed.details` | details 断链修复（P1-8）后纯函数行为不得变 |
| U-CV-033（piGoalSettings 7 例） | 设置读写 | `<agentDir>/pi-goal.json` | 修 number.trim 崩溃（P1-6）与局部保存（P1-3）时不得破坏原读写语义 |
| U-GOAL-GEO-001（几何 6 例）+ GEOM-E2E-001~007 | 浮窗落位 | `.compose-box` 卡片矩形 | 新增状态位/菜单不遮挡浮窗，几何契约不得回退 |
| A-CV-015 / E-CV-020~025（模块 04 TE-S05 details 透传） | tool.completed details | CanonicalEvent details 字段 | goal 终局 details 走同一透传通道（BC-CV-007），03 新增消费不得影响 todo 面板等既有消费方 |
| AC-CV-001 / E-CV-001（CV-S01 发送） | 发送链路 | 消息发送 + 命令通道 | 「附件」入口、目标模式发送复用既有链路，零回归 |
| AC-CV-009（CV-S04 取消） | `conversation/cancelStream` | 取消流 RPC | 清除目标（AC-CV-061）调用同一 RPC，时序竞态修复不得影响普通取消 |

## 新增项（非回归，本轮首次设计）

- 主流程 e2e：GOAL-E2E-001~008、SETTINGS-E2E-001（9 条，均 `mock-backend`）。
- 状态机单测：U-CV-027（编辑标记复位）、U-CV-031（cancelStream 时序门）、U-CV-032（用量摘要降级）。
- API 契约：A-CV-017（goal/status）、A-CV-018（cancelStream 时序）、A-CV-019（getSettings/saveSettings）、A-CV-020（details 透传断链链路）。
- 阶段4返工补（AC-CV-061 / BC-CV-009 取消流保护）：`goalStatusClearGuard.test.ts` 6 条（清除后 cancelStream 失败/迟到不复活状态位、重复清除幂等、新目标解除抑制、按会话隔离）+ `goalStage2AWiring.test.ts` 6 条（接线守卫）；forge-ui 单测由 602 升至 609。

## 自测说明（数字可复现）

- 编号连续性：`grep -oE 'AC-CV-[0-9]{3}' docs/prd/03_conversation.md | sort -u` → 056~067 连续、无重复；CV-S14 在 `docs/` 中仅指 goal 可见面，CV-S12 仅指问卷。
- 门禁覆盖：验证关系网 AC-CV-056~064 共 9 条（写入类 7 条）均挂连带验证 = 100%；边界契约 5 条均标注「单测/fixture 或 e2e」测试路径、无「假设」，不夸大为真库实测。
- 功能点覆盖：CV-S14 的 12 条 AC 全部有对应 unit / api / e2e 设计（056~067 见覆盖基线表）。
- 测试文件路径均取自当前工作区实际存在的文件（goalStatus/goalPhase/goalChipLabel/goalToolDetails/goalMenuGeometry/commandInput.test.ts、piGoalSettings/goalPromptFilter/readLatestGoalState.test.ts、goal.spec.ts/goalFloatingMenuGeometry.spec.ts、settings.spec.ts），可复跑核对。
- 实测数字（阶段4终值）：forge-ui `node --experimental-strip-types --test` → **609 tests / 609 pass / 0 fail**；forge-core 602/602、forge-extensions 98/98、forge-desktop 467 tests / 459 pass / 5 fail / 3 skipped。本说明主体仍是静态测试设计，609 为源码实跑核验值。
