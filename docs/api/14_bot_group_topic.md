# 14 · Bot / 群 / 话题

> 模块编号：14　状态：已实现（FORGE-006 / P2a，2026-12-21）
> 设计依据：已冻结契约 `docs/plan/mvp-bot-org-p0-contract.md` §1.1 / §1.2 / §2.1 / §2.4 / §3.5；存储 `docs/db/forge-store/schema.md`
> 不在本模块：`topic/dispatch` 与成员派活（P4）、`session/archiveSession|unarchiveSession` 与 `session/createSession` 改造（P2b）、UI（P3）、自动复盘（P2c）

## 0. 共同约定

- 信封：成功 `{ code: 0, message: "success", data }`；失败 `{ code, message, data: null }`（`docs/api/index.md`）。
- 错误码：1001 参数 / 1002 不存在 / 1003 重名 / 1005 成员超限 / 1007 已归档 / 1008 记忆超字数。
- 服务层纯数据、RPC 层发事件（与 projectMethods / memoryMethods 同构）。
- 所有写入沿用 forge-store 单文件原子写；话题归档的结论写入走 memoryStore 的 per-scope 串行队列。

## 1. bot/*

| method | 入参 | 返回 data | 错误码 |
|---|---|---|---|
| `bot/createBot` | `name`（必填）, `role?`, `color?`, `engine?`, `model?`, `thinking?`, `instructions?`, `workDir?`, `botId?` | `{ bot }` | 1001 / 1003 |
| `bot/updateBot` | `botId`（必填）+ 上述任意字段（缺省 = 不改；`workDir: null` = 清空） | `{ bot }` | 1001 / 1002 / 1003 |
| `bot/deleteBot` | `botId` | `{ botId, removedFromGroupIds, archivedSessionIds }` | 1001 / 1002 |
| `bot/listBots` | — | `{ bots }` | — |

校验：

- `name` 非空、≤60 字、全局唯一（重名 1003）。
- `engine` 缺省 `pi`；必须是能力表里 `available` 的引擎（v1 仅 pi），否则 1001。
- `workDir` 可选：非空必须是**已存在的绝对目录**（1001）；`null` = 清空（Bot 单聊回落 `free-workspace`）。
- **群管理员保护**：该 Bot 是任一群 `adminBotId` 时，换非 pi 引擎 → 1001（提示先移交管理员）。

删除级联（契约 §2.1）：

| 情况 | 行为 |
|---|---|
| 是某群管理员 | 拒绝：1002 +「请先移交管理员」（不静默改群、不隐式换人） |
| 是群成员 | 解除全部 `groupMembers` 关系 |
| `kind='bot'` 会话 | 置 `archivedAt`（只读留档，不删转录；已归档的不重复处理） |
| 私有记忆 `memory/bots/<botId>/MEMORY.md` | **保留不删** |
| 群历史消息 | **保留**，渲染名显示「已删除成员」 |

## 2. group/*

| method | 入参 | 返回 data | 错误码 |
|---|---|---|---|
| `group/createGroup` | `name`, `adminBotId`, `workDir`, `notice?`, `members?` | `{ group, members }` | 1001 / 1002 / 1003 / 1005 |
| `group/updateGroup` | `groupId` + 上述任意字段（缺省 = 不改） | `{ group, members }` | 1001 / 1002 / 1003 / 1005 |
| `group/deleteGroup` | `groupId` | `{ groupId, archivedTopics, archivedSessions }` | 1001 / 1002 |
| `group/listGroups` | — | `{ groups }` | — |
| `group/getGroup` | `groupId` | `{ group, members, memberRecords }` | 1001 / 1002 |

校验：

- `name` 非空、≤60、全局唯一（1003）；`notice` ≤2000（1001）。
- `adminBotId` 必须存在（1002）且 `engine='pi'`（1001）——群话题会话由它的引擎持有。
- `workDir` 必填、绝对且已存在目录（1001）。
- `members` 只接受已存在 Bot（不存在 1001）、自动去重、**管理员自动计入**；总数 ≤12（1005）。

删除级联（契约 §3.5）：

1. 群内话题：未归档的置 `state='archived'` + `archivedAt=now`（已归档的不重复计入结果）；
2. 对应话题会话：置 `archivedAt=now`；
3. 解除全部 `groupMembers`；
4. 删除群记录；
5. **群记忆文件 `<userData>/memory/groups/<groupId>/MEMORY.md` 保留**（服务层不碰文件）。

## 3. topic/*

| method | 入参 | 返回 data | 错误码 |
|---|---|---|---|
| `topic/createTopic` | `groupId`, `title`, `objective?`, `participants?` | `{ topic, sessionId }` | 1001 / 1002 |
| `topic/listTopics` | `groupId` | `{ topics }` | 1001 / 1002 |
| `topic/archiveTopic` | `topicId`, `conclusion?` | `{ topic, sessionId, memoryAppended }` | 1001 / 1002 / 1007 / 1008 |

`createTopic` 口径（**1 话题 = 1 会话**）：

- `title` 非空、≤120 字；`participants` 必须是群成员（否则 1001），自动去重。
- 同一事务内写 `topics` 行 + `SessionRecord`：
  `kind='group-topic'`、`botId=null`、`topicId`、`workDir=群 workDir`、`engine='pi'`、
  `projectPath=null`、`archivedAt=null`、`alias=title`。
- 返回的 `sessionId` 即话题会话 ID（`topicId → sessionId` 直取，不反查）。
- **不启动运行时**（派活在 P4）。

`archiveTopic` 口径：

- 已归档再归档 → 1007。
- `conclusion` 非空时经 `MemoryService.appendSession` 写群记忆（按群不按话题，
  `source: archive` + `topic: <topicId>`，走 memoryStore 串行队列；超上限先移最旧非 pinned 到 `earlier.md`，全 pinned 仍超限返回 1008 且**不归档**）。
- 随后话题 `state='archived'`、`archivedAt=now`、`conclusion=结论`；会话 `archivedAt=now`。
- `conclusion` 为空串/空白：不写记忆（`memoryAppended=false`），仍完成归档。

## 4. 事件（契约 §2.4）

| 事件 | payload | 触发 |
|---|---|---|
| `bot.changed` | `{ bot }` | 创建 / 更新成功 |
| `bot.changed` | `{ botId, deleted: true }` | 删除成功 |
| `group.changed` | `{ group }` | 创建 / 更新成功 |
| `group.changed` | `{ groupId, deleted: true }` | 删除成功 |
| `topic.created` | `{ topic }` | 建话题成功 |
| `topic.archived` | `{ topic }` | 归档成功（含 deleteGroup 级联） |
| `session.archived` | `{ sessionId }` | 话题归档、deleteGroup 级联、deleteBot 级联 |

`topic.message` / `topic.memberStatus` 属 P4（派活），本模块不发。

## 5. 与记忆模块的边界

- `bot/getMemory|saveMemory`、`group/getMemory|saveMemory` 由 `api/12_memory.md` 提供（P1a），本模块不重做。
- Bot 私有记忆路径由 `botId` 推导；群记忆按 `groupId` 推导；`bot.deleteBot` 与 `group.deleteGroup` **都不删除记忆文件**。
