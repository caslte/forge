# 本次测试用例变更说明：CV-S14 目标可见面（v6.41）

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
- 覆盖缺口：v6.41 已实现的 goal 可见面（入口 / 目标模式 / 状态位 / 操作浮窗 / 编辑 / 暂停恢复清除 / 设置 / 终局 details / 几何）此前无测试设计。本次按 PRD 功能点逐条落到 unit / api / e2e，重点覆盖 QA 的 3 个 P0（状态机与入口、设置读写、终局 details 断链）及相关 P1。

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
| `changelog.md` | v6.42 补「无 todo 空态不显示引导文案 / 空步骤区」 |

**为什么改**：用户裁定「目标进行中就够了，没有步骤时后面这段不要显示」——原空态引导文案「目标进行中，暂无步骤；可让模型先拆步（它会用 todo 把目标拆成 3–8 步并逐步更新）」整段移除，连同空步骤区 / 进度条一起不渲染；有步骤时清单 / 完成数 / 进度条行为不变。

**回归项**：TRACK-E2E-002（有步骤全量展示）、003（步骤归属）、004（重启恢复 / 竞态）、006（操作区兼容）、007（状态位口径）均复跑通过；typecheck exit 0。判别性证据：改前 4 条用例因 `.empty-hint` 可见而失败（Expected 0 / Received 1），改后 7 passed。

**实测数字**：e2e `trackGoalPanel` **7 passed（35.0s）**；当轮（空态文案移除）未改单测代码，四包单测数字沿用再上一轮 QA 返工快照（ui 627 / core 609 / extensions 109 / desktop 472·466·3·3）——该快照已被本文件中文化段的 **ui 629 / desktop 481·475·3·3** 取代。

### 完成报告中文化同步（2026-12-19）

**改了哪些用例 / 文档**

| 测试 / 文档 | 变更 |
|---|---|
| `piGoalSummaryTemplate.test.ts`（新增，desktop） | `ensureGoalSummaryTemplate` 8 条（后续轮次扩为 12 条，见「完成报告标题字号迁移」）：缺省写模板 + `completionSummary.template`、保留未知键、用户自定义优先、损坏 JSON 不动、未注入 agentDir 不执行 |
| `createForgeCore.test.ts` | 追加 1 条启动接线回归：仅显式注入 agentDir 时维护模板（33 → 34 例） |
| `goalToolDetails.test.ts` | 追加 2 条英文前缀剥离断言（7 → 9 例）：`Goal complete:` / `Goal blocked:` / `Goal waiting:`（大小写不敏感、多空格）在摘要中被剥离、中文保留、非 goal 工具不处理 |
| `goalVisibleSurface.spec.ts` GOAL-E2E-008 | 三个终局工具摘要带英文前缀，断言行摘要与展开正文都不出现、中文仍在；`emitTool` 增加可选 `summary` 参数 |
| `prd/03_conversation.md` | CV-S14 终局卡片补中文化规则、AC-CV-064 补去前缀 + 中文模板口径（复用现有 AC，未新增编号） |
| `coverage-matrix.md` | pi-goal.json 数据关系网实体补 `completionSummary.template` 写入方；AC-CV-064 直接断言与覆盖基线补中文化；新增 U-CV-039、BC-CV-012；GOAL-E2E-008 场景描述同步 |
| `e2e.md` | GOAL-E2E-008 正文与汇总表同步英文前缀断言与 RED/GREEN 证据路径 |
| `changelog.md` / `test/index.md` / `db/schema.md` / `api/03_conversation.md` | 数字更新到 ui 629 / desktop 481·475·3·3、e2e goalVisibleSurface 9 passed；补 completionSummary.template 说明 |

**为什么改**：用户要求完成报告用中文、不要英文——两处英文显示口径（工具行 `Goal complete:` 等前缀、完成报告默认英文标题）都要有可复现的失败用例锁住；同时用单测锁住「不覆盖用户自定义配置 / 不写系统 `~/.pi` / 损坏 JSON 不动」三个副作用边界。

**回归项**：`goalToolDetails.test.ts` 原 7 条、`createForgeCore.test.ts` 原 33 条、GOAL-E2E-008 原证据行断言、goalVisibleSurface 整组 9 条、四包单测与 typecheck 全量回归；均复跑通过。

**实测数字**：forge-ui **629/629**、forge-desktop **481 tests / 475 pass / 3 fail / 3 skipped**（3 条接手前存量，481/475 为此时点快照）；`goalVisibleSurface` **9 passed（28.9s）**、trackGoalPanel 7 passed；typecheck exit 0、`git diff --check` exit 0。RED/GREEN 原始输出见 `C:\works\ai_work\_pm\forge\goal-completion-zh-evidence\`。该 desktop 快照已被后续 env 钉根（484/478）与标题字号迁移（488/482）取代。

### 启动 env 钉根修复同步（2026-12-19）

**改了哪些用例 / 文档**

| 测试 / 文档 | 变更 |
|---|---|
| `piRuntime.test.ts` | 追加 3 条 `applyForgeAgentEnv` 用例：未设置时写入 `PI_CODING_AGENT_DIR` / 外部已设时保留（`??=`）/ 路径原样且不碰 `PI_MEMORY_DIR`；该文件 6 → 9 条，9/9 |
| `prd/03_conversation.md` | CV-S14 完成报告中文化规则补实现前提：模板与 `continuationLimits` 均从 `<userData>/agent` 读、启动须钉根；复用 AC-CV-064/065，未新增 AC |
| `coverage-matrix.md` | 新增 U-CV-040（启动 env 接线覆盖点），挂到 AC-CV-064 覆盖基线；此文档无执行数字（按契约矩阵不记执行状态），数字在下方说明 |
| `changelog.md` | v6.42「目标完成输出中文化」小节补根因说明；desktop 数字更新 484/478/3/3 |
| `test/index.md` | 补本轮变更说明与数字同步 |

**为什么改**：根因是主进程只设了 `PI_MEMORY_DIR`、未设 `PI_CODING_AGENT_DIR`，in-process pi-goal 经 `getAgentDir()` 回落 `~/.pi/agent`，读不到 `<userData>/agent` 的中文模板与轮次设置。必须有可复现用例锁住「未设置写入 / 已设置保留 / 路径原样且不碰 `PI_MEMORY_DIR`」三个边界；进程级只读脚本已证明钉根后 `getAgentDir()` 指向 Forge 自有目录、配置与模板可读、`~/.pi` 无改写。

**回归项**：`piRuntime.test.ts` 原 6 条、desktop 全量 484 条、typecheck、`git diff --check`；均通过。本轮改的是主进程 env 接线，mock 浏览器 e2e 不经 `main.ts`，不纳入本修复验证。

**实测数字**：forge-desktop **484 tests / 478 pass / 3 fail / 3 skipped**（3 条接手前存量，484 = 上轮 481 + 本轮 3）；typecheck exit 0、`git diff --check` exit 0。该快照后续又被标题字号迁移更到 488/482。**遗留**：真实报告标题与轮次值生效仍待真机发一次目标验收，当前只证明模板与配置路径已打通。

### 关闭按钮几何断言补强（2026-12-19）

**改了哪些用例 / 文档**

| 测试 / 文档 | 变更 |
|---|---|
| `trackGoalPanel.spec.ts` TRACK-E2E-001 | 新增关闭按钮几何断言：`getBoundingClientRect()` 宽高均 26 且相等；`scrollWidth <= clientWidth`、`scrollHeight <= clientHeight` |
| `GoalTrackerPanel.vue`（产品代码，随本轮一并改） | `.tk-close` 补 `padding: 0; flex: none;`，其余样式与交互不变 |
| `prototypes/goal-tracker-demo.html` | `.tk-close` 同步 `padding: 0; flex: none` 口径 |
| `prd/03_conversation.md` | CV-S15 交互与反馈补充图标按钮显式 `padding: 0` 的界面约定；未新增 AC（归 AC-CV-068） |
| `e2e.md` | TRACK-E2E-001 断言与汇总表补关闭按钮几何项 |
| `changelog.md` | v6.42 补关闭按钮几何修正小节（现象/根因/修复/回归锁） |

**为什么改**：用户报告关闭按钮变形。根因是全局 `button { padding: 6px 14px }` 未被覆盖，固定 26×26 按钮的内容盒被挤成 0、`×` 溢出，实测按钮宽 30px。补一条几何断言防止回归。

**回归项**：TRACK-E2E-002~007（步骤展示、归属、重启恢复、降级、操作区、状态位口径）、forge-ui 全量单测、typecheck；均通过。

**判别性证据**：未修代码上 RED「关闭按钮宽度应为 26，实测 30」（`_pm/forge/close-btn-red-e2e.txt`）→ 修后 GREEN 1 passed（`close-btn-green-e2e.txt`）→ 全套 7 passed（`close-btn-full-e2e.txt`）。实机渲染放大图：`_pm/forge/close-btn-shots/tk-close-8x.png`（26×26 原图 8 倍最近邻放大）与 `tk-head.png`（抽屉头部）。

**实测数字**：forge-ui 单测 **629/629**、typecheck exit 0；e2e `trackGoalPanel` **7 passed（26.0s）**。desktop 数字本轮未变（484/478/3/3）。

### 完成报告标题字号迁移（2026-12-19）

**改了哪些用例 / 文档**

| 测试 / 文档 | 变更 |
|---|---|
| `piGoalSummaryTemplate.test.ts` | 标题断言由 `## 目标` 等改为 `**目标**` 等加粗正文（并断言不再出现 `##` 分节标题）；新增 4 条迁移用例：旧默认（`##` 版）→ 升级为新默认；CRLF+首尾空白旧默认 → 仍升级；用户自定义（带 `##` 标题）→ 逐字节保留；已是新默认 → 不改写（mtime 不变）。8 → 12 条 |
| `piGoalSummaryTemplate.ts`（产品代码，随本轮一并改） | `GOAL_SUMMARY_TEMPLATE_ZH` 五个分节标题改为 `**X**`；旧 `##` 版保留为 `GOAL_SUMMARY_TEMPLATE_ZH_LEGACY` 仅作识别；`ensureGoalSummaryTemplate` 增加「等于旧默认（忽略 CRLF/首尾空白）则升级、已是新默认不动、其它内容永远不动」 |
| `prd/03_conversation.md` | CV-S14 完成报告规则与 AC-CV-064 补「标题以标准字号加粗正文呈现、非 Markdown 标题；旧默认自动升级」；未新增 AC |
| `coverage-matrix.md` | U-CV-039 扩为模板落盘 + 迁移（12 条），BC-CV-008 测试路径、AC-CV-064 覆盖基线同步 |
| `changelog.md` / `test/index.md` | 补本轮说明；desktop 数字 488/482/3/3 |

**为什么改**：用户反馈完成报告分节标题字号太大。模板是给模型的提示词，`## 目标` 被照抄后渲染为大号 h2；改为 `**目标**` 即标准字号加粗。已有实例的模板需要自动升级，同时不得覆盖用户改过的模板。

**回归项**：模板缺省落盘、pi-goal.json 读写（未知键/损坏 JSON/用户自定义 template）、`createForgeCore` 接线、desktop 全量、typecheck；均通过，3 条存量失败不变。

**迁移演练（独立脚本，临时目录）**：`[旧默认] ensure 后 === 新默认: true | 含 ## 标题: false`；`[用户自定义] 字节不变: true`；`[已是新默认] mtime 不变: true`。原始输出 `C:\works\ai_work\_pm\forge\heading-drill.txt`。

**实测数字**：forge-desktop **488 tests / 482 pass / 3 fail / 3 skipped**（3 条接手前存量，488 = 上轮 484 + 本轮 4）；typecheck exit 0、`git diff --check` exit 0。RED「does not provide an export named 'GOAL_SUMMARY_TEMPLATE_ZH_LEGACY'」（`_pm/forge/heading-red-desktop.txt`）→ GREEN 12/12（`heading-green-desktop.txt`）。真实 agentDir 的迁移由重启后程序执行，本轮未触碰。

### 步骤区圆圈/连线几何断言（2026-12-19）

**改了哪些用例 / 文档**

| 测试 / 文档 | 变更 |
|---|---|
| `trackGoalPanel.spec.ts` TRACK-E2E-002 | 新增几何断言：圈心 x 两两差 ≤0.5px；每段 `.step-line` 与上圈底边、下圈顶边的竖向间隙 ≤1px；线心与圆心 x 差 ≤0.5px；完成段连线颜色不同于普通段。汇总式断言一次输出全部违规项 |
| `GoalTrackerPanel.vue`（产品代码，随本轮一并改） | 步骤几何收敛为 `.steps` 上的 CSS 变量（`--mk-size`/`--step-pad-x`/`--step-pad-y`/`--step-gap`/`--mk-offset-y`/`--step-line-w`），`.step-line` 用 `calc()` 从圈底连到下一圈顶；`.step.current` 边框改 `inset box-shadow` 不占位 |
| `prototypes/goal-tracker-demo.html` | 同步同一变量口径与 `inset box-shadow` 高亮 |
| `prd/03_conversation.md` | CV-S15 交互与反馈补「圈同轴、线连续且对准圆心、高亮不挤动」；未新增 AC（归 AC-CV-069） |
| `e2e.md` / `coverage-matrix.md` / `changelog.md` | TRACK-E2E-002 正文与索引、AC-CV-069 覆盖基线、changelog v6.42 同步 |

**为什么改**：用户截图反馈步骤圆圈没对齐、连线是断的。根因是写死像素的线定位与当前行边框占位；修复后用几何断言锁住，防止回归。

**回归项**：TRACK-E2E-001/003~007、forge-ui 全量单测、typecheck；均通过。

**判别性证据**：未修 CSS 上 RED 汇总「圆圈 1 与圆圈 0 偏差 1.00px」「线段 0/1 与下圈顶边间隙 11.00px」（`_pm/forge/steps-align-red-e2e.txt`）→ 修后 GREEN 1 passed（`steps-align-green-e2e.txt`）→ 全套 7 passed（`steps-align-full-e2e.txt`）。实机渲染放大图：`_pm/forge/steps-align-shots/steps-3x.png`。

### Goal 气泡顺序：system 消息不再渲染成工具行（2026-12-19）

**改了哪些用例 / 文档**

| 测试 / 文档 | 变更 |
|---|---|
| `loadPiSessionHistory.test.ts` | 新增 1 条：system（content 空、带 sections）+ user(`/goal …`) + toolResult(todo) 的转录 → 历史必须为 `[user, tool]`，且无无名字工具行；12 → 13 条 |
| `loadPiSessionHistory.ts`（产品代码，随本轮一并改） | `message.role === 'system'` 直接跳过；`toolResult` 仍映射为 tool，compaction 分隔标记（单独构造的 `role:'system' + compacted`）不受影响 |
| `coverage-matrix.md` | 新增 U-CV-041（挂 AC-CV-011 历史装载） |
| `changelog.md` / `test/index.md` | 补本轮说明；desktop 数字 489/483/3/3 |
| `e2e.md` | 已评估，无需调整：缺陷在 desktop 历史加载层，mock 浏览器 e2e 不经过该层，无法构造判别性 RED |
| `prd/03_conversation.md` | 已评估，无需调整：这是显示缺陷（system 消息被误当工具），不改变任何 AC 口径 |

**为什么改**：用户截图反馈「发了一个目标，上面飘出一个气泡」。真实转录 `forge-de08a2b2-….jsonl` 中 entry[6] 是 pi 每个会话开头写入的 `role:"system"` 消息、entry[7] 才是目标用户消息；`loadPiSessionHistory.ts` 把非 user/assistant 角色一律当 tool，system 就渲染成无名字、无正文的已完成「工具」行，历史回填后排到 Goal 气泡之前。实时 `todo` 工具行会显示「更新任务清单」并有正文，与截图不符，故该行只能是 system 消息。

**回归项**：`loadPiSessionHistory.test.ts` 原 12 条（含压缩口径 U-CV-026）、desktop 全量、CV-S09 排队派发相关用例、typecheck、`git diff --check`；均通过，3 条存量失败不变。

**判别性证据**：未修代码上 RED `AssertionError [ERR_ASSERTION]: system 消息不得出现在历史里；用户消息必须在工具行之前`，actual `[{role:'tool',content:''}, {role:'user',content:'/goal 循环1-5'}, {role:'tool',content:'Created #1'}]`（`C:\works\ai_work\_pm\forge\goal-bubble-order-evidence\red-history-system.txt`）→ 修后 GREEN 13/13（`green-history-system.txt`）。探索过程中另以 mock e2e 实测：草稿态发 `/goal` 后正常顺序为 `[Goal 气泡, FORGE 工具行]`，证明 UI 实时链路本身不反序；反序只发生在历史加载层。

**实测数字**：forge-desktop **489 tests / 483 pass / 3 fail / 3 skipped**（3 条接手前存量，489 = 上轮 488 + 本轮 1）；typecheck exit 0、`git diff --check` exit 0。

**实测数字**：forge-ui 单测 **629/629**、typecheck exit 0；e2e `trackGoalPanel` **7 passed（44.4s）**。desktop 数字本轮未变（488/482/3/3）。

---

## 本次测试用例变更说明 · CV-S15 顶部灵动岛（2026-12-21，设计已随实现同步）

- 关联任务卡：`C:\works\ai_work\_pm\forge\island-docs-sync-20261221.md`
- 关联 PRD：`docs/prd/03_conversation.md` → CV-S15 目标跟踪（顶部灵动岛），AC-CV-068~083
- 设计源：`prototypes/goal-island-v8.html`（用户拍板最终稿）
- 边界：仅测试设计（docs/**），未改任何测试代码、未改产品代码、未提交、未重启 51731

### ① 改了哪些用例 / 文档

| 文件 | 变更 | 新增用例 ID |
|---|---|---|
| `prd/03_conversation.md` | CV-S15 由「右侧抽屉」重写为「顶部灵动岛」：定位（iPhone 灵动岛式多功能提示窗、只管当前会话、只展示不存状态不调度）、条目（需处理请求 → 目标 → 任务）、统一容器与等宽行、手风琴、替换四处旧入口；AC-CV-068~076 按新形态改写或继续适用，新增 AC-CV-077~083 | AC-CV-077~083 |
| `03_conversation/coverage-matrix.md` | CV-S15 数据关系网重写（8 实体，含 ask / 目标裁决 / 岛高度三条新流）、验证关系网扩到 16 条 AC、边界契约新增 BC-CV-012/013；覆盖基线 16 条 AC 逐条填必测 / Unit·API·E2E ID / 关联验证 ID / 边界契约 ID | AC-CV-077~083、U-CV-042/043、A-CV-023 |
| `03_conversation/coverage-matrix.md` | 新增 unit 2 条（`islandEntries.test.ts` 7 例、`islandAsk.test.ts` 12 例）、api 1 条（`goal/uiReply` 契约）、e2e 9 条索引 | U-CV-042/043、A-CV-023、ISLAND-E2E-001~009 |
| `03_conversation/e2e.md` | 新增「CV-S15 目标跟踪 · 顶部灵动岛」段：流程图改写、ISLAND-E2E-001~009 正文（前置/数据、操作、断言、负向、证据/可自动化）、旧用例去向表；覆盖汇总表替换 TRACK-E2E-001~007 | ISLAND-E2E-001~009 |
| `03_conversation/test-cases-change-log.md` | 本段（本次变更说明） | — |
| `index.md` / `changelog.md` | 模块状态与数字更新；changelog 新增灵动岛小节 | — |
| `api/03_conversation.md` / `db/forge-store/schema.md` | 已评估，无需调整（理由见交付说明） | — |

### ② 为什么改

- **形态变更**：用户拍板灵动岛 v8 为最终设计稿——「多目标和任务是一个整体而不是几个个体，统一折叠，点击每条展开对应的」。原 v8 之前的实现形态是右侧抽屉，本轮生产代码已接入顶部灵动岛并移除右侧抽屉、输入框上方 TodoPanel、`AskUserQuestionPanel`、`GoalDialog` 四处挂载；测试设计必须与实现口径一致，否则 QA 会按旧口径验收。
- **职责变更**：灵动岛从「只跟目标」扩为「需要用户看一眼的多功能提示窗」，新增需处理请求条目（ask_user 提问、目标确认/输入/选择弹窗）。这两类载荷此前由独立面板承载，承载位迁移后必须有对应的交互与回填用例，否则「点选项没反应」「提交后条目不消失」这类问题无回归锁。
- **门禁要求**：用户硬规矩「任何模块开发或调整动手前必须评估测试用例影响，需要时用 `gen-doc-test-cases` 更新业务测试设计」，故本次按该 Skill 流程重写第 0 步业务关系网（数据关系网 + 验证关系网），并给出覆盖基线与变更说明。
- **旧「抽屉」表述清理**：PRD 与测试文档中与抽屉形态绑定的表述已随实现改写，保留的历史对比均标注「原右侧抽屉（已移除）」。

### ③ 哪些是回归项（本次未改、但共享同一份数据 / 通道，优先级不低于 P1）

| 回归用例 / 功能 | 关联功能 | 共享数据 / 通道 | 回归理由 |
|---|---|---|---|
| 目标状态位（AC-CV-075 / GOAL-E2E-003） | 状态位文案与点击 | `goal/status` 状态串解析 | 状态位点击行为从「开抽屉」改为「展开岛内目标行」，但状态词口径、完成隐藏（R04）不得变 |
| 目标操作命令（AC-CV-074 / GOAL-E2E-004/006） | 编辑/暂停/恢复/清除 | 斜杠命令 + `conversation/cancelStream` | 岛内目标卡复用同一套命令与取消流时序守卫，不得新写一条写通道 |
| ask 回填链路（AC-CV-078 / A-CV-016） | 问卷作答回填 | `askUserQuestion/reply` RPC | 承载 UI 从独立面板迁到岛内卡，回填载荷与 lease 语义不得变 |
| 目标裁决回填（AC-CV-078 / A-CV-023） | 目标弹窗回填 | `goal/uiReply` RPC | 原 GoalDialog 迁到岛内请求卡，四种 kind 的回填值形态不得变（漏登记=点确定无反应） |
| 任务快照读取（AC-CV-069/072 / A-CV-021） | 步骤来源 | `conversation/getTodoSnapshot` + 转录 `rpiv-todo-state` | 岛内任务卡改读全量，**不得套 `selectVisibleTasks`**（会藏掉上一轮已完成项） |
| TodoPanel 自动隐藏语义（AC-CV-081） | 任务行可见性 | 同一份 todoSnapshot | 「全部完成自动隐藏、新任务重现」原由 TodoPanel 承担，迁到岛内任务行后口径不变 |
| 迟到响应守卫（AC-CV-072） | 会话切换隔离 | 快照拉取的代次守卫 | 切会话时在途响应不得污染新会话，迁到岛内后仍须成立 |
| CV-S12 问卷既有用例（E-CV-026~028） | 问卷面板 | ask 请求事件与回填 | 本轮只迁移承载位，问卷既有断言仍应通过 |
| 历史装载（AC-CV-011 / U-CV-041） | 会话切换 | 会话转录 | 岛的任务行按 sessionId 隔离，依赖历史装载不串会话 |
| 消息区滚动（AC-CV-011） | 滚动位置 | 消息区 padding 与 scrollTop | 岛高变化引起的动态下推不得把内容顶离底部，也不得在上滚阅读时强制拉底 |

### 本次新增（非回归，首随灵动岛形态设计）

- ISLAND-E2E-001~009：容器与行、手风琴、任务卡、目标卡操作、ask 请求、目标裁决、优先级、布局、旧入口移除。
- U-CV-042（行构建与可见性，7 例）、U-CV-043（ask 逐题作答与提交载荷，12 例）、A-CV-023（`goal/uiReply` 契约）。
- AC-CV-077~083：手风琴、请求条目、请求退场与优先级、目标行与目标卡、任务行可见性、布局与动态下推、旧入口移除。

### 数字与来源

- forge-ui 全量单测 **661/661**（合并远端后）、forge-core **609/609**、forge-extensions **109/109**、forge-desktop **502 tests / 499 pass / 0 fail / 3 skipped**；typecheck exit 0（来源：QA 复核 2026-12-21 独立复跑，合并提交 `540495f` 之后；后续如再变以最终为准）。
- e2e：ISLAND-E2E-001~010（含 002b / 004b / 010）已全部落地并执行——`island.spec.ts` **13 passed（45.0s）**、五个相关 spec 合并 **49 passed（1.9m）**、`islandEntries.test.ts` **13/13**（来源同上）。
- 旧 TRACK-E2E-001~007 的历史数字（`trackGoalPanel` 7 passed）属抽屉形态，随 spec 删除不再作为当前口径。

---

## 本次口径修正 · CV-S15 顶部灵动岛（2026-12-21，只改文档口径，未增删用例）

- 来源：项目经理 2026-12-21 派单「两处文档口径修正」（只改 docs，不改代码、不改 e2e）。

### ① 改了哪些

| 文档 | 位置 | 改动 |
|---|---|---|
| `prd/03_conversation.md` | CV-S15 业务规则「条目一：需处理请求」、AC-CV-079 | 「多条请求按到达顺序排列」→「**需处理请求内部：提问优先于目标裁决，同类之间按到达顺序**」，并注明理由 |
| `prd/03_conversation.md` | CV-S15 业务规则「布局」、AC-CV-082 | 「岛位于对话区顶部居中，不遮顶栏与输入框」→「岛**上移到对话顶栏那一行**（岛顶 = 顶栏顶），居中且不压顶栏按钮、不遮输入框」；下推口径写明「岛超出顶栏下沿的部分 + 14px」；补几何基准数字 |
| `03_conversation/e2e.md` | ISLAND-E2E-005、ISLAND-E2E-007 断言 + 新增「排序口径」说明 | 请求内部排序改为「提问 > 目标裁决、同类按到达序」，并在 ISLAND-E2E-007 下注明产品理由与实现依据 |
| `03_conversation/e2e.md` | ISLAND-E2E-008 断言 + 新增「几何基准」「消息区留白与净间距」「口径提示（给 QA）」三条 | 岛顶贴顶栏顶（实测 46）、padTop 与净间距**按公式推导**（伸出顶栏下沿恒 14；全在顶栏带内 padTop 回落 18）、1024 岛宽 292.5 |
| `03_conversation/e2e.md` | 覆盖汇总表 ISLAND-E2E-007 / 008 两行；GEOM 段 CV-S15 迁移说明 | 同步为新口径 |
| `03_conversation/coverage-matrix.md` | CV-S14 浮窗几何段的 CV-S15 迁移说明、AC-CV-079、AC-CV-082、ISLAND-E2E-007、ISLAND-E2E-008 | 同步为新口径 |

### ② 为什么

- **请求排序**：实现里 `buildIslandRows`（`packages/forge-ui/src/utils/islandEntries.ts`）固定按 `ask → goal-request → goals → task` 出行，即 ask 提问恒在目标裁决之上。产品决定**保持实现**，理由是**提问有时限**（倒计时到点自动处理），比目标裁决更急。原文档写「多条请求按到达顺序排列」与实现对不上，QA 按旧口径会判成缺陷。
- **几何口径**：岛已从「贴顶栏下沿」上移到「对话顶栏那一行」（`.island-root` 为 `top:0` + `translateY(-topOffsetPx)`，`topOffsetPx` = 顶栏高，见 `ConversationView.vue` 的 `measureIslandAnchors` / `islandPadPx`）。原文档写「不遮顶栏」，而新形态下岛与顶栏同带、只避开左右按钮簇，描述必须改写，否则「岛压在顶栏上」会被误判为缺陷。

### ③ 回归项

| 回归项 | 关联 | 说明 |
|---|---|---|
| 手风琴与展开态复位（AC-CV-077） | ISLAND-E2E-002 | 排序口径与几何改写不动展开/收起语义 |
| 请求回填链路（AC-CV-078 / A-CV-016 / A-CV-023） | ISLAND-E2E-005/006 | 只改行序口径，回填载荷与 `askUserQuestion/reply`、`goal/uiReply` 一行未改 |
| 消息区滚动（AC-CV-011） | ISLAND-E2E-008 | 下推量公式改为「超出顶栏下沿部分 + 14」，贴底重钉底 / 上滚补偿不得变 |
| 目标行与旧入口移除（AC-CV-075/083） | ISLAND-E2E-009 | 点岛内目标行展开目标卡；状态位移除不改回填链路 |

### 数字与来源

- 几何基准数字（岛顶 46 / 上移量 = 顶栏高 43 / 单行收起 岛高 36 / 多行收起 岛高 104 / 展开 岛高 134 / padTop 18·75·105 / 净间距 25·14·14 / 1024 岛宽 292.5）**来自项目经理转达的生产接入最终交付陈述与 e2e 实测**，本设计文档不自行重测。
- 文档明确：**净间距不是常量、按公式推导**——`belowToolbar = max(0, 岛高 − 上移量)`，`padTop = belowToolbar > 0 ? belowToolbar + 14 : 18`（实现 `ConversationView.vue` 的 `islandPadPx`）。岛体**伸出顶栏下沿**（岛高 > 43）时净间距**恒 14**（多行收起 104 → padTop 75；展开 134 → padTop 105）；岛体**完全落在顶栏带内**（岛高 ≤ 43，如单行收起 36）时**不下推**、padTop 回落 18、净间距 **25**。QA 按公式核验，**不得拿 25 或 14 单独当通用标准**。
- **2026-12-21 二次修正**：初版曾把「岛底到首条消息净间距」写成常量 14，与实现不符——收起态未必是单行（ISLAND-E2E-008 中途注入 ask 请求，岛收起后仍多行，实测岛高 104、padTop 75、净间距 14）；单行收起时净间距为 25。已改为「按公式推导 + 三种情形期望值」，并同步 PRD AC-CV-082、`coverage-matrix` 的迁移说明 / AC-CV-082 / ISLAND-E2E-008 三处。
---

## 本次口径修正 · 与最终实现收口（2026-12-21：口径同步 + 登记新增 ISLAND-E2E-002b）

QA 复核 `540495f` 指出「PRD / 测试设计与最终实现没收口」，本轮按实现把三处口径改准；随后 QA 复评 `413e974` 又**新增一条用例 ISLAND-E2E-002b**（长目标「展开全文」+ 快照迟到不塌陷），并给 ISLAND-E2E-002 增补「点岛外收起后行仍在」，本节一并登记。

### ① 改了哪些

| 文件 | 位置 | 改动 |
|---|---|---|
| `prd/03_conversation.md` | CV-S14「状态位」 | 加注：2026-12-21 起输入框侧不再渲染该运行态状态位（改由 CV-S15 岛内目标行表达），本段保留历史口径 |
| 同上 | CV-S15「旧入口替换」 | 「状态位保留、点击展开岛内目标行」→「运行态状态位移除（`hide-status-chip`、非目标模式 `showChip` 恒 false），目标模式「目标」标记保留；点岛内目标行展开目标卡」 |
| 同上 | AC-CV-069 | 「completed ✓ / in_progress ● / pending ○」→「已完成显 ✓、未完成显步骤编号，标签 完成/当前/待办」 |
| 同上 | AC-CV-075、AC-CV-083 | 状态位口径改为「岛内目标行 + 输入框状态位移除（非目标模式 `.goal-chip` 计数为 0）」 |
| `test/03_conversation/coverage-matrix.md` | 数据关系网 `goal/status` 行；验证关系网 AC-CV-068/069/074/075/080/083；覆盖基线 AC-CV-069/075/083；ISLAND-E2E-003/009 | 同上口径同步 |
| `test/03_conversation/e2e.md` | ISLAND-E2E-003 断言、ISLAND-E2E-009（标题/操作/断言/负向）、覆盖汇总表 009 行、GOAL-E2E-004 前置与操作、GOAL-E2E-006 负向、业务关系网流程图与「谁发起」 | 节点形态与状态位口径同步；补「非目标模式 `.goal-chip` 计数为 0」断言 |
| `changelog.md` | 「替换的四处旧入口」「布局」「验证」 | 状态位移除、岛上移到顶栏行、验证数字更新 |
| `test/index.md`、本文件 | 数字段 | 661/661 等实测数字 |
| `prd/03_conversation.md` | CV-S15 总述、CV-S15 自检行、CV-S14「操作浮窗」、AC-CV-059 | 「状态位仍只显示状态词 / 点状态位展开」→「岛内目标行只显状态词；**输入框侧运行态状态位已移除**（目标模式的「目标」标记保留）；点岛内目标行展开目标卡」 |
| `test/03_conversation/e2e.md` | GOAL-E2E-003（标题/操作/断言/负向/证据）、覆盖汇总表 GOAL-E2E-003 与 ISLAND-E2E-002 行、旧用例去向表 TRACK-E2E-001 | GOAL-E2E-003 改为「目标状态由岛内目标行呈现」（实际断言：各相位状态词、不显轮次、waiting 原因在目标卡内、输入框侧 `.goal-chip` 为 0、complete 不残留、多会话隔离） |
| `test/03_conversation/coverage-matrix.md` | CV-S15 迁移说明、U-CV-038、AC-CV-068/077/080 覆盖基线 | 同一口径同步；U-CV-038 改为「岛内目标行状态词 + 输入框侧 chip 已移除」 |
| 同上 + `e2e.md` | **新增 ISLAND-E2E-002b**（用例正文 + 覆盖基线行 + 汇总表行）；ISLAND-E2E-002 增补「点岛外收起后行仍在」 | 登记 `413e974` 新增的 002b：长目标（< 240 字但 2 行截断）必给「展开全文」、展开/收起复原、迟到 900ms 快照到达不塌陷；并写明「不得用最多重试 N 次当通过条件」 |
| `changelog.md`、`test/index.md`、本文件数字段 | e2e 数字 | `island.spec` 10 → **11 passed（48.1s）**、六 spec 合并 53 → **54 passed（1.8m）**；并注明新增 002b |

### ② 为什么

- **输入框状态位已被产品移除**：`InstructionInput.vue` 传 `hide-status-chip`，`GoalTools.vue` 的 `showChip` 在非目标模式恒 false（目标模式的「目标」标记走 `goalMode` 分支，仍保留）。岛内目标行已经表达「目标在跑」，输入框再挂一个就是重复表达。文档若继续写「状态位保留、点击展开」，QA 会拿一条永远不过的断言判产品。
- **任务卡节点不是圆点**：`IslandTaskCard.vue` 的 `nodeGlyph` 已完成返回 `✓`、其余返回步骤编号，`nodeLabel` 返回 完成/当前/待办；旧文档的 `●`/`○` 与实现和 v8 原型都不一致。
- **数字过期**：合并 `540495f` 后全量已变为 661/661、`island.spec` 10 passed、六 spec 合并 53 passed，旧文档仍写 646/646 与「ISLAND-E2E 未跑」；`413e974` 返工后又新增 002b，实测变为 **11 passed（48.1s）/ 54 passed（1.8m）**，文档再次过期。
- **新增 002b 的理由**：`413e974` 修了两处 QA 查出的真缺陷——长目标按字数阈值判断导致漏给「展开全文」（P1-2）、目标快照迟到导致已展开卡塌陷（P1-3）。这两条必须有**能失败的**断言兜住，故新增 ISLAND-E2E-002b；原先 e2e 里「最多重试 5 次」的兜底已删除，不能再拿它当通过条件。

### ③ 回归项

| 回归项 | 关联 | 说明 |
|---|---|---|
| 目标操作与取消流时序（AC-CV-059/061/074） | GOAL-E2E-004/006、ISLAND-E2E-004 | 只改承载位置与文案口径，命令语义、`cancelStream` 时序一行未改 |
| 手风琴与展开态（AC-CV-077） | ISLAND-E2E-002 / **ISLAND-E2E-002b** | 点岛内行展开不变；**点岛外收起**（岛仍在）与**快照迟到不塌陷**由 002b 与 002 增补覆盖 |
| 目标卡长文截断判定（AC-CV-080） | ISLAND-E2E-002b | 判定依据从「字数 / 行数阈值」改为「实际 `scrollHeight > clientHeight`」；本轮只登记用例，判定实现见 `413e974` |
| 任务快照投影（AC-CV-069/072/073） | ISLAND-E2E-003 | 只改节点视觉口径，`todoSnapshot` 全量、跨轮已完成、deleted 过滤不变 |
| 布局与下推（AC-CV-082） | ISLAND-E2E-008 | 数字与公式不变，仅措辞与验证数字更新 |

### 数字与来源

- 661/661、609、109、502/499/3 skipped、`island.spec` **11 passed（48.1s）**、六 spec 合并 **54 passed（1.8m）** **均来自 QA 复核 2026-12-21 的独立复跑**（合并提交 `540495f` 之后，含 `413e974` 返工），本设计文档不自行重测；后续如再变以最终为准。
- 状态位移除依据：`packages/forge-ui/src/components/InstructionInput.vue`（传 `hide-status-chip`）、`GoalTools.vue:99-102`（`showChip`）、`e2e/island.spec.ts` ISLAND-E2E-009（断言 `.goal-chip` 计数为 0）。
- 节点形态依据：`packages/forge-ui/src/components/IslandTaskCard.vue:63-72`（`nodeGlyph` / `nodeLabel`）。


---

## 本次测试设计变更 · 测试缺口补齐（2026-12-21，随 `504afb9` / `bae79fa`）

> 说明：本轮 e2e 同时新增了「执行者归属」相关用例（ISLAND-E2E-010）。该功能形态在用户反馈后由「岛顶一排头像」改为**行级执行者归属**，实现与断言以新提交为准，**本轮文档只登记已稳定的部分**，执行者归属的 AC 与用例待新提交落地后按实际 API / 类名 / 断言补登记。**→ 已在下一节「行摘要执行者归属定稿」按最终实现补齐（最终形态：只在行摘要上标、请求行不标、展开卡一律不展示人）。**

### ① 改了什么

| 文件 | 位置 | 改动 |
|---|---|---|
| `test/03_conversation/e2e.md` | **新增 ISLAND-E2E-004b**（真实轮换 goal id）、**ISLAND-E2E-008 断言收紧**、覆盖汇总表加 004b 行并更新 008 行 | 004b：resume（编辑/恢复）保留步骤、未知轮换保守保留、`/goal <新正文>` 新建清空；008：居中偏差、宽度按 `min(360, 92%×可用宽)` 复算（**不能拿 360 硬判**，1024 应为 292.5）、逐个量 `.app-toolbar-btn` 判相交数 0、展开区 46vh 限高内可滚，全部改为**真量 DOM 矩形** |
| `test/03_conversation/coverage-matrix.md` | 覆盖基线新增 ISLAND-E2E-004b 行、更新 008 行 | 同步 004b 的断言要点与 008 的真量口径 |
| `changelog.md`、`test/index.md`、本文件 | 数字段 | 单测 **661 → 664**、`island.spec` **11 → 13 passed（45.0s）**、合并 spec **54 → 49 passed（1.9m，五个 spec 口径）**、`islandEntries.test.ts` **13/13** |

### ② 为什么

- **004b 是补 QA 查出的测试空洞**：原 ISLAND-E2E-004 只用了固定 goal id，编辑/恢复并没有真的换 id，AC-CV-071 的「id 轮换时编辑/恢复保留、新建清空」从未被真正验证。改为从输入框真实发 `/goal resume`、`/goal <新正文>`，并让 `goal/status` 返回不同 id。
- **008 原先只写文字没真量**：名为「顶部居中…卡内限高滚动」却没断言居中、宽度、不压按钮与内部滚动，属 P2 测试空洞。现按产品公式复算宽度，逐个量顶栏按钮矩形判相交数 0，并真量 `scrollHeight > clientHeight` 且 `scrollTop` 可增大。
- **数字过期**：`island.spec` 已由 11 → 13、`@forge/ui` 由 661 → 664（新增 3 条单测）、合并 spec 口径改为五 spec 49 passed。

### ③ 回归项

| 回归项 | 关联 | 说明 |
|---|---|---|
| 布局与下推（AC-CV-082） | ISLAND-E2E-008 | 只把文字断言改为真量矩形，`padTop` / 净间距公式与贴底重钉底、上滚补偿未改 |
| 步骤归属（AC-CV-071） | ISLAND-E2E-004 / **004b** | 004 原有命令与 cancelStream 语义不变；004b 新增真实 id 轮换，验证 `decideGoalStepOwnership` 的新建 / 延续判定 |
| 请求优先级与手风琴（AC-CV-077/079） | ISLAND-E2E-002 / 007 | 行序与展开逻辑未动 |
| 旧入口移除与状态位口径（AC-CV-083/075） | ISLAND-E2E-009 | `.goal-chip` 仍为 0，输入框侧不残留运行态状态位 |

### 数字与来源

- **664/664**（@forge/ui）、**13/13**（`islandEntries.test.ts`）、**13 passed（45.0s）**（`island.spec.ts`）、**49 passed（1.9m）**（五个 spec 合并）来自 `504afb9` / `bae79fa` 的实测交付；后续如再变以最终为准。
- 004b 实现依据：`goalTodoTracker.ts:decideGoalStepOwnership`（id 变化时只有明确「新建」才 reset，`markGoalEditResume` 标记的延续保守保留）。
- 008 宽度依据：`.island{width:min(360px,92%)}`，92% 作用在「扣掉顶栏按钮安全边距后的可用宽」上；1366 下实测 360、1024 下 292.5。

## 本次测试设计变更 · 行摘要执行者归属定稿（2026-12-21，随 `d22b1b2` / `4fc449c`）

> 说明：上一节（测试缺口补齐）里写的是「执行者归属待新提交落地后按实际 API 补登记」。本轮两次返工后形态定稿——**只在条目行摘要上标执行者，展开卡里一律不展示人，不做岛顶头像条**——现按 `d22b1b2`（行级归属）+ `4fc449c`（撤掉展开卡里的人）的实际实现补登记。上一节的数字（664 / 13-13 / 45.0s / 1.9m）由本节取代。

### ① 改了什么

| 文件 | 位置 | 改动 |
|---|---|---|
| `prd/03_conversation.md` | 功能点概览 CV-S15 行、业务规则、验收标准 | 概览表补「执行者归属只在行摘要上标」；业务规则新增「执行者归属（只在行摘要上标）」一条（请求行不标、展开卡不展示人、宿主传入、未传回退 π、多 Bot/群待实体接入）；**新增 AC-CV-084**（编号经 grep 确认，docs/prd 内最高占用原为 AC-CV-083） |
| `prd/03_conversation.md` | 映射表与自检说明 | CV-S15 映射扩为 `AC-CV-068~084`（17 条），自检结论同步并注明两次返工的最终形态 |
| `test/03_conversation/e2e.md` | **新增 ISLAND-E2E-010 全节**、覆盖汇总表加行、CV-S15 章首关联 AC 范围 | 010 断言：无条目 `.iowner` 为 0；目标行/任务行各 1 枚 π（`.iavatar` 16px 且在行矩形内）；请求行 0 枚且三行并存全岛恰好 2 枚；**展开目标卡与任务卡内 `.iavatar` 均为 0 且不含「执行者」**；展开不改变行摘要；头像全在岛内、与顶栏按钮相交 0、首条消息在岛底之下；1024 不横向溢出且头像完整可见 |
| `test/03_conversation/coverage-matrix.md` | 数据关系网、验证关系网、覆盖基线、unit、e2e 五处 | 数据关系网新增「行摘要执行者 `owner`」实体（9 实体）；验证关系网新增 AC-CV-084（含连带与反向断言）；覆盖基线新增 AC-CV-084 行；unit 新增 **U-CV-044**（owner 相关 4 例）；e2e 表新增 ISLAND-E2E-010 行 |
| `changelog.md`、`test/index.md`、本文件 | 数字段 | `@forge/ui` **664 → 665**、`islandEntries.test.ts` **13/13 → 14/14**、`island.spec` **13 passed（45.0s → 46.3s）**、合并五 spec **49 passed（1.9m → 1.8m）**；关系网口径 8 实体 / 16 条 AC → **9 实体 / 17 条 AC**，覆盖基线 → `AC-CV-068~084`，e2e → `ISLAND-E2E-001~010` |

### ② 为什么

- **形态两次返工，文档必须跟着改，否则就是「文档写一套、代码跑一套」**：首版按「岛顶一排头像」写（已在 `38948ae` 前撤回），用户当场否决——一排头像只说明「有人在干」，看不出「谁在干哪一件」；改成行级归属后又收一次——展开卡里的人太多余，「只要知道谁大概在干什么事就可以」。定稿即「只在行摘要」。
- **AC 编号先核占用再取**：grep `docs/prd` 全量 AC-CV-07x/08x，最高为 AC-CV-083，故 AC-CV-084 未占用。
- **执行者不是岛自己推断的**：`owner` 由宿主按会话传入（当前单引擎 = `defaultIslandOwner()` 的 1 枚 π），`rowOwner()` 对请求行返回 `null`。这条必须在 AC 里写清，否则后面接多 Bot / 群时容易被误改成「岛去猜谁在干活」。
- **数字过期**：实现新增 4 条 owner 单测（`defaultIslandOwner` 回退 / `avatarLabel` 取首字符 / 目标行与任务行带 owner 且请求行不带 / 未传 owner 回退 π，与 U-CV-044 对齐），`@forge/ui` 664 → 665、`islandEntries.test.ts` 13 → 14；`island.spec.ts` 的 010 用例原先按已撤回的岛顶形态写，本轮改写为「行级归属 + 展开卡负向断言」。
- **负向断言是本轮的重点**：执行者「不该出现在哪里」（岛顶、展开卡内、请求行）比「该出现在哪里」更容易回退，故 010 里对这三处都做了计数为 0 / 不含「执行者」的负向锁。

### ③ 回归项

| 回归项 | 关联 | 说明 |
|---|---|---|
| 目标卡内容（AC-CV-080） | ISLAND-E2E-004 / 002b / 010 | 撤掉的只是「已运行」旁的执行者，目标全文 2 行 + 展开全文、相位按钮、卡内无步骤均未动 |
| 任务卡步骤与描述区（AC-CV-069） | ISLAND-E2E-003 / 010 | 撤掉的只是卡顶「执行者」与节点级头像；步骤轨道 3 节点、点节点切描述、默认当前步不变 |
| 布局与动态下推（AC-CV-082） | ISLAND-E2E-008 / 010 | 岛高变化仍走既有 `height-change`；010 复量「头像全在岛内 / 与顶栏按钮相交 0 / 首条消息在岛底之下 / 1024 不溢出」 |
| 请求行与手风琴（AC-CV-077/079） | ISLAND-E2E-002 / 005 / 007 / 010 | 请求行不标执行者是新增约束；行序、自动展开、单开合逻辑未动 |
| 旧入口移除与状态位口径（AC-CV-083/075） | ISLAND-E2E-009 | `.goal-chip` 仍为 0，输入框侧不残留运行态状态位 |

### 数字与来源

- **665/665**（@forge/ui）、**14/14**（`islandEntries.test.ts`）、**13 passed（46.3s）**（`island.spec.ts`）、**49 passed（1.8m）**（五个 spec 合并）来自 `4fc449c` 的实测交付（typecheck 0）；后续如再变以最终为准。
- 实现依据：`islandEntries.ts` 的 `IslandAvatar` / `defaultIslandOwner()` / `avatarLabel()` / `rowOwner()` / `buildIslandRows` 的 `owner`；`GoalIsland.vue` 行摘要 `.iowner > .iavatar + .oname`（16px、`working` 绿环、`@media (max-width:1100px)` 隐藏 `.oname`）；`ConversationView.vue` 传 `islandOwner = defaultIslandOwner()`。
- 几何依据（`island-owner2-geometry.txt`）：1440 / 1024 展开任务卡均 `ownerCount: 2`（`top=56` / `top=90.5`、16×16、文字均 `π`）、`insideIsland: true`、`btnOverlap: 0`、首条消息 `top=260` > 岛底 `246`、1024 岛宽 `292.5`、`docScrollW=1024`、console errors `[]`。
