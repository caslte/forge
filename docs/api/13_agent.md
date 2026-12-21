# 引擎管理 API（模块 13）

> 状态：P1b（FORGE-005）已实现。
> 依据：P0 契约 `docs/plan/mvp-bot-org-p0-contract.md` §8.1（引擎边界）、§0 D5（引擎创建时定死）。
> 层级：`forge-core/src/agent/`（端口 + 路由 + 能力表）、`forge-core/src/rpc/agentMethods.ts`（RPC）、
> `forge-desktop/src/agent/piAgentRuntime.ts`（pi 薄封装）。

---

## 1 定位

三线 MVP 里「会话创建时选引擎、之后不可换」（契约 D5）。本模块提供：

- **引擎清单**：UI 引擎下拉与建会话校验的唯一数据源（v1 只有 pi）；
- **能力表**：目标 / 步骤 / 提问 / 审批 / 子代理五项能力，UI 据此隐藏入口；
- **会话路由**：按 `SessionRecord.engine` 把会话方法分发到对应引擎适配器。

v1 **只接入 pi**。第三方 CLI 适配器（12–18 人日）单独立卡，不在本轮；其能力降级口径
（无 goal/todo/ask_user、审批走终端确认）在契约 §0 D4，实现时只需在
`AGENT_ENGINES` 增加一条并把 `available` 置 true，UI 与 RPC 无需改动。

---

## 2 `agent/queryAgentList`

查询已接入引擎清单。

### 请求

无参数（`params` 可为 `{}` / `undefined`）。

### 响应

```json
{
  "code": 0,
  "message": "success",
  "data": [
    {
      "engine": "pi",
      "label": "pi",
      "available": true,
      "goal": true,
      "todo": true,
      "askUser": true,
      "approval": true,
      "subagents": true
    }
  ]
}
```

| 字段 | 类型 | 说明 |
|---|---|---|
| `engine` | `'pi'` | 引擎 ID（写入 `SessionRecord.engine`） |
| `label` | string | 引擎显示名（下拉展示） |
| `available` | boolean | 是否已接入；**只返回 true 的项** |
| `goal` | boolean | 目标（目标徽标 / 目标卡） |
| `todo` | boolean | 步骤（步骤轨道） |
| `askUser` | boolean | 模型可向用户提问（岛请求行） |
| `approval` | boolean | 工具审批能内联到岛；false = 终端确认 |
| `subagents` | boolean | 能派子代理（群话题成员执行的前提） |

### 错误码

| code | 场景 |
|---|---|
| 0 | 成功（含空清单，理论上不会出现：pi 恒为 available） |

无参数校验失败分支：本方法不读磁盘、不碰 store，任意时刻可调用（含迁移前后、建会话前）。

---

## 3 会话路由（内部契约，非 RPC）

`ConversationService` 持有的是**路由后的 adapter**（`createRoutedAgentAdapter`），
不是 pi 适配器本体。路由规则：

| 会话 `engine` | 行为 |
|---|---|
| `'pi'` / 缺省 / 空串 | 走 pi 适配器（旧数据没有该字段，缺省即 pi） |
| 已注册的其它引擎 | 走该引擎适配器（v1 无） |
| **未注册的引擎** | 该会话第一条消息即失败（`引擎未接入: <engine>`），**不静默回落 pi** |

能力缺失时由服务层既有降级承接（adapter 未实现某方法 = 该能力不支持），路由层
对目标引擎未实现的可选方法返回与「未实现」同形的降级值，不抛错、不伪装成支持。

---

## 4 相关契约（非本模块 RPC）

- **记忆注入**（`memoryBridge`，`docs/plan/mvp-bot-org-p0-contract.md` §3.6.3）：
  `before_agent_start` 每轮按会话作用域注入 `MEMORY.md`；预算
  `clamp(2% × 上下文窗口, 4000, scopeCap)`；超预算保留最新 + pinned 并提示「另有 N 条」。
- **会话 cwd 三级解析**：`workDir → projectPath → free-workspace`（契约 §1.1 / §8.2，
  实现在 `piSessionPaths.resolveSessionCwd`，属 P1a 范围）。

---

## 5 记忆注入的生产接线（P1b，契约 §3.6.3 / §3.6.4）

注入不是「装上扩展就完事」：扩展需要两样宿主信息，缺一不装（半套配置等于不知道读哪里）。

| 宿主传入 | 来源 | 说明 |
|---|---|---|
| `memoryScopeFor(sessionId)` | `MemoryService.resolveScope`（P1a） | `single→user`、`bot→bot(botId)`、`group-topic→group(topicId→groupId)`；会话不存在/缺字段/话题丢失 → `null`（本轮不注入，不抛） |
| `memoryRead` | `MemoryStore.read`（P1a） | 作用域 → `{ entries, mtimeMs, chars, cap }`；**解析唯一来源**是 P1a `memoryFormat`，扩展层不再自带 Markdown 解析 |

- 装配入口：`createForgeCore` 内 `createMemoryBridgeOptions({ memoryService, memoryStore })`
  → `createPiAgentSessionFactory({ …, memoryScopeFor, memoryRead })`；
  记忆根目录 = `deps.userDataDir ?? dirname(piAgentDir)`（= `<userData>`），
  路径解析全部由 P1a `MemoryStore.resolve` 决定，本层不拼路径。
- pi 侧会话 ID 是 `forge-<forgeSessionId>`，工厂会剥前缀后再调 `memoryScopeFor`
  （宿主只认 forge 会话 ID）。
- 注入文本：新格式条目补回行首 `- `（P1a 正文口径不含前缀）；旧格式段原样输出。
- 记忆 RPC（`memory/*`、`bot|group getMemory/saveMemory`）由 P1a `MemoryApi` 提供，
  同样注册进 `createForgeCore` 的方法表；本模块只消费 `read`，不写记忆。
