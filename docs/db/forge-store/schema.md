# forge 自有存储设计（forge-store）

> 模块编号：forge-store
> 状态：已确认（PRD 01/02/05 已确认，本设计已确认）
> 存储介质：本地 JSON 文件（路径由 forge-desktop 传入，落在本机 userData 目录下；forge-core 纯 Node 不调 Electron API，单文件 `forge-store.json`）

---

## 0. 设计前提与边界

forge 是 Electron 桌面应用，**不引入传统关系数据库**。本 schema 只覆盖 forge 自有存储：

- **存（forge 自有）**：项目元数据、会话元数据缓存、全局默认模型、会话模型偏好。
- **goal（pi-goal）不新增 store 切片**：目标状态真源是 pi-goal 写进会话转录的 `goal-state` custom entry（`goal/status` RPC 读取），偏好存 `<agentDir>/pi-goal.json`（归 pi；forge 经 `goal/getSettings` / `goal/saveSettings` 读-改-写轮次字段，并在启动时 `ensureGoalSummaryTemplate` 仅当显式注入 agentDir、且用户未自定义时写 `completionSummary.template` 指向中文模板 `forge-goal-summary.zh-CN.md`，保留未知键、损坏 JSON 不动）；本 schema 不存目标状态，避免双写漂移。见 `docs/plan/goal-ui-completion-20261103095500.md`。
- **CV-S15 目标跟踪的步骤也不新增 store 切片**：步骤真源是 rpiv-todo 写进会话转录的 `rpiv-todo-state` custom entry（last-write-wins），forge 经新 RPC `conversation/getTodoSnapshot` **只读**最后一条并投影为 TodoSnapshot 供顶部灵动岛的任务行与任务卡展示；不写转录、不自建步骤表、不改 rpiv-todo 源码。转录缺失 / 损坏 / 空数组 → `snapshot: null`（降级空态，不崩）。见 PRD `03_conversation.md` CV-S15。
- **灵动岛（2026-12-21，CV-S15 改顶部提示窗）已评估，无需调整**：本轮只改 UI 承载位与形态，**不新增表、不新增字段、不改任何持久化路径**。岛内三类条目全部是既有数据的投影——请求读事件载荷（`ask_user` / 目标裁决）、目标读 `goal/status`、任务读 `conversation/getTodoSnapshot`；岛自身的「当前展开哪一行 / 当前选中哪个步骤 / 当前题号」是前端内存态，不落盘、不进 `forge-store.json`，刷新后按既有数据重新推导。旧组件（右侧抽屉、TodoPanel、AskUserQuestionPanel、GoalDialog）移除的是挂载点，不涉及存储。
- **不存（归 pi，只读/只写对接）**：
  - pi session JSONL（会话消息与原始数据）——见 `<userData>/agent/sessions`，forge 不复制。
  - models.json（provider 配置）——forge 作为可视化编辑器读写该文件，密钥借 `!command`/`$ENV_VAR`，不明文。
  - OS keychain（API key 实际存放）——forge 经 `!forge-secret` 读写。
- **存储演进**：单 JSON 文件 `forge-store.json`，含 `schemaVersion` 字段支持后续迁移拆分（PRD 01 §3.5 兼容性要求）。
- **v2（FORGE-004 / 2026-12-21）**：`schemaVersion` 1 → 2，新增会话字段 `kind/botId/topicId/workDir/engine/archivedAt` 与 4 张新表 `bot/group/groupMember/topic`（多 Bot 群聊 MVP 的存储底座，契约 `docs/plan/mvp-bot-org-p0-contract.md` §1）。**记忆不进 store**：三作用域记忆是 Markdown 文件（见文末「与其他模块的边界」），文件为唯一权威，不建 `groupMemories` 表。迁移规则：读 v1 文件 → 先备份 `<file>.bak-pre-v2-<ts>` → 回填默认值并补空表 → 原子落盘；任一步失败用备份还原并抛 `MIGRATION_FAILED`（契约 §8.9）。

---

## 表：project（项目元数据）

forge 管理的项目注册信息。用户源码目录不在本项目内复制或修改。

| 字段名 | 类型 | 可空 | 默认值 | 用途 |
|--------|------|------|--------|------|
| path | string | 否 | - | 项目目录规范化绝对路径，主键 |
| alias | string | 否 | 目录名 | 项目别名（默认取目录名，可编辑） |
| createdAt | string(ISO8601) | 否 | - | 创建时间 |
| lastOpenedAt | string(ISO8601) | 是 | null | 最近打开时间（排序用） |
| trustState | enum | 否 | 'untrusted' | 信任状态缓存（untrusted/asking/trusted/rejected） |
| priority | number \| null | 是 | null | 手动排序优先级（拖拽钉扎）：数字越小越靠前；null=未钉扎 |

- 主键：`path`
- 索引：`priority`（项目列表排序主键：钉扎升序优先）；`lastOpenedAt`（未钉扎项目按最近打开倒序排其后）
- 关联：该项目的会话元数据在 `session` 表按 `projectPath` 关联
- seed 数据：无
- 状态：已确认

### 设计说明

- 同一路径不可重复注册；路径经 `fs.realpath` 规范化后作为唯一键（PRD01 §3.3 PM-S01）。
- `trustState` 仅为**展示缓存**，权威值在 pi（PRD01 §3.2）；项目移除时删除本记录，不影响 pi 会话与源文件。
- `priority` 为拖拽钉扎的手动排序优先级：列表排序 `priority` 升序优先，未钉扎（null）项目按 `lastOpenedAt` 倒序排其后；首次拖拽排序时为全量项目写 0..n-1（全部钉扎，此后打开项目不再重排），之后新增项目保持未钉扎。
- 刻意不存文件树、不存 pi 会话内容、不存密钥。

---

## 表：session（会话元数据）

forge 侧会话视图层元数据，**只存元信息，不存消息内容**（消息内容归 pi）。别名、归属、最近活动均由 forge 维护。

| 字段名 | 类型 | 可空 | 默认值 | 用途 |
|--------|------|------|--------|------|
| sessionId | string | 否 | - | pi session ID（对应 pi session 目录名，主键） |
| projectPath | string | 否 | - | 所属项目绝对路径 |
| alias | string | 是 | null | 会话别名（默认取首条用户消息摘要，可编辑） |
| lastActiveAt | string(ISO8601) | 否 | 创建时 | 最近活动时间（会话列表排序）：创建时写一次，之后每轮会话开始（状态转 running）由 `SessionService.setSessionStatus` touch 并落盘，故「最近活动在前」重启后仍成立 |
| createdAt | string(ISO8601) | 否 | - | 创建时间 |
| modelOverride | string | 是 | null | 会话级模型覆盖，存**模型配置别名锚点**（模块 05 PRD05 MP-S02；空则用全局默认）。存的是 pi models.json 的 provider key，不是模型 ID |
| thinkingLevel | string | 是 | null | 会话级思考级别覆盖（模块 05 MP-S05；枚举同 pi：off/minimal/low/medium/high/xhigh/max；空则用全局默认） |
| doneReadAt | string(ISO8601) | 是 | null | 最近一次查看完成结果时间（会话树绿点已读落盘，跨窗口/重启一致；新一轮完成时由服务层清回 null；旧数据无此字段视为未读） |
| kind | enum | 否 | 'single' | 会话种类：single 普通会话 / bot Bot 单聊 / group-topic 群话题（v2；旧数据迁移回填 single） |
| botId | string | 是 | null | Bot 单聊所属 Bot（kind='bot' 必填） |
| topicId | string | 是 | null | 群话题所属话题（kind='group-topic' 必填）；正查用 `topic.sessionId`，本字段为反查冗余 |
| workDir | string | 是 | null | 会话 cwd 覆盖：Bot 单聊取 `bot.workDir`、群话题取 `group.workDir`；空则回退 projectPath，再回退 free-workspace（三级解析） |
| engine | string | 否 | 'pi' | 会话引擎（创建时定死；v1 只有 pi） |
| archivedAt | string(ISO8601) | 是 | null | 归档时间；非空 = 只读（写操作返回 1007） |

- 主键：`sessionId`
- 索引：`projectPath`、`lastActiveAt`
- 关联：`projectPath` 指向 `project.path`；pi session 由其自身存储承载
- seed 数据：无
- 状态：已确认（v2 字段 2026-12-21 随 FORGE-004 追加）

### 设计说明

- 会话信任继承所属项目信任状态（模块 02），不加独立信任字段。
- 删除会话 = 删 pi session（不可逆）+ 删本元数据（PRD02 TD-SM-05）。
- 消息、工具事件全部由 pi 存储，本表不承载。
- 窗口为展示层（会话输出与窗口解耦），不按窗口持久化；窗口崩溃后从会话与 forge-core 输出流重建（PRD02 §3.5）。
- `thinkingLevel` 语义（PRD05 MP-S05）：会话有已存值则用已存值（运行时按模型能力 clamp），无已存值则继承 `settings.thinkingLevel` 全局默认；切换思考级别时**同时写本字段并同步全局默认**，已存在会话各自保持本字段，互不影响。
- `doneReadAt` 语义：替代原 UI 内存态已读集合（doneReadSessions，每个窗口独立、刷新即丢，导致点过的会话重新亮绿点）。绿点规则：status=done 且 doneReadAt 为空 → 显示；点击/查看/画布聚焦经 `session/markSessionRead` 落盘；新一轮完成（状态非 done→done 转入）时清回 null，重新提示。
- **kind 与项目级联**（v2）：`kind != 'single'` 的会话 `projectPath` 恒为 null，天然不进 `removeProject` / `clearProjectSessions` 的级联（两处都走 `listSessions(projectPath)` 过滤）。store 在 `listSessions(projectPath)` 加兜底断言：指定项目下出现非 single 会话即抛 `CASCADE_KIND_VIOLATION`，防止后续改过滤逻辑时误删 Bot 单聊/群话题。
- **workDir 三级解析**（v2，契约 §1.1/§8.2）：`workDir` → `projectPath` → `<userData>/free-workspace`。群话题/Bot 单聊的 `projectPath` 恒为 null，只认 projectPath 会让它们跑在 free-workspace、读不到群目录文件。`workDir` 指向的目录不存在时建会话返回 1001（不静默回退）。

---

## 表：settings（全局偏好）

单例 key-value 集合，存全局默认与桌面级偏好。

| 字段名 | 类型 | 可空 | 默认值 | 用途 |
|--------|------|------|--------|------|
| key | string | 否 | - | 设置键（主键） |
| value | any | 是 | null | 设置值 |

- 主键：`key`
- seed 数据（首次创建时写入）：
  - `key='defaultModel'`，`value=null`（全局默认（主会话）模型配置别名，未配置为 null；含义见下方「模型值类型」）
  - `key='thinkingLevel'`，`value='off'`（全局默认思考级别，新会话继承；**默认关闭**——thinking 内容默认不产生/不展示，用户可显式调高）
  - `key='schemaVersion'`，`value=2`（v2；v1 文件读取时自动迁移并备份）
- 状态：已确认

### 设计说明

- 当前键集合：`defaultModel`（全局默认（主会话）模型配置别名）、`thinkingLevel`（全局默认思考级别，PRD05 MP-S05）、`memory.autoReview`（自动复盘开关，P2c）；后续可扩展 `windowLayout`（多窗口布局持久化，如需重启恢复布局）、`theme` 等。
- **`memory.autoReview`（P2c，契约 §3.6.9）**：布尔，**默认开**。键缺失 = 开（老数据没这个键 = 没人关过它，故 seed 数据里不写该键）。关闭期间自动复盘不读转录、不推进游标；重开后一次性补读积压（仍受 16000 字/次 + 最多 4 轮上限）。**不新增表、不新增字段**——复用既有 settings key-value。复盘游标不在这里，落 `<userData>/memory/cursors.json`（按 sessionId，见 `docs/api/12_memory.md` §5）。
- **模型值类型（PRD05 MP-S02 别名锚点）**：`settings.defaultModel` 与 `session.modelOverride` 存的都是**模型配置别名锚点**（= provider id = pi models.json 的 provider key，可含空格），不是模型 ID。模型 ID 是读取时按别名取该配置首模型派生的值，故改配置里的模型 ID 零传播、所有引用自动跟随；只有改别名（重命名配置）才需传播，由 `ModelService.saveProvider` 写库成功后同步改写全局默认与引用旧别名的会话覆盖（静默，不弹提示）。
- **旧数据自愈**：升级前存的是裸模型 ID 的值，首次读取解析到所属配置后即回写为别名（读一次即迁完，无独立迁移脚本）；解析不到（配置已删/已改名）时读取侧降级到全局默认，发送前探测自愈清掉该会话的悬空覆盖。
- 全局默认模型语义：会话无 `modelOverride` 时才用全局默认，不影响已配置覆盖的会话。
- 全局默认思考级别语义：会话无 `thinkingLevel` 覆盖时继承；输入框切换思考级别时同步更新本键，已存在会话各自保持 `session.thinkingLevel` 不受影响。**默认值为 `off`**（forge 启动即默认关闭思考内容产生/展示），旧数据缺失该键时按 `'off'` 兜底处理。

---

## 表：bot（Bot 定义，v2）

多 Bot 群聊 MVP 的 Bot 实体（契约 §1.2）。Bot 单聊会话经 `session.botId` 关联。

| 字段名 | 类型 | 可空 | 默认值 | 用途 |
|--------|------|------|--------|------|
| botId | string | 否 | - | Bot 唯一键，主键 |
| name | string | 否 | - | 显示名（群内唯一即可，全局不强制） |
| role | string | 否 | - | 角色标签（如「资深开发」） |
| color | string | 否 | - | 头像/标签配色键 |
| engine | string | 否 | 'pi' | 引擎；群管理员必须为 `pi` |
| model | string | 是 | null | Bot 默认模型别名；空则用全局默认 |
| thinking | string | 是 | null | Bot 默认思考级别；空则用全局默认 |
| instructions | string | 否 | '' | 角色提示词（宿主注入 systemPrompt，上限 ≤4000 字） |
| workDir | string | 是 | null | Bot 默认工作目录：留空 = Bot 单聊跑 `<userData>/free-workspace`（不读项目 AGENTS.md）；填了 = 在该项目目录工作并读其 AGENTS.md。群话题以群 `workDir` 优先 |
| createdAt | string(ISO8601) | 否 | - | 创建时间 |
| updatedAt | string(ISO8601) | 否 | - | 最近更新时间 |

- 主键：`botId`
- 关联：`groupMember.botId`、`group.adminBotId`、`session.botId`
- 状态：已确认（2026-12-21，FORGE-004）

### 设计说明

- **不存 `memoryPath`**：Bot 私有记忆路径由 `botId` 推导（`<userData>/memory/bots/<botId>/MEMORY.md`），避免两处不一致。
- 删 Bot 的级联（契约 §2.1）：是群管理员 → 拒绝（1002 + 请先移交管理员）；是成员 → 解除关系；该 Bot 会话置 `archivedAt` 只读；私有记忆文件保留不删；群历史消息保留并显示「已删除成员」。

---

## 表：group（群，v2）

| 字段名 | 类型 | 可空 | 默认值 | 用途 |
|--------|------|------|--------|------|
| groupId | string | 否 | - | 群唯一键，主键 |
| name | string | 否 | - | 群名（≤60） |
| notice | string | 否 | '' | 群公告纯文本（≤2000，不算记忆） |
| adminBotId | string | 否 | - | 管理员 Bot（群话题会话由它的引擎持有，必须 `engine='pi'`） |
| workDir | string | 否 | - | 群工作目录：群话题与成员 spawn 的 cwd。落库值恒非空：建群未传或空白时回落 `<userData>/free-workspace`（FORGE-024 起，服务层默认目录）；显式 `null` 或非法路径仍 1001 |
| createdAt | string(ISO8601) | 否 | - | 创建时间 |

- 主键：`groupId`
- 关联：`groupMember.groupId`、`topic.groupId`
- 状态：已确认（2026-12-21，FORGE-004）

### 设计说明

- **群记忆不建表**：唯一权威是文件 `<userData>/memory/groups/<groupId>/MEMORY.md`（按群不按话题），一律经 `memoryStore` 写；话题归档结论存 `topic.conclusion`（话题元数据，不是记忆）。
- 群公告走 `group/updateGroup` 写 `notice`，不混进记忆条目。
- **删群级联**（FORGE-006 / P2a）：群内话题置 `state='archived'` + `archivedAt`、其会话置 `archivedAt`、解除全部 `groupMembers`、删除群记录；**群记忆文件保留**（群记忆按 groupId 独立存放，不随群记录删除）。

---

## 表：groupMember（群成员关系，v2）

| 字段名 | 类型 | 可空 | 默认值 | 用途 |
|--------|------|------|--------|------|
| groupId | string | 否 | - | 群 ID（联合主键之一） |
| botId | string | 否 | - | Bot ID（联合主键之一） |
| joinedAt | string(ISO8601) | 否 | - | 加入时间 |

- 主键：`groupId + botId`
- 约束：单群成员 ≤12（服务层校验，返回 1005）
- 状态：已确认（2026-12-21，FORGE-004）

---

## 表：topic（群话题，v2）

一个话题 = 一个会话（由群管理员引擎持有），成员是会话内子代理（契约 D1）。

| 字段名 | 类型 | 可空 | 默认值 | 用途 |
|--------|------|------|--------|------|
| topicId | string | 否 | - | 话题唯一键，主键 |
| groupId | string | 否 | - | 所属群 |
| sessionId | string | 否 | - | 话题会话 ID（**唯一**，建话题时写入；`archiveTopic` 直接取，不反查全表） |
| title | string | 否 | - | 话题标题 |
| objective | string | 否 | '' | 话题目标 |
| participants | string[] | 否 | [] | 参与成员 botId 列表 |
| claims | object[] | 否 | [] | 文件认领表：`{ path, botId, claimedAt }[]`；同一文件同一时刻只给一个成员 |
| state | enum | 否 | 'open' | open / archived |
| createdAt | string(ISO8601) | 否 | - | 创建时间 |
| archivedAt | string(ISO8601) | 是 | null | 归档时间 |
| conclusion | string | 是 | null | 归档结论（管理员起草 + 用户确认后写入） |

- 主键：`topicId`；唯一键：`sessionId`
- 索引：`state`、`groupId`
- 关联：`session.topicId` 为反查冗余；`sessionId` 指向 `session.sessionId`
- 状态：已确认（2026-12-21，FORGE-004）

### 设计说明

- **认领表语义**（契约 §2.1）：派活时不传 `claims` = 不认领也不检查；传了则先冲突检查（任一 path 已被其它 botId 认领 → 1010 + `conflicts`，本次不派活、不改表），无冲突才合并（同 bot 重复忽略、同 bot 更新 `claimedAt`）再 spawn。成员子代理进入任一终态（completed/failed/stopped）即释放其认领；归档后 `claims` 只读。路径比对先 `path.normalize` 再比（Windows 不区分大小写）。
- 归档：`state='archived'` + `session.archivedAt` 同时写；写操作返回 1007（UI 显示「该会话已归档，只读」）。
- **建话题同时建会话**（FORGE-006 / P2a）：`topic/createTopic` 在同一事务写 `topics` 行与
  `SessionRecord{kind='group-topic', topicId, workDir=群 work_dir, engine='pi', projectPath=null}`，
  `sessionId` 唯一；话题会话不启动运行时（派活属 P4）。
- 下一个话题 = 新会话，不背旧史。

---

- forge 不得将 pi 拥有的数据（session 消息、models.json、密钥明文）写入本文件。
- `session.projectPath` 指向的项目被移除时，会话元数据**保留**（用户重新添加同路径项目可恢复会话可见性，PRD01 §3.3 PM-S03）。
- 写入策略：单文件原子写（临时文件 + rename），避免崩溃损坏；`schemaVersion` 用于向后迁移。
- **v1→v2 迁移**：读到 `schemaVersion=1` 先备份 `<file>.bak-pre-v2-<ts>`（内容为迁移前原文），再回填默认字段/补空表并原子落盘；迁移或落盘失败时用备份覆盖还原并抛 `MIGRATION_FAILED`（备份保留供手工恢复）。迁移保留未知键（整对象展开，不重建白名单）。
- **记忆文件不在本 store**：三作用域 `MEMORY.md` 与 `earlier.md` 是 Markdown 文件，文件为唯一权威；本文件不存记忆条目、不建群记忆表。
- **并发选型**：forge-core 是唯一写入者（所有 IPC 经 forge-core 串行化写入，无并发写者），故单文件 JSON + 原子写足够安全；若将来引入多写者或高频写，再升级 SQLite（better-sqlite3）。会议室评审曾建议 SQLite 防多窗口并发腐烂，但决策 4（传输无关接口 + forge-core 单一写入中心）已从架构上消除并发写者。

---

## 与其他模块的边界

| 数据 | 归属 | 介质 | forge 行为 |
|---|---|---|---|
| 项目列表/元数据 | forge | forge-store.json | 读写 |
| 会话元数据（别名/项目归属） | forge | forge-store.json | 读写 |
| 全局默认模型 | forge | forge-store.json | 读写 |
| 会话模型覆盖 | forge | forge-store.json | 读写 |
| 全局默认思考级别 | forge | forge-store.json | 读写（PRD05 MP-S05） |
| 会话思考级别覆盖 | forge | forge-store.json | 读写（PRD05 MP-S05） |
| pi 会话消息 | pi | JSONL（`<userData>/agent/sessions`） | 只读/委托创建 |
| provider 配置 | pi | models.json | 写入（可视化编辑器），含模型 contextWindow |
| API key | pi | OS keychain | 经 `!forge-secret` 读写，不明文入库 |
| 项目信任状态 | pi | pi 内部 | 只读缓存（trustState 仅展示） |
| 目标状态（ActiveGoal） | pi-goal | 会话转录 `goal-state` entry | 只读展示（经 `goal/status`，不入 forge-store） |
| 目标偏好（automaticTurns/noProgressTurns） | pi-goal | `<agentDir>/pi-goal.json` | 经 `goal/getSettings`/`goal/saveSettings` 读-改-写，保留未知键 |
| 完成报告模板偏好（completionSummary.template） | pi-goal | `<agentDir>/pi-goal.json` | forge 启动时仅显式注入 agentDir、且用户未自定义时写中文模板路径，保留未知键、损坏 JSON 不动；不新增 store 切片 |
| 目标跟踪步骤（TodoSnapshot） | rpiv-todo | 会话转录 `rpiv-todo-state` entry | 只读（经 `conversation/getTodoSnapshot`，last-write-wins，不入 forge-store） |
| 用户记忆（普通会话） | forge | `<userData>/agent/memory/MEMORY.md` | 读写（右栏 / `remember` / 自动复盘；原地沿用旧文件） |
| Bot 私有记忆 | forge | `<userData>/memory/bots/<botId>/MEMORY.md` | 读写（路径由 botId 推导，store 不存 memoryPath） |
| 群共享记忆 | forge | `<userData>/memory/groups/<groupId>/MEMORY.md` | 读写（按群不按话题，归档沉淀也写这里） |
| 记忆溢流留档 | forge | 上述三目录下 `earlier.md` | 满额时把最旧非 pinned 条目移出；不删用户数据 |