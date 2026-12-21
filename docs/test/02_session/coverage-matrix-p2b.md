# 会话管理 · P2b 增量 覆盖矩阵（模块 02 增补）

> 模块：02 会话管理（FORGE-007 / P2b 增量：三线会话入参 / 列表字段与过滤 / 归档只读 / 归档 RPC / workDir 删除 / §8.6 回灌实测）
> 来源：P0 契约 `docs/plan/mvp-bot-org-p0-contract.md` §1.1、§2.1、§2.2、§8.2、§8.3、§8.5、§8.6；
> API 契约 `docs/api/02_session.md` §1/§2/§9/§10/§11/§12
> 状态：开发中（`dev-v0.3.0-wt4`，基于 `b944d83`）
> **为什么是增补文件**：`docs/test/02_session/coverage-matrix.md` 是 PRD-02 既有 80+ 行的旧列式矩阵（无「必测 / 关联验证 ID / 边界契约 ID」列）。本轮 PRD 尚未补三线会话 AC（P2 之后统一补），
> 直接重写旧矩阵会把未改动模块的 AC 一起搬动、放大回归面。故新增本文件承载 P2b 增量，并在旧矩阵顶部挂入口链接（单一入口不变）。
> 层级映射：unit = `forge-core` 纯逻辑（`SessionService` / `writableGuard` / `ConversationService` / `ModelService`）+ `forge-desktop` 真实文件系统删除；
> API = `session/*` RPC 信封与事件；E2E = **本轮无**（归档只读徽标、禁用输入框、「取消归档」入口属前端卡，见下方不适用原因）

---

## 第 0 步 业务关系网

### 数据关系网

本模块**不新增任何文件、不新增任何表**：只写 `forge-store.json` 里 `sessions` 表的 v2 字段
（`kind` / `botId` / `topicId` / `workDir` / `engine` / `archivedAt`），以及磁盘上既有 pi 转录文件的**删除**。

| 实体 | 类型 | 写入方（本模块） | 读取方（其他功能） | 汇总/展示方 | 影响说明 |
|---|---|---|---|---|---|
| `sessions.kind/botId/topicId/workDir/engine/archivedAt` | 表字段（`forge-store.json`） | `SessionService.createSession`（建会话写全量）、`archiveSession`（写 `archivedAt`）、`unarchiveSession`（清 `archivedAt`） | ① `querySessionList` → 侧栏会话树（`kind` 分视角）；② `resolveSendOptions` → pi 引擎 cwd（`resolveSessionCwd` 三级解析）；③ `PiSessionAdapter.deleteSession` → 转录删除路径；④ `MemoryService.resolveScope` → 记忆作用域（bot/group）；⑤ `assertWritable` → 写门禁；⑥ `resolveSessionFile` → 历史恢复 | 侧栏会话树 / 会话头（只读徽标，P3 前端卡） | 字段是「一处写、六处读」：写错一个（如 `kind` 与 `botId` 不配对）会让 cwd 落到 free-workspace、记忆注入错作用域、转录删不掉——三类下游都必须连带验证 |
| 会话运行时（`ConversationService.streamStates` + pi lease） | 进程内状态 | `archiveSession` 经 `onArchived` 端口 → `conversationAdapter.removeSession`（停流 + dispose + 退订） | `getSessionStatus` / `session.statusChanged` 事件 | 会话树运行中徽标 | 归档后运行时被释放，`sendMessage` 先过门禁（1007）→ 不会再把会话拉起；进程重启后状态自然清空 |
| `pi 转录 JSONL` / `子 agent 输出目录` | 文件 | **删除**（`PiSessionAdapter.deleteSession`，仅本模块） | 历史恢复（`resolveSessionFile`）、导出交接包 | — | 删除必须按 `workDir`（Bot 单聊/群话题）而非 `projectPath` 推导，否则文件永远删不掉（P1a 遗留缺陷） |
| `session.archived` / `session.unarchived` 事件 | 事件总线 | `SessionApi.archiveSession/unarchiveSession` | 渲染进程（`FORGE_EVENTS` 白名单转发）→ 只读徽标 / 输入框禁用 | 会话头 | 漏登记白名单 = 渲染进程收不到 = 界面看起来还能写（desktop 白名单守卫测试会红） |

判断依据：全仓检索 `memoryBridge`/`memory/` 无本模块写入点；`sessions` 字段读写点见上表 6 处
（`sessionService.ts`、`piSessionPaths.ts:73`、`piSessionAdapter.ts`、`memoryService.ts`、`writableGuard.ts`、`createForgeCore.ts`）。

### 验证关系网

| 功能点 | 主操作 | 直接断言 | 连带验证（一跳下游） | 关联类型 | 回归 | 反向断言 |
|---|---|---|---|---|---|---|
| P2B-01 Bot 单聊建会话 | `createSession(null,{kind:'bot',botId})` | `kind/botId` 落库、`projectPath=null`、`workDir=bots.workDir` | ① cwd 解析（模块 02 `resolveSessionCwd`，U-SM-011）；② 记忆作用域（模块 12 bot 记忆，U-AG-020）；③ 转录删除按 workDir（U-SM-027） | 共享数据（`SessionRecord`） | 是（模块 02 / 12） | 缺 `botId`→1001；`botId` 不存在→1002（U-SM-012/013） |
| P2B-02 群话题建会话 | `createSession(null,{kind:'group-topic',topicId})` | `topicId` 落库、`workDir=群目录`（**不是**管理员 Bot 目录） | ① 群目录优先级（U-SM-014 显式断言 `workDir != bots.workDir`）；② 转录删除（U-SM-027）；③ 话题会话查询（U-SM-019/020） | 共享数据 | 是（模块 02 / 12 / 13） | 缺 `topicId`→1001；话题/群不存在→1002（U-SM-015） |
| P2B-03 引擎可用性校验 | `createSession({engine})` | 未接入/未知/空串 → 1001 | 引擎清单一致性（模块 13 `AGENT_ENGINES`，U-AG-001~003） | 共享常量 | 是（模块 13） | 缺省 `engine` = `pi` 仍可建会话（U-SM-010） |
| P2B-04 workDir 存在性 | `createSession({workDir})` | 目录不存在 → 1001；存在 → 落库 | cwd 解析（`resolveSessionCwd` 优先 `workDir`） | 共享数据 | 是 | 不静默回退 free-workspace（U-SM-017 断言 1001 而非成功） |
| P2B-05 列表字段与过滤 | `querySessionList(kind)` | 列表项含 6 个 v2 字段；按 `kind` 过滤；非法 `kind`→1001 | 侧栏会话树两视角（P3 前端卡）；会话存在性判断（`sessionExists`） | 下游读 | 是（模块 02） | 非法 `kind` 不返回空列表冒充成功（A-SM-011） |
| P2B-06 归档会话 | `archiveSession` | 写 `archivedAt`、返回会话、`onArchived` 端口被调用一次 | ① 运行时释放（`removeSession`）；② `session.archived` 事件；③ 9 处写门禁（U-SM-026 / U-CV-101~106 / U-MP-101~102）；④ `ensureSession` 不拉起（写门禁先行） | 共享数据 + 事件 | 是（模块 02 / 03 / 05） | 重复归档幂等不改写时间（U-SM-022）；空 id→1001、不存在→1002（U-SM-023） |
| P2B-07 取消归档 | `unarchiveSession` | 清 `archivedAt`、写恢复（U-SM-025 后半段） | 只读接口一直放行（U-CV-107） | 共享数据 | 是 | 未归档会话幂等（U-SM-024） |
| P2B-08 归档只读门禁 | 写方法 + 归档会话 | 1007 + 文案「该会话已归档，只读」；适配器不被调用 | ① `updateSessionAlias`（U-SM-025）；② 模型/思考级别（U-MP-101/102）；③ RPC 信封不改写错误码（A-SM-013） | 共享函数（`assertWritable`） | 是（模块 02 / 03 / 05） | 只读方法放行（U-CV-107） |
| P2B-09 workDir 删除 | `deleteSession` + `workDir` | `workDir` 下转录与子 agent 目录被删、`projectPath` 下陈旧转录不被误删 | 历史恢复（`resolveSessionFile` 多候选）；空 `workDir` 回落 `projectPath` | 共享数据 | 是（模块 02） | 非法 ID 跳过清理不抛（既有 U 用例） |
| P2B-10 §8.6 回灌通道 | 探针脚本（真实 pi 会话 + 假 provider） | `sendCustomMessage` 落 `custom` 条目、`user` 计数不变；`triggerTurn:true` 起一轮；`followUp` 落 `user` 角色 | P4 派活时序（`topic/dispatch`）按本结论选通道 | 下游设计输入 | 否（P4 未开工） | 不采用 `followUp` 作回灌（会污染用户消息位） |

---

## 风险维度适用性

本轮**只有后端层**：前端层 4 项（页面健康 / 布局完整性 / 内容正确性 / 状态渲染）与 3 项视图语义
（交互与反馈 / 表单校验视图 / 查询筛选视图）**整体不适用**——本卡明确不做 UI；
归档后的只读徽标、输入框禁用与「取消归档」入口属 P3 前端卡，届时补前端层与 E2E 行。

### 后端层 · 业务语义

| 风险维度 | 是否适用 | 原因 | 覆盖要求 |
|---|---|---|---|
| 正常流程 | 适用 | 三种 `kind` 建会话、列表过滤、归档/取消归档、workDir 删除 | P0 |
| 字段边界 | 适用 | `kind` 非法值、`engine` 空串/未知、`workDir` 不存在、`botId`/`topicId` 缺失或不存在、`archivedAt` 幂等 | P0 |
| 权限角色 | 不适用 | 单用户本地应用，无角色模型；门禁是「会话状态」而非「用户权限」 | — |
| 状态流转 | 适用 | `archivedAt` 空 ⇄ 非空；归档释放运行时；写门禁随状态切换（U-SM-025 前后两段） | P0 |
| 异常失败 | 适用 | 会话不存在 1002、目录不存在 1001、门禁 1007 | P0 |
| 数据一致性 | 适用 | `kind`/`botId`/`topicId` 配对、`workDir` 来源（Bot 目录 vs 群目录）、归档时间不被改写 | P0 |
| 幂等 | 适用 | 重复归档、重复取消归档、删除幂等（既有用例） | P1 |
| 查询组合 | 适用 | `projectPath` + `kind` 组合过滤 | P1 |
| 跨模块影响 | 适用 | cwd 解析、记忆作用域、转录删除、事件白名单、模型写门禁 | P0 |

### 后端层 · 直接可观测

| 风险维度 | 是否适用 | 原因 | 覆盖要求 |
|---|---|---|---|
| 后端健康 | 适用 | 目录不存在时明确 1001，不静默回退；归档释放失败只告警不阻断（`archivedAt` 已落盘） | P0 |
| 契约完整性 | 适用 | RPC 信封 `{code,message,data}`、1007 原样透出不被改写成 5000、事件 payload `{sessionId}` | P0 |
| 集成完整性 | 适用 | `createForgeCore` 装配门禁端口与 `onArchived`、`FORGE_EVENTS` 白名单登记、方法表展开 | P0 |
| 并发隔离 | 适用 | 门禁按 `sessionId` 读 store，无共享可变状态；归档只影响目标会话（U-SM-022 断言只通知一次） | P1 |
| 资源生命周期 | 适用 | 归档释放运行时；删除清理转录与子 agent 目录、空目录回收 | P0 |
| 持久化完整性 | 适用 | `archivedAt` 落盘后重开 store 仍只读（store 单测覆盖 `saveSession` 归一化） | P1 |
| 边界假设契约 | 适用 | 见下方 BC-SM-01~05 | P0 |

---

## 边界假设契约

| ID | 假设点 | 判据 | 依据来源 | 验证用例 |
|---|---|---|---|---|
| BC-SM-01 | 宿主可把「成员结果」以**非用户条目**注入会话并触发下一轮 | `sendCustomMessage({customType,...},{triggerTurn:true})` 后 `messages` 新增 `custom` + `assistant`，`user` 计数不变 | 真库实测（`scripts/probe-member-result-injection.mjs`，pi 1.10.0，步骤 A/B） | 探针输出（交付证据） |
| BC-SM-02 | `followUp(text)` 落进转录的角色是 **user** | 排队后经一轮消费，`messages` 出现 `role:"user"` 且文本命中 | 真库实测（同一探针步骤 C） | 探针输出 |
| BC-SM-03 | Bot 单聊 / 群话题转录按 `workDir` 推导（不是 `projectPath`） | `workDir` 下 `forge-<id>.jsonl` 被删、`projectPath` 下同名文件保留 | 真库实测（`packages/forge-desktop/test/pi/piSessionAdapter.test.ts` 真实文件系统） | U-SM-027 |
| BC-SM-04 | 「目录存在」判据 = `fs.statSync(dir).isDirectory()` | 文件路径（非目录）与不存在路径同样返回 1001 | 官方文档（Node.js 24 `fs.statSync` / `Stats.isDirectory`） | U-SM-017 |
| BC-SM-05 | 归档只读错误码取 **1007**，且门禁不越权报 1002 | 会话不存在时门禁放行、由调用方报 1002；归档时报 1007 | 官方文档（`docs/plan/mvp-bot-org-p0-contract.md` §8.5 冻结条文 + `docs/api/index.md` 错误码表） | U-SM-026 / A-SM-013 |

无 `假设` 条目。

---

## 覆盖基线

| AC ID | 功能点 | 风险维度 | 场景 | 优先级 | 必测 | Unit ID | API ID | E2E ID | 关联验证 ID | 边界契约 ID | 核心断言 | 备注 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| P2B-01 | 建会话（single 默认） | 正常流程 / 数据一致性 | 旧调用不传 kind | P0 | 是 | U-SM-010 | A-SM-010 | — | U-SM-027 | — | `kind='single'`、`engine='pi'`、其余 v2 字段为 null；旧调用行为不变 | 兼容性基线 |
| P2B-01 | 建会话（bot） | 正常流程 / 数据一致性 | Bot 单聊 | P0 | 是 | U-SM-011 | A-SM-010 | — | U-SM-027 | BC-SM-03 | `projectPath=null`、`workDir=bots.workDir`、`botId` 落库 | — |
| P2B-01 | 建会话（bot） | 字段边界 / 异常失败 | 缺 botId / botId 不存在 | P0 | 是 | U-SM-012 / U-SM-013 | A-SM-010 | — | — | — | 1001 / 1002，且不落库 | 负向 |
| P2B-02 | 建会话（group-topic） | 正常流程 / 数据一致性 | 群话题 | P0 | 是 | U-SM-014 | A-SM-010 | — | U-SM-019 / U-SM-020 | BC-SM-03 | `workDir` = 群目录且 ≠ 管理员 Bot 目录 | 群目录优先 |
| P2B-02 | 建会话（group-topic） | 字段边界 / 异常失败 | 缺 topicId / 话题不存在 | P0 | 是 | U-SM-015 | A-SM-010 | — | — | — | 1001 / 1002 | 负向 |
| P2B-03 | 引擎校验 | 字段边界 | 未知引擎 / 空串 | P0 | 是 | U-SM-016 | — | — | U-AG-001~003 | — | 1001；不回落 pi | 与模块 13 同源 |
| P2B-04 | workDir 存在性 | 字段边界 / 异常失败 | 目录不存在 / 存在 | P0 | 是 | U-SM-017 | — | — | U-SM-011 | BC-SM-04 | 不存在 1001；存在则落库 | 不静默回退 |
| P2B-01 | 建会话（kind 非法） | 字段边界 | `kind='group'` | P1 | 是 | U-SM-018 | A-SM-010 | — | — | — | 1001 | 负向 |
| P2B-05 | 列表字段与过滤 | 查询组合 | 全量 + 按 kind | P0 | 是 | U-SM-019 / U-SM-020 | A-SM-011 | — | U-SM-011 / U-SM-014 | — | 6 个 v2 字段齐全；过滤只回对应 kind；非法 kind 1001 | — |
| P2B-06 | 归档会话 | 正常流程 / 状态流转 | 归档 | P0 | 是 | U-SM-021 | A-SM-012 | — | U-SM-026 / U-CV-101 | — | `archivedAt` 非空、端口被调用一次、事件发射 | — |
| P2B-06 | 归档会话 | 幂等 | 重复归档 | P1 | 是 | U-SM-022 | A-SM-012 | — | — | — | `archivedAt` 不改写、端口不重复调用 | — |
| P2B-06 | 归档会话 | 异常失败 | 空 id / 不存在 | P0 | 是 | U-SM-023 | A-SM-012 | — | — | — | 1001 / 1002 | 负向 |
| P2B-07 | 取消归档 | 状态流转 / 幂等 | 归档后取消、未归档取消 | P0 | 是 | U-SM-024 | A-SM-012 | — | U-SM-025 | — | `archivedAt=null`；未归档幂等 | — |
| P2B-08 | 只读门禁（公共函数） | 契约完整性 | 放行 / 归档 / 不存在 | P0 | 是 | U-SM-026 | — | — | U-CV-101~106 | BC-SM-05 | 归档 1007 带文案；不存在放行（不越权报 1002） | 单一函数多处调用 |
| P2B-08 | 门禁 · 发送 | 状态流转 / 异常失败 | 归档会话发消息 | P0 | 是 | U-CV-101 | A-SM-013 | — | U-SM-021 | BC-SM-05 | 1007 且适配器零调用 | 副作用前拦截 |
| P2B-08 | 门禁 · 压缩 | 状态流转 | 归档会话压缩 | P1 | 是 | U-CV-102 | — | — | U-SM-021 | BC-SM-05 | 1007 且适配器零调用 | — |
| P2B-08 | 门禁 · 回填 | 状态流转 | 问卷 / goal UI 回填 | P0 | 是 | U-CV-103 / U-CV-104 | — | — | U-SM-021 | BC-SM-05 | 均 1007；适配器零调用 | 两方法同函数 |
| P2B-08 | 门禁 · 队列编辑 | 状态流转 | 删队列项 / 立即发送 | P1 | 是 | U-CV-105 / U-CV-106 | — | — | U-SM-021 | BC-SM-05 | 均 1007 | — |
| P2B-08 | 门禁 · 只读放行 | 数据一致性 | 归档会话读历史/用量/目标/步骤/命令 | P0 | 是 | U-CV-107 | — | — | U-SM-021 | — | 5 个只读方法全部 `ok` | 反向断言 |
| P2B-08 | 门禁 · 模型写入 | 状态流转 | 归档会话改模型/思考级别 | P1 | 是 | U-MP-101 / U-MP-102 | — | — | U-SM-021 | BC-SM-05 | 均 1007；未归档会话照常成功 | 模块 05 回归 |
| P2B-08 | 门禁 · 重命名 | 状态流转 | 归档会话改名 | P1 | 是 | U-SM-025 | A-SM-013 | — | U-SM-021 | BC-SM-05 | 1007；取消归档后可改 | — |
| P2B-09 | workDir 删除 | 资源生命周期 | 群话题/Bot 会话删转录 | P0 | 是 | U-SM-027 | — | — | U-SM-014 | BC-SM-03 | `workDir` 下文件与子 agent 目录删除；`projectPath` 下不被误删；空 workDir 回落 | 真实文件系统 |
| P2B-10 | §8.6 回灌 | 集成完整性 | 探针 A/B/C | P0 | 是 | — | — | — | P4 `topic/dispatch` | BC-SM-01 / BC-SM-02 | `custom` 非用户条目可起轮；`followUp` 为 user 角色 | 探针脚本输出 |

---

## ID 映射（测试函数名 → 用例 ID）

| 用例 ID | 测试文件 | 测试函数名（`node --test` 输出前缀） |
|---|---|---|
| U-SM-010~025 | `packages/forge-core/test/session/sessionKind.test.ts` | `U-SM-0xx …`（16 个 test） |
| U-SM-026 | `packages/forge-core/test/session/archiveGuard.test.ts` | `U-SM-026 assertWritable：…` |
| U-CV-101~107 | 同上 | `U-CV-101 …` / `U-CV-102 …` / `U-CV-103/104 …` / `U-CV-105/106 …` / `U-CV-107 …` |
| U-MP-101/102 | 同上 | `U-MP-101/102 会话级模型写入：…` |
| A-SM-010~013 | `packages/forge-core/test/rpc/sessionKindHandler.test.ts` | `A-SM-0xx …`（4 个 test） |
| U-SM-027 | `packages/forge-desktop/test/pi/piSessionAdapter.test.ts` | `deleteSession 认 workDir：…` |

计数：**28 个 test 函数 / 31 个用例 ID**（`U-CV-103/104`、`U-CV-105/106`、`U-MP-101/102` 各为一个函数承载双 ID），
其中 unit 26 个、API 4 个、E2E 0 个。

---

## 覆盖率统计

| 指标 | 结果 |
|---|---|
| 功能点设计覆盖 | 10/10 = 100% |
| 风险维度设计覆盖（后端层适用项） | 9/9 业务语义 + 7/7 直接可观测 = 100% |
| 必测场景覆盖 | 22/22 = 100% |
| P0 覆盖 | 100%（含负向断言） |
| P1 覆盖 | 100% |
| 连带验证覆盖 | 100%（10 个功能点全部挂「关联验证 ID」） |
| 边界契约登记 | 5 条，`假设` 0 条 |

## 回归项

| 层 | 判据 | 本轮实测 |
|---|---|---|
| `@forge/core` | 671 → 697（新增 26） | 697 pass / 0 fail |
| `@forge/extensions` | 131 不变 | 131 pass / 0 fail |
| `@forge/desktop` | 515+3 skip → 516+3 skip（新增 1） | 516 pass + 3 skip / 0 fail |
| `@forge/ui` | 665 不变 | 665 pass / 0 fail |
| 全仓 typecheck | 4 包 0 error | exit 0 |

## 未覆盖项与原因

| 项 | 原因 | 替代验证 |
|---|---|---|
| 归档只读徽标 / 输入框禁用 / 「取消归档」入口 | 前端卡（P3）未开工，本卡明确不做 UI | 本卡已保证 RPC 返回 1007 + 事件下发；P3 前端卡补 E2E |
| 群话题派活时序 / 成员状态（`topic/dispatch`） | P4 未开工 | §8.6 已给出回灌通道结论（BC-SM-01/02） |
| `bot/*`、`group/*`、`topic/*` RPC | P2a（并行 worktree wt3）负责 | 其矩阵 |
| `topics.sessionId` 写回 | `topic/createTopic` 属 P2a | 本卡只校验 `topicId` 存在 |
