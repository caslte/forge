# 引擎管理 覆盖矩阵（模块 13）

> 模块：13 引擎管理（引擎清单 / 能力表 / 会话路由）
> 来源：P0 契约 §8.1、§0 D5（引擎创建时定死）；API 契约 `docs/api/13_agent.md`
> 状态：P1b（FORGE-005）新增，待 QA 复测
> 层级映射：unit = forge-core 纯逻辑（端口 / 路由 / 能力表）+ forge-extensions 注入逻辑；
> API = `agent/queryAgentList` 信封与清单；E2E = **本轮无**（引擎下拉 UI 在 P3）

---

## 风险维度适用性

| 风险维度 | 是否适用 | 原因 | 覆盖要求 |
|---|---|---|---|
| 正常流程 | 适用 | 清单下发、pi 会话路由、记忆注入 | P0 |
| 字段边界 | 适用 | `engine` 缺省/空串/空白 = pi；预算 clamp 边界 | P0 |
| 权限角色 | 不适用 | 无权限模型（单用户本地应用） | — |
| 状态流转 | 部分适用 | 快照随 mtime / 压缩刷新 | P1 |
| 异常失败 | 适用 | 未注册引擎、记忆文件缺失/解析器抛错 | P0 |
| 数据一致性 | 适用 | 同进程多会话快照不串 | P0 |
| 幂等重复 | 适用 | 注入不重复拼；清单查询无副作用 | P1 |
| 查询组合 | 不适用 | 无查询条件 | — |
| 前端反馈 | 不适用 | 本轮无 UI | — |
| 跨模块影响 | 适用 | 工厂/扩展装配、ConversationService 持有对象替换 | P0 |

---

## 覆盖基线

| AC ID | 功能点 | 风险维度 | 场景 | 优先级 | Unit ID | API ID | E2E ID | 核心断言 |
|---|---|---|---|---|---|---|---|---|
| — | 能力表只含已接入引擎 | 正常流程 | `listAvailableEngines()` | P0 | U-AG-001 | — | — | 只返回 pi，且六项能力齐全 |
| — | 引擎 ID 校验 | 字段边界 | `isAgentEngineId` | P1 | U-AG-002 | — | — | 只认已声明引擎；undefined/空串/数字为 false |
| — | 引擎缺省语义 | 字段边界 | `effectiveAgentEngine` | P0 | U-AG-003 | — | — | undefined/null/''/'   ' → pi |
| — | 未注册引擎不回落 | 异常失败 | `resolveAgentRuntime` | P0 | U-AG-004 | — | — | 抛 `UnknownAgentEngineError`（含 engine + sessionId） |
| — | 多引擎各取各自 | 正常流程 | registry 两项 | P0 | U-AG-005 | — | — | 同 registry 两会话互不串 |
| — | 路由纯委托 | 跨模块影响 | `createRoutedAgentAdapter` | P0 | U-AG-006 | — | — | 按 engineOf 分发，参数/返回值不改 |
| — | 无 engineOf 兼容 | 跨模块影响 | 不注入解析器 | P0 | U-AG-007 | — | — | 全部走 pi，旧调用零改动 |
| — | 可选能力动态挂载 | 异常失败 | 目标引擎未实现 | P1 | U-AG-008 | — | — | 不挂方法（服务层按 undefined 降级） |
| — | 未注册引擎首条消息失败 | 异常失败 | 路由后 sendMessage | P0 | U-AG-009 | — | — | rejected `UnknownAgentEngineError`（不是同步抛） |
| — | 清单只返回 pi | 正常流程 | `agent/queryAgentList` | P0 | — | A-AG-001 | — | code 0 / data 仅 pi / 六项能力 |
| — | 无参数可调用 | 字段边界 | params undefined | P1 | — | A-AG-002 | — | code 0，不报 1001 |
| — | 记忆预算 clamp | 字段边界 | `computeResidentChars` | P0 | U-MB-001 | — | — | 200k→4000、500k→10000、超 cap 截住、窗口未知→4000 |
| — | 三作用域读对文件 | 正常流程 | user/bot/group | P0 | U-MB-002 | — | — | 各读各文件，互不串 |
| — | 未配 scopeFor 不注入 | 跨模块影响 | 工厂未注入 | P0 | U-MB-003 | — | — | systemPrompt 原样返回 |
| — | 注入幂等 | 幂等重复 | 同一 systemPrompt 二次注入 | P1 | U-MB-004 | — | — | 不重复拼（含 header 判据） |
| — | 文件缺失降级 | 异常失败 | MEMORY.md 不存在 | P0 | U-MB-005 | — | — | 返回原 systemPrompt，不抛 |
| — | 多会话快照隔离 | 数据一致性 | 两 sessionId | P0 | U-MB-006 | — | — | A 的记忆不出现在 B |
| — | mtime 变化刷新 | 状态流转 | 改文件 + utimes | P1 | U-MB-007 | — | — | 同 mtime 稳定，改后刷新 |
| — | 超预算截断 | 字段边界 | 总量 > 预算 | P0 | U-MB-008 | — | — | 保留 pinned + 最新，附「另有 N 条未注入」 |
| — | 小文件不截断 | 字段边界 | 总量 < 4000 | P0 | U-MB-009 | — | — | 无「另有 N 条」提示，首尾条目都在 |
| — | custom 轮次不注入 | 跨模块影响 | messageType=custom | P1 | U-MB-010 | — | — | 原样放过（内部续跑不烧 token） |
| — | 工厂按 forge ID 解析 | 跨模块影响 | pi 的 `forge-<id>` → forge ID | P0 | U-AG-010 | — | — | 解析器收到 `s-42` 而非 `forge-s-42` |
| — | 解析器抛错不阻断 | 异常失败 | scopeFor 抛错 | P0 | U-MB-011 | — | — | 不注入且不抛 |

---

## 回归项（本轮必须复跑）

| 范围 | 判据 |
|---|---|
| `@forge/core` 全量 | 623 pass / 0 fail |
| `@forge/extensions` 全量 | 123 pass / 0 fail |
| `@forge/desktop` 全量 | 505 pass + 3 skip / 0 fail |
| `@forge/ui` 全量 | 665 pass / 0 fail |
| 全仓 typecheck | 0 error |

## 备注

- 本模块无 PRD 用户可见 AC（引擎下拉属 P3），AC ID 暂留空；P3 落 UI 时补 AC 与 E2E 行。
- 「成员不能提问」「子代理并行」等群话题行为属 P4，不在本矩阵。
