# 会话管理 · P3a 增量 覆盖矩阵（模块 02 增补：三线 UI）

> 模块：02 会话管理（FORGE-009 / P3a 增量：新建三线浮层 / 左侧栏三线导航 / 搜索 / 归档折叠 / 多会话并发未读）
> 来源：P0 契约 `docs/plan/mvp-bot-org-p0-contract.md` §2.1、§2.4、§8.4；`docs/api/02_session.md`、`docs/api/14_bot_group_topic.md`、`docs/api/13_agent.md`；
> 原型 `prototypes/bot-org-v2.html` 与 `_pm/forge/bot-org-prototype-shots/delivery-v2.md` 六段旅程 ①⑤⑥
> 状态：FORGE-020（2026-12-23）把左栏由「会话 / Bot / 群」三个互斥页签改回**单页分区**，本表口径随之更新，见文末「FORGE-020 变更记录」
> **为什么是增补文件**：同 `coverage-matrix-p2b.md`，旧矩阵是 PRD-02 既有 AC 口径的列式矩阵；本轮 UI 增量尚无 PRD 稳定 AC（P3 结束后统一补），单独承载避免搬动未改动 AC。
> 层级映射：E2E = Playwright（`packages/forge-ui/e2e/botOrgP3a.spec.ts`，mock-backend）；unit = 既有 UI 单测回归 + 问卷共享入口新增单测（本卡无 UI 组件测试设施）

---

## 第 0 步 业务关系网

### 数据关系网

本模块**不写任何持久数据**：新建会话/话题走既有 RPC（写 `forge-store.json`，归 P2a/P2b 服务层）；未读与未处理徽标是**渲染层内存态**（刷新清零，卡片允许）。

| 实体 | 类型 | 写入方（本模块） | 读取方（其他功能） | 汇总/展示方 | 影响说明 |
|---|---|---|---|---|---|
| `unreadSessions` / `pendingSessions`（`App.vue` ref / computed） | 内存态 | `conversation.statusChanged`（后台 streaming）写 `unreadSessions`；`pendingSessions` 改由**问卷共享表**派生（`pendingAskSessionIds`）；选中会话只清 unread | `BotOrgSidebar` 行徽标、`ProjectTree` 会话行徽标（三类会话行都渲染）；`watch(currentSessionId)` 清 unread | 侧栏 / 项目树会话行 | 刷新或重启清零（v1 口径，卡片明示）；不写 store，不跨窗口同步；待处理徽标跟请求生命周期，不因选中而清 |
| 问卷共享表（`askQuestionStore.ts` 的 `sharedTables`） | 内存态 | App 层收到 `conversation.askUserQuestionRequested` 写入（按 sessionId）；`tool.completed`（ask_user_question）释放 | 岛（`askRequest` / `askDeadline` / `askAnswered`）、会话视图提交回填、`pendingAskSessionIds` | 岛 + 会话行徽标 | 与既有会话视图共用同一张表 → **后台期间当前岛不显示，切回该会话自动回放**；`session.removed` 清理该会话条目 |
| `sidebarSearch` / `newSessionOpen` / `showArchived` / `expandedBots` / `expandedGroups` / 折叠集合 | 内存态 | 用户点击 / 输入 | 侧栏与浮层自身 | 侧栏 | 无持久化；`sidebarSearch` 120ms 防抖后统一下发给项目树与 Bot/群区（一个输入框命中三线） |
| 新建会话 / 话题（真实实体） | 表字段 | **不写**：经 `session/createSession`、`topic/createTopic` 交服务层 | 侧栏列表（`session/querySessionList`、`topic/listTopics`） | 侧栏 / 会话头 | 本模块只调 RPC 并进入返回的 sessionId；校验全在服务端 |
| `bot.changed` / `group.changed` / `topic.created|archived` / `session.archived|unarchived` | 事件 | **不发射**：订阅刷新列表 | `loadBotOrg` + `loadSessions` | 侧栏 | 事件源在 P2a/P2b；本模块只消费 |

判断依据：全仓检索 `botOrgApi.ts` 只有 `call(...)`，无 `writeFile`/`saveSession`；`mock-bridge` 的 seeded 会话仅存在于 e2e。

### 验证关系网

| 功能点 | 主操作 | 直接断言 | 连带验证（一跳下游） | 关联类型 | 回归 | 反向断言 |
|---|---|---|---|---|---|---|
| P3A-01 普通会话新建 | 浮层 → 选项目/引擎 → 创建 | `session/createSession` 收到 `kind:'single'` + `engine` + `projectPath`；浮层关闭 | 侧栏会话列表（`loadSessions`）；**进入新会话**（列表刷新完成后选中 → 对话视图挂载） | 下游读 | 是（模块 02 既有 e2e） | 无项目时可选「自由会话」（`projectPath:null`）；引擎下拉空时不可选 |
| P3A-02 Bot 单聊新建 | 浮层 → 选 Bot → 创建；或点 Bot 行 | `kind:'bot'` + `botId`；返回 sessionId 进入 | Bot 历史会话行（`botHistory` 分桶）；未读徽标位 | 共享数据 | 是 | `botId` 为空 → 中文提示不弹码 |
| P3A-03 群话题新建 | 浮层 → 选群 → 标题/目标 → 创建 | `topic/createTopic` 收到 groupId/title/objective/participants；用返回 sessionId 进入（不再二次 createSession） | 群下话题列表；参与者默认群成员可取消（**显示 Bot 名字**） | 共享数据 | 是 | 无群 → 空态 + 「去新建群」占位（P3b 未合入） |
| P3A-04 搜索 | 输入关键字（**左栏唯一输入框**） | 一个查询词同时过滤三线：普通会话按显示名、Bot 按「Bot 名或名下历史会话标题」、群按「群名或任一话题标题/目标」；三线都没命中才出整栏空态；清空恢复；防抖 120ms 后生效 | 归档计数（过滤后计数同步变化）；命中话题时群自动展开 | 下游读 | 是 | 不存在的词不冒充命中；任一段有命中时不出整栏空态 |
| P3A-05 归档折叠 | 点左栏底部「已归档」标题 | 三类归档（普通会话 / Bot 会话 / 群话题）合并成**同一段折叠**，计数互不重复；展开见只读标识 | 点归档行打开对应会话 | 共享数据 | 是 | 折叠后计数仍可见；话题按 topic 记一条、其会话不另计 |
| P3A-06 并发未读 | A 流式中切到 B | A 在后台完成（切回可见回复）；A 行徽标；B 的岛无 A 请求；**切回 A 请求回放到岛**；工具返回后徽标与岛行消失 | 灵动岛只认当前会话；`conversation.statusChanged` 事件；问卷共享表 | 共享数据（当前会话） | 是（island e2e） | 后台请求不弹当前岛；徽标不因选中而清 |

---

## 风险维度适用性

前端层适用；后端层不适用（本卡无 RPC 实现改动，只有既有 RPC 调用）。

### 前端层

| 风险维度 | 是否适用 | 原因 | 覆盖要求 |
|---|---|---|---|
| 页面健康 | 适用 | 每条 e2e 带健康守卫（无未声明 console error / pageerror） | P0 |
| 布局完整性 | 适用 | 1440×900 与 1024×768 无横向溢出；1024 下灵动岛与顶栏按钮不重叠（ISLAND-E2E-008 回归） | P0 |
| 内容正确性 | 适用 | 三线列表、计数、标题、只读标识、空态文案 | P0 |
| 状态渲染 | 适用 | 徽标出现/清除、折叠展开、当前会话高亮 | P0 |
| 交互与反馈 | 适用 | 浮层开合、左栏分区同屏、群行展开、创建后进入、错误中文提示 | P0 |
| 表单校验视图 | 适用 | 必填项缺省时的提示（标题/Bot/群） | P1 |
| 查询/筛选视图 | 适用 | 搜索防抖、空态、清空恢复 | P0 |

### 后端层

不适用：本卡不新增 RPC、不改发送/流式协议（卡片 §2「不做什么」）。服务层校验与落库由 P2a/P2b 矩阵覆盖。

---

## 边界假设契约

| ID | 假设点 | 判据 | 依据来源 | 验证用例 |
|---|---|---|---|---|
| BC-P3A-01 | `window.__forgeMock.seed` 的处理器不跨 reload 保留（只有 sessions/projects 经 localStorage） | reload 后引擎下拉为空；在 reload 后重新 seed 并触发一次重取即可恢复 | 真库实测（`mock-bridge.ts:404-442` 只读 SESSIONS/PROJECTS/HISTORY/SUBAGENTS 的 localStorage 种子） | P3A-E2E-001（先 seed 后操作） |
| BC-P3A-02 | 新组件样式引用的设计令牌必须真实存在 | `designTokens.test.ts` 扫描 `var(--x)`，未定义令牌即失败（本轮 `--accent-soft` 被拦，改用 `--surface-hover`/`--brand-accent`） | 真库实测（`test/designTokens.test.ts:83-97`） | `@forge/ui` 单测 |
| BC-P3A-03 | 顶栏按钮数量影响 1024 宽灵动岛几何 | 多一个顶栏按钮 → ISLAND-E2E-008 报「岛压住顶栏按钮」；新建入口放侧栏后恢复 | 真库实测（`e2e/island.spec.ts:1036`） | ISLAND-E2E-008 回归 |
| BC-P3A-04 | worktree 内 `@forge/*` 解析到自身 packages，UI 测试从 dist 导入 | 不构建 core/extensions 时 UI 单测报 `ERR_MODULE_NOT_FOUND`（dist 缺失） | 真库实测（本轮 `useChangedFiles.ts` 导入 `@forge/core/dist/tool/sideBySideDiff.js` 失败） | 全量回归前置 build |
| BC-P3A-05 | 问卷载荷的 `options` 必须是 `{label, description}` 对象数组 | `options` 传字符串数组 → 岛渲染 `option.label.trimEnd()` 抛 TypeError → 整棵消息树不渲染（页面报 pageerror） | 真库实测（本轮 E2E-006 首跑失败：`PAGEERROR TypeError: Cannot read properties of undefined (reading 'trimEnd')`） | P3A-E2E-006（合法载荷） |

无 `假设` 条目。

---

## 覆盖基线

| AC ID | 功能点 | 风险维度 | 场景 | 优先级 | 必测 | Unit ID | API ID | E2E ID | 关联验证 ID | 边界契约 ID | 核心断言 | 备注 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| P3A-01 | 普通会话新建 | 正常流程 | 浮层默认页签 → 选项目/引擎 → 创建 | P0 | 是 | — | — | P3A-E2E-001 | P3A-02 / P3A-04 | BC-P3A-01 | 浮层关闭；mock 会话表 +1 且 `kind='single'`；**对话视图可见且 attach 到新 sessionId**（真正进入） | 旧「新会话」草稿入口保留（浮层内「快速草稿」+ 顶栏原按钮） |
| P3A-02 | Bot 单聊新建 | 正常流程 / 数据一致性 | 选 Bot → 创建 | P0 | 是 | — | — | P3A-E2E-002、P3A-E2E-009 | P3A-05 | BC-P3A-01 | 新会话 `kind='bot'`；**Bot 单聊区**出现该行并**高亮为当前会话** | 点 Bot 行同样开新会话（`onOpenBotSession`）并收壳进会话（FORGE-020 返工） |
| P3A-03 | 群话题新建 | 正常流程 | 选群 → 标题/目标 → 创建 | P0 | 是 | — | — | P3A-E2E-003 | P3A-05 | BC-P3A-01 | 用 `topic/createTopic` 返回的 sessionId 进入；话题挂群下并**高亮为当前会话** | 参与者默认群成员，显示 Bot 名字 |
| P3A-03 | 群话题新建 | 异常失败 | 无群时的空态 | P1 | 是 | — | — | （同 003 分支；P3b 建群入口合入后补 e2e） | P3A-03 | — | 显示「还没有群」+「去新建群」占位 | **未自动化**：P3b 未合入，本轮只有组件分支 + 人工核对（e2e 未覆盖，故 P1 覆盖率不计入此行） |
| P3A-04 | 搜索 | 查询/筛选视图 | 一个输入框 / 三线关键字 / 不存在 / 清空 | P0 | 是 | — | — | P3A-E2E-004、P3A-E2E-007 | P3A-05 | — | 左栏**只有一个**搜索框（`toHaveCount(1)`）；三线分区同屏可见；话题标题命中、Bot 历史会话别名命中、普通会话名命中各一段；三线都没命中才出整栏空态；清空恢复 | 120ms 防抖；命中话题时群自动展开 |
| P3A-05 | 归档折叠 | 状态渲染 / 数据一致性 | 普通会话 + Bot 会话 + 话题（三类合并一段） | P0 | 是 | — | — | P3A-E2E-005、P3A-E2E-007 | P3A-01 / P3A-04 | — | 计数为 3（三类各一条、互不重复）；展开见三行与「已归档」标识 | 普通会话从项目树移入归档区；话题按 topic 记一条 |
| P3A-06 | 并发未读 | 状态渲染 / 数据一致性 | A 流式中切 B，A 请求、切回 A、工具返回 | P0 | 是 | — | — | P3A-E2E-006 | P3A-02 | BC-P3A-05 | A 后台完成可见；A 行徽标；B 岛无 A 请求；**切回 A 岛回放请求 + 请求卡可见**；工具返回后徽标与岛行消失 | 未读 v1 只存内存 |
| P3A-07 | 1024 布局 | 布局完整性 | 浮层 / 左栏单页分区 / 搜索 / 归档 | P0 | 是 | — | — | P3A-E2E-007 | P3A-03 / P3A-04 / P3A-05 | BC-P3A-03 | `scrollWidth ≤ clientWidth` 四次；Bot 单聊区与群区同屏可见 | 1440 截图在 001–005 / 008 |
| P3A-08 | 普通会话行徽标 | 状态渲染 | 项目树里普通会话的待处理 / 新消息 | P0 | 是 | — | — | P3A-E2E-008 | P3A-06 | — | 待处理徽标可见；后台 streaming → 新消息徽标；选中清「新消息」；当前会话行不挂「待处理」（请求在岛上显示），切走后徽标仍在 | 与 Bot / 话题行同一套徽标 |

---

## ID 映射（测试函数名 → 用例 ID）

| 用例 ID | 测试文件 | 测试函数名（Playwright 标题前缀） |
|---|---|---|
| P3A-E2E-001 | `packages/forge-ui/e2e/botOrgP3a.spec.ts` | `P3A-E2E-001 普通会话：…` |
| P3A-E2E-002 | 同上 | `P3A-E2E-002 Bot 单聊：…` |
| P3A-E2E-003 | 同上 | `P3A-E2E-003 群话题：…` |
| P3A-E2E-004 | 同上 | `P3A-E2E-004 搜索：…` |
| P3A-E2E-005 | 同上 | `P3A-E2E-005 归档折叠：…` |
| P3A-E2E-006 | 同上 | `P3A-E2E-006 并发：…` |
| P3A-E2E-007 | 同上 | `P3A-E2E-007 1024×768：…` |
| P3A-E2E-008 | 同上 | `P3A-E2E-008 普通会话行徽标：…` |
| P3A-E2E-009 | 同上 | `P3A-E2E-009 壳开着点左栏 Bot 行：…` |

计数：**9 个 e2e 用例**（FORGE-020 新增 009；另回归 ISLAND-E2E-008 与既有 spec）。

---

## 覆盖率统计

| 指标 | 结果 |
|---|---|
| 功能点设计覆盖 | 8/8 = 100% |
| 风险维度设计覆盖（前端层适用项） | 7/7 = 100% |
| 必测场景覆盖 | 9/9 = 100% 设计覆盖；其中**自动化 8/9**（无群空态只有组件分支 + 人工核对，P1） |
| P0 覆盖 | 100%（P3A-01~08 全 P0） |
| P1 覆盖 | 无群空态**未自动化**（P3b 建群入口未合入，只有组件分支 + 人工核对）→ 该行不计入自动化覆盖 |
| 连带验证覆盖 | 100%（8 个功能点均挂关联验证 ID） |
| 边界契约登记 | 5 条，`假设` 0 条 |

## 回归项

| 层 | 判据 | 本轮实测（rebase 到 `5259810` 后） |
|---|---|---|
| `@forge/ui` 单测 | 主干 672 不回归 + 新增 4 条（问卷共享入口） | **676 pass / 0 fail** |
| P3a e2e | 8 条全过 | **8 passed**（端口 51734） |
| P3b e2e | 10 条不回归 | **10 passed**（同端口；`selectSession` 助手按新导航适配：项目树 → 归档组 → Bot 视角，断言未改） |
| sessionTime + freeSession | 11 条不回归 | **11 passed**（sessionTime 3 + freeSession 8） |
| ISLAND-E2E-008 | 1024 几何不回归 | **1 passed** |
| `@forge/core` | 主干 783 不回归 | **783/783** |
| `@forge/extensions` | 150 不回归 | **150/150** |
| `@forge/desktop` | 533（530 + 3 skip）不回归 | **533 tests（530 pass + 3 skip）** |
| 全仓 typecheck | 4 包 0 | **4 包 0** |
| 完整 e2e | 305 条不回归 | **302 passed / 1 failed / 2 skipped**（9.6m）；唯一失败 `codeExplorer E-CE-29`（已知偶发，单独重跑即过，非本卡引入） |
| `git diff --check` | 0 | **0** |

## 未覆盖项与原因

| 项 | 原因 | 替代验证 |
|---|---|---|
| Electron 真环境手测 | 本机无 GUI 交互通道，只能跑 Playwright（msedge） | e2e mock-backend 已覆盖八条操作路径；真机手测留给 QA/用户 |
| 无群空态的 e2e | P3b 建群入口未合入，无法在 e2e 里造出「无群」前置 | 组件分支 + 人工核对（占位按钮只关浮层） |
| Bot 设置 / 群页 / 右侧栏 / 归档确认流 | P3b / P5 未开工 | 各自的卡 |
| `topic/dispatch` 派活与成员状态 | P4 未开工 | P4 卡 |

---

## 本轮返工记录（QA2 首轮判「不可签字」的逐条关闭）

| QA 意见 | 处理 | 落地位置 |
|---|---|---|
| P1-1 搜索只按名字过滤 Bot / 群；会话视角没有搜索框；空态口径错 | 群按「群名或话题命中」、Bot 按「Bot 名或历史会话标题命中」、会话视角补搜索框；空态按实际渲染结果计 | `BotOrgSidebar.vue`、`App.vue`（`sessionSearch`）、E2E-004 |
| P1-2 普通会话行没有待处理 / 新消息徽标 | `ProjectTree` 收 `pending` / `unread` prop，三类会话行都渲染 | `ProjectTree.vue`、`App.vue`、E2E-008 |
| P1-3 后台 ask 请求切回会话后丢失 | 问卷状态仓加共享入口，App 层按 sessionId 存请求对象，切回自动回放到岛 | `askQuestionStore.ts`、`App.vue`、E2E-006 |
| P1-4 E2E 断言不成立（缺 `timeoutMs`、选择器不存在、标题与断言不符） | 改合法载荷（`options` 必须是 `{label, description}`）、改真实选择器、补「切回可见请求」与「工具返回后消失」断言、001/002/003 断言真正进入会话 | `botOrgP3a.spec.ts` |
| P2 参与者显示 botId / Bot 角色不可见 / 类型失真 / 样式令牌 / 硬编码中文 / 文档计数 | 逐条修 | `NewSessionDialog.vue`、`BotOrgSidebar.vue`、`botOrgApi.ts`、`app.ts`、本表 |

---

## 最终 rebase 与 6 条 P2（QA2 于 `e08c4c2` 条件签）

rebase 到 `5259810`（含 P3b / P3c / FORGE-013）后，`botOrgApi.ts` 与 P3b 信封版统一（同一份错误码中文映射，无第二套信封）。

| QA 意见 | 处理 | 落地位置 |
|---|---|---|
| ① 会话视角搜索命中已归档普通会话时不展开归档组 | 归档组渲染条件改为 `showArchivedPlain || sessionSearchActive` | `App.vue` |
| ② 当前会话行也显示「待处理」徽标 | 徽标按 `currentSessionId` 过滤当前行（请求已直接显示在岛上） | `App.vue`（`pendingSessions`） |
| ③ E2E-002/003 没断言进入会话 | 补 `.conv-view` 可见断言 | `botOrgP3a.spec.ts` |
| ④ E2E-008 没断「选中不清待处理」 | 选中 A（当前行无徽标、岛显示请求）→ 切回 B，断言 A 的待处理徽标重新出现 | `botOrgP3a.spec.ts` |
| ⑤ 必测 10/10 与表 9 行不一致、P1 未自动化仍写 100% | 改为「9/9 设计覆盖、自动化 8/9」；P1 写明未自动化 | 本文件「覆盖率统计」 |
| ⑥ 矩阵头仍写基于 `d0d8bed`；「tool.completed 才释放」与语义不一致 | 头改 `5259810`；徽标语义统一为「不因选中而清，工具返回才释放；当前会话行不挂徽标」 | 本文件头、P3A-06 / P3A-08 行、`docs/prd/02_session_management.md` |

**冲突适配（非改 P3b 逻辑）**：P3b e2e 的 `selectSession` 助手改为按新导航查找（项目树 → 已归档组 → Bot 视角），断言与用例意图未改；3 条失败用例（P3B-E2E-001/007/010）恢复 10/10。

---

## FORGE-020 变更记录（左栏三线改回单页分区，2026-12-23）

> 基线 `4d8c75b`，分支 `dev-v0.3.0-wt15`。中风险，开发自测 + QA2 定向复跑。

### ① 改了哪些用例

| 用例 | 变更 | 为什么改 |
|---|---|---|
| P3A-E2E-001~008（`botOrgP3a.spec.ts`） | 去掉 `botorg-scope-*` 页签点击；`seedBotOrg` 改用 `mock.emitGlobal('bot.changed')` 触发三线重取；截图目录改 `P3a-single-page-20261223` | 左栏不再有页签，三线数据首屏 + 事件刷新 |
| P3A-E2E-004 | 重写为「左栏只有一个搜索框 + 四段同屏 + 一次命中三线 + 三线都没命中才出整栏空态」；新增 `botorg-search` 仅 1 个、四段同屏可见、群行「1 人」、**无名已归档普通会话按项目树显示名「会话 654321」可搜且不误报空态** | 搜索与分区从三套变一套；QA2 复测 P1：归档行显示名与搜索口径须与项目树一致 |
| P3A-E2E-005 | 三类归档合并成一个 `nav-archive-toggle` / `nav-archive-count` / `nav-archive-row-*`，断言计数 **3**（普通 1 + Bot 1 + 话题 1） | 归档从三处折叠合并成一段，计数不重复 |
| P3A-E2E-002 / 003 / 006 / 007 | 去掉切页签；006 的 Bot 会话行不再需要先切 Bot 视角；007 断言 Bot 与群同屏 | 同上 |
| **P3A-E2E-009（新增）** | 壳（Bot/群）开着点左栏 Bot 行 → 收壳、`.conv-view` 可见、会话数 +1、新会话行 active | QA2 复测 P2：`onBotOrgCreated` 补 `botOrgOpen.value = false`，修复「点了没反应、只白建空会话」 |
| `botOrg.spec.ts` `selectSession` 助手 | 去掉 `botorg-scope-*` 与 `plain-archive-toggle` / `.plain-archive-row`，统一按项目树 → `nav-archive-toggle` / `.nav-archive-row` → `botorg-session-*` 查找 | 导航助手跟随单页分区，**断言与用例意图不变** |
| `p4bTopic.spec.ts`（`setupTopicApp` + P4B-E2E-011） | 装完 mock 处理器后补 `emitGlobal('bot.changed')` 触发三线重取；P4B-E2E-011 去掉 `botorg-scope-groups` 点击 | 群区常驻，不再靠切页签刷新 |
| `tooltip.spec.ts` TOOLTIP-E2E-001/002 | 滚动容器从 `.project-tree` 改为 `.sidebar-sections`（回退 `.project-tree`）；`helpers/index.ts` 的 `expandAllProjects` 同步改为记住/还原**左栏滚动容器**的 scrollTop | 整栏一个滚动区，项目树不再自滚 |
| `mock-bridge.ts` | `MockControl` 新增 `emitGlobal(event, payload)`（仅 E2E 可编程 mock） | 供测试触发全局 `bot.changed` 刷新链路 |

### ② 哪些是回归项

- 四包单测、typecheck、P3b / P4b / P5a E2E、ISLAND-E2E-008、tooltip 与 1024 布局，全量 E2E 回归。
- `NewSessionDialog` 内部「普通会话 / Bot 单聊 / 群话题」三页签**未改**（创建表单，不是页面模式）。

### ③ 反向验证

- 故意把 `nav-archive-count` 写死 `0` → `P3A-E2E-005` 报「expected '3', received '0'」红；还原后绿。
- 故意把 Bot 单聊区 `v-if` 改 `false` → `P3A-E2E-001~008` 全红（seed 阶段 `bot-row` 不可见）；还原后绿。
- **返工新增 ①**：`archiveTitleOf` plain 分支改回 `sessionId.slice(0, 8)` → `P3A-E2E-004` 红（「会话 654321」搜不到归档行）；还原后绿。
- **返工新增 ②**：`onBotOrgCreated` 注释掉 `botOrgOpen.value = false` → `P3A-E2E-009` 红（`bot-org-entry` 仍 `is-active`）；还原后绿。
- 工具函数旧滚动假设（`.project-tree`）→ `TOOLTIP-E2E-001/002` 报 `scrolled=0` 红；改 `.sidebar-sections` 后 2/2 绿。
- `p4bTopic` 去掉页签刷新后未补 `emitGlobal` → `P4B-E2E-011` 找不到 `group-row` 超时红；补后绿。

### ④ 本轮实测

| 层 | 结果 |
|---|---|
| 四包 typecheck | 4 包 exit 0 |
| 全工作区 build | exit 0（无需 `ESBUILD_BINARY_PATH`：见下「构建环境根因」） |
| `@forge/core` / `@forge/extensions` / `@forge/desktop` / `@forge/ui` | 853/853、153/153、547+3skip（0 fail）、691/691 |
| P3a E2E | 9/9 |
| P3b E2E / P4b E2E / P5a E2E | 11/11、13/13、6/6 |
| tooltip E2E | 2/2 |
| 全量 E2E | 除既有偶发（`E-CE-17` 字体环境问题、`E-CE-29`、`ISLAND-E2E-004`、`E-CA-006`，均在基线主干 `4d8c75b` 同现或单跑通过）外全绿；不写死通过/失败总数（全量偶发集合每轮不同） |
| 截图 | `_pm/forge/evidence/P3a-single-page-20261223/` 15 张（1440×900 / 1024×768，含三线同屏、搜索、归档展开） |

### ⑤ 构建环境根因（QA2 复测 P2 更正）

- 不是「TEMP 残留 esbuild 临时文件」：清空 TEMP 后仍报同一错。
- 真实根因：wt15 整棵目录（含 `node_modules/@esbuild/win32-x64/esbuild.exe`）继承 `Mandatory Label\Low Mandatory Level`（`icacls` 可见），低完整性 esbuild.exe 删不掉 Medium 完整性系统 `%TEMP%` 里的临时输出；主干同版本 exe 无该标签。
- 有效处置：构建时把 `TEMP`/`TMP` 指到 wt15 内的 Low 完整性目录（如 `.tmp-esbuild`，用完即删），**不设 `ESBUILD_BINARY_PATH` 也全工作区 build exit 0**；或重装依赖拿到 Medium 标签的 exe（`icacls /setintegritylevel Medium` 在沙箱下会被拒）。属 node_modules/沙箱层问题，不影响代码与 dev server / E2E。
