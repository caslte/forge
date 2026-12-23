# 对话与消息 API

> 模块编号：03
> 来源：PRD 03（docs/prd/03\_conversation.md）
> 状态：已确认
> 传输：Electron IPC（方法 + 事件）；headless 同契约（v2+）

***

## 1. 发送消息

### conversation/sendMessage

**说明**：向会话发送用户消息，触发 AI 处理并进入流式响应（CV-S01）。

请求参数：

| 参数名       | 类型     | 必填 | 说明                          |
| --------- | ------ | -- | --------------------------- |
| sessionId | string | 是  | 会话 ID                       |
| content   | string | 是  | 消息内容（非空）；附件以 @ 路径行随正文发送（见下） |

**附件约定（统一给路径）**：附件不再作为独立参数传输。前端把附件文件的绝对路径以 `@` 前缀独立行追加在正文后（`正文\n@C:\path\a.ts\n@C:\path\b.png`，v3.27 起带 @ 协议标记：@ 开头=附件，手敲裸路径=正文，展示层零歧义；旧会话裸路径行兼容识别），剪贴板截图先由主进程落盘系统临时目录再给路径。文件内容由模型自行用 read 工具读取（图片自动转 image 块；非视觉模型由 pi-ai 传输层降级为占位文本，不报错）。加入待发区时主进程对文本类附件做密钥嗅探，命中需用户确认后才会发送。

**附件格式白名单**（单一事实来源：`@forge/core` `attachments.ts`）：图片 `png/jpg/jpeg/gif/webp`；文本与代码 `txt/md/json/log/csv/yaml/yml/toml/xml/html/css/js/ts/py/java/go/rs/c/cpp/h`；Office 文档 `xlsx/xls/docx/doc`。选择/粘贴/拖拽三入口统一校验（渲染层 `addPaths` 把关，选择器的 dialog filter 仅为软过滤）；不支持格式拒绝入待发区并提示。xlsx/docx 等二进制格式不参与密钥嗅探。

**响应**：

- `data: null`：正常（消息已在对话区即时展示；后续内容靠事件推送）。

**CV-S09 消息队列（v1.1；v1.2 修分流竞态）**：会话处于流式中时调用本接口 = **入队**（非报错）。适配器以 `session.isStreaming` + 直发提交门分流（v1.2：pi `prompt()` 置位 `isStreaming` 前有 preflight 窗口——鉴权/压缩预检 await，期间到达的消息先等上一条直发提交（preflightResult 回调）再分流，防止误直发与启动中的轮次相撞）：streaming 中经 pi `prompt(content, { streamingBehavior: 'followUp' })` 入队，pi 在当前轮收尾后自动按 FIFO 逐条投递（每条投递时发 `message_start(role=user)`，适配器确认后转发 `conversation.message`，UI 渲染普通 user 气泡）；队列变更经 `conversation.queueUpdated` 全量推送（UI 按会话镜像维护，切走再切回徽标不丢，v1.2）。上限 5 条由 UI 层软校验（超限拒绝 + toast）；忙时输入框不再禁用（placeholder 提示 Enter 排队发送）。

| code | 说明                    |
| ---- | --------------------- |
| 1004 | provider 未配置，前端提示引导配置 |
| 1002 | 会话不存在                 |
| 5000 | 入队失败（如斜杠扩展命令不能排队，不影响在途轮次） |

***

## 2. 取消响应

### conversation/cancelStream

**说明**：停止当前处理，保留已生成内容（CV-S04）。

**CV-S09 变更（v1.1）**：停止前先清空待发队列（pi TUI ESC 同款语义），响应携带被清空的队列文本供 UI 回填输入框：

```json
{ "code": 0, "data": { "clearedMessages": ["待发 1", "待发 2"] } }
```

`clearedMessages` 为 FIFO 序；UI 将其以 `\n\n` 拼接回填输入框（不丢内容，可编辑重发）。无队列时为空数组。

请求参数：

| 参数名       | 类型     | 必填 | 说明    |
| --------- | ------ | -- | ----- |
| sessionId | string | 是  | 会话 ID |

响应：`data: null`（CV-S09 起改为 `data: { clearedMessages: string[] }`，见上）。

**事件：conversation.queueUpdated（CV-S09 新增）**

pi followUp 队列每次变化（入队/派发/清空）全量推送：

```json
{ "sessionId": "...", "followUp": ["最先派发", "其次", "..."] }
```

UI 据此渲染输入框工具区的「待发送 N」徽标与只读浮窗（无删除/立即发送；丢弃唯一入口 = 停止按钮清队回填）。

**变更**：主轮看门狗改用真中断（SA-F02 修正）：pi 侧 run 挂起且连续 30 分钟无任何会话事件（delta/消息/工具/子 agent）时，看门狗调用本接口语义执行 `session.abort()` 并置 `canceled`，保证 forge 状态与 pi 一致。此前经 forceDone 只把 forge 状态打成 `done`（假结束），pi run 仍挂着，下一次发送会被 pi 以 "Agent is already processing" 拒绝且无法自愈。

**变更**：sendMessage 撞车自愈：若发送时 pi 侧仍有残留 run（返回 "Agent is already processing"），适配器先 `abort()` 结束僵尸轮再报错提示重新发送，会话不再砖化。

***

## 3. 查询历史

### conversation/queryHistory

**参数**

| 字段        | 类型     | 必填 | 说明    |
| --------- | ------ | -- | ----- |
| sessionId | string | 是  | 会话 ID |

**响应 data**

```json
{
  "messages": [
    { "role": "user", "content": "你好", "ts": "2026-08-31T09:00:00.000Z" }
  ]
}
```

**tool 消息**：历史中的工具结果消息（`role=tool`）带 `toolEventId / toolName / status`，并尽可能带 `input`——从 pi 会话 assistant 消息的 toolCall.arguments 恢复；极旧会话或无匹配 toolCall 时不带该字段。`input` 供前端渲染工具卡 diff 与每轮「改动文件汇总卡片」，入参形状见 api/04_tool.md §2。

**压缩分隔标记**：发生过上下文压缩的会话，在压缩点位置额外插入一条
`{ "role": "system", "content": "<压缩摘要>", "ts": "...", "compacted": true }`。它不是真实消息，
而是 pi `compaction` 条目在界面侧的替身，前端据此渲染「上下文已压缩」分隔条；压缩点**之前**
的消息照常返回（历史读数走 pi 全量分支，见上面 `conversation.compacted` 的 UI 契约）。未压缩的会话不含此标记。

**流式语义**：pi 仅在 `message_end` 时把 assistant 消息写入会话文件。轮次进行中查询历史时，
响应末尾会额外包含一条**未完成 assistant 快照**（流式清洗后全文）；轮次结束后不再返回该快照，
不会与已落盘的终态消息重复。这保证流式中切换会话再切回时，后续增量有正确的追加基点（界面不截断）。

**pi-goal 注入提示词折叠（2026-11-03）**：pi-goal 启动目标时会把一段约 3200 字的英文提示词
作为**普通 user 消息**写入转录（其 `sendUserMessage(buildGoalPrompt(goal))`），那条 entry
**没有 source / customType**，只能靠内容特征识别：以 `Goal mode is active.` 开头 **且** 含
`<goal_objective>` 标签。识别命中后，历史返回的 `content` 被折叠为一行
`目标已启动：<objective>`（抽不到 objective 时为 `目标已启动`）。

> 为什么折叠而不删除：删除会让历史出现断层（用户不知道那一轮为何开始）；折叠保留可审计痕迹又不占屏。
> 识别规则刻意收窄（两个条件缺一不可），避免误伤用户自己写的类似文本。
> 实现与用例：`packages/forge-desktop/src/pi/goalPromptFilter.ts` + `test/pi/goalPromptFilter.test.ts`。

### conversation/getLastError

**参数**：`{ sessionId }`

**响应 data**

```json
{ "message": "模型额度耗尽（429）：请检查账户额度" }
```

查询会话最近一次轮次错误信息（内存态，不落盘）。前端错误横幅（`conversation.error` 事件驱动）
是瞬态内存态，错误发生在非当前查看会话（切走再切回 / 后台会话出错）时已丢失，而会话树红点
（`session.status='error'`）持久——UI 在挂载/切换到 error 状态会话时经本方法拉取，恢复横幅显示。

**语义**：

- 无错误记录（未出错 / 已被新轮次或正常终态清除 / 应用重启后）返回 `message: null`，不报错；

- `lastError` 随 error 状态记录（事件路径的友好信息优先于 adapter 抛错的原始信息），
  新一轮发送（streaming）与正常终态（done / canceled / idle）清除；

- 拉取失败 UI 静默降级（横幅非关键路径）。

***

## 4. 上下文用量

### conversation/getContextUsage

**参数**：`{ sessionId }`

**响应 data**

```json
{
  "usage": { "tokens": 42000, "contextWindow": 128000, "percent": 32.8 }
}
```

`usage` 为 `null` 表示当前无法获取用量（无会话文件或无模型元数据），UI 显示未知。

会话激活时读取运行时实时用量；重启后仅加载历史（无 lease）时回落磁盘估算：
读会话 JSONL，取最后一条有效 assistant 用量 + 尾部消息字符估算（与 pi 运行时
同一规则），contextWindow 由会话模型（DB 持久化）解析。因此重启后进入会话
即可见估算用量，发出首条消息后回落为运行时实时读数。

> 压缩边界之后、尚无新的助手响应前，运行时无法给出可信用量，此时返回
> `{ "tokens": null, "contextWindow": 128000, "percent": null }`。
> UI 须显示「未知」而非 0，否则用户会误判压缩未生效。

***

## 5. 手动压缩

### conversation/compact

**参数**：`{ sessionId }`

**响应 data**

```json
{
  "result": {
    "ok": true,
    "tokensBefore": 90000,
    "tokensAfter": 12000,
    "summary": "上下文摘要…"
  }
}
```

| 字段                  | 类型      | 说明                             |
| ------------------- | ------- | ------------------------------ |
| result.ok           | boolean | 是否压缩成功                         |
| result.message      | string? | 失败原因（仅 ok=false；如「会话未激活，无法压缩」） |
| result.tokensBefore | number? | 压缩前 token 数；未知为 null           |
| result.tokensAfter  | number? | 压缩后估算 token 数；未知为 null         |
| result.summary      | string? | 压缩摘要；未知为 null                  |

**错误码**：1001 参数错误 / 1002 会话不存在 / 5000 压缩异常（不破坏会话历史）。

**流式限制**：运行时压缩会先中止当前轮（`abort`），因此 UI 在 streaming 期间禁用压缩入口，避免静默截断正在生成的回答。

***

## 6. 事件（流式推送）

所有流式内容由事件单向推送，前端增量渲染 DOM。

### conversation.delta

**触发**：AI 回复 token 增量。

```json
{
  "sessionId": "sess_xxx",
  "delta": { "text": "修", "kind": "text" }
}
```

`kind`: `text`（正文增量）。

### conversation.message

**触发**：一条完整消息完成（assistant 或 user）。

```json
{
  "sessionId": "sess_xxx",
  "message": { "role": "assistant", "content": "...", "ts": "..." }
}
```

### conversation.statusChanged

**触发**：会话执行状态变化。

```json
{
  "sessionId": "sess_xxx",
  "status": "streaming"
}
```

`status`: `streaming` / `done` / `canceled` / `error`

### conversation.error

**触发**：处理出错（如 provider 失败、流中断）。

```json
{
  "sessionId": "sess_xxx",
  "code": 5000,
  "message": "stream interrupted"
}
```

流转时中断标记：出现 `conversation.error` 后保留已收内容，不再接收该轮增量。

> **自动重试提示复用本事件**：可重试错误（network\_error/429/5xx/超时等）触发 pi
> 内部自动重试时，轮次并未终止 —— 内核先发射 status `streaming`（恢复进行中），
> 再发射本事件，`message` 为「模型连接中断，正在自动重试（第 N/M 次）…」。
> UI 对本事件只展示提示、不断开进行中状态（终态一律以 status 事件为准）；
> 重试耗尽的终态错误仍以 status `error` + 本事件（真实错误文案）收尾。

### conversation.compacted

**触发**：一次上下文压缩完成（手动压缩，或运行时按阈值/溢出自动触发）。
自动压缩没有 RPC 入口，本事件是 UI 感知它的唯一通道。

```json
{
  "sessionId": "sess_xxx",
  "reason": "auto",
  "tokensBefore": 88000,
  "tokensAfter": 9000,
  "summary": "上下文摘要…"
}
```

| 字段           | 类型      | 说明                                 |
| ------------ | ------- | ---------------------------------- |
| reason       | string  | `manual` = 用户点击压缩；`auto` = 运行时自动触发 |
| tokensBefore | number? | 压缩前 token 数；未知为 null               |
| tokensAfter  | number? | 压缩后估算 token 数；未知为 null             |
| summary      | string? | 压缩摘要；未知为 null                      |

**UI 契约**：收到本事件必须重拉 `conversation/queryHistory`——重拉是为了读到新产生的
压缩分隔标记，**不是**因为历史被压缩删掉了：库目录中会话历史走 pi 全量分支
（`getBranch()`），压缩点之前的消息原样保留，压缩点位置渲染成一条
`compacted` 分隔条（PRD 03 CV-S07「历史口径」）。`reason: auto` 时还应给出可见提示
（历史已被自动压缩）。

> 自动压缩失败不会发射本事件，而是走 `conversation.error`（绝不静默）。

***

## 7. Markdown / Mermaid 渲染

渲染由前端完成（复用 ai-coding：marked / prismjs / mermaid），接口不涉及；`conversation.delta` 只携带纯文本或代码块结构，`message.content` 为原始 markdown 字符串，前端白名单渲染（CV-S03）。

***

## 8. 错误码

| code | 说明           |
| ---- | ------------ |
| 1001 | 参数错误（空消息）    |
| 1002 | 会话不存在        |
| 1004 | provider 未配置 |
| 5000 | 内部错误 / 流中断   |

***

## 9. 斜杠命令清单（扩展 CV-S08）

### conversation/getSlashCommands

**说明**：查询当前可用的 pi 生态斜杠命令（扩展命令 / skills / prompt 模板），供输入框 `/` 浮窗展示（CV-S08）。命令清单为会话级内存缓存，无持久化。

请求参数：

| 参数名         | 类型     | 必填 | 说明                                                              |
| ----------- | ------ | -- | --------------------------------------------------------------- |
| sessionId   | string | 否  | 会话 ID。提供时返回该会话的命令清单；省略时为草稿态查询                                   |
| projectPath | string | 否  | 草稿态（无 sessionId）时的项目工作目录，用于发现项目级 skills/模板；省略时仅发现全局（agentDir）资源 |

响应 data：

```json
{
  "commands": [
    { "name": "skill:git-push", "description": "推送当前分支", "source": "skill" },
    { "name": "review-pr", "description": "审查拉取请求", "source": "extension" },
    { "name": "write-tests", "description": "生成测试用例", "source": "prompt" }
  ]
}
```

| 字段                      | 类型      | 说明                                                   |
| ----------------------- | ------- | ---------------------------------------------------- |
| commands\[].name        | string  | 原始命令名（skill 命令带 `skill:` 前缀；插入输入框时补 `/` 前缀）          |
| commands\[].description | string? | 命令描述；缺失为 null（UI 副文本留空）                              |
| commands\[].source      | string  | `extension` = 扩展命令；`skill` = 技能；`prompt` = prompt 模板 |

**两种查询模式**：

- **会话模式**（提供 sessionId）：返回该会话缓存的命令上报清单（三类全量，来自命令上报扩展会话启动时的上报，见下方桥接约定）。上报尚未到达（如首条消息刚发出）时，降级返回轻量资源查询结果（skills + 模板，无扩展命令）。

- **草稿态模式**（省略 sessionId）：轻量资源查询直取 skills + prompt 模板（不加载扩展、不创建会话，TD-CV-08）；扩展命令不可见，会话激活后经 `conversation.slashCommandsUpdated` 补全。

**枚举失败语义**：资源查询失败不报错，返回 `commands: []`（UI 显示「无可用命令」，输入不受阻塞，AC-CV-033）；仅参数非法（sessionId 非字符串）与未知会话报错。

**轻量资源查询实现约束（FORGE-027）**：只枚举 skills + prompt 模板，不加载扩展；已安装扩展包内的 skills/模板照常收集，缺失的扩展包跳过、不触发 npm 安装（避免首次查询安装扩展导致数十秒等待）；单次扫描 2 秒超时，超时按枚举失败降级为 `commands: []`（超时后该次扫描结果丢弃，不缓存、不复用）；成功结果按 cwd 缓存 30 秒，同一目录重复触发浮窗不重复扫盘。

**错误码**：

| code | 说明                               |
| ---- | -------------------------------- |
| 1001 | 参数错误（sessionId/projectPath 非字符串） |
| 1002 | 会话不存在（提供 sessionId 但未注册）         |

**UI 缓存契约**：同一会话首次触发浮窗时调用一次并缓存，切换会话失效重拉；收到 `conversation.slashCommandsUpdated` 后失效该会话缓存（下次触发浮窗重拉）。

### conversation.slashCommandsUpdated（事件）

**触发**：命令上报扩展的上报到达 forge（会话激活后，覆盖此前的降级清单）。

```json
{
  "sessionId": "sess_xxx"
}
```

**UI 契约**：收到本事件后失效该会话的命令清单缓存，下次触发浮窗时重新拉取 `conversation/getSlashCommands`（扩展命令补全，AC-CV-032）。

### 桥接约定（forge-desktop 内部，非 UI 契约）

- **命令上报扩展**（forge-extensions 首个真实 pi 扩展，TD-CV-07）：随每个 pi 会话加载，在 `session_start` 时调用运行时命令枚举能力（`pi.getCommands()`，覆盖扩展命令 + skills + prompt 模板三类），经会话事件总线上报（channel 形如 `slash-commands:reported`，与 pi-subagents 的 `subagents:*` 同构）。

- forge-desktop 桥接该 channel → forge-core 会话级缓存，并转发为 `conversation.slashCommandsUpdated` 事件；扩展缺失/上报失败时静默降级（会话模式回落轻量查询）。

- **命令执行无专用接口**：选中命令以原始命令串（如 `/skill:git-push `  ）经 `conversation/sendMessage` 原样发送，由 pi 运行时原生解析执行（TD-CV-09，零拦截零注册表）；AC-CV-031 的集成验证走真实 pi 会话。

***

## 10. Todo 面板（扩展 CV-S11）

> 状态：已确认（输入框上方只读 todo 面板，复用 pi `todo` 工具返回的 `details` 快照；不新增 RPC、不跨进程持久化、APP 退出随进程消失）。消费 `tool.completed` 事件中 `result.details` 字段（IPC 透传详见 `docs/api/04_tool.md` §1 TE-S05）。2026-10 修正：todo 快照按 sessionId 内存隔离，切走再切回不丢；总任务 > 3 且 pending > 3 且存在 in_progress 时面板展开自动锁到 in_progress 行顶部。

### 订阅约定

- 模块 03 在 `useSessionConversation.onToolCompleted` 回调中识别 `tool.name === 'todo'` 且 `result.details` 存在，把 `details` 视为 `{ tasks, nextId }` 写入当前 `sessionId` 对应的 `todoSnapshots` Map 槽位；其余工具完成（含未携带 details 的 todo 完成）不改动快照。
- 切换会话（`sessionId` 变化）→ 不清空 `todoSnapshots`，切回历史会话时还原上次的 todo 视图（按 sessionId 隔离，多会话同时有 todo 互不串）；新会话从未收到 `tool.completed(todo)` 时面板不渲染。
- `details` 缺失/结构非法（非对象 / `tasks` 非数组）→ 静默忽略当次事件，不抛错、不污染对应会话快照。

### `todoSnapshot` 数据契约

```ts
type TodoSnapshot = {
  tasks: Array<{
    id: number;
    subject: string;
    status: 'pending' | 'in_progress' | 'completed' | 'deleted';
    activeForm?: string;
    blockedBy?: number[];
  }>;
  nextId: number;
} | null;
```

- 面板渲染前过滤 `status === 'deleted'` 墓碑（与 rpiv-todo TUI 端同款）；剩余按 (completed → in_progress → pending)、组内按 `id` 升序渲染。
- 面板仅承载主会话，画布小窗不渲染。
- 面板只读，不向 pi 发送任何写请求；不消费 `tool.started`（仅消费 completed 终态，避免流式状态噪声）。
- 折叠状态按 `sessionId` 内存维护（不写 localStorage、不跨会话同步、不发 IPC）。

### 状态机

```
空快照 (卸载)  ── tool.completed(todo, details.t 非空) ──> 展开 (有任务)
展开  ── 点击头部  ──> 折叠 (仅标题)
折叠  ── 点击头部  ──> 展开
任意状态  ── tool.completed(todo, details.t 删空) ──> 空快照 (卸载)
任意状态  ── 会话切换 ──> 空快照 (卸载)
```

> 验收 AC-CV-037\~041 详见 `docs/test/03_conversation/coverage-matrix.md`。

***

## 11. ask_user_question 内嵌问卷（扩展 CV-S12）

> 状态：已确认。与 CV-S11 的关键差别：**问卷是双向的**——请求由扩展经会话总线发出（main → renderer），作答必须经 RPC 方法返回（renderer → main），而不是事件。因此本节同时定义**事件**与**方法**两种契约，且 `sessionId` 为**必需字段**（多窗格画布下用于会话隔离）。
>
> 设计依据：`docs/plan/ask-user-question-contract.md`（契约冻结）+ `docs/plan/ask-user-question-extension.md`（开发计划）。

### 工具契约（模型侧，非 IPC）

`ask_user_question` 是 `@forge/extensions` 中的 forge 内置 pi 扩展注册的工具（**不是** rpiv npm 插件）。模型侧契约三层归属：

| 层 | 内容 | 归属 |
|---|---|---|
| SDK | `registerTool` / `ToolDefinition` / `execute` | pi 官方 |
| 业务 | `questions[]` 入参、`details` 出参、envelope 文本 | 照抄 rpiv 插件（本地固化，不跟随上游） |
| 传输 | 本节定义的事件 / RPC 方法 / requestId / 超时 | forge 自定 |

入参：

```ts
type QuestionParams = {
  questions: Array<{
    question: string;          // 完整问题
    header: string;            // ≤16 字符（tab 标题）
    options: Array<{
      label: string;           // ≤60 字符，1–5 词
      description: string;
      preview?: string;        // 可选 markdown（mockup / 代码 / 配置示例）
      recommended?: boolean;   // ★ forge 扩展字段（第二处有意偏离，见契约 §1.4）
    }>;                        // 2–4 个
    multiSelect?: boolean;     // 默认 false
  }>;                          // 1–4 题
};
```

出参 `details`（UI 渲染「已答摘要」的数据源）：

```ts
type QuestionnaireResult = {
  answers: Array<{
    questionIndex: number;
    question: string;
    kind: 'option' | 'multi' | 'custom';
    answer: string | null;     // multi 恒为 null
    selected?: string[];       // 仅 multi：按勾选顺序的 label 列表
    preview?: string;          // 所选选项的 preview（不回流给模型，仅供 UI 面板）
    notes?: string;
  }>;
  cancelled: boolean;          // 「取消」与「无输入」共用同一句 DECLINE_MESSAGE，UI 必须读本字段而非文本
  globalNote?: string;
  error?: string;              // 校验失败（questions 非法等）
};
```

**本项目两处有意偏离 rpiv**：① `preview` **不回流**给模型（envelope 不含 `selected preview:` 段），但 `details.answers[].preview` 照常填充供 UI 渲染；② 新增 `options[].recommended?: boolean`，UI 同时兼容 label 尾部 `(Recommended)` 后缀（双通道，后缀仅显示层剥离，回填保持原始 label）。

### conversation.askUserQuestionRequested（事件）

**触发**：扩展 `execute` 校验通过后，经该会话私有总线 emit `ask-user:request`，desktop 桥接层补齐 `sessionId` 后转发为本事件。

```json
{
  "sessionId": "sess_xxx",
  "requestId": "req-1",
  "timeoutMs": 60000,
  "questions": [
    {
      "question": "用哪个缓存实现？",
      "header": "Cache",
      "multiSelect": false,
      "options": [
        { "label": "内存缓存", "description": "快但进程内", "recommended": true },
        { "label": "Redis", "description": "跨进程", "preview": "```ts\ncreateClient()\n```" }
      ]
    }
  ]
}
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| sessionId | string | **必需**。发起会话的 ID；多窗格据此认领（缺该项一律忽略，不做「无 sessionId 归当前会话」兜底） |
| requestId | string | 本轮问卷唯一 ID，回填时原样带回以匹配 pending |
| timeoutMs | number | 下发给面板驱动倒计时；面板归零时**主动回填**已答部分（extension 侧实际等待 `timeoutMs + 1.5s` 兜底，双阈值避免竞态） |
| questions | array | 1–4 题，每题 2–4 选项（同工具入参） |

**UI 契约**：面板挂**会话作用域**壳层（不得挂 App 级）；订阅后按 `sessionId` 与 `getSessionId()` 比对认领，与当前会话不符则忽略。

### askUserQuestion/reply（RPC 方法）

**说明**：问卷作答的唯一上行入口。**必须是方法而非事件**——主进程只经 `IPC_INVOKE → invoke(methodTable, …)` 接收上行调用（`main.ts` 的事件通道仅用于下行推送）。

请求参数：

| 参数名 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| sessionId | string | 是 | 会话 ID（与请求事件一致） |
| requestId | string | 是 | 本轮问卷 ID |
| answers | array | 是 | 已答条目（**部分作答只含已答项**，长度即「已答 n/N」） |
| cancelled | boolean | 是 | 取消 / 超时 / 无输入均为 true |
| globalNote | string | 否 | 全局备注；空/空白不传 |

响应 data：

```json
{ "delivered": true }
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| delivered | boolean | `true` = 已投递到该会话总线；`false` = 该会话无 lease（扩展未激活 / 会话已删）→ 作答被丢弃，模型收到 DECLINE |

**错误码**：

| code | 说明 |
| ---- | --- |
| 1001 | 参数错误（sessionId / requestId 为空串；answers 非数组；cancelled 非布尔） |
| 5000 | 服务内部异常（意外抛出） |

> `delivered=false` 是**正常降级**，仍返回 `code 0`——不视为错误，避免 UI 弹错。

### preload 暴露面

```ts
window.forge.askUserQuestion = {
  onRequest(listener: (payload: AskUserQuestionRequestPayload) => void): () => void;
  reply(params: AskUserQuestionReplyParams): Promise<ForgeResult<{ delivered: boolean }>>;
};
```

`onRequest` 与 `window.forge.on('conversation.askUserQuestionRequested', …)` 共用同一事件多路复用；`reply` 经 `IPC_INVOKE` 调 `askUserQuestion/reply`。

### 桥接约定（forge-desktop 内部，非 UI 契约）

- **下行**：`bindAskUserBus(sessionId, lease)` 订阅该会话私有总线上的 `ask-user:request`，校验载荷（缺 requestId / questions 空或非数组 / timeoutMs 非正 → 静默忽略）后补齐 `sessionId` 上抛 `onAskUserQuestionRequested`。`removeSession` 时退订（迟到请求不再上抛）。
- **上行**：`replyAskUserQuestion(sessionId, requestId, payload)` 经**该会话**总线的 `ask-user:reply:{requestId}` 投递；无 lease 返回 `false` 且零投递。
- **会话隔离**：每会话一条私有事件总线（`DefaultResourceLoader` 构造在每会话 factory 闭包内且未传 `eventBus`），`sessionId` 取自订阅闭包，无需从 `ctx.sessionManager` 反查。
- **事件白名单**：`conversation.askUserQuestionRequested` 必须登记在 `FORGE_EVENTS`；漏登记时主进程静默丢弃 → 面板永不出现且无报错（这类故障最难排查）。

### 状态机

```
无问卷 ── askUserQuestionRequested(sessionId 匹配) ──> 面板展开 (倒计时启动)
面板展开 ── 用户提交 / 取消 / ESC ──> 回填 (cancelled=false|true) ──> 面板收为已答摘要
面板展开 ── 倒计时归零 ──> 主动回填「已答部分 + cancelled:true」──> 摘要标「已取消」
面板展开 ── 会话切换 ──> 面板卸载 (问卷态按 sessionId 保留在 Map)
面板展开 ── 新一轮 request 到达 ──> 上一轮摘要让位，替换为新问卷
```

- 问卷态按 `sessionId` 内存维护（不持久化、APP 退出随进程消失）。
- v6.37 起子 agent 改为消息流行内展开，不再是独立视图，无需再按结果视图排除面板。
- `settled` 门保证「提交」与「归零」竞态只上报一次。

> 验收 AC-CV-043\~049 详见 `docs/test/03_conversation/coverage-matrix.md`。

---

## goal 通道（pi-goal 宿主适配，2026-10-10）

`@narumitw/pi-goal` 已在预装清单内（`pi/recommendedPlugins.ts`），其状态机 / 工具 / 提示词契约
均可用。但它按 **TUI 宿主**设计 —— 一切用户可见交互都走 `ctx.ui`。

**接入前的真实故障**：`createPiAgentSessionFactory` 调 `bindExtensions({ mode:'rpc' })` 时
**未传 `uiContext`**，pi 回落到 `noOpUIContext`
（`pi-coding-agent/dist/core/extensions/runner.js:88`）：

```js
confirm: async () => false,   // 恒 false
notify:  () => { },            // 空实现
setStatus: () => { },         // 空实现
```

pi-goal 对 `ctx.ui` 有 13 处依赖（`menu.ts` 9 处 + `settings-ui.ts`），全部落在这三个空实现上：

| 现象 | 根因 |
| --- | --- |
| **替换未完成目标时被静默拒绝** | `commands.ts:59` 的 `await ctx.ui.confirm("Replace goal?", …)` 恒得 false —— 用户以为换掉了，其实没有，且**没有任何提示** |
| 裸 `/goal` 打开不了管理菜单 | 菜单由终端组件渲染，GUI 不可达 |
| 状态全无感知 | `notify`/`setStatus` 空实现 ⇒ 「目标已启动 / 预算耗尽 / 已自动 12 轮」全部静默 |

### 修复方式

`bindExtensions` 传入真实 `uiContext`（`createForgeUiContext`），四类交互转发到会话事件总线
由 renderer 渲染，回填后 resolve。**pi-goal 侧零改动。**

### 事件

| 事件名 | 载荷 | 说明 |
| --- | --- | --- |
| `goal.statusChanged` | `{ sessionId, text: string \| null }` | pi-goal 每次状态变化调 `ui.setStatus("goal", …)`（`runtime.ts:567`）。**徽标主数据源** —— 覆盖 active/waiting/paused/blocked/usage/budget/complete 全部形态且带用量。`text` 为 null 表示清除徽标 |
| `goal.notified` | `{ sessionId, message, level }` | pi-goal 的 `ui.notify`（`errors.ts` 的 `notifyTerminal`）→ toast |
| `goal.uiRequested` | `{ sessionId, requestId, kind, title, message, placeholder?, options?, timeoutMs }` | 用户裁决请求。`kind ∈ confirm \| input \| editor \| select` |
| `goal.uiTimedOut` | `{ sessionId, requestId, title }` | 宽限到期未回填（已按取消收敛）→ toast，避免静默拒绝无迹可寻 |

### goal/uiReply（RPC 方法）

**说明**：裁决回填的唯一上行入口。必须是方法（同 `askUserQuestion/reply`）。

请求参数：

| 参数名 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| sessionId | string | 是 | 会话 ID |
| requestId | string | 是 | 请求 ID，原样带回匹配 pending |
| value | string \| boolean \| null | 是 | confirm → true/false；select → 选中项；input/editor → 文本；null 视为取消 |
| cancelled | boolean | 是 | 用户显式取消 / 超时 |

响应 data：`{ "delivered": true }`（false = 该会话无 lease 或请求已超时收敛，属正常降级不报错）。

### goal/status（RPC 方法，2026-11-03）

**说明**：读取当前目标（目标全文 + 精确计数），供输入框状态位与「编辑目标」对话框使用。

数据源是 **pi-goal 写在会话转录里的 `goal-state` custom entry**（其持久真源），
不是 `setStatus` 状态串 —— 状态串只够画一行徽标，没有目标全文与 token 预算。
读取走磁盘转录，**不依赖运行时 lease**：会话切走 / 重启后打开旧会话同样读得出来，
天然多窗格一致。

请求参数：

| 参数名 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| sessionId | string | 是 | 会话 ID |

响应 data：`{ "goal": GoalStatusSnapshot | null }`。`goal = null` 表示当前无目标（**正常结果不是错误**）。

`GoalStatusSnapshot` 字段名与 pi-goal 的 `ActiveGoal` 一致（forge 只做展示投影，不重新解释语义）：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| text | string | 目标全文（可达 4000 字） |
| status | string | pi-goal 状态原文：active / paused / blocked / complete / usage_limited / budget_limited |
| id | string | 目标标识；pi-goal 在 resume / edit 时会换新的 |
| iteration | number | 每轮自增的显示计数 |
| automaticModelTurns | number | 已用自动轮次 |
| tokenBudget | number? | token 预算；缺省 = 不限 |
| tokensUsed | number | 已用 token |
| timeUsedSeconds | number | 已跑秒数 |
| toolFreeRepeatCount | number | 连续无进展计数（熔断依据） |
| waiting | `{reason, resumeAt?}`? | 等待外部事件时的原因与唤醒时间 |

**读取失败语义**：转录不存在 / 为空 / 损坏 / 无 goal-state → `goal: null`，不抛错
（这是只读取数，一个坏转录不该把 RPC 打挂）。参数错误 1001，会话不存在 1002。

### goal/getSettings · goal/saveSettings（RPC 方法，2026-11-03）

**说明**：读写 pi-goal 自己的设置文件 `<agentDir>/pi-goal.json`。pi-goal 没有暴露设置写入的
命令 / RPC，这是唯一入口，因此 forge 严格按其规矩「读-改-写」并**保留未知键**。

`goal/getSettings`：无请求参数。响应 `{ "settings": { "automaticTurns"?: number, "noProgressTurns"?: number } }`，
**缺失字段 = 沿用 pi-goal 默认**（automaticTurns 25 轮 / noProgressTurns 3 轮）。

`goal/saveSettings` 请求参数：

| 参数名 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| automaticTurns | number \| null | 否 | 正整数；**null = 删除该键**（回落 pi-goal 默认 25 轮，不等于「不限」） |
| noProgressTurns | number \| null | 否 | 正整数；null = 删除该键 |

响应 data：`{ "settings": {...} }`（落盘后的回读值）。

**校验**：只接受正整数；0 / 负数 / 小数 → 1001 且**文件保持原样**（写坏会让 pi-goal 把整个
设置文件判 invalid，用户的配置全部失效）。

**必须提示用户**：pi-goal 只在会话启动 / 重载时读设置（其 `lifecycle.ts:69`），改动需新开会话生效。

### 桥接约定（forge-desktop 内部）

- **上行**：`replyGoalUi(sessionId, requestId, payload)` 经该会话总线的 `goal-ui:reply:{requestId}` 投递；无 lease 返回 `false` 且零投递。
- **宽限**：`GOAL_UI_REPLY_GRACE_MS`（10 分钟）到期按缺省语义收敛（confirm → **false**，其余 → undefined）并发 `goal.uiTimedOut`。**必须收敛为 false 而非悬挂** —— 否则 pi-goal 的 await 永挂、会话卡死。
- **会话隔离**：总线每会话私有，`sessionId` 取自订阅闭包。
- **事件白名单**：四条 `goal.*` 必须登记 `FORGE_EVENTS`，否则主进程静默丢弃 → 徽标不更新 / 弹窗永不出现。

### 不使用 pi-goal 的 RPC 通道

pi-goal 内置受管运行协议（`pi.events` 上的 `pi-goal:start`/`cancel`/`event:{runId}`），
**forge 刻意不开**（不写 `pi-goal.json` 的 `rpc.enabled`）：

1. 该通道只额外提供 `summary`/`reason`，徽标与交互不需要；
2. 开启即暴露「任何扩展可替用户启动/取消目标」的攻击面，不开更安全。

用户控制目标的手段是斜杠命令：`/goal <目标>` 启动、`/goal pause` / `resume` / `clear` / `status` 控制。
**裸 `/goal` 的 TUI 菜单在 GUI 下不可达**，UI 不提供该入口。

**完成报告口径**：终局工具 `goal_complete` / `goal_blocked` / `goal_wait` 的摘要在工具卡上行摘要与展开正文两处都剥离 `Goal complete:` / `Goal blocked:` / `Goal waiting:` 英文前缀（`goalToolDetails.ts` 的 `stripGoalToolResultPrefix`，非 goal 工具不动）；完成报告标题默认中文——forge 启动时在显式注入的 agentDir 写 `forge-goal-summary.zh-CN.md` 并在 `<agentDir>/pi-goal.json` 写 `completionSummary.template`，**仅在用户未自定义该键时写入**（用户配置优先、不覆盖，保留未知键、损坏 JSON 不动）。模板交给 pi-goal 由模型生成最终文案，forge 不改写模型输出。无新增 RPC；模板落盘是主进程启动行为，不经过本模块的对话 RPC。

> 设计与实施记录见 `docs/plan/goal-integration-20261010101023.md`。

## conversation/getTodoSnapshot（RPC 方法，CV-S15 目标跟踪）

**说明**：读取当前会话的步骤快照，供顶部「灵动岛」的任务行与任务卡展示。数据源是 rpiv-todo 写进会话转录的 `rpiv-todo-state` custom entry（last-write-wins），**forge 只读**、不写转录、不自建步骤存储，不改 rpiv-todo 源码。转录缺失 / 损坏 / 空数组视为「暂无步骤」，返回 `snapshot: null`，不抛错。与 CV-S14 的 `goal/status` 一样走磁盘转录、不依赖运行时 lease，故应用重启 / 切回历史会话同样读得出。

请求参数：

| 参数名 | 类型 | 必填 | 说明 |
|---|---|---|---|
| sessionId | string | 是 | 会话 ID |

响应 data：`{ "snapshot": TodoSnapshot | null }`。`TodoSnapshot` 形状对齐现有 `todoSnapshot` 事件载荷：`{ tasks: Array<{ id: number, subject: string, status: 'pending' | 'in_progress' | 'completed' | 'deleted', activeForm?: string, blockedBy?: number[], owner?: string }>, nextId: number }`。**删除态是 `status: 'deleted'`，没有独立的 `deleted` 字段**；`snapshot = null` 表示当前会话无步骤（**正常结果不是错误**）。

| 错误码 | 含义 |
|---|---|
| 1001 | 参数错误（sessionId 非字符串 / 缺失 / 空白） |
| 1002 | 会话不存在 |
| 5000 | adapter 读盘抛错（错误被包住，不抛穿到调用方） |

**语义要点**：
- 多条 `rpiv-todo-state` entry 取**最后写入**的一条（last-write-wins），与 rpiv-todo 的追加语义一致。
- forge 只做展示投影：灵动岛的任务卡以 `tasks` **全量**渲染（过滤 `status === 'deleted'`、按 id 排序），**不套 `selectVisibleTasks`** —— 后者会隐藏上一轮已完成的项，正是「重启后步骤消失」的根因（见 PRD CV-S15 / AC-CV-069）。
- 实时快照优先：岛内任务行与任务卡同时接收 `todoSnapshot` 实时事件，RPC 结果不反覆盖更新的实时快照（`mergeGoalTodoSnapshots`）。
- 只读：调用不产生任何转录写入或副作用，重复调用同值幂等。
- adapter 未实现该能力时降级为 `snapshot:null`（不报错）。
- mock-bridge 已实现此方法供 e2e（CV-S15 ISLAND-E2E-003）。
- 测试路径：`packages/forge-core/test/conversation/goalTodoSnapshot.test.ts`（7 条，A-CV-021/022 + 错误码）与 `packages/forge-desktop/test/pi/readLatestTodoState.test.ts`（4 条，转录读取）。

> 步骤级跟踪的产品决策与边界见 PRD `03_conversation.md` CV-S15；数据与验证关系网见 `docs/test/03_conversation/coverage-matrix.md` §CV-S15。

## 灵动岛承载位迁移（2026-12-21，CV-S15 改顶部提示窗）

**已评估，无需调整**：本轮只改 UI 承载位与形态，**不新增 RPC、不改任何请求/响应契约**。

- 岛内三类条目的数据来源全部沿用既有通道：需处理请求用 `conversation.askUserQuestionRequested` 事件 + `askUserQuestion/reply` 回填、目标裁决用 `goal/uiReply`、目标行用 `goal/status`、任务行用 `conversation/getTodoSnapshot` + `todoSnapshot` 事件、目标操作用既有斜杠命令。
- 任务快照的请求/响应形状、错误码（1001 / 1002 / 5000）、`snapshot: null` 语义、last-write-wins 与「实时快照优先」规则**全部不变**；只是消费方从右侧抽屉换成岛内任务行/任务卡。
- 原独立面板（`AskUserQuestionPanel` / `GoalDialog`）的挂载点移除后，其 RPC 与事件通道**一行未改**，仅承载 UI 位置迁移；回填载荷结构与 lease 语义不变（问卷见 §11，目标裁决见「goal 通道」段）。
- 需要新增的只有**组件内部状态**（当前展开哪一行、当前选中哪个步骤节点、当前题号），属前端内存态，不构成接口。

