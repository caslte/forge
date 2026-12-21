# 引擎管理 覆盖矩阵（模块 13）

> 模块：13 引擎管理（引擎清单 / 能力表 / 会话路由 / 常驻记忆注入）
> 来源：P0 契约 `docs/plan/mvp-bot-org-p0-contract.md` §8.1（引擎边界）、§0 D5（引擎创建时定死）、
> §3.6.1~3.6.4（记忆作用域/格式/注入/写入）；API 契约 `docs/api/13_agent.md`、`docs/api/12_memory.md`
> 状态：P1b（FORGE-005）已与 P1a 合并后接线（`dev-v0.3.0-wt2`，基于 `012e3af`）；待 QA 复测
> 层级映射：unit = `forge-core` 纯逻辑（端口/路由/能力表）+ `forge-extensions` 注入逻辑 +
> `forge-desktop` 薄封装与生产装配集成；API = `agent/queryAgentList` 信封与清单 + 记忆 RPC 注册；
> E2E = **本轮无**（引擎下拉 UI 与右栏记忆 UI 在 P3，届时补前端层与 E2E 行）

---

## 第 0 步 业务关系网

### 数据关系网

本模块**不写任何记忆文件、不写任何表**：记忆读写归 P1a 的 `MemoryStore`/`MemoryService`
（本模块只读 `MemoryStore.read`）；引擎清单是编译期常量表。本模块唯一「写入」的实体是
**进程内快照缓存**。

| 实体 | 类型 | 写入方（本模块） | 读取方（其他功能） | 汇总/展示方 | 影响说明 |
|---|---|---|---|---|---|
| 会话记忆快照（`Map<sessionId, {block, mtimeMs, entryCount, chars}>`） | 缓存 | `MemoryBridgeStore.snapshot()`（`memoryBridge/extension.ts`，mtime/条目数/字数任一变化即重建） | `memoryBridge` 的 `before_agent_start` 注入（同模块同一次调用链） | 无独立展示；内容进 `systemPrompt`，模型可见、用户不可见 | 缓存是进程内状态，进程重启即清空，无持久化风险；压缩后主动丢弃（`session_compact`） |
| 引擎清单（`AGENT_ENGINES` 常量） | 外部系统（编译期常量） | **不写**（只读常量） | `agent/queryAgentList`（UI 引擎下拉）、`createRoutedAgentAdapter`（路由表）、`createPiAgentRuntime`（能力表） | UI 引擎下拉（P3 才接） | 三处读同一份常量，改一处即三处同步；无写入方，不存在不一致风险 |
| `MEMORY.md`（user/bot/group 三份） | 文件 | **不写**（本模块只读 `MemoryStore.read`） | — | — | 写入方是 P1a `MemoryStore`（契约 §3.6.4：侧栏/归档/`remember`）；本模块只读，故不列读取方 |

判断依据：全仓检索 `writeFile`/`appendFile` 在 `memoryBridge/` 下为 0 处；`AGENT_ENGINES` 无赋值点。

### 验证关系网

本模块唯一写入类 AC 是**快照缓存写入**（内存态）。其余 AC 全部只读（清单查询、解析、注入、装配）。

| AC ID | 主操作 | 直接断言 | 连带验证（功能 / AC ID） | 关联类型 | 回归 | 反向断言 |
|---|---|---|---|---|---|---|
| —（快照缓存） | `MemoryBridgeStore.snapshot()` 建/更缓存 | 缓存内容 = 该会话作用域条目（按预算裁剪）；mtime/条目数/字数未变则不重建 | memoryBridge 注入（同模块，见 U-MB-015）；会话创建不受影响（U-AG-020） | 共享状态 | 否（同模块内一跳） | 文件不存在/读取失败 → 不注入且返回原 `systemPrompt`（U-MB-007/U-MB-008） |
| —（只读）清单 / 解析 / 路由 / 装配 | 不适用 | — | 下游读：`ConversationService` 全部会话方法（模块 03 回归，见下表）；记忆写入（模块 12 记忆矩阵） | 下游读 | 是（模块 03 / 12） | 未注册引擎 → 明确失败而非静默走 pi（U-AG-004/U-AG-009）；半套记忆配置 → 不装扩展（U-AG-015） |

---

## 风险维度适用性

本轮只有后端层（无页面/视图）。前端层 4 项（页面健康/布局完整性/内容正确性/状态渲染）
与 3 项视图语义（交互与反馈/表单校验视图/查询筛选视图）**整体不适用**：本模块无页面，
引擎下拉与右栏记忆在 P3 落 UI 时补前端层评估。

### 后端层 · 业务语义

| 风险维度 | 是否适用 | 原因 | 覆盖要求 |
|---|---|---|---|
| 正常流程 | 适用 | 清单下发、pi 路由、三作用域注入、生产装配 | P0 |
| 字段边界 | 适用 | `engine` 缺省/空串/空白；预算 clamp；单条超预算；`until`；`pinned` | P0 |
| 权限角色 | 不适用 | 单用户本地应用，无角色模型（全仓无角色判定）；记忆作用域越权防护属 P1a 安全边界 | — |
| 状态流转 | 适用 | 快照随 mtime/条目数/字数刷新、压缩后丢弃；`until` 过期 | P0 |
| 异常失败 | 适用 | 未注册引擎、作用域非法、会话不存在、解析器抛错、单条超预算 | P0 |
| 数据一致性 | 适用 | 同进程多会话快照隔离；作用域与上限单一来源 | P0 |
| 幂等 | 适用 | 注入不重复拼（含 header 判据） | P1 |
| 查询组合 | 不适用 | 清单无查询条件、无分页 | — |
| 跨模块影响 | 适用 | 工厂装配、`ConversationService` 持有对象替换、pi 会话 ID 前缀、记忆 RPC 注册 | P0 |

### 后端层 · 直接可观测

| 风险维度 | 是否适用 | 原因 | 覆盖要求 |
|---|---|---|---|
| 后端健康 | 适用 | 读取/解析失败降级不抛、不阻断会话创建 | P0 |
| 契约完整性 | 适用 | RPC 信封、能力字段逐项下发、注入块条目格式（无 `[id:]`） | P0 |
| 集成完整性 | 适用 | 工厂 `extensionFactories` 装配、`memoryScopeFor`+`memoryRead` 成对、方法表注册 | P0 |
| 并发隔离 | 适用 | 同进程两会话快照互不串（`Map` key=sessionId） | P0 |
| 资源生命周期 | 适用 | 快照失效（mtime/条目数/字数）、压缩后丢弃、文件消失时删快照 | P1 |
| 持久化完整性 | 不适用 | 本模块不写盘；记忆落盘属 P1a（其矩阵覆盖） | — |
| 边界假设契约 | 适用 | 见 BC-13-01~07 | P0 |

---

## 边界假设契约

| ID | 判据 | 依据来源 |
|---|---|---|
| BC-13-01 | `ctx.model.contextWindow` 存在且为数字；缺失时按 0 → 落 4000 下限 | 官方文档（pi-coding-agent 1.10.0 `dist/core/extensions/types.d.ts:223-227`）+ 真库实测（本机 1.10.0） |
| BC-13-02 | `ctx.sessionManager.getSessionId()` 返回 pi 会话 ID `forge-<forgeSessionId>` | 官方文档（pi-coding-agent 1.10.0 `dist/core/session-manager.d.ts:178`）+ 真库实测 |
| BC-13-03 | `AGENT_ENGINES` 能力表字段集合与语义（goal/todo/askUser/approval/subagents） | 官方文档（契约 §8.1:523-529） |
| BC-13-04 | `MemoryStore.read(scope)` 返回 `{ entries, mtimeMs, chars, cap, filePath }`；`entries[].text` 不含行首 `- `、不含行尾 `[id: …]`；`legacy` 条目标记旧格式 | 官方文档（契约 §3.6.2:228-243）+ 真库实测（`memoryFormat.parseMemoryFile`，本机真实旧 `MEMORY.md` 副本） |
| BC-13-05 | `MemoryService.resolveScope(sessionId)`：`single→user`、`bot→bot(botId)`、`group-topic→group(topicId→groupId)`；缺字段/话题丢失返回 1002 | 官方文档（契约 §3.6.4 / `docs/api/12_memory.md`）+ 真库实测 |
| BC-13-06 | 作用域上限与 `@forge/core` `MEMORY_LIMITS` 同源（user 32000 / bot 8000 / group 12000），本模块不写第二份常量 | 官方文档（契约 §3.6.1:216-220） |
| BC-13-07 | `until` 为 `YYYY-MM-DD`，早于今天不注入；`pinned: user` 为置顶标记 | 官方文档（契约 §3.6.2:233-236） |

无「假设」级条目。

---

## 覆盖基线

AC ID 说明：模块 13 暂无 PRD 功能点（引擎下拉与右栏记忆属 P3），AC 列引用契约条款；P3 落 UI 时补 PRD AC 并回填本表。

| AC ID | PRD 功能点 | 风险维度 | 场景 | 优先级 | 必测 | Unit ID | API ID | E2E ID | 关联验证 ID | 边界契约 ID | 核心断言 | 备注 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 契约 §8.1 | 能力表只声明已接入引擎 | 正常流程 | `listAvailableEngines()` | P0 | 是 | U-AG-001 | — | — | A-AG-001（清单同源） | BC-13-03 | 只返回 pi，且六项能力齐全 | — |
| 契约 §8.1 | 引擎 ID 校验 | 字段边界 | `isAgentEngineId` | P1 | 否 | U-AG-002 | — | — | 无下游（纯判定） | BC-13-03 | 只认已声明引擎；undefined/空串/数字为 false | — |
| 契约 §1.1 | 引擎缺省语义 | 字段边界 | `effectiveAgentEngine` | P0 | 是 | U-AG-003 | — | — | U-AG-007（旧调用走 pi） | BC-13-03 | undefined/null/''/'   ' → pi | 旧数据无该字段 |
| 契约 §8.1 | 未注册引擎不静默回落 | 异常失败 | `resolveAgentRuntime` | P0 | 是 | U-AG-004 | — | — | U-AG-009（首条消息失败） | BC-13-03 | 抛 `UnknownAgentEngineError`（含 engine + sessionId） | — |
| 契约 §8.1 | 多引擎会话隔离 | 数据一致性 | 同 registry 两会话 | P0 | 是 | U-AG-005 | — | — | U-AG-006 | — | 两会话各取各自 adapter | v1 只有 pi，双引擎用假注册表 |
| 契约 §8.1 | 路由纯委托 | 跨模块影响 | 三必需方法 | P0 | 是 | U-AG-006 | — | — | 模块 03 全部会话方法（回归） | — | 按 `engineOf` 分发，参数/返回值不改 | 服务层未动 |
| 契约 §8.1 | 不注入解析器的兼容路径 | 跨模块影响 | 不传 `engineOf` | P0 | 是 | U-AG-007 | — | — | 模块 03 会话方法（回归） | — | 全部走 pi，旧调用零改动 | — |
| 契约 §8.1 | 读方法按引擎路由 | 跨模块影响 | `loadHistory`/`cancelStream` | P1 | 是 | U-AG-008 | — | — | 模块 03 历史查询（回归） | — | 按会话引擎选 adapter | — |
| 契约 §8.1 | 未注册引擎首条消息失败 | 异常失败 | 路由后 `sendMessage` | P0 | 是 | U-AG-009 | — | — | `conversation/sendMessage` 5000 映射 | — | rejected `UnknownAgentEngineError`（异步拒绝） | — |
| 契约 §8.1 | 可选能力动态挂载 | 异常失败 | 目标引擎未实现可选方法 | P1 | 是 | U-AG-010 | — | — | 模块 03 压缩/回填降级 | — | 路由层**不挂**该方法 | — |
| 契约 §8.1 | 可选能力转发 | 正常流程 | 目标引擎实现可选方法 | P1 | 否 | U-AG-011 | — | — | U-AG-010 | — | 挂上并原样转发 | 假 adapter 验证 |
| 契约 §8.1 | pi 薄封装 | 正常流程 | `createPiAgentRuntime` | P0 | 是 | U-AG-012 | — | — | A-AG-001 | BC-13-03 | `engine='pi'`，能力表与 core 同源 | — |
| 契约 §8.1 | v1 注册表只含 pi | 正常流程 | `createAgentRuntimeRegistry` | P0 | 是 | U-AG-013 | — | — | A-AG-001 | — | 键集合 `['pi']` | — |
| 契约 §8.1 | 能力表只读 | 数据一致性 | 两次构造 | P2 | 否 | U-AG-014 | — | — | — | BC-13-03 | 两次拿到同一常量对象 | — |
| 契约 §3.6.7 | 半套记忆配置不装扩展 | 跨模块影响 | 只配 `memoryScopeFor` | P0 | 是 | U-AG-015 | — | — | U-MB-014（不注入） | BC-13-04 | 返回 `undefined`，扩展不装 | 与旧调用兼容 |
| 契约 §3.6.4 | 普通会话注入 user 层 | 集成完整性 | 真实 store + 真实记忆层 | P0 | 是 | U-AG-016 | — | — | U-MB-002（作用域读取） | BC-13-05 | 注入 user 记忆，不含 bot 层 | P1-1 生产装配 |
| 契约 §3.6.4 | Bot 单聊注入 bot 层 | 集成完整性 | `kind='bot'` | P0 | 是 | U-AG-017 | — | — | U-MB-002 | BC-13-05 | 按 `session.botId` 取 bot 记忆 | P1-1 生产装配 |
| 契约 §3.6.4 | 群话题注入 group 层 | 集成完整性 | `kind='group-topic'` | P0 | 是 | U-AG-018 | — | — | U-MB-002 | BC-13-05 | `topicId→groupId`，按群不按话题 | P1-1 生产装配 |
| 契约 §3.6.3 | 会话不存在不阻断 | 异常失败 | 未登记 sessionId | P0 | 是 | U-AG-019 | — | — | 会话创建（模块 02/03） | BC-13-05 | 不注入且不抛 | — |
| 契约 §5 | 解析器抛错不阻断 | 异常失败 | `memoryScopeFor` 抛错 | P0 | 是 | U-AG-020 | — | — | 会话创建（模块 02/03） | — | 不注入且不抛，`systemPrompt` 原样 | — |
| 契约 §3.6.7 | 记忆 RPC 与引擎清单并存 | 集成完整性 | `createForgeCore` 方法表 | P0 | 是 | U-AG-021 | — | — | 模块 12 记忆 RPC（回归） | BC-13-04 | 10 个方法均可调 | P1a 遗留 `MemoryApi` 注册 |
| 契约 §1.3 | 记忆落盘根 = userDataDir | 数据一致性 | 自由会话写入 | P0 | 是 | U-AG-022 | — | — | 模块 12 记忆写入（回归） | BC-13-04 | 文件落在 `<userDataDir>/agent/memory/MEMORY.md` | — |
| 契约 §8.1 | 清单只返回已接入 | 契约完整性 | `agent/queryAgentList` | P0 | 是 | — | A-AG-001 | — | U-AG-001 | BC-13-03 | code 0 / `data` 仅 pi | — |
| 契约 §8.1 | 能力字段逐项下发 | 契约完整性 | 同上 | P0 | 是 | — | A-AG-002 | — | U-AG-012 | BC-13-03 | label/available/五项能力逐个为 true | — |
| 契约 §8.1 | 无参数可调用 | 字段边界 | `params=undefined` | P1 | 否 | — | A-AG-003 | — | — | — | code 0，不报 1001 | — |
| 契约 §3.6.3 | 预算公式 | 字段边界 | `computeResidentChars` | P0 | 是 | U-MB-001 | — | — | U-MB-011/012 | BC-13-01 | 200k→4000、500k→10000、超 cap 截住、窗口未知→4000 | — |
| 契约 §1.3 | 三作用域读对文件 | 正常流程 | user/bot/group | P0 | 是 | U-MB-002 | — | — | U-AG-016~018 | BC-13-04 | 各读各文件，互不串 | 真实 MemoryStore |
| 契约 §3.6.3 | 未配 scopeFor 不注入 | 跨模块影响 | `applyMemoryBridge` | P0 | 是 | U-MB-003 | — | — | U-AG-015 | — | 原样返回，无 header | — |
| 契约 §3.6.3 | 无读取端口不注入 | 字段边界 | 半套配置 | P0 | 是 | U-MB-004 | — | — | U-AG-015 | BC-13-04 | 原样返回 | — |
| 契约 §3.6.3 | scope 为空不注入 | 字段边界 | 解析器返回 null | P1 | 否 | U-MB-005 | — | — | — | BC-13-05 | 原样返回 | — |
| 契约 §3.6.3 | 注入幂等 | 幂等 | 同一 `systemPrompt` 二次注入 | P1 | 是 | U-MB-006 | — | — | — | — | 不重复拼（header 判据） | — |
| 契约 §3.6.3 | 文件缺失降级 | 异常失败 | 无 `MEMORY.md` | P0 | 是 | U-MB-007 | — | — | 会话创建（回归） | BC-13-04 | 原样返回，不抛 | — |
| 契约 §3.6.4 | 作用域非法降级 | 异常失败 | `botId='../escape'` | P0 | 是 | U-MB-008 | — | — | 记忆安全边界（P1a 矩阵） | BC-13-04 | 原样返回，不抛 | 路径穿越防护在 P1a |
| 契约 §3.6.3 | 多会话快照隔离 | 并发隔离 | 两 sessionId | P0 | 是 | U-MB-009 | — | — | U-MB-015 | BC-13-04 | A 的记忆不出现在 B | — |
| 契约 §3.6.3 | 快照刷新 | 状态流转 | 改文件 + utimes | P0 | 是 | U-MB-010 | — | — | U-MB-006（稳定块） | BC-13-04 | 未变稳定；变则重读 | 判据 mtime+条目数+字数 |
| 契约 §3.6.3 | 超预算截断 | 字段边界 | 总量 > 预算 | P0 | 是 | U-MB-011 | — | — | U-MB-020 | BC-13-07 | 保留 pinned + 最新，附「另有 N 条」 | — |
| 契约 §3.6.3 | 预算下限保不缩水 | 字段边界 | 总量 < 4000 | P0 | 是 | U-MB-012 | — | — | U-MB-001 | BC-13-01 | 无「另有 N 条」，首尾条目都在 | 不比 pi-memory 今天少 |
| 契约 §3.6.1 | 上限与 core 同源 | 契约完整性 | `MEMORY_SCOPE_CAPS` | P2 | 否 | U-MB-013 | — | — | U-MB-001 | BC-13-06 | 三值与 `MEMORY_LIMITS` 逐项相等 | 不写第二份常量 |
| 契约 §3.6.7 | 扩展形态 | 集成完整性 | `createMemoryBridgeExtension` | P0 | 是 | U-MB-014 | — | — | U-AG-015 | — | 名称 `forge-memory-bridge`；未配不注入 | — |
| 契约 §3.6.7 | 按会话注入 | 集成完整性 | 配了 scopeFor+read | P0 | 是 | U-MB-015 | — | — | U-AG-016 | BC-13-01/02 | 假 ctx 下 `systemPrompt` 含记忆正文 | — |
| 契约 §3.6.3 | 内部轮次不注入 | 跨模块影响 | `messageType='custom'` | P1 | 是 | U-MB-016 | — | — | — | — | 原样放过（不烧 token） | — |
| 契约 §3.6.2 | 过期条目不注入 | 状态流转 | `until: 2020-01-02` | P0 | 是 | U-MB-017 | — | — | U-MB-011 | BC-13-07 | 过期条目不出现，有效条目照常 | — |
| 契约 §3.6.2 | 剥行尾元数据 | 契约完整性 | `[id: …; source: …]` | P0 | 是 | U-MB-018 | — | — | U-MB-011 | BC-13-04 | 注入块不含 `[id:` / `source:` | 由 P1a 解析保证 |
| 契约 §3.6.2 | pinned 按元数据判定 | 字段边界 | 正文含 "pinned" 一词 | P0 | 是 | U-MB-019 | — | — | U-MB-011 | BC-13-07 | 该条不被优先保留；真 pinned 保留 | 由 P1a 解析保证 |
| 契约 §3.6.3 | 0 条注入仍给提示 | 异常失败 | 单条 4500 字 > 预算 | P0 | 是 | U-MB-020 | — | — | U-MB-011 | BC-13-07 | 非空且含「另有 1 条未注入」，正文不注入 | — |
| 契约 §3.6.2 | 旧新混合不丢条目 | 数据一致性 | 3 旧段 + 60 新条 | P0 | 是 | U-MB-021 | — | — | 模块 12 解析（回归） | BC-13-04 | `parseMemoryFile` 63 条；注入非 0 字且新旧两侧都有 | P1-2 回归项 |
| 契约 §3.6.4 | 旧文件 append 后可注入 | 数据一致性 | 真实旧副本 + `store.append` | P0 | 是 | U-MB-022 | — | — | 模块 12 写入（回归） | BC-13-04 | append 后 3 条；注入含新条目且旧记忆仍在 | P1-2 回归项 |

---

## 回归项（本轮必须复跑）

| 范围 | 判据 |
|---|---|
| `@forge/core` 全量 | 671 pass / 0 fail |
| `@forge/extensions` 全量 | 131 pass / 0 fail |
| `@forge/desktop` 全量 | 515 pass + 3 skip / 0 fail |
| `@forge/ui` 全量 | 665 pass / 0 fail |
| 全仓 typecheck（4 包） | 0 error |

---

## 覆盖率与门禁

| 指标 | 结果 | 说明 |
|---|---|---|
| 功能点设计覆盖率 | 15/15（100%） | 能力表、ID 校验、缺省语义、未注册失败、路由分发、可选能力、pi 封装、注册表、工厂开关、清单 RPC、预算、注入、快照、截断、过期/元数据、混合格式、生产装配、记忆 RPC 注册 |
| 风险维度设计覆盖率 | 13/13 适用（100%） | 后端层 16 项中 3 项不适用有据（权限角色、查询组合、持久化完整性） |
| 必测场景覆盖率 | 100% | 必测=是的行全部由 unit/API 自动化覆盖 |
| P0 覆盖率 | 100% | 无 missing/skipped/blocked |
| P1 覆盖率 | 100% | — |
| 连带验证覆盖率 | 100% | 唯一写入类 AC（快照缓存）已挂连带验证 |
| 边界假设条目 | 0 条「假设」 | BC-13-01~07 均有官方文档或真库实测依据 |
| 用例行数 | 47 行 = 44 unit（U-AG-001~022 + U-MB-001~022）+ 3 API（A-AG-001~003） | 与测试函数名一一映射（grep ID 可查） |

---

## 备注 / 本轮未覆盖（延后项）

1. **E2E 无**：引擎下拉 UI 在 P3、右栏记忆 UI 在 P3；本轮无前端层。
2. **P1-1 / P1-2 已关闭**：`memoryScopeFor` + `memoryRead` 已在 `createForgeCore` 接线
   （`createMemoryBridgeOptions`），memoryBridge 已删自带解析、改用 `MemoryStore.read`；
   旧/新混合格式与「真实旧文件 append 后注入」由 U-MB-021/022 回归。
3. **未测的一行**：`createForgeCore` 里 `...createMemoryBridgeOptions(...)` 这个调用本身是
   一行装配，集成用例覆盖的是「同一份装配函数 → 扩展安装 → 注入」全链（U-AG-016~022）；
   若该行被误删，U-AG-021/022 仍会过（它们走方法表与装配函数），故合并评审时请留意该行。
4. **mtime 精度取舍**：同尺寸同字数改写且 mtime 未变时不刷新（BC-13-04 已知边界）。
5. 本模块无 PRD 功能点，AC 列引用契约条款；P3 补 PRD 时回填 AC ID。
