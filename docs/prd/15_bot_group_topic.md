# 15 Bot / 群 / 话题（多 Bot 群聊 MVP · 存储与 API 层）

> 模块编号：15　状态：已确认并实现（FORGE-006 / P2a，2026-12-21）
> 对应契约：`docs/plan/mvp-bot-org-p0-contract.md` §1.1 / §1.2 / §2.1 / §2.4 / §3.5（已冻结）
> 对应接口：`docs/api/14_bot_group_topic.md`　对应测试设计：`docs/test/15_bot_group_topic/coverage-matrix.md`
> 范围声明：本 PRD 只覆盖**存储与 API 层**（服务 + RPC + 事件）。派活（`topic/dispatch`）、成员消息流、UI 在后续工作单元；不在本模块的错误认知不得写进本文件。

## 1. 背景与目标

多 Bot 群聊 MVP 需要先把 P1 落下的 4 张表变成**可用 API**：Bot、群、群话题的增删改查、校验、级联与事件。目标是让上层的群话题编排（派活、成员执行、岛与侧栏）有一组口径稳定、可被 QA 逐条核验的接口。

本层不做运行时：建话题只写会话元数据，**不启动引擎**（引擎侧属 P1b/P4）。

## 2. 角色与用词

| 用词 | 含义 |
|---|---|
| Bot | 一个有名字/角色/引擎/提示词的执行主体；私有记忆按 `botId` 独立存放 |
| 群（group） | 一组 Bot 的容器；群有唯一管理员 Bot、群公告、群工作目录与共享记忆 |
| 话题（topic） | 群内一次协作单元；**1 话题 = 1 会话**（由管理员引擎持有），成员是该会话里的子代理 |
| 成员 | 群里的 Bot（≤12）；管理员自动计入成员 |
| 文件认领表 | `topics.claims`（本模块只负责建话题时写空数组；认领与冲突校验属 P4） |

## 3. 功能点与验收标准

### FP-1 Bot 管理

| AC ID | 功能点 | 验收标准 |
|---|---|---|
| AC-BG-001 | 创建 Bot | 必填 name；生成 `bot-<8hex>` ID；engine 缺省 `pi`；workDir 缺省 = null（单聊回落 free-workspace） |
| AC-BG-002 | Bot 名称唯一 | name 非空、≤60；全局重名返回 1003（群内唯一即可，但 v1 统一按全局唯一实现） |
| AC-BG-003 | 引擎可用性 | engine 必须是能力表中 `available` 的引擎（v1 仅 pi），否则 1001 |
| AC-BG-004 | Bot 默认工作目录 | workDir 非空时必须是**已存在的绝对目录**（1001）；`null` = 清空 |
| AC-BG-005 | 群管理员换引擎保护 | 是群 `adminBotId` 的 Bot 换成非 pi 引擎 → 1001，提示先移交管理员 |

### FP-2 群管理

| AC ID | 功能点 | 验收标准 |
|---|---|---|
| AC-BG-006 | 创建群 | name 非空 ≤60 且全局唯一；notice ≤2000；adminBotId 必须存在且 engine='pi'；workDir 必填且为已存在绝对目录——未传或空串时由宿主回落自由工作区（`<userData>/free-workspace`，惰性创建），显式 null 或非法路径仍 1001 |
| AC-BG-007 | 群成员 | 只接受已存在 Bot、自动去重、管理员自动计入、总数 ≤12（超限 1011）；换管理员自动入群同样计入上限 |
| AC-BG-008 | 更新群 | 字段缺省 = 不改；换名仍受唯一约束；换成员按覆盖式写入并保留既有 joinedAt |
| AC-BG-009 | 读群 | `group/getGroup` 返回群 + 解析后的成员 Bot + 成员关系行 |

### FP-3 话题管理

| AC ID | 功能点 | 验收标准 |
|---|---|---|
| AC-BG-010 | 建话题 = 建会话 | 同一事务写 `topics` 行与 `SessionRecord{kind='group-topic', workDir=群 workDir, engine='pi', projectPath=null}`；返回 `{ topic, sessionId }`；sessionId 唯一 |
| AC-BG-011 | 参与者校验 | participants 必须都是群成员（否则 1001），自动去重 |
| AC-BG-012 | 话题列表 | 按群返回话题；群不存在 1002 |
| AC-BG-013 | 归档话题 | 结论非空时经 memoryStore 写群记忆（`source: archive` + `topic`）；正文换行折叠为空格、连续空白压成一个并 trim 成单行（`topics.conclusion` 保留原文含换行）；300 字按正文计（剥行首 `- `，前缀不占额度），超限 → 1008 且话题保持 open；写记忆失败错误码原样透传、不归档；话题 `state='archived'` + `archivedAt`；会话 `archivedAt=now`；已归档再归档 1007 |
| AC-BG-014 | 空结论归档 | 空/空白结论不写记忆（`memoryAppended=false`），仍完成归档 |

### FP-4 级联与事件

| AC ID | 功能点 | 验收标准 |
|---|---|---|
| AC-BG-015 | 删 Bot 级联 | 群管理员 → 拒绝 1002「请先移交管理员」；成员关系解除；Bot 会话置 archivedAt；私有记忆文件保留 |
| AC-BG-016 | 删群级联 | 话题归档 + 会话归档 + 成员解除 + 群记录删除；群记忆文件保留 |
| AC-BG-017 | 事件 | `bot.changed` / `group.changed` / `topic.created` / `topic.archived` / `session.archived` 按契约 §2.4 发射 |
| AC-BG-018 | 只读与幂等 | 重复删 Bot/群返回 1002；已归档话题不可再归档（1007）；归档过的会话不重复计入级联结果 |

### FP-5 界面（FORGE-010 / P3b）

正式 UI 落地 Bot 设置、建群、群页、话题壳、可收起右侧栏与归档只读。入口在应用工具栏「Bot / 群」；主区按视图切换，不改侧栏与新建浮层（P3a）。

| AC ID | 功能点 | 验收标准 |
|---|---|---|
| AC-BG-019 | Bot 设置面板 | 列表 + 新建/编辑：名称（全局唯一，1003 中文）、角色、颜色、引擎（只列 available）、私有指令、工作目录（可选）、私有记忆查看/编辑；保存 `bot/createBot|updateBot`；删除 `bot/deleteBot`（管理员拒绝显示「请先移交管理员」，确认弹窗说明会话归档、记忆保留）；「新建单聊」真建 `session/createSession {kind:'bot',botId}` 并进入会话 |
| AC-BG-020 | 改引擎提示 | 编辑已有 Bot 改引擎并保存后，提示「引擎已改为 X：对之后新建的会话生效，已有会话不变」；已有会话徽标不变（会话引擎保持创建时的值） |
| AC-BG-021 | 建群对话框 | 群名（唯一）、公告 ≤2000、工作目录可选（缺省/空白回落自由工作区）、管理员（只列 pi）、成员多选 ≤12 实时计数；超限显示 1011 中文提示不弹裸码且不提交；成功进群页 |
| AC-BG-022 | 群页 | 群名/公告、成员（头像+名字+角色，管理员标记）、共享区（群记忆查看/编辑、工作目录、公告）、进行中/已归档话题列表（已归档只读标识）、「开始一个任务」建话题、群设置（改公告/换管理员/加移成员，1011 边界）、删除群（确认弹窗说明后果）；群页随 `topic.*`/`session.*` 事件刷新 |
| AC-BG-023 | 话题头 | 群名 / 话题名 / 状态（进行中｜已归档·只读）；**不显示全局引擎标记**；「侧栏」开关 +「完成并归档」贴最右；已归档按钮为 `aria-disabled` 样式 + 点击 toast；已归档且结论非空时展示单行结论（收起 80 字，可展开） |
| AC-BG-024 | 可收起右侧栏 | 每个会话都有，开关+可收起，开合状态 localStorage 持久；群话题=**群成员**（`group/getGroup` 的 members，不是全量 Bot）+群共享（群记忆条数/公告/工作目录/状态）、Bot 单聊=Bot 信息+指令+私有记忆、普通会话=项目/引擎/**上下文用量**（`conversation/getContextUsage` 真实数据）；**会话列表直达群话题的路径同样传群/话题/成员**（不显示「成员 0」）；1024 窄窗不遮挡输入框，字标不压话题头 |
| AC-BG-025 | 记忆查看/编辑 | 群话题读群记忆、Bot 读私有记忆、普通会话读 user 记忆；保存带 mtime，1009 显示「文件已被改过，请重读」并可重读（重读成功后错误态复位）；1008 中文提示；切换会话重新加载且旧请求不回写（序号防护） |
| AC-BG-026 | 归档只读 UI | 已归档会话/话题显示「该会话已归档，只读」徽标、输入禁用、发送被拦；**群话题归档是终态，不提供「取消归档」**，只读态以 `topic.state==='archived'` 或 `session.archivedAt` 判定，重开仍只读；普通会话与 Bot 单聊提供「取消归档」→ `session/unarchiveSession` 成功后恢复可写（重拉会话列表验证）；写操作 1007 显示中文文案 |

## 4. 数据与边界

- 数据落 `forge-store.json`（bots / groups / groupMembers / topics 四张表，v2 已建）；记忆落 Markdown 文件，本模块只调 `MemoryService`，不直接碰文件。
- `projectPath` 恒为 null（Bot/群会话不进项目树，不参与项目级联，契约 §8.2）；cwd 走 `workDir → projectPath → free-workspace` 三级解析（P1a 已落）。
- 事件不携带提示词、记忆正文、文件内容等敏感信息（只带 id 与显示用字段）。

## 5. 不在本模块

- `session/createSession` 改造、`session/archiveSession|unarchiveSession`、归档只读 guard（P2b）。
- 侧栏三线视角、搜索与新建浮层（P3a）；自动复盘与旧记忆清理（P2c/P3c）。

## 6. 群话题运行时（P4a，FORGE-016）

- **派活**：用户消息进话题时先写 `topics/<topicId>.jsonl`（唯一显示源），再解析 @（仅用户消息、候选只取 `participants`、最长名字优先、边界只认 ASCII 词字符）。命中的成员由运行时 spawn，产品路径不等回执、不阻塞管理员首答。
- **成员**：会话内子代理（`type = bot-<botId>`，`isBackground: true`），单话题同时最多 3 个在跑，其余排队；成员不参与管理员 done 门控。
- **汇总**：本轮 = 本批全部成员终态（含失败/停止）；汇总经 `sendCustomMessage(..., { triggerTurn: true })` 回灌，落 custom 条目并起轮；管理员轮次结束（done/idle/error/canceled）时冲刷。
- **注入**：管理员 systemPrompt = 身份块 → 群公告 → 群记忆 → 工作目录约定，不含管理员私有记忆；成员 prompt = 群公告 + 群记忆 + 任务正文 + 规则（≤8000，先削群记忆）。
- **计时**：成员 started 后 4 分钟无事件判「未回应」+ failed；usage/steered/compacted 重置；queued 不计时。
- **归档/重启**：归档四入口先停成员、清队列、释放认领、删 runtime；重启把 queued/running 标 failed「应用重启，任务中断」，不自动起轮。

## 7. 群话题 UI 接入（P4b，FORGE-017）

群话题页（Bot/群壳内的话题视图）把运行时数据接到界面；普通会话与 Bot 单聊行为不变。

| AC ID | 功能点 | 验收标准 |
|---|---|---|
| AC-BG-027 | 话题流显示源 | 群话题页以话题日志为唯一显示源：首屏/切回 `topic/getMessages`（`afterSeq` 增量、`limit` 分页、`hasMore` 可续读），实时 `topic.message` 按 `seq` 去重追加；并发请求带序号，旧响应不回写（**话题页卸载时在途响应同样失效，不得把旧数据写回共享缓存**）；**历史游标只由历史分页的 `nextSeq` 推进，实时事件不得推进（否则超前 seq 会让 `loadMore` 跳过未读页）**；`role` 三态渲染（成员=Bot 头像+名字，**Bot 已不在群里时显示「已删除成员」**，不是 botId 原文），`injected:true` 行标「系统汇总」；**话题日志非空时不得渲染空会话 hero，输入框固定底部、不压消息行** |
| AC-BG-028 | @ 候选 | 输入框在群话题里输入 `@`/`＠` 弹出成员候选：只列「本话题 participants ∩ 当前群成员」且不含管理员；选中插入 `@名字`；发送只走 `conversation/sendMessage`，UI **不调用** `topic/dispatch`；**会话列表直达群话题（不经 BotOrgShell）同样提供该候选** |
| AC-BG-029 | 成员状态 | 订阅 `topic.memberStatus`（`runId` 主键、`agentId` 可空）更新右栏成员区与话题头成员条：queued（含 agentId:null）→ running → completed/failed/stopped；同 runId 单调覆盖，旧 run 的迟到事件不覆盖新 run；首屏/切回用 `subagent/queryList` 恢复在跑成员 |
| AC-BG-030 | 岛任务行 owner | 任务行 owner = 最新 running 成员（按 startedAt 后插入序）；无 running 立即回退管理员 Bot；目标行 owner 仍为管理员（契约 §4）；普通会话/Bot 单聊回退引擎默认；**App 会话列表直达群话题（不经 BotOrgShell）时同样回退管理员，并接 `subagent/queryList` 首屏恢复在跑成员**；该路径同样提供 @ 候选与右栏成员态 |
| AC-BG-031 | 注入轮 watchdog | 回灌起的 custom 轮同样布防主轮看门狗（无活动且仍 streaming 时真中断并复位状态）；普通 `sendMessage` 的 watchdog 行为不变；**看门狗真中断时在话题流写一条可见提示行**（`injected:true`，说明本轮无响应已自动停止），不只留控制台日志 |
| AC-BG-032 | 归档回看 | 已归档话题仍可回看话题流（只读），输入禁用并显示只读条；不提供「取消归档」 |

UI 约定：`[系统汇总]` 采用渲染标注（按 `injected:true`），不改 P4a 的日志时序与状态机。

## 8. 归档主流程（P5a，FORGE-019）

| AC ID | 功能点 | 验收标准 |
|---|---|---|
| AC-BG-033 | 完成并归档入口 | 话题头「完成并归档」接真入口 → 确认对话框（手填结论，可空）；确认前不写任何状态；取消不改状态；busy 防重复；60s 兜底可返回群页（RPC 后台继续、不假失败、不重试） |
| AC-BG-034 | 归档错误与完成 | 1008 `conclusion-too-long`/`memory-full` 分类文案、话题保持 open；1007 关闭+提示+刷新为只读；1002 行内+回群页；5000（落盘异常）行内+重拉话题校正（不卡在「归档中」）；空结论允许并提示不写群记忆；成功显示是否写群记忆 |
| AC-BG-035 | 归档一致性 | 按 topicId 串行（并发两次 1 成功 1×1007、记忆恰 1 条）、写记忆前 `source: archive; topic` 对账（重试不双写）、`memoryAppended` 幂等口径（群记忆已有该话题 archive 条目即 true）、saveSession 失败 best-effort 修复、1008 两类 reason 透传、落盘异常 → 5000 信封、归档钩子释放的认领不被旧快照覆盖 |
| AC-BG-036 | 归档后导航 | 成功面板「返回群页」/「继续新话题」（回群页打开建话题框，不自动新建、不预填）；1024 窄窗结论行不压话题头 |

## 9. Bot 单聊身份注入（FORGE-021）

| AC ID | 功能点 | 验收标准 |
|---|---|---|
| AC-BG-037 | Bot 单聊身份与私有记忆 | `kind='bot'` 会话的 systemPrompt 每轮现算注入 Bot 身份块（`<!-- forge-bot-identity -->`，≤2000 字）：名字、角色（空则不填）、私有指令、`被问「你是谁」用本名字与角色回答`；私有记忆（`<userData>/memory/bots/<botId>/MEMORY.md`）由 memoryBridge 同轮注入，可按 `remember/recall/forget` 读写回查。普通会话不注入 Bot 身份；群话题仍注入 `buildAdminIdentityBlock`、不混 Bot 单聊身份块；不同 Bot 之间身份、私有指令、私有记忆互不串 |

## 10. 新会话浮层一步拉群（FORGE-022）

| AC ID | 功能点 | 验收标准 |
|---|---|---|
| AC-BG-038 | 新会话内就地建群 | 新会话浮层「群话题」页无群时提供「＋ 新建群」就地分支：选 pi 管理员 + ≥1 成员（管理员自动计入，至少 2 个 Bot）+ 第一句话 → 一次提交 `group/createGroup` → `group/createTopic`（用返回的 groupId）→ **立即进入该群话题**，首条消息在后台发出（不阻塞进入）；群名自动生成（≤60 字、可去重）、公告空、工作目录默认取第一个项目（无项目时省略，由宿主回落自由工作区），均不挡路；提交期间 `group.changed` 刷新群列表**不得卸载就地表单**（浮层成功后在 1s 内关闭）；无管理员 / 无成员 / 无第一句话给中文提示且不建群；建群或建话题失败（含 IPC 抛错）删掉刚建的群、不留半建群；已有群时仍走原选群建话题流程。 |
