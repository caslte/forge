# 14 · Bot / 群 / 话题

> 模块编号：14　状态：已实现（FORGE-006 / P2a，2026-12-21）
> 设计依据：已冻结契约 `docs/plan/mvp-bot-org-p0-contract.md` §1.1 / §1.2 / §2.1 / §2.4 / §3.5；存储 `docs/db/forge-store/schema.md`
> 不在本模块：`topic/dispatch` 与成员派活（P4）、`session/archiveSession|unarchiveSession` 与 `session/createSession` 改造（P2b）、UI（P3）、自动复盘（P2c）

## 0. 共同约定

- 信封：成功 `{ code: 0, message: "success", data }`；失败 `{ code, message, data: null }`（`docs/api/index.md`）。
- 错误码：1001 参数 / 1002 不存在 / 1003 重名 / 1007 已归档 / 1008 记忆超字数 / 1011 成员超限（1005 = 信任未通过，不得复用）。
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
| `group/createGroup` | `name`, `adminBotId`, `workDir?`, `notice?`, `members?` | `{ group, members }` | 1001 / 1002 / 1003 / 1011 |
| `group/updateGroup` | `groupId` + 上述任意字段（缺省 = 不改） | `{ group, members }` | 1001 / 1002 / 1003 / 1011 |
| `group/deleteGroup` | `groupId` | `{ groupId, archivedTopics, archivedSessions }` | 1001 / 1002 |
| `group/listGroups` | — | `{ groups }` | — |
| `group/getGroup` | `groupId` | `{ group, members, memberRecords }` | 1001 / 1002 |

校验：

- `name` 非空、≤60、全局唯一（1003）；`notice` ≤2000（1001）。
- `adminBotId` 必须存在（1002）且 `engine='pi'`（1001）——群话题会话由它的引擎持有。
- `workDir` 可选：缺省或空白字符串回落服务层默认目录 `<userData>/free-workspace`（惰性创建，FORGE-024 起）；传入时必须为绝对且已存在的目录（1001），显式 `null` 视为非法（1001）。
- `members` 只接受已存在 Bot（不存在 1001）、自动去重、**管理员自动计入**；总数 ≤12（1011）。**换管理员时新管理员若不在群内会自动入群，同样计入 ≤12，超限返回 1011 且成员不变**。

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
| `topic/archiveTopic` | `topicId`, `conclusion?` | `{ topic, sessionId, memoryAppended }` | 1001 / 1002 / 1007 / 1008（记忆错误码原样透传）/ 5000（落盘异常） |
| `topic/dispatch` | `sessionId`, `botIds[]`, `text`, `claims?` | `{ agentIds, claims }` | 1001 / 1002 / 1007 / 1010 |
| `topic/getMessages` | `topicId`, `afterSeq?`, `limit?` | `{ entries, nextSeq, hasMore }` | 1001 / 1002 |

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
  `source: archive` + `topic: <topicId>`，走 memoryStore 串行队列）。
- **结论正文规范化**：写记忆前把换行（`\r\n|\r|\n`）折叠为空格、连续空白压成一个并 trim，
  写成**一条单行**记忆；`topics.conclusion` 仍保存用户原文（含换行）。300 字上限按**正文**计——
  先剥掉行首 `- ` 再判长（与 `api/12_memory.md` 正文口径一致，前缀不占额度）；折叠后正文
  >300 字 → **1008**（message 提示缩短结论），话题保持 open、会话不归档、不写盘。
- 记忆写入失败（含 1008「全 pinned 且移无可移」）时错误码**原样透传**，话题保持 open、
  会话不归档、状态不落盘；memoryStore 溢流规则见 `api/12_memory.md` 与契约 §3.6.4
  （本次写入条目不参与溢流移出）。**1008 两类**（P5a）：结论折叠后正文 >300 字 → 失败信封
  `data.reason='conclusion-too-long'`；群记忆已满且无可移出条目 → `data.reason='memory-full'`。
- **并发与半归档（P5a）**：`TopicService.archive` 按 `topicId` 串行（锁内重查 state，已归档 → 1007
  不写），并发两次归档只 1 成功 1×1007、群记忆恰 1 条；写记忆前按 `source: archive` + `topic: <id>`
  对账，命中则跳过 append 直接补归档（修复「记忆已写、saveTopic 失败」的半状态，重试不双写）；
  `saveTopic` 成功但 `saveSession` 失败时，后续归档在 1007 分支 best-effort 补 `session.archivedAt`。
  `memoryAppended` = 归档后群记忆含该话题的 archive 条目（**幂等口径**：对账命中算 true，
  空结论但群记忆里已有该话题的 archive 条目也算 true；空结论且无条目才是 false）。
- **落盘异常 → 5000（P5a）**：`saveTopic`/`saveSession` 抛错时 RPC 层捕获并返回 **5000** 信封
  （不把异常穿到 IPC，否则 UI 会卡在「归档中」）；此时话题是否已归档以**重拉结果**为准
  （UI 收到 5000 后行内提示 + 重拉话题校正）。
- 随后话题 `state='archived'`、`archivedAt=now`、`conclusion=结论原文`；会话 `archivedAt=now`。
- `conclusion` 为空串/纯空白：不写记忆（`memoryAppended=false`），仍完成归档。
- **归档前先停成员**（P4a）：话题内有 queued/running 成员时，先停全部已 spawn 成员、清 Forge 队列、释放认领、批次标 summarized、删 runtime 文件，再归档；归档后到达的成员回执/终态/汇总注入一律丢弃。

`topic/dispatch` 口径（P4a，契约 §2.1 / §2.4）：

- `sessionId` 必须是 `kind='group-topic'` 的会话（否则 1002）；话题已归档或会话 `archivedAt` 非空 → 1007。
- 入参 `botIds` 去重；`claims` 形如 `[{ botId, paths: string[] }]`，路径经 normalize + 小写归一。
- 认领冲突（任一路径已被其它 Bot 认领）→ 1010，`data.conflicts = [{ path, botId, requestedBy }]`；**不派活、不改认领表**。
- 成功时返回**已真正 spawn** 的 `agentIds`（排队未 spawn 的不在其中）与合并后的 `claims`；spawn 回执是异步 RPC，本方法 await 回执，最长约 30 秒。
- **产品路径不调本方法**：`sendMessage` 内部 preprocess 以 fire-and-forget 派活，不阻塞管理员首答；UI 也不得调用 `topic/dispatch`。

`topic/getMessages` 口径（P4a）：

- 读 `topics/<topicId>.jsonl`（唯一显示源），按 seq 升序；`afterSeq` 是分页游标，`nextSeq` 为本页最后一条的 seq。
- 已归档话题**只读可回看**，不返 1007。
- 条目：`{ seq, ts, role: 'user'|'admin'|'member', text, botId?, agentId?, injected?, sourceSessionId? }`（runId/batchId 只进注入的 details，不写日志条目）。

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
| `topic.message` | `{ topicId, sessionId, seq, role, botId?, agentId?, text, sourceSessionId?, injected? }` | 话题日志追加成功后立即发（user / admin / member / 汇总标记四条写入路径） |
| `topic.memberStatus` | `{ topicId, botId, agentId, runId?, status }` | 成员入队 / 运行 / 终态（入队即发，`agentId` 此时为 null；`runId` 为运行实例主键） |

P4a 起 `topic.message` / `topic.memberStatus` 已登记进 `FORGE_EVENTS`（`bridge.ts` 的 `ForgeEvent` 联合同步）。

## 5. 与记忆模块的边界

- `bot/getMemory|saveMemory`、`group/getMemory|saveMemory` 由 `api/12_memory.md` 提供（P1a），本模块不重做。
- Bot 私有记忆路径由 `botId` 推导；群记忆按 `groupId` 推导；`bot.deleteBot` 与 `group.deleteGroup` **都不删除记忆文件**。

## 6. UI 消费（FORGE-010 / P3b）

渲染层经 `packages/forge-ui/src/botOrgApi.ts` 调用（`invokeRaw` 保留信封），按错误码显示中文文案，不弹裸码：

| 码 | UI 文案 |
|---|---|
| 1001 | 服务端细节优先（如「workDir 必须是已存在的绝对目录」），否则「输入有误」 |
| 1002 | 服务端细节优先（如「请先移交管理员」），否则「对象不存在或需要管理员权限」 |
| 1003 | 这个名字已经存在，请换一个 |
| 1007 | 该会话已归档，只读 |
| 1008 | 内容超出上限，请精简后再保存 |
| 1009 | 文件已被改过，请重读后再保存 |
| 1011 | 成员人数已达上限（最多 12 位），请另开一个群 |

UI 契约要点：

- 右侧栏与主区列表靠事件刷新：`bot.changed` / `group.changed` / `topic.created` / `topic.archived` / `session.archived` / `session.unarchived`（`ForgeEvent` 联合类型已登记，`FORGE_EVENTS` 去重后每事件转发一次）。群页与话题页也订阅这些事件，事件到达即重拉群详情与话题列表（不靠本地改状态）。
- **群话题右栏成员取 `group/getGroup` 的 `members`（群成员），不是 `bot/listBots` 全量**；群记忆条数按 `group/getMemory` 正文非空行数计。
- **普通会话右栏的上下文摘要取 `conversation/getContextUsage` 真实数据**（tokens / 上下文窗口 / 占比），不再写静态说明句。
- **Bot 单聊入口**：Bot 设置「新建单聊」→ `session/createSession {kind:'bot', botId}`，成功后进入该会话；右栏形态由**会话真实 kind**（`single`/`bot`/`group-topic`）决定，不写死。
- 记忆编辑带 `mtime`：保存返回 1009 时提示重读，重读后以新 `mtime` 再存；重读成功后错误态复位。
- 归档只读：`archivedAt` 非空 → 输入禁用 + 徽标「该会话已归档，只读」；服务端 1007 是最终门禁。
- **群话题归档是终态（契约 §8.5）**：不提供「取消归档」，只读态以 `topic.state==='archived'` 或 `session.archivedAt` 判定，重开仍只读；`session/unarchiveSession` 对 `kind='group-topic'` 由后端返回 1007（前端不调用）。普通会话与 Bot 单聊保留「取消归档」→ `session/unarchiveSession`，成功后重拉会话列表恢复可写。
- `topic/archiveTopic` 已由 UI「完成并归档」调用（P5a）：手填结论（可空）→ 确认 → 归档 → 话题只读。确认前不写任何状态；1008 保持 open。归档后话题头展示单行结论（可展开）；确认对话框含 60s 兜底（归档仍在进行时允许返回群页，RPC 后台继续，靠事件/重拉收敛）。「继续新话题」回群页打开现有建话题框，不自动新建。
- **空数据防护**：列表型方法（`bot/listBots`、`group/listGroups`、`topic/listTopics`、`agent/queryAgentList`）在后端返回 `data:null` 时按空列表处理，UI 不因单次取数失败而崩页。

## 7. P4b UI 消费（FORGE-017）

群话题页只读消费 P4a 的日志与事件，不新增 RPC/事件。

| 用途 | 调用/事件 | UI 口径 |
|---|---|---|
| 话题流历史 | `topic/getMessages { topicId, afterSeq?, limit? }` → `{ entries, nextSeq, hasMore }` | 首屏 `afterSeq=0`；切回按已读历史游标增量；`limit` 默认 100（上限 500），`hasMore` 时给「加载更多」；并发请求带序号，旧响应丢弃；**话题页卸载时在途响应同样失效，不得把旧数据写回共享缓存**；**历史游标只取响应里的 `nextSeq`（本页最后一条的 seq），实时事件不推进它** |
| 话题流实时 | `topic.message` | 按 `seq` 去重合并（历史页与实时事件会重叠），不整表重渲染 |
| 成员状态 | `topic.memberStatus` | `runId` 为主键；同 runId 单调覆盖（queued→running→终态）；每个 Bot 展示最新 run，旧 run 迟到事件不抢位；`agentId:null` 的 queued 照常显示 |
| 首屏恢复 | `subagent/queryList { sessionId }` | 只收 `agentType='bot-<botId>'` 的记录合并为恢复行；真实 `topic.memberStatus` 到达后按 `agentId` 收编，不重复建行 |
| 岛任务行 owner | `topic.memberStatus` + `subagent.updated` | 只算 running 成员，取最新；无 running 立即回退管理员 |
| 岛目标行 owner | 群记录 `adminBotId` | 恒为群管理员；App 会话列表直达群话题时同样由群记录取管理员，不回退引擎默认 |

边界：

- 产品路径的 @ 派活由主进程 `conversation/sendMessage` 内部完成；UI **不调用** `topic/dispatch`（E2E 断言无该调用）。
- `injected:true` 行只做「系统汇总」标注，不改变日志时序。
- 话题流只读，不提供本地伪造成员状态或日志行的入口。
- 群话题页的空态以话题日志为准：日志非空时不渲染空会话 hero，输入区固定底部（与 pi 会话消息数无关）。
- 看门狗真中断回灌轮时，主进程往话题日志写一条 `injected:true` 的提示行（说明本轮无响应已自动停止），UI 随话题流展示；普通会话无话题日志，不写该行。
