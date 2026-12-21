# 12 · 记忆（user / Bot / 群三作用域）

> 模块编号：12　状态：已实现（FORGE-004 P1a 存储层 + RPC；FORGE-005 P1b 常驻注入；FORGE-008 P2c 写工具 `remember/forget/recall` + 自动复盘；**FORGE-011 P3c pi-memory 清理 + 旧记忆只读入口 + 自动复盘开关**）
> 设计依据：`docs/plan/mvp-bot-org-p0-contract.md` §1.3 / §2.1 / §3.6.2–§3.6.4 / §3.6.9 / §8.7
> 存储形态：**Markdown 文件**（不是 store 表），文件为唯一权威

## 0. 作用域与文件

| 作用域 | 文件 | 注入到 | 上限（字） | 谁写 |
|---|---|---|---|---|
| user（普通会话） | `<userData>/agent/memory/MEMORY.md`（原地沿用旧文件） | 仅普通会话 | 32000 | 右栏 + `remember` 工具 |
| bot（Bot 私有） | `<userData>/memory/bots/<botId>/MEMORY.md` | Bot 单聊主会话 | 8000 | 右栏 + `remember` |
| group（群共享） | `<userData>/memory/groups/<groupId>/MEMORY.md`（按群不按话题） | 群话题管理员 + 成员 spawn prompt | 12000 | 右栏 + 归档沉淀 + 管理员 `remember` |

溢流留档：满额时只把**本次未触碰**的最旧非 pinned 条目移到同目录 `earlier.md`（**不拒绝写入**，也不删用户数据）；本次写入/改写的条目受保护，移无可移（其余全 pinned 或只剩本次那条）→ **1008 且不落盘**（`MEMORY.md` 与 `earlier.md` 字节不变）。

作用域由**服务端按 sessionId 锁死**，入参**不接受** `scope`：

- 普通会话（`kind='single'`）→ user
- Bot 单聊（`kind='bot'`）→ bot（`session.botId`）
- 群话题（`kind='group-topic'`）→ group（`session.topicId` → `topic.groupId`）

## 1. 方法清单

| method | 入参 | 返回 data | 错误码 |
|---|---|---|---|
| `memory/read` | `sessionId` | `{ text, mtime, chars, cap, scope }` | 1001 / 1002 |
| `memory/write` | `sessionId`, `text`, `mtime?` | 同上 | 1001 / 1002 / 1008 / 1009 |
| `memory/append` | `sessionId`, `text`, `pinned?`, `until?` | 同上 + `moved`（本次移出条数） | 1001 / 1002 / 1008 |
| `memory/remove` | `sessionId`, `id` 或 `substring` | 同上（`moved=0`） | 1001 / 1002 |
| `memory/recall` | `sessionId`, `query`, `limit?`（≤20） | `{ entries, total, scope }` | 1001 / 1002 |
| `bot/getMemory` | `botId` | `{ text, mtime, chars, cap, scope }` | 1001 / 1002 |
| `bot/saveMemory` | `botId`, `text`, `mtime?` | 同上 | 1001 / 1002 / 1008 / 1009 |
| `group/getMemory` | `groupId` | 同上 | 1001 / 1002 |
| `group/saveMemory` | `groupId`, `text`, `mtime?` | 同上 | 1001 / 1002 / 1008 / 1009 |
| `memory/listLegacy` | — | `{ items: [{ path, name, kind, size, mtime }] }`（旧记忆只读） | - |
| `memory/readLegacy` | `path`（根内相对路径） | `{ path, text, mtime, size }`（只读，512KB 上限） | 1001 / 1008 |
| `memory/getSettings` | — | `{ autoReview }` | - |
| `memory/setSettings` | `autoReview`（布尔） | `{ autoReview }`（即时生效） | 1001 |

`bot/*` / `group/*` 是侧栏别名，直接按 ID 取作用域；ID 必须是 store 里已存在的 Bot / 群（否则 1002），防止拼出任意路径。

## 2. 条目格式

```
- 正文 [id: 7f3a1c02; source: user|bot|archive|legacy|review; by: <botId>; added: 2026-12-21; pinned: user; until: 2027-01-01]
```

- 字段除 `id` 外均可缺省；`until` 过期条目不再注入（只过滤，不清理）。
- 单条正文 ≤300 字（旧条目不受此限）；写入时补 `id` / `added` / `source`。
- **正文口径**：`entry.text` 不含行首 `- `（纯正文），落盘时才补成 `- 正文 [id: …]`；`id = sha1(正文)` 按无前缀正文派生；`read` / `recall` 返回的 `text` 也不带前缀。300 字上限按正文计（298/299/300 可写，301 → 1008）。
- **一行一条**：新条目正文不支持换行，`memory/append` / `createEntry` 命中 `\n` 返回 **1001 + 「单条记忆不支持换行，请拆成多条」**（新格式条目靠单行识别，多行落盘会被解析成碎片）。旧格式多行段只读兼容，不受影响。
- **混合格式边界**：旧注释段以「空行 + 下一行是一条新格式条目（`- 正文 [id: …]`）」结束，其后新条目另起一条，不会并入上一条旧记忆；候选行若其实是本段自己的末行（并入后按正文派生的 id 等于它的 `[id:]`），仍归本段、不拆条（旧段末行首次写入会被补元数据）。
- **旧文件兼容**：`<!-- 2026-09-25 10:37:14 [forge-3a] -->` 作条目分隔，段内 `#tag` 与 `- ` 明细拼成正文；无 `id` 用 `sha1(正文)` 前 8 位派生（稳定），无 `source` 视为 `legacy`。序列化保持原排版，只在条目末行追加 `[id: …]`。

## 3. 语义约定

- **`mtime` 冲突（1009）**：`write` / `saveMemory` 带 `mtime` 时先比对文件当前 mtime；不一致返回 1009，UI 提示「文件已被改过，请重读」。不传 `mtime` 则不校验。
- **超上限（1008）**：`write` / `bot|group saveMemory` 全量覆盖超限直接拒绝（让人先删）；`append`（含 `remember`、复盘 `keep`）与 `replace`（复盘 `change`）不拒绝，先选定本次未触碰的最旧非 pinned 条目移出到 `earlier.md`，**先规划确认再落盘**，移无可移 → 1008 且两个文件都不变。单条 >300 字一律 1008（该条跳过，不影响其它条）。
- **并发写**：同一作用域同一时刻只有一个「读-改-写」事务（per-scope 串行队列），复盘 / `remember` / 右栏保存 / 归档沉淀互不覆盖。
- **`pinned` 保护**：`remove` 不动 pinned 条目；命中但全为 pinned 返回 1002。
- **`recall`**：正文子串匹配（大小写不敏感），跳过过期条目，新的在前，最多 20 条。
- **路径安全**：`botId` / `groupId` 只接受 `[A-Za-z0-9_-]{1,64}` 且解析后必须落在 `<userData>` 内，越界返回 1001。

## 4. 模型工具 `remember` / `forget` / `recall`（P2c，契约 §3.6.4）

在 `memoryBridge` 扩展里注册（`packages/forge-extensions/src/memoryBridge/tools.ts`），与会话内模型同进程，作用域**服务端锁死**。

| 工具 | 入参 | 行为 | 失败返回 |
|---|---|---|---|
| `remember` | `text`（≤300 字，单行）、`until?`（YYYY-MM-DD） | 追加到当前会话作用域；满额移本次未触碰的最旧非 pinned 到 `earlier.md`（**不拒绝**），回执带「已移 N 条」 | 空正文 / 含换行 / >300 字 / 无作用域 / 溢流移无可移 1008（作为失败回执告知模型，不静默丢） |
| `forget` | `id?` 或 `text?`（正文子串） | 删掉匹配的非 pinned 条目 | 两者都没给 / 没匹配到 / 命中的全是 pinned |
| `recall` | `query`（子串）、`limit?`（1..20） | 返回带 `id` 的条目（最多 20 条，新的在前） | 空查询 / 无作用域 |

- **入参没有 `scope`**：模型写不了别的 Bot / 别的群。作用域由宿主按 `sessionId` 推导后闭包进扩展，工具拿不到别的入口。
- **来源标记**：user 层记 `source: user`，bot / group 层记 `source: bot`；bot 层另记 `by: <botId>`。自动复盘（§5）另记 `source: review`，`by` 按作用域：user → `user`、bot → `botId`、group → 管理员 `botId`。
- **模型不能自我钉扎**：`pinned` 是用户动作（侧栏），工具不暴露该入参。
- **写能力显式授予**：`createMemoryBridgeExtension` 没拿到写端口就不注册这三个工具（只配读 = 只有注入）。

## 5. 自动复盘（memory review，P2c，契约 §3.6.9 / §8.7）

会话空闲约 2 秒后，后台用**当前会话模型**读「游标之后」的新转录，决定记忆 keep / change / remove。

**触发与调度**

| 项 | 值 | 说明 |
|---|---|---|
| 空闲延迟 | `REVIEW_DELAY_MS = 2000` | 会话进入终态（done / canceled / error / idle）后起；期间有新动静则撤销（`noteActivity`） |
| 单飞 | 全局一个队列 | 同一时间只跑一个复盘，其它会话排队 |
| 单次读取超时 | `REVIEW_READ_MS = 15000` | 超时 abort 底层调用、按 failed 走退避、单飞释放 |
| 重试 | `30s / 120s / 600s`，最多 3 次 | 失败（超时 / 限流 / 解析失败 / 溢流 1008）按退避重排 |
| 开关 | `settings.memory.autoReview`，**默认开** | 关闭期间不读不推进；重开后一次性补读积压 |

**输入上限**

| 项 | 值 |
|---|---|
| 单次输入总字数 | `REVIEW_TEXT_MAX = 16000` |
| 用户原话单行 | `REVIEW_USER_LINE_MAX = 3000`（超长保留头 2/3 + 尾 1/3，省略号计入上限） |
| 其它行单行 | `REVIEW_OTHER_LINE_MAX = 800`（省略号计入上限） |
| 一次复盘最多几轮 | `REVIEW_PASSES_MAX = 4`（深积压按前向窗口分轮，游标单调前进） |
| 一次答复最多几条变更 | `REVIEW_CHANGES_MAX = 8` |

- **首次复盘只覆盖最近一段**：没有游标时先把锚点固定在「尾部 ≤16000 字」的起点并落盘（老会话不从头读），失败也不回退。转录只保留最近 4000 条，游标回夹上限取**最后一条的 `seq`+1**（不是行数），>4000 条会话二次复盘不会重读已读段。
- **没有用户原话不调模型**：整批都是模型回复 / 工具结果时直接推进游标（省一次调用）。
- **模型调用**：`ModelRuntime.completeSimple`（同源 `resolvePiModel`），无工具、不进对话转录、不触发审批。

**输出与应用**

```json
{"changes": [
  {"op": "keep",   "text": "用户要求前端注释一律用中文"},
  {"op": "change", "id": "7f3a1c02", "text": "用户住在上海"},
  {"op": "remove", "id": "a1b2c3d4"}
]}
```

- `keep` → `append`（`source: review`、`by`、`added`）；`change` → `replace`（**保留原 id**）；`remove` → `remove`（pinned 不动）。
- 解析失败（不是 JSON / 缺 `changes` / 形状不对）**按失败处理**：计入重试，游标不前进，不猜着应用。
- 单条被拒（>300 字 / 含换行 / 目标 id 不存在 / pinned）只影响那一条，其余照常应用。
- **溢流 1008（移无可移）**：该轮记失败、走退避、游标不推进（已应用的条目不回滚）。

**信任边界**

- 只有**用户本人原话**有「规则」权威；模型回复、工具结果、群成员发言只作素材（`who` 标注 `[user]` / `[assistant]` / `[tool]`）。
- 转录与**现有记忆列表**都进**动态长度围栏**：围栏长度 = 内容里最长尖括号 run + 1（至少 3），被引用内容（含历史记忆文本）无法闭合并注入。
- pi-goal 注入的目标提示词是模型生成的，在复盘里**降级为素材**（否则模型能把自己的话升级成用户的规则）。

**游标**

- 落点 `<userData>/memory/cursors.json`，按 `sessionId` 存「下一条要读的转录条目下标」（pi 分支条目 `seq`）。
- **成功才推进**；只增不减；写盘成功后才更新内存缓存（缓存永不领先磁盘）；全部变更走一条串行链。
- 转录截短/重写时才夹到末条 `seq`+1；仅因「只保留 4000 条」的窗口截断不夹（避免重复读、重复写）。`seq` 非连续时同样按末条 `seq`+1 判。

## 6. 已接线（P1b / P2c / P3c）

- 记忆层代码：`packages/forge-core/src/memory/`（`memoryFormat` / `memoryStore` / `memoryService` / **`memoryReview`** / **`reviewCursors`** / **`legacyMemory`**）与 `src/rpc/memoryMethods.ts`（`MemoryApi`）。
- 注入：`memoryBridge` 扩展的 `before_agent_start`（会话级快照，预算 `clamp(2% × 窗口, 4000, scopeCap)`）。
- 写工具：同扩展注册 `remember/forget/recall`（`packages/forge-extensions/src/memoryBridge/tools.ts`）。
- 自动复盘装配：`packages/forge-desktop/src/pi/piMemoryReview.ts`（端口接线）+ `createForgeCore`（`onStatusChange` 驱动 `noteActivity` / `scheduleIdle`）。
- 转录读取：`packages/forge-desktop/src/pi/piReviewTranscript.ts`；一次性模型调用：`packages/forge-desktop/src/pi/piAuxModel.ts`。
- **pi-memory 清理（P3c，契约 §3.6.6）**：推荐清单移除 `pi-memory`（`RECOMMENDED_LIST_VERSION` 3），loader 全局过滤，子代理 agent 模板 `exclude_extensions: pi-memory`（`memberAgentFile.ts`），`PI_MEMORY_DIR` 钉根删除。旧文件 `SCRATCHPAD.md` / `daily/` / `recovery/` 只读留档，经 `memory/listLegacy` / `memory/readLegacy` 查看（`LegacyMemoryDialog.vue`），不导入、不改写、不删除。
- **自动复盘开关（P3c）**：`memory/getSettings` / `memory/setSettings` 读写 `settings.memory.autoReview`（默认开）；关闭即时撤掉已排计时器，重开对挂起会话补排。设置页「自动复盘」开关 + 「旧记忆（只读）」入口。
- 仍未做（第一版不做，列二期）：每日整理（tidy）、批次撤销（`retired.jsonl`）、增量推送、自动召回（BM25 / 向量）、团队层、右栏记忆面板。
