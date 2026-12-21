# 15 Bot / 群 / 话题（存储与 API 层）覆盖矩阵

> 模块：15 Bot / 群 / 话题（FORGE-006 / P2a）
> 来源：PRD `docs/prd/15_bot_group_topic.md`（AC-BG-001~018）、契约 `docs/plan/mvp-bot-org-p0-contract.md` §1.1/§1.2/§2.1/§2.4/§3.5
> 接口：`docs/api/14_bot_group_topic.md`；存储：`docs/db/forge-store/schema.md`
> 状态：P2a 已实现并自测；派活（P4）、会话归档 guard（P2b）、UI（P3）、自动复盘（P2c）不在本模块
> 层级映射：unit=服务层规则与级联；API=RPC 信封与错误码；E2E=无（本模块无 UI）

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
| 字段边界 | 适用 | 名称长度（60/120）、公告 2000、成员 12、workDir 必填存在、ID 长度 64 | P0 |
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

| 风险维度 | 是否适用 | 原因 | 覆盖要求 |
|---|---|---|---|
| 交互与反馈 / 表单校验视图 / 查询筛选视图 | 不适用 | 本模块无 UI（侧栏/右栏在 P2/P3） | - |
| 页面健康 / 布局完整性 / 内容正确性 / 状态渲染 | 不适用 | 同上 | - |

---

## 覆盖基线

| AC ID | PRD 功能点 | 风险维度 | 场景 | 优先级 | 必测 | Unit ID | API ID | E2E ID | 关联验证 ID | 边界契约 ID | 核心断言 | 备注 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| AC-BG-001 | 创建 Bot | 正常流程 | 默认字段与生成 ID | P0 | 是 | U-BOT-001 | U-RPC-BGT-001 | - | bot/listBots | - | engine=pi、workDir=null、ID 形如 bot-<8hex> | - |
| AC-BG-002 | 名称唯一 | 字段边界 | 空名/超 60/重名 | P0 | 是 | U-BOT-002 | U-RPC-BGT-002 | - | group/createGroup | - | 1001 / 1001 / 1003 | - |
| AC-BG-003 | 引擎可用性 | 权限角色 | 非已接入引擎 | P0 | 是 | U-BOT-003 | - | - | - | - | 1001 | v1 仅 pi |
| AC-BG-004 | 默认工作目录 | 字段边界 | 相对/不存在/已存在 | P0 | 是 | U-BOT-003、U-BOT-004 | - | - | cwd 三级解析 | - | 非法 1001；合法保留 | - |
| AC-BG-005 | 管理员换引擎保护 | 权限角色 | 群管理员换非 pi 引擎 | P0 | 是 | U-BOT-005 | - | - | group.changed | - | 1001 + 「移交管理员」；engine 不变 | - |
| AC-BG-006 | 创建群 | 正常流程 | 校验矩阵 | P0 | 是 | U-GRP-001、U-GRP-002、U-GRP-003 | U-RPC-BGT-004 | - | topic/createTopic | - | 管理员自动计入成员；错误码 1001/1002/1003 | - |
| AC-BG-007 | 群成员上限 | 字段边界 | >12 与不存在成员；满 12 人换管理员 | P0 | 是 | U-GRP-004、U-GRP-010 | - | - | group/getGroup 成员不变 | - | 1011（含换管理员自动入群）/ 1001 | - |
| AC-BG-008 | 更新群 | 正常流程 | 重名/换成员/公告 | P0 | 是 | U-GRP-005、U-GRP-009 | U-RPC-BGT-003 | - | topic/createTopic 参与者校验 | - | 缺省不改；成员覆盖保留 joinedAt | - |
| AC-BG-009 | 读群 | 查询组合 | 详情与成员解析 | P1 | 否 | U-GRP-006 | U-RPC-BGT-003 | - | - | - | 返回 group + members + memberRecords | - |
| AC-BG-010 | 建话题=建会话 | 正常流程 | 话题行 + 会话行 | P0 | 是 | U-TOP-001、U-TOP-003 | U-RPC-BGT-005 | - | topic/listTopics | - | kind/workDir/engine/projectPath/archivedAt 口径；sessionId 唯一 | - |
| AC-BG-011 | 参与者校验 | 权限角色 | 非群成员 | P0 | 是 | U-TOP-002 | - | - | - | - | 1001 + 「不是该群成员」 | - |
| AC-BG-012 | 话题列表 | 查询组合 | 按群列话题 | P1 | 否 | U-TOP-004 | U-RPC-BGT-006 | - | - | - | 群不存在 1002 | - |
| AC-BG-013 | 归档话题 | 状态流转 | 结论写群记忆 + 归档 | P0 | 是 | U-TOP-005 | U-RPC-BGT-005 | - | memory/read | - | 记忆条目 source=archive + topic；话题/会话归档 | 真实文件（不 mock） |
| AC-BG-013a | 多行结论规范化 | 字段边界 | 换行折叠为单行；topics.conclusion 保留原文 | P0 | 是 | U-TOP-007 | - | - | memory/read | - | 记忆正文单行、原文含换行 | - |
| AC-BG-013b | 归档超限/失败保持 open | 异常失败 | 折叠后正文 >300（剥 `- ` 前缀计）；memoryStore 1008 原样透传 | P0 | 是 | U-TOP-008、U-TOP-009、U-TOP-010 | - | - | memory/read | - | 1008 且话题 open、会话未归档、不写盘；错误码原样透传；带 `- ` 前缀的 300 字正文可归档 | - |
| AC-BG-014 | 空结论归档 | 字段边界 | 空结论 / 重复归档 | P0 | 是 | U-TOP-006 | U-RPC-BGT-006 | - | - | - | 不写记忆；重复归档 1007 | - |
| AC-BG-015 | 删 Bot 级联 | 数据一致性 | 管理员拒绝 / 成员解除 / 会话归档 / 记忆保留 | P0 | 是 | U-BOT-006、U-BOT-007、U-BOT-008 | U-RPC-BGT-002 | - | group/getGroup | - | 1002 + 文案；归档标记；记忆文件仍在 | - |
| AC-BG-016 | 删群级联 | 数据一致性 | 话题/会话归档 + 成员解除 + 记忆保留 | P0 | 是 | U-GRP-007、U-GRP-008 | U-RPC-BGT-003 | - | topic/listTopics | - | 级联结果正确；群记忆文件仍在 | - |
| AC-BG-017 | 事件 | 外部副作用 | 五类事件与 payload | P0 | 是 | - | U-RPC-BGT-001/003/005 | - | 侧栏刷新（P3） | - | 事件名与 payload 形状 | - |
| AC-BG-018 | 只读与幂等 | 幂等 | 重复删 / 已归档不重复计入 | P1 | 否 | U-BOT-008、U-GRP-008、U-TOP-006 | U-RPC-BGT-002/006 | - | - | - | 1002 / 1007；级联结果不重复 | - |

### 覆盖汇总

| 指标 | 值 |
|---|---|
| 功能点（PRD AC）覆盖 | 20/20 行全部挂用例 = 100%（18 个 AC + 013a/013b 两条细化） |
| 风险维度覆盖 | 后端 15 适用 / 15 覆盖 = 100%；前端 0 适用（无 UI，已注明原因） |
| 必测场景覆盖 | 17/17 = 100%（必测标记落在全部 P0 行；3 条 P1 为幂等/查询类） |
| P0 覆盖 | 17/17 = 100%（全部由 unit/api 自动化覆盖） |
| P1 覆盖 | 3/3 = 100% |
| 缺口 | 无。E2E 层级不适用（本模块无页面）。`topic/dispatch`（P4）、会话归档 guard（P2b）、UI（P3）不在本模块 |

### 未覆盖项与原因

- **`topic/dispatch` 与认领表冲突校验**：P4（派活），本模块只写空 `claims`。
- **`session/createSession` 改造 / `session/archiveSession|unarchiveSession` / 归档只读 guard**：P2b；本模块只把话题会话标成归档态，不在服务层做写拦截。
- **UI 与 E2E**：P2/P3，届时补 AC 与浏览器用例。
- **群记忆注入的可见面**（P1b `memoryBridge`）：在 `docs/test/13_agent` 覆盖，不在本矩阵重复设计。
