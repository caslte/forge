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
| U-CV-028（goalStatus 14 例） | 状态位解析 | pi-goal 状态串 `formatStatus` | 新增用量摘要（AC-CV-062）复用同一解析函数，不能改坏既有状态串解析（含 0.58.3 新格式与旧格式兼容） |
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

## 本次追加：状态位隐藏自动轮次（2026-12-18，用户裁定）

> 用户原话：看到状态位上的 `0/25`，不想看这个数字，后台计数就行。AC-CV-058 口径随之调整（PRD 已同步）。

**改了哪些用例**
| 用例 / 文档 | 变更 |
|---|---|
| `goalChipLabel.test.ts` | active 用例由「显示轮次 3/25」改为「显示状态词进行中，不含轮次」；新增无限轮次/无轮次不出现 `∞` 一条；原「无轮次回落 v.label」断言具体化为「进行中」 |
| `goalMenuTitle.test.ts` | 运行中/暂停/带预算三条去掉「自动 x/y」断言并改期望；原 autoTurns 英文 translator 用例改为无目标回落英文；新增「各种轮次形态 0/25、12/∞、Unlimited、paused 12/25 都不出现」一条 |
| `goal.spec.ts` | E-GOAL-001 由「带轮次用量」改为「显示状态词不显示轮次」，断言 `12/25` → `进行中` + not.toContainText |
| `goalVisibleSurface.spec.ts` | GOAL-E2E-003 标题/断言改为状态词、补悬停 title 无 automatic；GOAL-E2E-004 补浮窗标题 =「进行中」断言 |
| PRD `03_conversation.md` / coverage-matrix / e2e.md / index.md / changelog.md | AC-CV-058 与状态位口径同步为「所有相位显示状态词、不显示轮次」 |

**为什么改**：用户明确反馈 `0/25` 干扰，要求后台计数即可；轮次属于进度信息而非状态信息，隐藏不影响熔断/上限/设置等功能。

**回归项**：`goalStatus.test.ts`（状态串解析不变）、`goalPhase`（相位动作不变）、用量摘要 GOAL-E2E-007（编辑面板轮次行不在本次范围）、终局工具卡片 GOAL-E2E-008、设置卡 SETTINGS-E2E-001、浮窗几何 GEOM-E2E-001~007 全部复跑通过，未改断言。

**实测数字（本次修后）**：forge-ui 单测 `npm test` → 611 tests / 611 pass / 0 fail（609 + 新增 2 条）；typecheck exit 0；goal 两条 spec 合并 24/24；四 spec 合并回归 41/41。

## 自测说明（数字可复现）

- 编号连续性：`grep -oE 'AC-CV-[0-9]{3}' docs/prd/03_conversation.md | sort -u` → 056~067 连续、无重复；CV-S14 在 `docs/` 中仅指 goal 可见面，CV-S12 仅指问卷。
- 门禁覆盖：验证关系网 AC-CV-056~064 共 9 条（写入类 7 条）均挂连带验证 = 100%；边界契约 5 条均标注「单测/fixture 或 e2e」测试路径、无「假设」，不夸大为真库实测。
- 功能点覆盖：CV-S14 的 12 条 AC 全部有对应 unit / api / e2e 设计（056~067 见覆盖基线表）。
- 测试文件路径均取自当前工作区实际存在的文件（goalStatus/goalPhase/goalChipLabel/goalToolDetails/goalMenuGeometry/commandInput.test.ts、piGoalSettings/goalPromptFilter/readLatestGoalState.test.ts、goal.spec.ts/goalFloatingMenuGeometry.spec.ts、settings.spec.ts），可复跑核对。
- 实测数字（阶段4终值）：forge-ui `node --experimental-strip-types --test` → **609 tests / 609 pass / 0 fail**；forge-core 602/602、forge-extensions 98/98、forge-desktop 467 tests / 459 pass / 5 fail / 3 skipped。本说明主体仍是静态测试设计，609 为源码实跑核验值。

---

## 本次测试用例变更说明 · CV-S15 目标跟踪面板（2026-12-18，已实现并有实测数字）

- 关联 PRD：`docs/prd/03_conversation.md` → CV-S15 目标跟踪面板，AC-CV-068~076（新编号，grep 确认未占用）。
- 边界：测试设计 + 实现后的实测数字 + API/DB/PRD 配套文档；产品代码由开发交付（未提交），本文档任务只改 docs。
- 用户决策：方向 B（步骤级跟踪）+ 右侧抽屉；步骤复用 rpiv-todo 转录全量，不改插件源码；重启恢复经新 RPC `conversation/getTodoSnapshot`。
- 口径变化：状态位不再弹小型操作浮窗，改为打开抽屉、动作移入抽屉底部（命令语义不变）；目标完成/清除后抽屉自动收起。

**① 改了哪些用例 / 文档**

| 文件 | 变更 | 新增用例 ID |
|---|---|---|
| `03_conversation/coverage-matrix.md` | 新增 CV-S15 第 0 步两网：数据关系网（3 实体）+ 验证关系网（9 AC、写入类 6 条全挂一跳连带，覆盖率 100%）+ 边界契约表（BC-CV-010/011） | — |
| `03_conversation/coverage-matrix.md` | 新增 CV-S15 覆盖基线 9 条 AC（含必测/关联验证/边界契约列）+ unit 4 条 + api 2 条 + e2e 索引 7 条 | AC-CV-068~076、U-CV-035~038、A-CV-021/022、TRACK-E2E-001~007 |
| `03_conversation/e2e.md` | 新增 §CV-S15：数据/控制流程图（谁发起→谁执行→看什么→数据往哪走）+ 7 条用例正文 + 覆盖汇总 7 行 | TRACK-E2E-001~007 |
| `api/03_conversation.md` + `api/index.md` | 新增 `conversation/getTodoSnapshot` 请求/响应/错误码/语义 + 方法索引 | — |
| `prd/03_conversation.md` + `prd/index.md` | 新增 CV-S15 功能点 + AC-CV-068~076 + TD-CV-14 + 场景/索引/自检 | — |
| `db/forge-store/schema.md` | 补 rpiv-todo 转录只读语义（不入 forge-store） | — |

**② 为什么改**

- 用户从 demo 选定方向 B + 右侧抽屉，产品调研确认可复用 rpiv-todo 的 `todoSnapshot.tasks` 全量、零改插件源码实现步骤跟踪与重启恢复。
- 需把 CV-S15 的 9 条 AC 纳入可核验设计，重点覆盖：步骤全量不套 `selectVisibleTasks` 隐藏、跨目标步骤归属（新建清空/编辑恢复保留）、重启/历史恢复、无 todo 降级、状态位只显状态词。

**③ 哪些是回归项（本次未改设计、共享同一份数据/通道）**

| 回归用例 | 关联功能 | 共享数据 / 通道 | 理由 |
|---|---|---|---|
| CV-S14 状态位/操作浮窗（AC-CV-058/059/061） | goal 状态镜像 | `goal/statusChanged` + 斜杠命令 | 抽屉复用状态位入口与操作命令，语义不得变 |
| CV-S11 TodoPanel（AC-CV-039） | todo 可见子集 | rpiv-todo `todoSnapshot` | 抽屉读全量、面板读可见子集，同一真源两种投影互不影响 |
| CV-S05 历史装载（AC-CV-011） | 会话恢复 | 会话转录 | 重启恢复步骤沿用同一转录读取范式 |
| 模块 04 IPC 契约 / canvasHint 注入 | 新 RPC 与引导钩子 | 事件白名单 / before_agent_start | 新 RPC 须登记白名单；引导钩子不得破坏 canvasHint |

**实测数字（已跑）**

- 测试文件（磁盘实际路径）：`packages/forge-ui/test/goalTracker.test.ts`（13）、`packages/forge-ui/test/goalStatus.test.ts`（14，含 0.58.3 表驱动）、`packages/forge-extensions/test/goalBridge/goalTodoHint.test.ts`（10）、`packages/forge-core/test/conversation/goalTodoSnapshot.test.ts`（7）、`packages/forge-desktop/test/pi/readLatestTodoState.test.ts`（4）、`packages/forge-ui/e2e/trackGoalPanel.spec.ts`（TRACK-E2E-001~007）。
- 四包全量单测（QA 返工后）：forge-ui **627/627**、forge-core **609/609**、forge-extensions **109/109**、forge-desktop **472 tests / 466 pass / 3 fail / 3 skipped**（3 条存量）。typecheck exit 0。
- E2E：TRACK-E2E-001~007 **7 passed**；五 spec 合并（goalFloatingMenuGeometry + goalVisibleSurface + goal + trackGoalPanel + settings）**48 passed**。
- 存量失败（非本轮）：`todoPanel.spec.ts` TSC-E2E-009b（stash 本轮 ConversationView 改动后重复 5 次仍失败）。
- 编号核对：AC-CV-068~076 / CV-S15 / U-CV-035~038 / A-CV-021/022 / TRACK-E2E-001~007 / BC-CV-010/011 均经 grep 确认未占用，且磁盘测试文件与 ID 逐一命中；写入类 AC 连带验证覆盖率 100%；边界契约无 `假设` 项。

### QA 返工再同步（2026-12-18，pi-goal 0.58.3 + 4 项 P1）

**改了哪些用例**

| 测试 / 文档 | 变更 |
|---|---|
| `goalStatus.test.ts` | 新增 0.58.3 真实状态串表驱动（`active 3m`、`82k tok left`、`20k tok over`、`token limit`、`paused*`、`waiting`、`blocked`、`usage limit`、`complete`），旧格式兼容保留；12 → 14 例 |
| `goalTodoHint.test.ts` | 改掉「paused/waiting=注入」的错断言，补真实串负向；仅 active/tok left 注入；8 → 10 例 |
| `trackGoalPanel.spec.ts` | TRACK-E2E-001 长短文展开/收起 + `.tk-close` 复开；003 编辑/恢复真实轮换 goal id 并实际点恢复；004 延迟响应 + 切会话作废在途 + `null` 清零 |
| PRD / coverage-matrix / e2e / test-index / changelog | 状态串格式与 `tok over` 口径、长文阈值、active-only 注入、数字同步 |

**为什么改**：QA 复核发现 4 个 P1（0.58.3 新状态串落 unknown、paused 被误判活跃、长文无展开控件、跨会话 RPC 迟到污染）与 1 个 P2 文档偏差（`TodoSnapshot` 删除态字段描述）。

**回归项**：goalStatus/goalPhase/goalChipLabel 解析、用量摘要、终局卡片、设置卡、几何、CV-S11 TodoPanel 过滤语义；均复跑通过。forge-ui 由 625 → 627（+2），extensions 由 107 → 109（+2）。

**口径/遗留**：`goalMenuTitle.ts` 已无生产调用方（旧状态浮窗移除后只剩测试引用），按返工单不清理，记历史遗留；真实 pi 进程重启恢复与真实钩子注入仍待 PM 重启后补证据。

### 空态文案移除再同步（2026-12-19，CV-S15 降级口径）

**改了哪些用例 / 文档**

| 测试 / 文档 | 变更 |
|---|---|
| `trackGoalPanel.spec.ts` | 无 todo / RPC 失败 / null / 跨会话空态场景的 `.empty-hint` 由 `toBeVisible()` 改为 `toHaveCount(0)`；001 测试名「五区」→「四区」；001/005 补头部状态、全文、用量仍显示断言及 `.steps` / `.step-bar` 不渲染断言；005 测试名同步 |
| `GoalTrackerPanel.vue`（产品代码，随本轮一并改） | 步骤区加 `v-if="stepsView.total > 0"`，无 todo 时整块不渲染；删除 `.empty-hint` 引导文案与样式 |
| `prd/03_conversation.md` | CV-S15 降级与空态、交互与反馈、异常与边界、AC-CV-073 改为「不渲染步骤区 / 不显示引导文案」 |
| `coverage-matrix.md` | AC-CV-073 验证关系网与覆盖基线、TRACK-E2E-001/005 描述同步（四区、无引导文案、无空步骤区） |
| `e2e.md` | TRACK-E2E-005 正文/汇总表、TRACK-E2E-004 负向断言同步 |
| `changelog.md` | v6.37 补「无 todo 空态不显示引导文案 / 空步骤区」 |

**为什么改**：用户裁定「目标进行中就够了，没有步骤时后面这段不要显示」——原空态引导文案「目标进行中，暂无步骤；可让模型先拆步（它会用 todo 把目标拆成 3–8 步并逐步更新）」整段移除，连同空步骤区 / 进度条一起不渲染；有步骤时清单 / 完成数 / 进度条行为不变。

**回归项**：TRACK-E2E-002（有步骤全量展示）、003（步骤归属）、004（重启恢复 / 竞态）、006（操作区兼容）、007（状态位口径）均复跑通过；typecheck exit 0。判别性证据：改前 4 条用例因 `.empty-hint` 可见而失败（Expected 0 / Received 1），改后 7 passed。

**实测数字**：e2e `trackGoalPanel` **7 passed（35.0s）**；当轮（空态文案移除）未改单测代码，四包单测数字沿用再上一轮 QA 返工快照（ui 627 / core 609 / extensions 109 / desktop 472·466·3·3）——该快照已被本文件中文化段的 **ui 629 / desktop 481·475·3·3** 取代。

### 完成报告中文化同步（2026-12-19）

**改了哪些用例 / 文档**

| 测试 / 文档 | 变更 |
|---|---|
| `piGoalSummaryTemplate.test.ts`（新增，desktop） | `ensureGoalSummaryTemplate` 8 条：缺省写模板 + `completionSummary.template`、保留未知键、用户自定义优先、损坏 JSON 不动、未注入 agentDir 不执行 |
| `createForgeCore.test.ts` | 追加 1 条启动接线回归：仅显式注入 agentDir 时维护模板（33 → 34 例） |
| `goalToolDetails.test.ts` | 追加 2 条英文前缀剥离断言（7 → 9 例）：`Goal complete:` / `Goal blocked:` / `Goal waiting:`（大小写不敏感、多空格）在摘要中被剥离、中文保留、非 goal 工具不处理 |
| `goalVisibleSurface.spec.ts` GOAL-E2E-008 | 三个终局工具摘要带英文前缀，断言行摘要与展开正文都不出现、中文仍在；`emitTool` 增加可选 `summary` 参数 |
| `prd/03_conversation.md` | CV-S14 终局卡片补中文化规则、AC-CV-064 补去前缀 + 中文模板口径（复用现有 AC，未新增编号） |
| `coverage-matrix.md` | pi-goal.json 数据关系网实体补 `completionSummary.template` 写入方；AC-CV-064 直接断言与覆盖基线补中文化；新增 U-CV-039、BC-CV-012；GOAL-E2E-008 场景描述同步 |
| `e2e.md` | GOAL-E2E-008 正文与汇总表同步英文前缀断言与 RED/GREEN 证据路径 |
| `changelog.md` / `test/index.md` / `db/schema.md` / `api/03_conversation.md` | 数字更新到 ui 629 / desktop 481·475·3·3、e2e goalVisibleSurface 9 passed；补 completionSummary.template 说明 |

**为什么改**：用户要求完成报告用中文、不要英文——两处英文显示口径（工具行 `Goal complete:` 等前缀、完成报告默认英文标题）都要有可复现的失败用例锁住；同时用单测锁住「不覆盖用户自定义配置 / 不写系统 `~/.pi` / 损坏 JSON 不动」三个副作用边界。

**回归项**：`goalToolDetails.test.ts` 原 7 条、`createForgeCore.test.ts` 原 33 条、GOAL-E2E-008 原证据行断言、goalVisibleSurface 整组 9 条、四包单测与 typecheck 全量回归；均复跑通过。

**实测数字**：forge-ui **629/629**、forge-desktop **481 tests / 475 pass / 3 fail / 3 skipped**（3 条接手前存量，481/475 为此时点快照）；`goalVisibleSurface` **9 passed（28.9s）**、trackGoalPanel 7 passed；typecheck exit 0、`git diff --check` exit 0。RED/GREEN 原始输出见 `C:\works\ai_work\_pm\forge\goal-completion-zh-evidence\`。该 desktop 快照已由下一节 env 钉根修复更新为 484/478。

### 启动 env 钉根修复同步（2026-12-19）

**改了哪些用例 / 文档**

| 测试 / 文档 | 变更 |
|---|---|
| `piRuntime.test.ts` | 追加 3 条 `applyForgeAgentEnv` 用例：未设置时写入 `PI_CODING_AGENT_DIR` / 外部已设时保留（`??=`）/ 路径原样且不碰 `PI_MEMORY_DIR`；该文件 6 → 9 条，9/9 |
| `prd/03_conversation.md` | CV-S14 完成报告中文化规则补实现前提：模板与 `continuationLimits` 均从 `<userData>/agent` 读、启动须钉根；复用 AC-CV-064/065，未新增 AC |
| `coverage-matrix.md` | 新增 U-CV-040（启动 env 接线覆盖点），挂到 AC-CV-064 覆盖基线；此文档无执行数字（按契约矩阵不记执行状态），数字在下方说明 |
| `changelog.md` | v6.37「目标完成输出中文化」小节补根因说明；desktop 数字更新 484/478/3/3 |
| `test/index.md` | 补本轮变更说明与数字同步 |

**为什么改**：根因是主进程只设了 `PI_MEMORY_DIR`、未设 `PI_CODING_AGENT_DIR`，in-process pi-goal 经 `getAgentDir()` 回落 `~/.pi/agent`，读不到 `<userData>/agent` 的中文模板与轮次设置。必须有可复现用例锁住「未设置写入 / 已设置保留 / 路径原样且不碰 `PI_MEMORY_DIR`」三个边界；进程级只读脚本已证明钉根后 `getAgentDir()` 指向 Forge 自有目录、配置与模板可读、`~/.pi` 无改写。

**回归项**：`piRuntime.test.ts` 原 6 条、desktop 全量 484 条、typecheck、`git diff --check`；均通过。本轮改的是主进程 env 接线，mock 浏览器 e2e 不经 `main.ts`，不纳入本修复验证。

**实测数字**：forge-desktop **484 tests / 478 pass / 3 fail / 3 skipped**（3 条接手前存量，484 = 上轮 481 + 本轮 3）；typecheck exit 0、`git diff --check` exit 0。旧 481/475 已被本轮 484/478 取代。**遗留**：真实报告标题与轮次值生效仍待真机发一次目标验收，当前只证明模板与配置路径已打通。

### 关闭按钮几何断言补强（2026-12-19）

**改了哪些用例 / 文档**

| 测试 / 文档 | 变更 |
|---|---|
| `trackGoalPanel.spec.ts` TRACK-E2E-001 | 新增关闭按钮几何断言：`getBoundingClientRect()` 宽高均 26 且相等；`scrollWidth <= clientWidth`、`scrollHeight <= clientHeight` |
| `GoalTrackerPanel.vue`（产品代码，随本轮一并改） | `.tk-close` 补 `padding: 0; flex: none;`，其余样式与交互不变 |
| `prototypes/goal-tracker-demo.html` | `.tk-close` 同步 `padding: 0; flex: none` 口径 |
| `prd/03_conversation.md` | CV-S15 交互与反馈补充图标按钮显式 `padding: 0` 的界面约定；未新增 AC（归 AC-CV-068） |
| `e2e.md` | TRACK-E2E-001 断言与汇总表补关闭按钮几何项 |
| `changelog.md` | v6.37 补关闭按钮几何修正小节（现象/根因/修复/回归锁） |

**为什么改**：用户报告关闭按钮变形。根因是全局 `button { padding: 6px 14px }` 未被覆盖，固定 26×26 按钮的内容盒被挤成 0、`×` 溢出，实测按钮宽 30px。补一条几何断言防止回归。

**回归项**：TRACK-E2E-002~007（步骤展示、归属、重启恢复、降级、操作区、状态位口径）、forge-ui 全量单测、typecheck；均通过。

**判别性证据**：未修代码上 RED「关闭按钮宽度应为 26，实测 30」（`_pm/forge/close-btn-red-e2e.txt`）→ 修后 GREEN 1 passed（`close-btn-green-e2e.txt`）→ 全套 7 passed（`close-btn-full-e2e.txt`）。实机渲染放大图：`_pm/forge/close-btn-shots/tk-close-8x.png`（26×26 原图 8 倍最近邻放大）与 `tk-head.png`（抽屉头部）。

**实测数字**：forge-ui 单测 **629/629**、typecheck exit 0；e2e `trackGoalPanel` **7 passed（26.0s）**。desktop 数字本轮未变（484/478/3/3）。
