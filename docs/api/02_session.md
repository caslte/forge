# 会话管理 API

> 模块编号：02
> 来源：PRD 02（docs/prd/02_session_management.md）
> 状态：已确认
> 传输：Electron IPC（forge-ui -> forge-core）；headless 同契约（v2+）

---

## 1. 创建会话

### session/createSession

**说明**：新建 pi session（SM-S01）。调用时机为**发送首条用户消息时**（前端草稿输入态点"新建会话"不调用本接口，不产生会话记录）；会话别名在发送首条消息后由 forge-core 基于首条问题自动生成（`onFirstUserMessage` -> `updateSessionAlias`），并经 `session.updated` 事件通知 UI 会话树刷新。

三线会话（FORGE-007 / P2b，契约 §2.2、§8.2）：`kind` 缺省为 `single`（旧行为不变）；`bot` = Bot 单聊；`group-topic` = 群话题。后两者 `projectPath` 恒为 `null`，cwd 由 `workDir` 决定（三级解析 `workDir` → `projectPath` → free-workspace）。

请求参数：

| 参数名 | 类型 | 必填 | 说明 |
|--------|------|------|------|
| projectPath | string | 否 | 所属项目路径；`null`/缺省 = 自由会话。`kind` 为 `bot`/`group-topic` 时忽略（强制 `null`） |
| kind | `single` \| `bot` \| `group-topic` | 否 | 会话种类，缺省 `single`；非法值 1001 |
| engine | string | 否 | 引擎 ID，缺省 `pi`；必须是 `agent/queryAgentList` 里 `available` 的引擎，否则 1001（创建时定死，契约 §8.1） |
| botId | string \| null | 否 | `kind='bot'` 必填；缺 1001、不存在 1002 |
| topicId | string \| null | 否 | `kind='group-topic'` 必填；缺 1001、话题/所属群不存在 1002 |
| workDir | string \| null | 否 | 显式 cwd 覆盖（`kind='single'` 用）；非空必须是已存在目录，否则 1001（不静默回退 free-workspace）。`kind='bot'` 取 `bots.workDir`、`kind='group-topic'` 取群 `workDir`（群目录优先） |

响应：

```json
{
  "session": {
    "sessionId": "sess_xxx",
    "projectPath": "C:/dev/a",
    "alias": null,
    "lastActiveAt": "2026-08-08T10:00:00Z",
    "createdAt": "2026-08-08T10:00:00Z",
    "modelOverride": null,
    "kind": "single",
    "botId": null,
    "topicId": null,
    "workDir": null,
    "engine": "pi",
    "archivedAt": null
  }
}
```

`kind`/`botId`/`topicId`/`workDir`/`engine`/`archivedAt` 为 v2 字段（契约 §1.1），旧调用不传即按默认值落库。

---

## 2. 查询会话列表

### session/querySessionList

**说明**：返回全部会话（跨项目会话池，SM-S05），或按项目/种类过滤。

请求参数：

| 参数名 | 类型 | 必填 | 说明 |
|--------|------|------|------|
| projectPath | string | 否 | 为空时返回所有项目的会话 |
| kind | `single` \| `bot` \| `group-topic` | 否 | 按会话种类过滤；缺省 = 全部；非法值 1001 |

响应：

```json
{
  "sessions": [
    {
      "sessionId": "sess_xxx",
      "projectPath": "C:/dev/a",
      "alias": "修复登录 bug",
      "lastActiveAt": "...",
      "createdAt": "...",
      "modelOverride": null,
      "doneReadAt": null,
      "kind": "single",
      "botId": null,
      "topicId": null,
      "workDir": null,
      "engine": "pi",
      "archivedAt": null,
      "status": "idle"
    }
  ]
}
```

`doneReadAt`：最近一次查看完成结果时间（会话树绿点已读落盘，见 §5）；null/缺省 = 完成结果未读。
`archivedAt`：非空 = 该会话已归档（只读），见 §11。

---

## 3. 删除会话

### session/deleteSession

**说明**：硬删 pi session（不可逆，前端先二次确认）（SM-S03）。删除运行中会话时先停止其执行。

**删除范围（v3.73 起）**：除 forge 元数据记录外，同步删除磁盘残留 ——
pi 会话转录 `{agentDir}/sessions/{encodeURIComponent(cwd)}/forge-<sessionId>.jsonl`
与该会话的子 agent 执行过程输出目录（`%TEMP%/pi-subagents-*/…/forge-<sessionId>/`）。
顺序为「先清盘、后删记录」：磁盘删除失败时整个删除失败（错误 5000、会话保留可重试），
保证「删除成功」等价于「磁盘已清」。同目录下其它 forge 会话与 pi CLI 原生会话文件不受影响。

请求参数：

| 参数名 | 类型 | 必填 | 说明 |
|--------|------|------|------|
| sessionId | string | 是 | 会话 ID |

响应：`data: null`

**事件**：删除后发射 `session.removed`。

---

## 4. 重命名会话

### session/updateSessionAlias

请求参数：

| 参数名 | 类型 | 必填 | 说明 |
|--------|------|------|------|
| sessionId | string | 是 | 会话 ID |
| alias | string | 是 | 新别名（非空） |

响应：更新后的会话对象。

---

## 5. 标记完成结果已读

### session/markSessionRead

**说明**：标记会话完成结果已读（会话树绿点落盘，SM-S04/SM-S05）。前端在**查看中的会话完成结果未读**时调用（点击已完成会话、正查看时会话完成、多窗口画布聚焦）。已读标记存 forge-store `session.doneReadAt`，跨窗口/重启一致；新一轮完成（状态非 done→done 转入）时由 forge-core 自动清回 null，绿点重新提示。

请求参数：

| 参数名 | 类型 | 必填 | 说明 |
|--------|------|------|------|
| sessionId | string | 是 | 会话 ID |

响应：更新后的会话对象（含 `doneReadAt`）。

**事件**：成功后发射 `session.updated`（各窗口会话树刷新绿点）。

---

## 6. 会话状态

### session/getSessionStatus

**说明**：查询会话当前运行状态（SM-S04 状态显示）。

请求参数：

| 参数名 | 类型 | 必填 | 说明 |
|--------|------|------|------|
| sessionId | string | 是 | 会话 ID |

响应：

```json
{
  "status": "running",
  "runningCount": 3
}
```

`status`: `idle` / `running` / `done` / `error`

---

## 7. 多窗口会话订阅

### session/attachSessionWindow

**说明**：前端某窗口开始订阅会话输出（SM-S05）。forge-core 统一管理输出流，窗口按 sessionId 订阅；同一会话同一时间至多一个观察窗口（TD-SM-04）。

请求参数：

| 参数名 | 类型 | 必填 | 说明 |
|--------|------|------|------|
| sessionId | string | 是 | 会话 ID |

响应：

```json
{
  "history": [ { "role": "user", "content": "..." } ],
  "status": "idle"
}
```

`history` 为 pi session 已有消息（历史加载，CV-S05 全量）。

### session/detachSessionWindow

**说明**：窗口关闭时摘除订阅（会话不删除）。

请求参数：`sessionId`。

响应：`data: null`。

---

## 8. 导出会话（交接包，SM-S08）

### forge:dialog:saveFile（扩展）

SM-S08 复用既有保存对话框，新增 `kind` 参数决定过滤器：

| 参数名 | 类型 | 必填 | 说明 |
|--------|------|------|------|
| name | string | 否 | 默认文件名。取 basename，目录成分被掐掉；缺省按 kind 取 `canvas.html` / `forge-session.zip` |
| kind | `'canvas' \| 'session'` | 否 | 缺省 `canvas`。`session` → 过滤器 `zip`、默认名 `forge-session.zip` |

**载荷形态变更（既有调用方兼容）**：此前该通道的载荷是裸字符串，现在是 `{ name, kind }` 对象。`preload` 已把旧签名 `saveFile(defaultName)` 包装成 `{ name: defaultName, kind: undefined }`，**渲染层调用方无需改动**。

返回：用户选定的绝对路径；取消返回 `null`（取消时同时清空写盘 allowlist）。

### forge:session:exportBundle

**说明**：把会话导出为 ZIP 交接包。**shell 级通道，不走 forge-core RPC** —— 包在主进程就地读盘打包直写（转录内图片是 base64 内嵌，包体可达数百 MB，穿 IPC 结构化克隆会再吃两份内存）。

**请求**

| 参数名 | 类型 | 必填 | 说明 |
|--------|------|------|------|
| sessionId | string | 是 | 会话 ID |
| targetPath | string | 是 | 目标路径。**必须等于最近一次 `forge:dialog:saveFile` 的返回值**，且扩展名为 `.zip` |

**响应**

```json
{ "ok": true, "bytes": 24576 }
```

```json
{ "ok": false, "reason": "transcript-missing" }
```

`reason` 枚举：

| reason | 含义 |
|---|---|
| `invalid-session` / `invalid-path` | 参数非法 |
| `not-user-selected` | 路径不等于最近一次保存对话框返回值（CV-TRUST-03 围栏） |
| `core-not-ready` | 内核尚未组装完成（用户启动瞬间即点击） |
| `session-not-found` | 会话无磁盘记录（**解析走 `resolveSessionFile` 多候选链**，含 free-workspace 回落） |
| `transcript-missing` / `transcript-unreadable` | 转录文件不存在 / 读失败 |
| `target-unwritable` | 落盘失败（磁盘满、无权限） |
| `internal` | 未预期异常 |

**包内容**：只有一份 —— `transcript.jsonl`，磁盘原生转录，**逐字节原样**（不 trim / 不去空行 / 不重排）。

TD-SM-06：thinking、被压缩折叠的早期上下文、工具原始入参全须保留。转录首行本身即会话头（含 `id` / `cwd` / `timestamp`），紧随其后是模型与思考级别记录行 —— 所以**不再旁挂元信息文件**（TD-SM-09：两处描述同一事实必然漂移）。

**不变量**

- 只读：导出不改会话存储、不改状态、不中断运行中的会话；重复导出得到逐字节一致的包。
- 失败**不留任何残件**：读盘在打包之前完成，写盘是最后一步且只发生一次。
- 无体积上限（PRD 用户裁定）。
- 包由 `zipWriter.ts` 自建（零新增依赖），不做 ZIP64 / 数据描述符；单条目或包体超 4GB 时构建失败。

---

## 9. 事件

### session.statusChanged

**触发**：任一会话状态变化。

```json
{
  "sessionId": "sess_xxx",
  "status": "running",
  "runningCount": 3
}
```

### session.removed

**触发**：会话删除完成。

```json
{ "sessionId": "sess_xxx" }
```

### session.updated

**触发**：会话元数据变更（重命名、首条消息自动命名、标记完成结果已读）。

```json
{ "session": { "sessionId": "sess_xxx", "doneReadAt": "..." } }
```

### session.archived

**触发**：`session/archiveSession` 成功（归档 = 只读，UI 显示只读徽标并禁用输入框）。

```json
{ "sessionId": "sess_xxx" }
```

### session.unarchived

**触发**：`session/unarchiveSession` 成功（恢复可写）。

```json
{ "sessionId": "sess_xxx" }
```

---

## 10. 错误码

| code | 说明 |
|------|------|
| 1001 | 参数错误 |
| 1002 | 会话不存在 / 项目不存在 / Bot 或话题不存在 |
| 1004 | 会话重复开窗（已有关注窗口） |
| 1007 | 该会话已归档，只读 |
| 5000 | 内部错误 |

> SM-S08 的 `forge:session:exportBundle` **不经此错误码表**（shell 级通道，返回 `{ ok, reason }`）。

---

## 11. 归档 / 取消归档

### session/archiveSession

**说明**：归档会话（契约 §8.5）。置 `archivedAt` → 停活动流并释放运行时 → 该会话**只读**：
`conversation/sendMessage`、`conversation/compact`、`askUserQuestion/reply`、`goal/uiReply`、
`conversation/removeQueuedMessage`、`conversation/sendQueuedMessageNow`、
`session/updateSessionAlias`、`model/setSessionModel`、`model/setSessionThinkingLevel`
一律返回 **1007**（「该会话已归档，只读」）；只读接口（`queryHistory` / `getContextUsage` /
`goal/status` / `conversation/getTodoSnapshot` / `getSlashCommands` / `getSessionStatus`）照常放行。

归档后运行时已释放，发送路径不会再把会话拉起（写门禁兜底）。幂等：重复归档不改写 `archivedAt`，响应 `changed: false` 且不重复发事件（`session.archived` 只在真正切换时发一次）。

请求参数：

| 参数名 | 类型 | 必填 | 说明 |
|--------|------|------|------|
| sessionId | string | 是 | 会话 ID |

响应：`{ "session": { ...会话记录，archivedAt 为 ISO 时间... }, "changed": true|false }`

错误：空 `sessionId` 1001；会话不存在 1002。

### session/unarchiveSession

**说明**：取消归档，清 `archivedAt`，恢复可写。幂等（未归档会话原样返回成功，`changed: false`）。

**群话题归档是终态**（契约 §8.5）：`kind='group-topic'` 的会话一律返回 **1007**「群话题归档后不可取消归档」，不区分是否已归档；普通会话与 Bot 单聊仍可取消归档。

请求参数同 `session/archiveSession`；响应 `{ "session": { ... }, "changed": true|false }`（取消归档后 `archivedAt` 为 `null`）。

错误：空 `sessionId` 1001；会话不存在 1002；群话题 1007。

---

## 12. 成员结果回灌通道（契约 §8.6 实测结论）

群话题里成员跑完后，管理员会话需要收到「成员结果」并接着跑一轮汇总。实测（pi 1.10，
`scripts/probe-member-result-injection.mjs`，本地假 provider、临时目录、零网络）：

| 通道 | 转录里的角色 | 能否触发下一轮 | 结论 |
|---|---|---|---|
| `sendCustomMessage({ customType, content, display }, { triggerTurn: true })` | `custom`（非 user） | 能（实测新增 assistant 消息） | **P4 采用这条** |
| `sendCustomMessage(..., { triggerTurn: false })` | `custom` | 不能（只落条目） | 用于「只记录不打断」 |
| `followUp(text)` | **`user`**（占用户消息位） | 只能等有轮次在跑时排队投递 | **不作回灌通道**，仅用于用户自己排队的消息 |

实测证据：注入 `custom` 条目后 `messages` 里 `user` 计数不变；`triggerTurn: true` 后新增
assistant 消息；`followUp` 排队后经一轮被消费，最终以 `role: "user"` 落进转录。
## 13. 群话题里的 sendMessage（P4a）

`kind='group-topic'` 的会话发送用户消息时，ConversationService 在**流式分流之前**调用宿主注入的 `preprocessUserMessage`：

1. 话题已归档或会话 `archivedAt` 非空 → 1007（只读）。
2. 先写 `topics/<topicId>.jsonl` 的 `role:'user'` 条目（唯一显示源），再解析 @。
3. @ 只在**用户消息**里生效；候选只取话题 `participants`，命中后 fire-and-forget 派活（不等 spawn 回执，不阻塞管理员首答）。
4. 管理员自己被 @ 时忽略（管理员已在跑）。

批次汇总回灌走第 12 节表里的 `sendCustomMessage(..., { triggerTurn: true })`。
