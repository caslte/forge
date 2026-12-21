# 12 · 记忆（user / Bot / 群三作用域）

> 模块编号：12　状态：已实现（FORGE-004 P1a：存储层 + RPC 骨架；`remember/forget/recall` 模型工具在 P2、自动复盘在 P2b）
> 设计依据：`docs/plan/mvp-bot-org-p0-contract.md` §1.3 / §2.1 / §3.6.2–§3.6.4
> 存储形态：**Markdown 文件**（不是 store 表），文件为唯一权威

## 0. 作用域与文件

| 作用域 | 文件 | 注入到 | 上限（字） | 谁写 |
|---|---|---|---|---|
| user（普通会话） | `<userData>/agent/memory/MEMORY.md`（原地沿用旧文件） | 仅普通会话 | 32000 | 右栏 + `remember` 工具 |
| bot（Bot 私有） | `<userData>/memory/bots/<botId>/MEMORY.md` | Bot 单聊主会话 | 8000 | 右栏 + `remember` |
| group（群共享） | `<userData>/memory/groups/<groupId>/MEMORY.md`（按群不按话题） | 群话题管理员 + 成员 spawn prompt | 12000 | 右栏 + 归档沉淀 + 管理员 `remember` |

溢流留档：满额时把最旧的非 pinned 条目移到同目录 `earlier.md`（**不拒绝写入**，也不删用户数据）。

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
- **超上限（1008）**：`write` 超作用域上限直接拒绝（让人先删）；`append` 不拒绝，先移最旧非 pinned 到 `earlier.md`，全部 pinned 仍超限才 1008。单条 >300 字一律 1008。
- **并发写**：同一作用域同一时刻只有一个「读-改-写」事务（per-scope 串行队列），复盘 / `remember` / 右栏保存 / 归档沉淀互不覆盖。
- **`pinned` 保护**：`remove` 不动 pinned 条目；命中但全为 pinned 返回 1002。
- **`recall`**：正文子串匹配（大小写不敏感），跳过过期条目，新的在前，最多 20 条。
- **路径安全**：`botId` / `groupId` 只接受 `[A-Za-z0-9_-]{1,64}` 且解析后必须落在 `<userData>` 内，越界返回 1001。

## 4. 尚未接线的部分（P1b / P2）

- 本模块代码在 `packages/forge-core/src/memory/`（`memoryFormat` / `memoryStore` / `memoryService`）与 `src/rpc/memoryMethods.ts`（`MemoryApi`）。
- `forge-core/src/index.ts` 的对外导出由该文件维护者统一追加（P1a 未改）；`createForgeCore` 的方法表注册同样在 P1b 一并接入。
