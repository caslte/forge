# 15 Bot / 群 / 话题（存储与 API 层）覆盖矩阵

> 模块：15 Bot / 群 / 话题（FORGE-006 / P2a；FORGE-010 / P3b UI 段见文末）
> 来源：PRD `docs/prd/15_bot_group_topic.md`（AC-BG-001~018 + UI AC-BG-019~026）、契约 `docs/plan/mvp-bot-org-p0-contract.md` §1.1/§1.2/§2.1/§2.4/§3.5/§8.5
> 接口：`docs/api/14_bot_group_topic.md`；存储：`docs/db/forge-store/schema.md`
> 状态：P2a 已实现并自测；P3b UI 段已实现并自测（见文末「UI 段」）；派活（P4）、自动复盘（P2c）不在本模块
> 层级映射：unit=服务层规则与级联 + UI 纯逻辑；API=RPC 信封与错误码；E2E=P3b UI 段（Playwright + mock-bridge），后端段不适用

---

## 第 0 步 · 业务关系网

### 数据关系网

| 实体 | 类型 | 写入方（本模块） | 读取方（其他功能） | 汇总/展示方 | 影响说明 |
|---|---|---|---|---|---|
| `bots`（forge-store.json） | 表 | `bot/createBot|updateBot|deleteBot` | `group/*`（校验 adminBotId / members）、`topic/createTopic`（校验参与者）、`agent/*` 无关 | 侧栏 Bot 列表（UI 在 P3） | 删 Bot 会影响群的管理员/成员关系与 Bot 单聊会话归档标记 |
| `groups`（forge-store.json） | 表 | `group/createGroup|updateGroup|deleteGroup` | `topic/*`（建话题取 workDir 与成员）、`memory/*`（群记忆按 groupId） | 侧栏群列表（UI 在 P3） | 删群会连带归档话题与话题会话 |
| `groupMembers`（forge-store.json） | 表 | `group/*`（覆盖式写）、`bot/deleteBot`（解除） | `topic/createTopic`（参与者校验）、`group/getGroup` | 群详情成员列表 | 成员关系错 → 参与者校验放行非法 Bot、删 Bot 后仍能 @ 到 |
| `topics`（forge-store.json） | 表 | `topic/createTopic|archiveTopic`、`group/deleteGroup` | 岛（按 `topics.sessionId` 查会话）、`topic/listTopics`、`memory/*`（归档结论） | 侧栏话题列表 | 话题与会话必须一一对应（sessionId 唯一），否则岛/归档找错会话 |
| `SessionRecord`（kind='group-topic'） | 表 | `topic/createTopic`（建）、`topic/archiveTopic` 与 `group/deleteGroup`（归档）、`bot/deleteBot`（归档 Bot 单聊） | `conversation/*`（cwd 三级解析）、`memory/*`（scope 解析）、侧栏会话列表 | 会话树 / 岛 | 归档只读标记错 → 已归档会话还能写 |
| 群记忆 `<userData>/memory/groups/<groupId>/MEMORY.md` | 文件 | `topic/archiveTopic`（结论沉淀，经 memoryStore 队列） | `memory/read`、`memoryBridge` 注入（群话题管理员与成员） | 右栏群记忆面板（P2） | **删群不得删该文件**；本模块只经 `MemoryService` 写，不直接碰文件 |
| Bot 私有记忆 `<userData>/memory/bots/<botId>/MEMORY.md` | 文件 | 本模块**不写** | `memory/*`（bot/getMemory|saveMemory）、`memoryBridge`（Bot 单聊） | 右栏 Bot 记忆面板（P2） | **删 Bot 不得删该文件**（全库检索仅 `memoryStore` 引用，本模块无删除路径） |

### 验证关系网

| AC ID | 主操作 | 直接断言 | 连带验证（功能 / AC ID） | 关联类型 | 回归 | 反向断言 |
|---|---|---|---|---|---|---|
| AC-BG-001/002/003/004 | 创建 Bot | 默认 engine=pi、workDir=null、生成 ID；名称/引擎/目录校验错误码 | `bot/listBots` 能看到；`group/createGroup` 可用该 Bot 当成员/管理员 | 下游读 | 是（store 既有 Bot CRUD） | 校验失败时 store 无新记录 |
| AC-BG-005 | 改 Bot 引擎 | 群管理员换非 pi 引擎 → 1001 | 该 Bot 所在群的管理员仍指向它 | 共享状态 | 是 | 失败时 Bot.engine 不变 |
| AC-BG-006/007 | 创建群 | 校验错误码；管理员自动计入成员 | `topic/createTopic` 能用该群建话题（成员校验读 groupMembers） | 下游读 | 是 | 失败时无 group 记录 |
| AC-BG-008 | 更新群 | 字段缺省不改、重名 1003、成员覆盖且保留 joinedAt | `topic/createTopic` 的参与者校验读最新成员表 | 下游读 | 是 | 失败时群记录不变 |
| AC-BG-009 | 读群 | 返回群 + 成员 Bot + 成员关系行 | 已删 Bot 的成员行不返回 Bot 记录（但关系行仍在） | 下游读 | 是 | — |
| AC-BG-010/011 | 建话题 | 话题行 + 会话行字段口径；sessionId 唯一；参与者必须是群成员 | `topic/listTopics` 能列出；`topic/archiveTopic` 能取到 sessionId；岛按 sessionId 查会话（P3） | 下游读 | 是 | 失败时话题与会话都不写 |
| AC-BG-013/014 | 归档话题 | 结论写群记忆（source=archive + topic，多行折叠为单行、原文保留）；话题/会话归档；重复归档 1007；空结论不写记忆；正文 >300（剥前缀计）或记忆写失败 1008 时保持 open 不归档 | `memory/read` 能读到刚写的结论；`memoryBridge` 注入块含该结论（P1b） | 外部副作用（文件） | 是 | 记忆写失败（1008）时**话题不归档、会话不归档、状态不落盘**，错误码原样透传 |
| AC-BG-015 | 删 Bot 级联 | 管理员拒绝 1002；成员解除；Bot 会话归档；**私有记忆文件仍在** | `group/getGroup` 成员列表少一人；Bot 单聊会话变只读 | 汇总展示 | 是 | 拒绝时 Bot 与群关系都不变 |
| AC-BG-016 | 删群级联 | 话题与会话归档、成员解除、群删除、**群记忆文件仍在** | `topic/listTopics` 不再返回该群话题 | 汇总展示 | 是 | 失败时群仍在 |
| AC-BG-017 | 事件 | 五类事件按契约 §2.4 发射与 payload | 侧栏/岛按事件刷新（UI 在 P3） | 外部副作用（事件） | 是 | 失败分支不发事件 |
| AC-BG-018 | 只读与幂等 | 重复删 1002；已归档话题 1007；归档过的会话不重复计入级联 | — | 共享状态 | 是 | — |

---

## 风险维度适用性

### 后端层（forge-core 服务 + RPC）

| 风险维度 | 是否适用 | 原因 | 覆盖要求 |
|---|---|---|---|
| 正常流程 | 适用 | Bot/群/话题 CRUD 主链路 | P0 |
| 字段边界 | 适用 | 名称长度（60/120）、公告 2000、成员 12、workDir 可选（缺省回落自由工作区）、ID 长度 64 | P0 |
| 权限角色 | 适用 | 群管理员只能是 pi 引擎；成员必须是已存在 Bot；参与者必须是群成员 | P0 |
| 状态流转 | 适用 | 话题 open→archived；会话未归档→已归档（只读） | P0 |
| 异常失败 | 适用 | 存储写失败、记忆超上限 1008（折叠后正文 >300 / 全 pinned 移无可移）、非法 workDir；1008 时保持 open 不归档 | P0 |
| 数据一致性 | 适用 | 话题↔会话一一对应；级联同时更新话题与会话；记忆文件不被误删 | P0 |
| 幂等 | 适用 | 重复删 1002；重复归档 1007；已归档会话不重复计入级联 | P1 |
| 查询组合 | 适用 | `getGroup` 解析成员 + 成员关系两路数据 | P1 |
| 跨模块影响 | 适用 | 与 P1a 记忆模块（归档沉淀）、P1b 能力表（engine 可用性）、P2b 会话归档 guard 共用数据 | P0 |
| 后端健康 | 适用 | 无未捕获异常、失败不返回 success | P0 |
| 契约完整性 | 适用 | 每个方法的信封/错误码与 `api/14_bot_group_topic.md` 一致 | P0 |
| 集成完整性 | 适用 | 归档要真写群记忆文件（不 mock 文件系统）；用真实 store + 真实临时目录 | P0 |
| 并发隔离 | 适用 | 与 P2b/P2c 并行改动同文件；存储仍是单写者 | P1 |
| 资源生命周期 | 不适用 | 无长驻句柄/订阅 | - |
| 持久化完整性 | 适用 | 沿用 store 原子写；级联不产生半写状态 | P0 |
| 边界假设契约 | 适用 | 依赖文件系统目录存在性判定与 sha/id 规则 | P1 |

### 前端层

> 后端段（AC-BG-001~018）本模块无页面；前端层的适用性与覆盖要求见文末「UI 段 · 风险维度适用性（前端层）」（P3b 引入 UI，前端 6 维全部适用并由 E2E 覆盖）。

| 风险维度 | 是否适用 | 原因 | 覆盖要求 |
|---|---|---|---|
| 交互与反馈 / 表单校验视图 / 查询筛选视图 | 不适用 | 后端段无 UI（UI 在 P3b，见文末 UI 段） | - |
| 页面健康 / 布局完整性 / 内容正确性 / 状态渲染 | 不适用 | 同上 | - |

---

## 覆盖基线

| AC ID | PRD 功能点 | 风险维度 | 场景 | 优先级 | 必测 | Unit ID | API ID | E2E ID | 关联验证 ID | 边界契约 ID | 核心断言 | 备注 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| AC-BG-001 | 创建 Bot | 正常流程 | 默认字段与生成 ID | P0 | 是 | U-BOT-001 | U-RPC-BGT-001 | P3B-E2E-001 | bot/listBots | - | engine=pi、workDir=null、ID 形如 bot-<8hex> | - |
| AC-BG-002 | 名称唯一 | 字段边界 | 空名/超 60/重名 | P0 | 是 | U-BOT-002 | U-RPC-BGT-002 | P3B-E2E-001 | group/createGroup | - | 1001 / 1001 / 1003 | - |
| AC-BG-003 | 引擎可用性 | 权限角色 | 非已接入引擎 | P0 | 是 | U-BOT-003 | - | - | - | - | 1001 | v1 仅 pi |
| AC-BG-004 | 默认工作目录 | 字段边界 | 相对/不存在/已存在 | P0 | 是 | U-BOT-003、U-BOT-004 | - | - | cwd 三级解析 | - | 非法 1001；合法保留 | - |
| AC-BG-005 | 管理员换引擎保护 | 权限角色 | 群管理员换非 pi 引擎 | P0 | 是 | U-BOT-005 | - | - | group.changed | - | 1001 + 「移交管理员」；engine 不变 | - |
| AC-BG-006 | 创建群 | 正常流程 | 校验矩阵 | P0 | 是 | U-GRP-001、U-GRP-002、U-GRP-003 | U-RPC-BGT-004 | P3B-E2E-002/008 | topic/createTopic | - | 管理员自动计入成员；错误码 1001/1002/1003 | - |
| AC-BG-007 | 群成员上限 | 字段边界 | >12 与不存在成员；满 12 人换管理员 | P0 | 是 | U-GRP-004、U-GRP-010 | - | P3B-E2E-002 | group/getGroup 成员不变 | - | 1011（含换管理员自动入群）/ 1001 | - |
| AC-BG-008 | 更新群 | 正常流程 | 重名/换成员/公告 | P0 | 是 | U-GRP-005、U-GRP-009 | U-RPC-BGT-003 | - | topic/createTopic 参与者校验 | - | 缺省不改；成员覆盖保留 joinedAt | - |
| AC-BG-009 | 读群 | 查询组合 | 详情与成员解析 | P1 | 否 | U-GRP-006 | U-RPC-BGT-003 | P3B-E2E-003 | - | - | 返回 group + members + memberRecords | - |
| AC-BG-010 | 建话题=建会话 | 正常流程 | 话题行 + 会话行 | P0 | 是 | U-TOP-001、U-TOP-003 | U-RPC-BGT-005 | P3B-E2E-003 | topic/listTopics | - | kind/workDir/engine/projectPath/archivedAt 口径；sessionId 唯一 | - |
| AC-BG-011 | 参与者校验 | 权限角色 | 非群成员 | P0 | 是 | U-TOP-002 | - | - | - | - | 1001 + 「不是该群成员」 | - |
| AC-BG-012 | 话题列表 | 查询组合 | 按群列话题 | P1 | 否 | U-TOP-004 | U-RPC-BGT-006 | P3B-E2E-003 | - | - | 群不存在 1002 | - |
| AC-BG-013 | 归档话题 | 状态流转 | 结论写群记忆 + 归档 | P0 | 是 | U-TOP-005 | U-RPC-BGT-005 | - | memory/read | - | 记忆条目 source=archive + topic；话题/会话归档 | 真实文件（不 mock） |
| AC-BG-013a | 多行结论规范化 | 字段边界 | 换行折叠为单行；topics.conclusion 保留原文 | P0 | 是 | U-TOP-007 | - | - | memory/read | - | 记忆正文单行、原文含换行 | - |
| AC-BG-013b | 归档超限/失败保持 open | 异常失败 | 折叠后正文 >300（剥 `- ` 前缀计）；memoryStore 1008 原样透传 | P0 | 是 | U-TOP-008、U-TOP-009、U-TOP-010 | - | - | memory/read | - | 1008 且话题 open、会话未归档、不写盘；错误码原样透传；带 `- ` 前缀的 300 字正文可归档 | - |
| AC-BG-014 | 空结论归档 | 字段边界 | 空结论 / 重复归档 | P0 | 是 | U-TOP-006 | U-RPC-BGT-006 | - | - | - | 不写记忆；重复归档 1007 | - |
| AC-BG-015 | 删 Bot 级联 | 数据一致性 | 管理员拒绝 / 成员解除 / 会话归档 / 记忆保留 | P0 | 是 | U-BOT-006、U-BOT-007、U-BOT-008 | U-RPC-BGT-002 | - | group/getGroup | - | 1002 + 文案；归档标记；记忆文件仍在 | - |
| AC-BG-016 | 删群级联 | 数据一致性 | 话题/会话归档 + 成员解除 + 记忆保留 | P0 | 是 | U-GRP-007、U-GRP-008 | U-RPC-BGT-003 | - | topic/listTopics | - | 级联结果正确；群记忆文件仍在 | - |
| AC-BG-017 | 事件 | 外部副作用 | 五类事件与 payload | P0 | 是 | - | U-RPC-BGT-001/003/005 | P3B-E2E-003 | 侧栏/岛/群页刷新（事件订阅闭环：topic.archived 到达后头与正文同时转只读） | - | 事件名与 payload 形状 | - |
| AC-BG-018 | 只读与幂等 | 幂等 | 重复删 / 已归档不重复计入 | P1 | 否 | U-BOT-008、U-GRP-008、U-TOP-006 | U-RPC-BGT-002/006 | - | - | - | 1002 / 1007；级联结果不重复 | - |
| AC-BG-037 | Bot 单聊身份注入 | 正常流程 | 身份块 + 私有记忆同轮注入 | P0 | 是 | U-BOT-ID-001~005 | - | - | memory/read（bot 作用域） | - | 名字/角色/私有指令齐、空 role 不填、两 Bot 不串；普通会话空；群话题不混 | 真实 createSessionMemoryBridge 注入路径；反向验证 3 组 |

### 覆盖汇总

| 指标 | 值 |
|---|---|
| 功能点（PRD AC）覆盖 | 38/38 = 100%（AC-BG-001~038：后端段 18 个 AC〔013a/013b 展开为 20 行覆盖基线〕+ P3b UI 段 8 条〔019~026〕+ P4b 6 条〔027~032〕+ P5a 4 条〔033~036〕+ FORGE-021 1 条〔037〕+ FORGE-022 1 条〔038〕；已逐条核对 PRD 与本矩阵，无未覆盖 AC） |
| 风险维度覆盖 | 后端 15 适用 / 15 覆盖 = 100%；前端 6 适用 / 6 覆盖 = 100%（见文末 UI 段） |
| 必测场景覆盖 | 后端段 17/17 = 100%（必测标记落在全部 P0 行；3 条 P1 为幂等/查询类）；UI 段 16/16 = 100%（P3b 10 条 + P5a 4 条 AC-BG-033~036 + FORGE-021 1 条 AC-BG-037 + FORGE-022 1 条 AC-BG-038；AC 设计覆盖维度，与 E2E 条数无关） |
| P0 覆盖 | 后端段 17/17 = 100%（全部由 unit/api 自动化覆盖）；UI 段由 E2E + unit 覆盖（见 UI 段汇总） |
| P1 覆盖 | 3/3 = 100% |
| 缺口 | 无。E2E 层级在后端段不适用（本段无页面；UI 段另有 17 条 E2E = P3b 11 + P5a 6）。`topic/dispatch`（P4）不在本模块 |

### 未覆盖项与原因

- **`topic/dispatch` 与认领表冲突校验**：P4（派活），本模块只写空 `claims`。
- **`session/createSession` 改造 / `session/archiveSession|unarchiveSession` / 归档只读 guard**：P2b；本模块只把话题会话标成归档态，不在服务层做写拦截。
- **UI 与 E2E**：P3b 已落地（UI 段，11 条 E2E + 7 条 unit）；P5a 归档主流程已落地（文末 P5a 段，6 条 E2E + 8 条 ui unit + 12 条 core unit）；P3a 侧栏三线视角、搜索与新建浮层在 P3a 矩阵。
- **群记忆注入的可见面**（P1b `memoryBridge`）：在 `docs/test/13_agent` 覆盖，不在本矩阵重复设计。

---

# UI 段（FORGE-010 / P3b，AC-BG-019~026）

> 层级：unit=纯逻辑（错误码映射）；E2E=Playwright + mock-bridge（`__forgeMock.seed`）。
> 组件单测缺失（项目无 @vue/test-utils/jsdom），交互一律走 E2E。

## 第 0 步 · UI 业务关系网

### 数据关系网（UI 写/读）

| 实体 | 写入方（UI） | 读取方（其他功能） | 影响说明 |
|---|---|---|---|
| Bot 设置 | `BotSettingsPanel` → `bot/createBot|updateBot|deleteBot` | 群管理员选择、话题参与者、右栏 Bot 信息 | 删 Bot 后群成员/会话归档由服务端级联；UI 刷新靠 `bot.changed` |
| 群设置 | `GroupCreateDialog` / `GroupPage` → `group/createGroup|updateGroup|deleteGroup` | 群页、话题、右栏群共享 | 成员上限 1011；删群后话题/会话归档 |
| 话题 | `GroupPage` → `topic/createTopic` | 话题页、右栏 | 1 话题 = 1 会话（管理员会话） |
| 记忆文件 | `RightSidebar` / `BotSettingsPanel` → `memory/write`、`bot|group saveMemory` | 群话题/ Bot 单聊/ 普通会话注入 | 1009 防覆盖；1008 超限；归档会话 1007 |
| 会话归档 | `App.vue` / `BotOrgShell` → `session/unarchiveSession` | 输入只读态、右栏编辑禁用 | 服务端 1007 兜底 |

### 验证关系网（每条 AC 直接断言 + 一跳连带）

| AC ID | 主操作 | 直接断言 | 连带验证（一跳） |
|---|---|---|---|
| AC-BG-019/020 | 新建/编辑/改引擎 Bot | 列表出现、引擎提示文案 | 群管理员下拉/右栏 Bot 信息用新值；**已有会话引擎徽标不变**（P3B-E2E-001 断言会话引擎 pi / Bot 引擎 codex） |
| AC-BG-021 | 建群 | 成员计数、1011 中文提示、**不调 createGroup** | 群页成员列表；建群成功进群页（P3B-E2E-008） |
| AC-BG-022 | 群页 | 话题列表进行中/已归档、开始任务、成员角色、群记忆查看/编辑 | 话题页打开对应 sessionId；右栏成员=群成员（非全量 Bot） |
| AC-BG-023 | 话题头 | 无引擎标记、侧栏开关、归档入口开真对话框 | `topic/archiveTopic` **未被调用**（确认前不写状态） |
| AC-BG-024 | 右侧栏 | 三类形态（群话题 / Bot 单聊 / 普通）、开合持久 | 1024 不遮挡输入框；普通会话上下文为真实用量数据 |
| AC-BG-025 | 记忆编辑 | 保存、1009 提示、重读后错误态复位 | 切换会话不串数据（序号防护） |
| AC-BG-026 | 归档只读 | 徽标、输入禁用、**群话题无取消归档且重开仍只读**、普通/Bot 会话可取消归档并恢复可写 | 服务端 1007 兜底；`session/unarchiveSession` 实调次数与参数 |

## 风险维度适用性（前端层）

| 维度 | 适用 | 原因 |
|---|---|---|
| 页面健康 | 是 | 五个新视图均需无 console/pageerror |
| 布局完整性 | 是 | 1440 与 1024 不遮挡输入框/灵动岛 |
| 内容正确性 | 是 | 群名/成员/记忆/状态文案来自真实字段 |
| 状态渲染 | 是 | 归档只读、1009、1011 等状态正确显示 |
| 交互与反馈 | 是 | 保存、删除、归档入口对话框与错误提示 |
| 表单校验视图 | 是 | 空名/超限/成员上限 |

## 覆盖基线

| AC ID | 场景 | 层级 | 必测 | 关联验证 ID | 边界契约 ID | Unit ID | E2E ID | 核心断言 |
|---|---|---|---|---|---|---|---|---|
| AC-BG-019 | Bot 列表/设置 | E2E | 是 | U-BO-001/003 | - | - | P3B-E2E-001 | 种子列表可见、引擎卡片可见；改引擎后 `bot/updateBot` 实调 engine=codex |
| AC-BG-020 | 改引擎提示 | E2E | 是 | - | BC-P3B-01 | - | P3B-E2E-001 | 提示「对之后新建的会话生效，已有会话不变」；已有会话引擎仍 pi（Bot 引擎 codex） |
| AC-BG-021 | 建群计数/上限 | E2E | 是 | U-BO-002 | BC-P3B-02 | - | P3B-E2E-002/008 | 真勾到第 13 人 → 「13 / 12（超出上限）」+ 1011 中文提示，`createGroup` 调用 0 次；创建成功进群页 |
| AC-BG-022 | 群页→话题 | E2E | 是 | - | - | - | P3B-E2E-003/008 | 群页可见（成员带角色、群记忆可查看/编辑）、点话题进话题页；右栏成员=群成员 2 行（群外 Bot 不出现）、群记忆条数 |
| AC-BG-023 | 话题头无引擎 + 归档入口 | E2E | 是 | - | BC-P3B-03 | - | P3B-E2E-003/004 | 话题头不含 pi；点归档弹出真对话框（archive-dialog 可见）、话题仍进行中、未调用 archiveTopic（P5a 起真入口，见 P5a 段） |
| AC-BG-024 | 右侧栏三类 + 开合 | E2E | 是 | - | - | - | P3B-E2E-001/003/006/009/010 | 群话题形态（成员/群记忆条数/状态，003/006）、Bot 单聊形态（Bot 引擎 001、指令/私有记忆 009）、普通形态（项目/引擎/上下文用量实数据 1234 tokens）；开合写 localStorage 且 reload 后保持（010）；1024 字标不压话题头 |
| AC-BG-025 | 记忆 1009 重读 | E2E | 是 | U-BO-005 | BC-P3B-04 | - | P3B-E2E-005 | 保存 1009 → 提示「文件已被改过」→ 重读拿到新内容且错误态复位（重读按钮消失） |
| AC-BG-026 | 归档只读 + 取消归档 | E2E | 是 | U-BO-005 | BC-P3B-05、BC-P3B-06 | - | P3B-E2E-006/007 | 群话题：只读、无取消归档按钮、重开仍只读（topic.state 或 session.archivedAt 判定）；普通会话：实调 `unarchiveSession` 1 次、恢复可写、切走再回来仍可写 |
| 错误码映射 | 1003/1011/1002/1001/1007/1008/1009/未知 | unit | 是 | - | - | U-BO-001~006 | - | 中文文案、不暴露裸码 |
| 空数据防护 | 后端返回 data:null | unit | 是 | - | - | U-BO-007 | - | 列表按空列表处理，不让启动期取数崩页面 |

### 边界契约

| ID | 判据 | 依据来源 |
|---|---|---|
| BC-P3B-01 | 改引擎只影响之后新建会话（服务端 D5 口径） | 契约 §6 D5 + api/14 |
| BC-P3B-02 | 成员上限 12，超限 1011（管理员计入） | P2a 实现 + api/14（真库实测 U-GRP-004/010） |
| BC-P3B-03 | 「完成并归档」入口：P3b 阶段只做占位提示；**P5a 起为真入口**（打开归档确认对话框，未确认前不调用 `topic/archiveTopic`、不写任何状态） | 任务卡 P3b 范围 + FORGE-019 / P5a（设计 v2 §3） |
| BC-P3B-04 | 保存记忆带 mtime，不一致 1009 | api/12 §3 + P1a 真库实测 |
| BC-P3B-05 | 归档会话写操作 1007，UI 只提示不替代 | 契约 §3.5 / §8.5 + P2b 实测 |
| BC-P3B-06 | 群话题归档是终态：不提供取消归档，只读态以 `topic.state` 或 `session.archivedAt` 判定，重开仍只读 | 契约 §8.5（PM 裁定）+ P3c 后端 1007 |

### 覆盖汇总（UI 段）

| 指标 | 值 |
|---|---|
| 功能点覆盖 | 8/8 = 100%（AC-BG-019~026）+ 错误码映射 + 空数据防护两行附加 |
| 风险维度覆盖 | 前端 6 适用 / 6 覆盖 = 100% |
| 必测场景覆盖 | 本段 10/10 = 100%（8 条 AC + 错误码映射 + 空数据防护；这是 AC 设计覆盖维度，与 E2E 条数无关）；模块级 UI 段合计 14/14（含 P5a 4 条 AC-BG-033~036，见文末 P5a 段） |
| P0 覆盖 | 全部由 E2E + unit 覆盖 |
| E2E 用例数 | 17 条（P3B-E2E-001~011 + P5-E2E-001~006），覆盖 Bot 改引擎/建群上限/群页话题/归档入口开真对话框/记忆 1009/群话题终态/普通会话取消归档/建群进群页/Bot 单聊可达/三类右栏截图/窗口变窄后 hero 位移重算与净空（011）+ P5a 归档主流程 6 条（手填归档/1008/失败重试/1007/1024 结论行/5000 重拉校正） |
| 缺口 | 无组件级单测（项目无组件测试库，已注明由 E2E 承担）；真实 Electron IPC 链路由主进程契约测试承担 |

## P4a 群话题运行时（FORGE-016）

被测代码：`packages/forge-core/src/topic/{mentions,topicLog,topicClaims,topicPrompt,topicRuntime}.ts`、`packages/forge-core/src/subagent/subagentService.ts`、`packages/forge-desktop/src/pi/{memberAgentRuntime,piConversationAdapter,createPiAgentSessionFactory}.ts`。

| 用例组 | 用例 | 覆盖点 | 类型 |
|---|---|---|---|
| U-P4-MEN-001~008 | 最长名优先、后/前边界、全角＠、同 Bot 去重、未知名、无前导 @ 负向、空输入 | @ 路由 | unit |
| U-P4-CLAIM-001~006 | 路径归一、冲突只算他人、合并更新、空认领、释放整组、空路径忽略 | 认领表 | unit |
| U-P4-LOG-001~005 | 跨实例续号、并发不撞号、坏尾行容错、分页、topicId 校验 | 话题日志 | unit |
| U-P4-INJ-001~006 | 身份块无私有记忆哨兵、成员 prompt 组成、截断顺序（规则不截）、未决项整行取末行、摘要单行 | 注入/摘要 | unit |
| U-P4-DSP-001~010 | 归档 1007、非群话题 1002、并发闸 3 补位、1010 不派不改表、认领合并、spawn 失败计入批次、started 早于回执、4 分钟超时、活动重置、归档清计时 | 派活/计时 | unit |
| U-P4-BATCH-001~006 | 恰好一次汇总、失败成员计入、重复终态去重、管理员 streaming 挂起、用户消息优先、两批独立 | 批次汇总 | unit |
| U-P4-RESTART-001~003 | 重启标 failed 并释放认领/删 runtime/不注入、已归档直接删、坏文件与 tmp 清理 | 重启恢复 | unit |
| U-P4-GATE-001~002 | 成员不阻塞 done、孤儿清理不删成员且仍在列表 | done 门控 | unit |
| P4-INT-001~006 | 两话题不串、requestId 唯一、spawn options、首条消息 @2 人 1 lease/1 订阅/事件不丢、活动事件透传、无 agentId 忽略 | spawn 通道 | 集成（假总线） |
| P4-PRB-001 | 真实 spawn 后成员工具清单 | **未验到**（本机无模型凭据）；替代证据：agent 文件 frontmatter `exclude_extensions: pi-memory`、disallowed_tools、内容未变不重写 | 探针 |
| P4-PRB-002 | 回灌走 sendCustomMessage(custom/display/details, triggerTurn:true)，无新 user 条目 | 回灌通道 | 探针 |

反向验证（改坏→红→还原→绿）：MEN、CLAIM、DSP、RESTART、GATE 各 1 条实跑；LOG、INJ、BATCH 在开发过程中先红后修（seq 续号、截断预算、同 tick 双注入）。

### P4a 返工后补充（`a357675` 之后的用例，以此表为准）

上表是首轮清单；QA 两轮复测后新增/加强了以下用例，旧表未列的一律以本表为准。

| 用例组 | 用例 | 覆盖点 | 类型 |
|---|---|---|---|
| U-P4-DSP-011 | 归档与在途 spawn 竞态：丢弃回执、用真 id 停、不补发 queued | 归档 | unit |
| U-P4-DSP-012 | 重启后已归档话题 `dispatchForSession` → 1007 | 归档门禁 | unit |
| U-P4-DSP-013 | 非参与者派活 → 1001 不 spawn | 派活校验 | unit |
| U-P4-BATCH-007 | 摘要总长 ≤6000（含截断标注） | 摘要 | unit |
| U-P4-BOT-001/002 | 删 Bot 只停它的 run、不置锁；回执窗口内删 Bot 仍停真 id | 生命周期 | unit |
| U-P4-MSG-001 | 成员日志写入后发 `topic.message` | 事件 | unit |
| U-P4-GATE-003~005 | 先 ingest 后 mark 不拖 done；`session/archiveSession` 触发钩子 | 门控/归档 | unit |
| U-P4-INJ-007~010 | 真实记忆哨兵（私有记忆不入群话题）、顺序、每轮现算、只取最终一条 | 注入 | unit |
| U-P4-RPC-001/002 | 1010 信封 `data.conflicts`（含 requestedBy）；getMessages 1001/1002、归档可回看 | RPC | unit |
| P4-INT-007~009 | 回灌空闲时 await 返回即完成、triggerTurn:false 不登记、已在 streaming 走 steer 不补发 | 回灌时序 | 集成（adapter） |
| P4-INT-010 | 回灌轮终态 error：不补发 mainTurnEnd、error 状态保留 | 回灌时序 | 集成（adapter） |
| P4-CORE-001~005 | 穿过 `createForgeCore`：事件四路径；onMessage 去重；两批串行；session 归档停成员/stopped/认领/runtime；归档批次 summarized 不再注入 | 装配 | 集成（真装配） |
| U-MB 扩展 | `extraSystemBlocks`：真实记忆哨兵、已有记忆头仍拼、每轮现算 | 注入 | unit（extensions） |

反向验证：MEN / CLAIM / DSP / RESTART / GATE 各 1 组实跑「红→绿」；LOG / INJ / BATCH / MSG / P4-INT-007 / DSP-012 在开发与 QA 复测中先红后修。

---

## P4b UI 接入（FORGE-017，2026-12-22）

> 对象：分支 `dev-v0.3.0-wt13`（基于主干 `5b02efe`，P4a 已合入）。对应 PRD §7 AC-BG-027~032、API 14 §7。
> 自动化等级：mock-backend（Playwright `e2e/p4bTopic.spec.ts`）；unit 为 node:test。

### P4b 用例

| 用例 | 覆盖点 | 对应 AC | 类型 |
|---|---|---|---|
| P4B-E2E-001 | 话题流历史 + 实时合并、seq 去重、injected 标系统汇总、Bot 名字解析 | AC-BG-027 | E2E |
| P4B-E2E-002 | @ 候选只列 participants∩群成员且不含管理员（含全角 ＠）；发送只走 sendMessage、无 topic/dispatch | AC-BG-028 | E2E |
| P4B-E2E-003 | memberStatus 驱动右栏/话题头：queued(agentId:null)→running→终态；旧 run 不覆盖新 run；failed/stopped | AC-BG-029 | E2E |
| P4B-E2E-004 | 岛任务行 owner：无 running=管理员 → 最新 running → 回退 → 全终态立即回退管理员 | AC-BG-030 | E2E |
| P4B-E2E-005 | 切回话题按 afterSeq 增量恢复（[0,3]），实时条目与历史页去重无重复行 | AC-BG-027 | E2E |
| P4B-E2E-006 | 已归档话题：话题流只读可回看、输入禁用、只读条与归档徽标 | AC-BG-032 | E2E |
| P4B-E2E-007 | 历史游标不被实时超前事件推过未读页（延迟首屏 + seq150 实时 + loadMore → afterSeq=100、150 行无缺口） | AC-BG-027 | E2E |
| P4B-E2E-008 | hasMore 续读：afterSeq 按每页最后 seq 推进（[0,100,200]），翻到读完无重复行 | AC-BG-027 | E2E |
| P4B-E2E-009 | 切回乱序：在途旧响应不得覆盖新话题（readSeq 防串台） | AC-BG-027 | E2E |
| P4B-E2E-010 | 话题日志非空时无空态 hero、输入固定底部且不压消息行 | AC-BG-027 | E2E |
| P4B-E2E-011 | App 会话列表直达群话题：目标行/任务行 owner 回退管理员（不回退 π）+ 实时 running 转成员 + `subagent/queryList` 首屏恢复 | AC-BG-030 | E2E |
| P4B-E2E-012 | 已删除成员：`topic.message` 的 botId 不在群成员里 → 渲染「已删除成员」（不是 botId 原文） | AC-BG-027 | E2E |
| P4B-E2E-013 | 旧响应丢弃：同话题慢请求后到，不得覆盖已更新的 entries / 历史游标 / hasMore | AC-BG-027 | E2E |
| P4-CORE-006 | 注入轮看门狗：回灌 custom 轮挂起 → 超时 canceled 恰一次 + abort 真中断 + 话题流可见提示行 | AC-BG-031 | integration |
| U-P4B-AT-001~006 | detectMentionContext：半角/全角、中文紧邻、邮箱负向、空白/越界；filterMentionCandidates：排序/空串/无匹配/limit | AC-BG-028 | unit |
| U-P4B-ISL-001 | buildIslandRows taskOwner 只覆盖任务行，目标行仍用 owner | AC-BG-030 | unit |

计数：设计覆盖 13/13（P4b E2E 全自动化）；integration 新增 1 条（P4-CORE-006）；unit 新增 7 条（atCompletion 6 + islandEntries 1）。
AC-BG-031（注入轮 watchdog）已自动化：`P4-CORE-006` 走真实 `createForgeCore` 装配（desktop `test/topicCoreIntegration.test.ts`），断言看门狗超时真中断（canceled 恰一次 + abort ≥1）+ 话题流出现可见提示行；普通 `sendMessage` 的 watchdog 路径由 `createForgeCore.test.ts` 既有 35 条回归覆盖，未受影响。

### 反向验证（改坏→红→还原→绿）

| # | 改坏点 | 变红的用例 | 结果 |
|---|---|---|---|
| 1 | BotOrgShell @ 候选不再排除管理员 | P4B-E2E-002（mention-item-bot-admin 期望 0 实得 1） | 红 → 还原 → 绿 |
| 2 | RightSidebar 忽略 memberStatuses | P4B-E2E-003（data-status 期望 queued 实得 standby） | 红 → 还原 → 绿 |
| 3 | buildIslandRows 任务行忽略 taskOwner | P4B-E2E-004（owner 期望 阿岚 实得 管理员） | 红 → 还原 → 绿 |
| 4 | useTopicStream 切回时用增量页替换缓存 | P4B-E2E-005（行数期望 4 实得 1） | 红 → 还原 → 绿 |
| 5 | 话题页 ConversationView 不传只读 | P4B-E2E-006（只读条不可见） | 红 → 还原 → 绿 |
| 6 | useTopicStream 用合并后 entries 的最大 seq 当历史游标 | P4B-E2E-007（行数期望 150 实得 101，afterSeq 期望 100 实得 150） | 红 → 还原 → 绿 |
| 7 | App 直连群话题不传 `island-owner` | P4B-E2E-011（目标行 owner 期望 管理员 实得 π） | 红 → 还原 → 绿 |
| 8 | TopicStream 找不到 Bot 时显示 botId 原文 | P4B-E2E-012（名字期望 已删除成员 实得 bot-deleted-xxx） | 红 → 还原 → 绿 |
| 9 | useTopicStream 卸载时不推进 loadSeq | P4B-E2E-013（末次 afterSeq 期望 2 实得 1，游标被旧响应拉回） | 红 → 还原 → 绿 |

变异 1 首次未红：TOPIC_A 的 participants 未含管理员，断言空转；把管理员加入 participants 后变异必红，证明断言有效。
变异 7 首次未红：当时目标行未渲染（缺 `goal.statusChanged` 事件），断言空转；补事件让目标行在场后变异必红（期望 管理员 实得 π）。
变异 9 首次未红：当时误判守卫在 `load()` 的所有权判定上（实际拦住的是卸载时推进 `loadSeq`），去掉正确守卫后必红——据此把实现收敛为最小改动（只在 `onScopeDispose` 推进 `loadSeq`）。

### 回归与说明

- P3b e2e：**修复前** QA 复测 `15a56cf` 为 45/50（5 次失败全是 `P3B-E2E-010`，报 -97；单跑 `-g P3B-E2E-010 --repeat-each=5` 为 1 过 4 败），即上一轮交付所称「50/50 全过」不成立——那次属偶发绿。根因有两层：① 话题页挂载时日志仍在加载（`viewIsEmpty=false`），`onMounted` 提前 return 导致 `ResizeObserver` 未建立，窗口 1440→1024 后无人重测 hero 净空；② 净空公式混用「相对 offsetParent 的 offsetTop」与视口坐标（offsetParent 是 `MAIN.content`，含视图外 177px），且 hero 高度只取盒子高（字标 margin 溢出未计），重算结果仍压住话题头。
  **修复**：① `ResizeObserver` 改为无条件建立（回调内再判 `viewIsEmpty`）——这是阻断根因，QA 反向验证改回旧写法后 `P3B-E2E-011` 立即变红；② 净空与居中计算统一改用视口坐标，位移取实际 transform 的 translateY（不用 `heroLift.value`，避免过渡中自反馈），hero 自然顶由当前 rect 反推，净空下限取话题头底边 +8px——QA 实测旧公式配新 Observer 跑 5 次也全过（5/5），故此步为口径加固、非阻断必需，新公式本身全量通过。
  **修复后实测**：`botOrg.spec.ts --repeat-each=5` 连续两轮 **55/55、55/55**（共 110/110，11 条 × 5 遍）；单跑 `-g P3B-E2E-010 --repeat-each=5` **5/5**（修复前同样命令为 5/5 全败）。新增 `P3B-E2E-011` 锁定「窗口变窄后 hero 位移必须重算 + 字标不压话题头」。
- P3a e2e 8 全过；sessionTime 3、freeSession 8、island 13 全过。
- 四包（P4b 交付当时实测）：core 841、extensions 153、desktop 549（546+3 skip）、ui 683（676 + 新增 7）；**当前主干复验数字见文末 P5a 段（core 853 / extensions 153 / desktop 550（547+3skip）/ ui 691）**。
- 限制（写实）：App 会话列表直达群话题时无 `topic/getTopic` RPC，拿不到 participants/群公告，故 **@ 候选与完整成员态仍只在 Bot/群话题页（BotOrgShell）提供**；该路径下岛目标行/任务行 owner 已回退管理员并接上 `subagent/queryList` 首屏恢复（见 P4B-E2E-011）。

---

## P5a 归档主流程（FORGE-019，2026-12-22）

> 对象：分支 `dev-v0.3.0-wt14`（基于主干 `f011859`）。对应 PRD §8 AC-BG-033~036、API 14 §3。只做 P5a（无起草 P5b），methodNames 保持 115。
> 本段含 QA2 复测返工一轮（2×P1 + 2×P2 + 1×P3）：旧 `P3B-E2E-004` 占位断言改写、5000 信封 + 重拉校正、`memoryAppended` 幂等口径、saveSession 失败补偿、成员 stopped/认领释放。
> 自动化等级：core 单测 node:test；UI 单测 node:test；E2E mock-backend（Playwright `e2e/p5Archive.spec.ts`）。

### 第 0 步 业务关系网

- **数据关系网**：`topics`（topicId/state/conclusion/claims）→ 1:1 `sessions`（archivedAt）→ 群 `MEMORY.md`（一条 `source: archive; topic: <id>` 条目）；`TopicService.archive` 写这三处，`archiveQueues` 是纯内存 topic 串行锁。
- **验证关系网**：归档改 topics.state → 连带验证会话只读、群页已归档列表、话题头结论行、话题流回看；写群记忆 → 连带验证 P5-INT 的真文件单行与不双写；并发锁 → 连带验证 conclusion 不被覆盖；1008 → 连带验证话题保持 open 不落盘。

### P5a 用例

| 用例 | 覆盖点 | 对应 AC | 类型 |
|---|---|---|---|
| P5-INT-001 | 非空结论归档：单行 source/topic、conclusion 存原文、话题与会话归档 | AC-BG-033/035 | unit |
| P5-INT-002 | 空结论仍归档、不写记忆、memoryAppended=false | AC-BG-034 | unit |
| P5-INT-003 | 301 字 → 1008 conclusion-too-long、话题 open 不落盘 | AC-BG-034/035 | unit |
| P5-INT-004 | 已归档再归档 1007、记忆仍 1 条、conclusion 不被覆盖 | AC-BG-035 | unit |
| P5-INT-005 | `Promise.all` 并发：1 成功 1×1007、记忆恰 1 条、队列条目清理 | AC-BG-035 | unit |
| P5-INT-006 | 成员在跑时归档（真运行时钩子）：成员 stopped + 认领释放 + 话题归档 | AC-BG-033/035 | unit |
| P5-INT-007 | 记忆满全 pinned → 1008 memory-full、话题 open | AC-BG-034/035 | unit |
| P5-INT-008 | 半归档：append 成功+saveTopic 抛→重试对账不双写并最终归档 | AC-BG-035 | unit |
| P5-INT-009 | 种子旧 conclusion + 空结论归档保留旧值（既定语义） | AC-BG-034 | unit |
| P5-INT-010 | 空结论但群记忆已有该话题 archive 条目 → memoryAppended=true（幂等口径）、不重复写 | AC-BG-035 | unit |
| P5-INT-011 | saveSession 失败：归档抛错（会话没写归档时间）→ 重试走 1007 分支并 best-effort 补齐 | AC-BG-035 | unit |
| P5-INT-012 | 落盘异常（saveTopic 抛错）→ RPC 层 5000 信封（不 reject）、话题仍 open | AC-BG-034/035 | unit |
| U-P5-FLOW-004/005/006/007/010/011/012 | 防重复、1008 保持、1007 收敛、成功 done、1002 回群页、60s 兜底+迟到响应丢弃、5000 行内+重拉校正 | AC-BG-034 | unit（ui） |
| P5-E2E-001 | 入口→手填结论→确认→归档→只读（输入禁用+只读条）→回群页→继续新话题（建话题框打开、不预填；archiveTopic 恰调 1 次、参数正确） | AC-BG-033/036 | E2E |
| P5-E2E-002 | 1008 保持对话框与 open，改短后归档成功 | AC-BG-034 | E2E |
| P5-E2E-003 | 归档失败不假归档、可重试 | AC-BG-034 | E2E |
| P5-E2E-004 | 别处已归档 1007 → 关闭+提示+刷新为只读 | AC-BG-034 | E2E |
| P5-E2E-005 | 1024 窄窗：归档结论行不压话题头 | AC-BG-036 | E2E |
| P5-E2E-006 | 5000 落盘异常：行内错误 + 重拉校正（listTopics 再拉一次），不卡在「归档中」 | AC-BG-034/035 | E2E |
**群记忆单行**由 P5-INT-001 用真 store 断言（E2E 是 mock-backend，不写真实 MEMORY.md）。

### 反向验证（改坏→红→还原→绿）

| # | 改坏点 | 变红用例 | 结果 |
|---|---|---|---|
| 1 | 去掉 topicId 串行锁 | P5-INT-005（只有一次成功） | 红→还原→绿 |
| 2 | 去掉 archive 条目对账 | P5-INT-008（重试不双写） | 红→还原→绿 |
| 3 | 去掉 UI 的 1007 收敛分支 | U-P5-FLOW-006（状态断言） | 红→还原→绿 |
| 4 | 去掉 RPC 层的落盘异常捕获（直接冒泡 reject） | P5-INT-012（5000 信封） | 红→还原→绿 |
| 5 | 空结论时跳过对账（memoryAppended 只在有结论时算） | P5-INT-010（幂等口径） | 红→还原→绿 |
| 6 | 落盘用归档前的旧快照（覆盖钩子释放的认领） | P5-INT-006（认领已释放） | 红→还原→绿 |

### 本次测试用例变更说明

① **改了哪些用例**：新增 core `topicArchiveLock.test.ts`（P5-INT-001~009）、ui `archiveFlow.test.ts`（U-P5-FLOW + countConclusion）、E2E `p5Archive.spec.ts`（P5-E2E-001~005）；新增 AC-BG-033~036 与本矩阵 P5a 段。
② **为什么改**：P5a 把「完成并归档」占位接成真入口，并修并发双写、半归档、1008 两类 reason 与 60s 兜底，需逐点钉住（设计 v2 评审的阻断项）。
③ **哪些是回归项**：core 既有 841+新增 9、extensions 153、desktop 550（547+3skip）、ui 683+新增 7；普通会话/Bot 单聊发送、既有 300 字/空结论/原文语义、P4a 归档钩子、事件白名单唯一性。

### FORGE-021 变更记录（2026-12-23，Bot 单聊身份注入，AC-BG-037）

① **改了哪些用例**：新增 core `topicPrompt.test.ts` 的 `U-BOT-ID-001~003`（`buildBotIdentityBlock`：含 name/role/instructions 与 `<!-- forge-bot-identity -->`、空 role、≤2000 截断）；新增 desktop `createForgeCore.test.ts` 的 `U-BOT-ID-004`（`sessionExtraSystemBlocks` 身份块按 `session.botId` 取、两 Bot 不串、普通会话空、群话题不混）与 `U-BOT-ID-005`（真实 `createSessionMemoryBridge` 注入路径：身份块 + `<userData>/memory/bots/<botId>/MEMORY.md` 同轮注入、不串 user/group、`recall`/`forget` 生效）。PRD 新增 AC-BG-037。
② **为什么改**：Bot 单聊 systemPrompt 完全不带 `bot.name/role/instructions`，问「你是谁」答「我是 SubQ Savant」；补身份块与私有记忆真实注入的回归钉子。
③ **哪些是回归项**：四包全量单测（core 856 / ext 153 / desktop 549+3skip / ui 691 / scripts 9）、typecheck 与全工作区 build、相关 E2E `botOrg + p4bTopic` 24/24、群话题管理员身份块与 `U-P4-INJ-007` 隔离断言。

### QA2 复测返工后的用例变更（2026-12-22）

① **改了哪些用例**：
- **P3B-E2E-004 改写**（P1-1）：旧断言「点击提示 P5 占位」与 P5a 真入口冲突 → 改为「点击 → archive-dialog 可见、archive-conclusion 可见、话题仍进行中、未调用 `topic/archiveTopic`」。
- **新增 P5-INT-010/011/012**（P2-2 边界）：memoryAppended 幂等口径（空结论但已有 archive 条目）、saveSession 失败后的 1007 best-effort 补偿、落盘异常 → RPC 5000 信封。
- **P5-INT-006 加强**（P2-2）：由「只记 hook 被调用」改为接真 `TopicRuntime`：断言在跑成员 `stopped`、真 agent 收到 stop、认领被释放、话题归档。
- **新增 U-P5-FLOW-012**（P1-2）：5000 → 行内错误 + `needsRefresh`（触发重拉校正），1008 不触发重拉。
- **P5-E2E-001 补断言**（P2-1）：点 `archive-next` → 建话题框打开且标题不预填；已归档话题输入禁用 + 只读条可见。
- **新增 P5-E2E-006**（P1-2）：5000 → 行内错误、不再显示「归档中」、`topic/listTopics` 被再拉一次。
② **为什么改**：QA2 独立复测判不可签字——旧 `P3B-E2E-004` 仍断言 P5 占位（既有回归红）；`saveTopic` 抛错从 `topic/archiveTopic` 直接 reject（无 5000 信封），UI 卡在 `archiving` 直到 60s；`memoryAppended` 幂等口径、saveSession 补偿、成员 stopped/认领释放三处边界无用例。
③ **哪些是回归项**：core 既有 841 + 新增 12、extensions 153、desktop 550（547+3skip）、ui 683 + 新增 8；`P3B-E2E-001~011` 其余 10 条、P4b 13 条、P3a 8 条、sessionTime 3、freeSession 8、island 13（P5a 触不到）。

---

## 新会话浮层一步拉群（FORGE-022，2026-12-23）

> 对象：分支 `dev-v0.3.0-wt17`（基于主干 `9c7bfc1`）。对应 PRD §10 AC-BG-038。只改 `NewSessionDialog.vue` 及同目录新增子组件/纯逻辑文件。

### 用例

| 用例 | 覆盖点 | 对应 AC | 类型 |
|---|---|---|---|
| U-NSG-001 | 管理员候选只列 pi 引擎；成员候选排除管理员 | AC-BG-038 | unit |
| U-NSG-002 | 成员总数含管理员且去重 | AC-BG-038 | unit |
| U-NSG-003 | 校验顺序：管理员 → 成员 → 上限 → 第一句话 → 工作目录 | AC-BG-038 | unit |
| U-NSG-004 | 群名自动生成（最多 3 个名字，其余「等 N 人」） | AC-BG-038 | unit |
| U-NSG-005 | 群名去重（占用则加（2）（3）） | AC-BG-038 | unit |
| U-NSG-006 | 话题标题：压成单行并截 80 | AC-BG-038 | unit |
| U-NSG-007 | 长 Bot 名：群名 ≤60 字（含「等 N 人」后缀） | AC-BG-038 | unit |
| U-NSG-008 | 长群名去重：加（2）后缀后仍 ≤60 字 | AC-BG-038 | unit |
| NSG-E2E-001 | 空群态：选 pi 管理员 + 成员 + 第一句话 → createGroup（自动群名/公告默认/工作目录默认项目）→ createTopic（用返回 groupId）→ 首条消息 → 进入群话题 | AC-BG-038 | E2E |
| NSG-E2E-002 | 校验：无管理员 / 无成员 / 无第一句话 → 中文提示且不建群；1024 布局完整 | AC-BG-038 | E2E |
| NSG-E2E-003 | 已有群：仍走选群建话题，不显示就地建群 | AC-BG-038 | E2E |
| NSG-E2E-004 | 建话题失败信封：deleteGroup 回滚、不发消息、浮层不关闭 | AC-BG-038 | E2E |
| NSG-E2E-005 | 首条消息延迟 2.5s：仍 1s 内关浮层并进入话题（不被整轮回复阻塞），消息后台发出 | AC-BG-038 | E2E |
| NSG-E2E-006 | createTopic 直接 reject（IPC 断链）：同样 deleteGroup 回滚 + 中文错误 | AC-BG-038 | E2E |

### 反向验证（改坏→红→还原→绿）

| # | 改坏点 | 变红用例 | 结果 |
|---|---|---|---|
| 1 | 管理员候选去掉 pi 引擎过滤 | U-NSG-001 | 红→还原→绿 |
| 2 | createTopic 不用 createGroup 返回的 groupId（传空串） | NSG-E2E-001 | 红→还原→绿 |
| 3 | 去掉建话题失败后的 deleteGroup 回滚 | NSG-E2E-004 | 红→还原→绿 |
| 4 | 回到「先等 sendMessage 返回再切会话」 | NSG-E2E-005（1s 内浮层未关） | 红→还原→绿 |
| 5 | 群名不为「等 N 人」后缀预留预算 | U-NSG-007（>60 字） | 红→还原→绿 |
| 6 | 群名去重后缀不预留位置 | U-NSG-008（>60 字） | 红→还原→绿 |

### 本次测试用例变更说明（FORGE-022）

① **改了哪些用例**：新增 ui unit `newGroupInline.test.ts`（U-NSG-001~008）与 E2E `newSessionGroup.spec.ts`（NSG-E2E-001~006）；新增 AC-BG-038（合入时由 037 顺延，037 已由 FORGE-021 占用）与本矩阵 FORGE-022 段。旧 `P3A-E2E-001/002/003` 等保持不变。
② **为什么改**：群话题页无群时原来只「去新建群」（跳管理页、4 项必填）；现在就地一步建群建话题，需要断言调用顺序（createGroup → createTopic 用返回 groupId → 首条消息 → 进入话题）、校验提示、已有群不回归、失败回滚。
③ **哪些是回归项**：core 853、extensions 153、desktop 550（547+3skip）、ui 691 → 699（+8）；`botOrgP3a` 9 条、`botOrg` 11 条、`onboarding` 3 条（合计 23）+ 本卡 6 条 = 29 条 E2E 全绿。

### QA2 复测返工（2026-12-23）

QA2 判不可签字（1 P1 + 2 P2 + 1 文档笔误），已逐条关闭并补用例：

- **P1-1 进入话题被整轮回复阻塞**：改为 `createGroupTopic` 成功后立即 `emit('created')`，首条消息 `void invoke(...).catch(...)` 非阻塞发送 → 新增 `NSG-E2E-005`（send 延迟 2.5s，浮层 1s 内必须关）。
- **P2-1 自动群名不截断**：群名按 60 字（与服务端 `GROUP_LIMITS.name` 一致）生成，先为「等 N 人」/（N）后缀留预算 → 新增 `U-NSG-007/008`。
- **P2-2 createTopic reject 不回滚**：`createdGroupId` 提到 try 外，catch 里同样 `deleteGroup`（失败才附「请在群管理页清理」）→ 新增 `NSG-E2E-006`。
- **文档笔误**：本条「回归项」的 `botOrgP3a` / `onboarding` 条数已按实际改为 9 / 3。

---

## 阶段 3 复验缺陷修复（FORGE-024，2026-12-23）

> 对象：分支 `dev-v0.3.0-wt19`（基于主干 `b3795a8`）。对应 PRD AC-BG-006/024/028/030/038。修复 D-01（一步建群成功但浮层不关、无项目工作目录必填）、D-06（群话题右栏成员 0）、D-07（群话题 @ 候选为空）。

### 根因

| 缺陷 | 根因 |
|---|---|
| D-01 浮层不关 | `group/createGroup` 发 `group.changed` → App `loadBotOrg` 把群列表填非空 → `NewSessionDialog` 的 `hasGroups` 翻真，卸载 `NewGroupInline`；组件已卸载，Vue 3.5 的 `emit()` 直接返回（`if (instance.isUnmounted) return`），`created` 永远到不了父级，浮层停在原处 |
| D-01 无项目必填 | `NewGroupInline` 的工作目录只从项目列表取默认；零项目时为空，被本地校验和 `group/createGroup` 的「workDir 必须是已存在的绝对目录」双重挡住，而 UI 拿不到 `<userData>/free-workspace` 路径 |
| D-06 成员 0 | 会话列表直达群话题路径在 `App.vue` 渲染 `RightSidebar` 时没传 `:group/:topic/:members`（只有 `BotOrgShell` 传对了） |
| D-07 @ 候选空 | 同一路径 `ConversationView` 没传 `:mention-candidates`（`topic-bots` 还是全量 Bot） |

### 用例

| 用例 | 覆盖点 | 对应 AC | 类型 |
|---|---|---|---|
| U-NSG-009 | 无项目场景不校验工作目录（`requireWorkDir=false`），其余校验顺序不变 | AC-BG-038 | unit |
| U-GRP-011 | `GroupService` 注入 `defaultWorkDir`：workDir 省略/空白回落默认；显式 null、非法路径仍 1001 | AC-BG-006 | unit |
| NSG-E2E-007 | 建群触发 `group.changed`（群列表翻非空）时就地表单不被卸载，浮层 1s 内关闭并进入话题 | AC-BG-038 | E2E |
| NSG-E2E-008 | 无项目：工作目录留空不报错，提交省略 workDir（由服务端回落自由工作区） | AC-BG-038 | E2E |
| NSG-E2E-009 | 会话列表直达群话题：右栏成员=全组成员（3 人，不含编外），@ 候选=participants∩群成员且不含管理员 | AC-BG-024/028/030 | E2E |

### 反向验证（改坏→红→还原→绿）

| # | 改坏点 | 变红用例 | 结果 |
|---|---|---|---|
| 1 | `hasGroups` 去掉 `!inlineCreating` 锁 | NSG-E2E-007（浮层 1s 内未关） | 红→还原→绿 |
| 2 | 无项目仍强制校验工作目录 | NSG-E2E-008（出现「工作目录不能为空」） | 红→还原→绿 |
| 3 | 右栏去掉 `:members` 接线 | NSG-E2E-009（成员数不是 3） | 红→还原→绿 |
| 4 | 会话视图去掉 `:mention-candidates` 接线 | NSG-E2E-009（@ 菜单不出现） | 红→还原→绿 |

### 本次测试用例变更说明（FORGE-024）

① **改了哪些用例**：新增 ui unit `U-NSG-009`、core unit `U-GRP-011`、E2E `NSG-E2E-007/008/009`（`newSessionGroup.spec.ts` 由 6 条增至 9 条）；`newSessionGroup.spec.ts` 的 mock 群列表改为每次返回新数组（真实 IPC 会反序列化成新对象，原地 push 不触发 Vue 更新，否则无法复现 D-01）。
② **为什么改**：三个缺陷都是「真实入口下状态没接对」，需要按真实入口断言：建群事件刷新期间表单必须存活、零项目不挡路、直达路径的右栏与 @ 候选必须与群成员一致。
③ **哪些是回归项**：core 856 → 857（+1）、extensions 153、desktop 552（549+3skip）、ui 699 → 700（+1）；`newSessionGroup.spec.ts` 其余 6 条与 `botOrg`/`p4bTopic`/`p5Archive` 等群话题相关 E2E 均为回归项。

---

## 群创建 / 建话题 / 群设置保存的跨 IPC 克隆失败（FORGE-031，2026-12-23）

> 对象：分支 `dev-v0.3.0-wt23`（基于主干 `28c4449`）。对应 PRD AC-BG-021/022/024。修复 D-02 新建群、D-04 群页「开始一个任务」、D-13 群设置保存：提交时把 Vue 响应式数组直接传 `window.forge.invoke`，contextBridge 结构化克隆报 `An object could not be cloned.`，RPC 未发出。

### 根因

| 缺陷 | 根因 |
|---|---|
| D-02 / D-04 / D-13 | `GroupCreateDialog.vue` 的 `members: selected.value`、`GroupPage.vue` 的 `members: editMembers.value` 与 `participants: editMembers.value` 都是 `ref<string[]>` 的 `.value`（Vue reactive Proxy）。浏览器 mock 同域直传不克隆，所以旧 E2E 全绿；真实 Electron 的 contextBridge 走结构化克隆，Proxy 不可克隆，invoke 直接抛错。 |

### 用例

| 用例 | 覆盖点 | 对应 AC | 类型 |
|---|---|---|---|
| P3B-E2E-012 | D-02 建群：UI 提交入参经 `structuredClone` 边界成功，真调 `group/createGroup`，members 为普通数组，建群后进群页 | AC-BG-021 | E2E |
| P3B-E2E-013 | D-04 建话题：参与者在克隆边界后到达 `topic/createTopic`，返回 sessionId 并进入话题 | AC-BG-022 | E2E |
| P3B-E2E-014 | D-13 群设置保存：成员数组可克隆、公告与成员落盘后重载可见 | AC-BG-022/024 | E2E |

### 反向验证（改坏→红→还原→绿）

| # | 改坏点 | 变红用例 | 结果 |
|---|---|---|---|
| 1 | `GroupCreateDialog` 的 `members` 还原为 `selected.value` | P3B-E2E-012（payload 未到达） | 红→还原→绿 |
| 2 | `GroupPage.submitTopic` 的 `participants` 还原为 `editMembers.value` | P3B-E2E-013 | 红→还原→绿 |
| 3 | `GroupPage.saveSetting` 的 `members` 还原为 `editMembers.value` | P3B-E2E-014 | 红→还原→绿 |

### 本次测试用例变更说明（FORGE-031）

① **改了哪些用例**：`botOrg.spec.ts` 新增 `P3B-E2E-012/013/014`（11 → 14 条）。
② **为什么改**：旧群相关 E2E 走浏览器 mock，同域传参不做结构化克隆，掩盖了真实 IPC 边界上 Proxy 不可克隆的问题；新用例在 mock seed 里显式 `structuredClone` 入参，按真实边界断言。
③ **哪些是回归项**：`P3B-E2E-001~011` 全部 11 条为回归项（本轮 14/14 全绿）；core 857、extensions 153、desktop 556（553+3skip）、ui 701 均为回归。
## v12 复验缺陷修复（FORGE-032，2026-12-23）

> 对象：分支 `dev-v0.3.0-wt24`（基于主干 `28c4449`）。C-03 Bot 私有记忆 1009 冲突后切走再切回错误提示残留；E-06 长消息滚动后钻到灵动岛下面。

### 本次测试用例变更说明（FORGE-032）

① **改了哪些用例**：新增 E2E `P3B-E2E-020`（`botOrg.spec.ts`：1009 后切走再切回提示复位并重读新内容）与 `ISLAND-E2E-013`（`island.spec.ts`：长 Markdown + ask 自动展开的遮挡复测）；`ISLAND-E2E-008` 的留白量法改读滚动容器 `marginTop`、分支判断改用主行顶（产品公式不变）。
② **为什么改**：C-03 是错误提示跨 Bot 残留；E-06 是滚动后消息钻到岛下，原用例只量 padding、不覆盖滚动后的可见性。
③ **哪些是回归项**：`botOrg.spec.ts` 全量（+1）、`island.spec.ts` 16 条、四包全量单测；未放宽旧断言（008 只改取值来源，公式与容差不变）。
