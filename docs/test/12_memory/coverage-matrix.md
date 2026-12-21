# 12 记忆（user / Bot / 群三作用域）覆盖矩阵

> 模块：12 记忆（`packages/forge-core/src/memory/` + `rpc/memoryMethods.ts`）
> 来源：已冻结契约 `docs/plan/mvp-bot-org-p0-contract.md` §1.1~§1.3、§2.1、§3.6.2~§3.6.4、§8.2、§8.9；接口 `docs/api/12_memory.md`；存储 `docs/db/forge-store/schema.md`
> 状态：P1a（存储层 + RPC 骨架）已实现并自测；工具/自动复盘（P2/P2b）与 UI（P2/P3）不在本卡
> 层级映射：unit=格式解析/作用域解析/上限与溢流/并发队列/cwd 解析；API=RPC 信封与错误码；E2E=无（本卡无 UI）
> **编号说明**：本模块尚无 PRD AC（Bot/群 UI 在 P3 才出用户可见 AC），覆盖基线的「AC」列引用**契约条款**，不新造 AC 编号；P3 建 UI 时回填正式 AC 与 E2E。目录名 `12_memory` 与 `api/12_memory.md` 对齐，注意与既有 `test/12_code_explorer`（PRD 12）不是同一模块。

---

## 第 0 步 · 业务关系网

### 数据关系网

| 实体 | 类型 | 写入方（本模块） | 读取方（其他功能） | 汇总/展示方 | 影响说明 |
|---|---|---|---|---|---|
| `<userData>/agent/memory/MEMORY.md` | 文件 | `memory/write`、`memory/append`、`memory/remove`（经 `MemoryService`→`MemoryStore`）；迁移沿用旧文件 | `memory/read`、`memory/recall`；P1b `memoryBridge` 每轮注入普通会话 systemPrompt；P2b 自动复盘读游标后转录再写回 | P2 右栏「用户记忆」面板 | 普通会话上下文随记忆变化；旧文件原地沿用，**任何写都可能污染用户既有 27 条记忆**（QA P0-1 即此路径） |
| `<userData>/memory/bots/<botId>/MEMORY.md` | 文件 | 同上（scope=bot，由 sessionId→`session.botId` 锁定） | `bot/getMemory`；P1b `memoryBridge` 注入 Bot 单聊 | P2 右栏 Bot 记忆面板 | Bot 单聊上下文变化；路径由 botId 推导，store 不存 `memoryPath` |
| `<userData>/memory/groups/<groupId>/MEMORY.md` | 文件 | 同上（scope=group，由 `session.topicId`→`topic.groupId` 锁定）；P2 归档沉淀写入 | `group/getMemory`；P1b 注入群话题管理员会话 + 成员 spawn prompt | P2 右栏群记忆面板 | 群话题全员共享；按群不按话题 |
| `<userData>/memory/**/earlier.md` | 文件 | `append` 满额溢流（最旧非 pinned 移出） | 无自动读取方（人工/后续 recall 扩展）；全库检索仅 `memoryStore.appendEarlier` 写入、无读引用 | 无 | 只增不删的留档；不影响注入预算 |
| `forge-store.json`（sessions 6 新字段 + bots/groups/groupMembers/topics） | 表 | v1→v2 迁移；`saveSession` 补默认值；新表 CRUD | `memoryService.resolveScope`（kind/botId/topicId→topic→groupId）、`listSessions(projectPath)` 级联候选、cwd 三级解析、会话列表/历史恢复 | 侧栏会话树、任务视角 | 迁移写坏即会话丢失；`kind!='single'` 误入项目级联会误删 Bot/群会话 |

### 验证关系网

| AC ID | 主操作 | 直接断言 | 连带验证（功能 / AC ID） | 关联类型 | 回归 | 反向断言 |
|---|---|---|---|---|---|---|
| 契约 §3.6.4 · append | 追加一条记忆 | 条数 +1、新 id 可定位、旧条目正文逐字不变 | `memory/read` 重读同文件；`recall` 命中新条目；P1b 注入块含新条目 | 下游读 | 是（真实旧文件 27 条） | 写失败/1008 时文件字节不变 |
| 契约 §3.6.4 · write | 全量覆盖 | 内容替换、mtime 更新、超限 1008 | `memory/read`；右栏保存后重读 | 下游读 | 否（整份替换） | 1008/1009 时原文件不变 |
| 契约 §3.6.4 · remove | 删除条目 | 只删目标 id、pinned 不可删、其余条目正文不变 | `memory/read`；`recall` 不再命中 | 下游读 | 是（旧条目不得连带删除） | 未匹配/全 pinned 返回 1002 且文件不变 |
| 契约 §3.6.4 · 溢流 | 追加超上限 | 最旧非 pinned 移到 `earlier.md`、pinned 保留、最终 chars ≤ cap | `memory/read` 条数减少；`earlier.md` 可解析 | 外部副作用（文件） | 是（注入预算不超） | 全 pinned 超限 → 1008 且文件不变 |
| 契约 §8.9 · 迁移 | v1→v2 | 版本=2、6 字段回填、4 空表、未知键保留、备份逐字节=原文 | `listSessions` 过滤仍按 projectPath；cwd 解析取默认值；scope 解析仍判 single | 共享状态 | 是（项目级联/会话列表/历史恢复） | 落盘失败 → `MIGRATION_FAILED` + 原文件逐字节还原 |
| 契约 §8.2 · cwd | 会话 cwd 解析 | workDir→projectPath→free-workspace | 群话题管理员/成员 spawn 在群目录；Bot 单聊空目录；自由会话仍 free-workspace | 下游读（引擎 cwd） | 是（既有自由会话/项目会话转录定位） | 无 workDir 时不误用群目录 |

---

## 风险维度适用性

### 后端层（`memoryFormat` / `memoryStore` / `memoryService` / `memoryMethods` / store 迁移）

| 风险维度 | 是否适用 | 原因 | 覆盖要求 |
|---|---|---|---|
| 正常流程 | 适用 | 三作用域读写、RPC 主链路 | P0 |
| 字段边界 | 适用 | 单条 300 字、作用域上限、空串/空白、多行正文、`until` 过期、id 形态 | P0 |
| 权限角色 | 适用 | 作用域由服务端锁死（入参 scope 无效）、botId/groupId 必须 store 内存在 | P0 |
| 状态流转 | 不适用 | 本层无状态机（条目无生命周期；归档只读门禁属 §8.5，P2 落 ConversationService） | - |
| 异常失败 | 适用 | 文件不存在/不可写、mtime 冲突 1009、迁移失败还原 | P0 |
| 数据一致性 | 适用 | 读-改-写原子、旧条目正文不因新写入改变、条数与文件内容一致 | P0 |
| 幂等 | 适用 | `remove` 未命中返回 1002 且不改文件；`saveSession`/新表 upsert 幂等 | P1 |
| 查询组合 | 适用 | `recall` 子串 + 过期过滤 + 20 条上限 + 新在前 | P1 |
| 跨模块影响 | 适用 | P1b 注入、P2b 复盘、P2 归档沉淀共用同一队列与格式 | P0 |
| 后端健康 | 适用 | 无未捕获异常、失败不静默返回 success | P0 |
| 契约完整性 | 适用 | 每方法信封/错误码（1001/1002/1008/1009）与 `docs/api/12_memory.md` 一致 | P0 |
| 集成完整性 | 适用 | 迁移与真实旧文件用**真实文件副本**验证，不 mock 文件系统 | P0 |
| 并发隔离 | 适用 | per-scope 串行队列（30 并发 append 不丢条）、跨作用域互不覆盖 | P0 |
| 资源生命周期 | 不适用 | 无长驻句柄/订阅；队列仅内存 Map，进程退出即释放 | - |
| 持久化完整性 | 适用 | 原子写（tmp+rename）、迁移备份/还原、`earlier.md` 只追加 | P0 |
| 边界假设契约 | 适用 | 依赖文件系统 `mtimeMs` 精度与 `sha1` 稳定性；无外部 DB/MQ/HTTP 返回值 | P1 |

### 前端层

| 风险维度 | 是否适用 | 原因 | 覆盖要求 |
|---|---|---|---|
| 交互与反馈 / 表单校验视图 / 查询筛选视图 | 不适用 | P1a 无 UI（右栏记忆面板在 P2、Bot/群界面在 P3）；RPC 是唯一入口 | - |
| 页面健康 / 布局完整性 / 内容正确性 / 状态渲染 | 不适用 | 同上，无页面实体 | - |

---

## 覆盖基线

| AC ID | 功能点 | 风险维度 | 场景 | 优先级 | 必测 | Unit ID | API ID | E2E ID | 关联验证 ID | 边界契约 ID | 核心断言 | 备注 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| §3.6.2 旧格式 | 旧 `<!-- ts [sid] -->` 分段解析 | 字段边界 | 注释分段 + `#tag` + 明细行 | P0 | 是 | U-MEM-001/002/003 | - | - | append 回归 | - | 2 段=2 条；`added` 取注释日期；id=sha1(正文)8 位且重复解析稳定 | - |
| §3.6.2 旧格式 | 段内空行与多 `#tag` 不切分 | 数据一致性 | 段内空行 + 第二个 `#tag` | P0 | 是 | U-MEM-011 | - | - | 序列化往返 | - | 仍是 1 条；注释行往返不丢 | 2026-12-21 修 |
| §3.6.2 混合格式 | 旧段后接新条目不得被吞（P0-1） | 数据一致性 | 旧段 2 条 + 无注释头新条目 | P0 | 是 | U-MEM-012/013、U-MEM-115 | - | - | memory/read 重读、remove | - | 条数 3；旧条目正文/注释逐字不变；remove 新 id 后回到原条数 | 真实旧文件副本回归 |
| §3.6.2 新条目 | 新条目创建与往返 | 正常流程 | `createEntry` + 序列化 + 解析 | P0 | 是 | U-MEM-004/005 | - | - | 注入块 | - | 补 id/added/source；空正文拒绝 | - |
| §3.6.2 旧段末行 | 旧段末行带元数据后不被拆条（P1-4） | 数据一致性 | 旧段内空行 + 末行明细（含缩进） | P0 | 是 | U-MEM-015/016/116 | - | - | memory/read 重读、remove | - | parse→serialize→parse 仍 1 条且 id/正文/注释不变；append 响应条数=重读条数；按原 id 删除整段 | 2026-12-21 修 |
| §3.6.2 正文口径 | 正文不含 `- ` 前缀、300 字按正文计（P2） | 字段边界 | 300/301 字、读回 text | P0 | 是 | U-MEM-017/117、U-MEM-106 | 见 U-MEM-117 | - | - | - | 300 字可写、301→1008；`read/recall` 返回 text 无前缀；id 由无前缀正文派生 | 2026-12-21 校准 |
| §3.6.2 元数据 | by/until/topic/pinned 往返 | 字段边界 | 多字段元数据 | P1 | 否 | U-MEM-007 | - | - | - | - | 解析后字段与原值一致 | - |
| §3.6.2 过期 | `until` 过期过滤 | 字段边界 | 过去/未来/无 until | P1 | 否 | U-MEM-006、U-MEM-110 | - | - | recall | - | 过期不注入、recall 不返回 | - |
| §3.6.2 一行一条 | 新条目含换行被拒（P1-2） | 字段边界 | 正文含 `\n` | P0 | 是 | U-MEM-014、U-MEM-114 | 见 U-MEM-114 | - | 文件不变 | - | 返回 1001 + 「不支持换行」；条数不变 | 2026-12-21 修 |
| §3.6.1 上限 | 单条 300 字 | 字段边界 | 301 字写入 | P0 | 是 | U-MEM-106 | 见 U-MEM-105/106 | - | - | - | 1008；文件不变 | - |
| §3.6.1 上限 | 作用域上限 32000/8000/12000 | 字段边界 | 超限全量写 / 追加溢流 | P0 | 是 | U-MEM-105/107 | 见 U-MEM-105/106 | - | earlier.md、注入预算 | - | 写超限 1008；追加移最旧非 pinned 后 ≤cap | - |
| §3.6.4 pinned | pinned 保护 | 数据一致性 | pinned 条目 forget / 溢流 | P0 | 是 | U-MEM-108、U-MEM-107 | - | - | recall | - | pinned 不可删、不被移出 | - |
| §3.6.4 remove | 按 id/子串删除 | 正常流程 | 删普通条目 | P0 | 是 | U-MEM-109、U-MEM-208 | 见 U-MEM-208 | - | 重读条数 | - | 只删目标；未匹配 1002 | - |
| §3.6.3 读 | 读不存在的文件 | 异常失败 | 首次读取 | P0 | 是 | U-MEM-102 | 见 U-MEM-205 | - | - | - | 空文本 + mtime null + 0 条 | - |
| §3.6.4 mtime | 外部改动后保存 | 数据一致性 | 带旧 mtime 保存 | P0 | 是 | U-MEM-104 | 见 U-MEM-206 | - | 文件不变 | - | 1009；文件字节不变 | - |
| §3.6.4 并发 | per-scope 串行队列 | 并发隔离 | 30 个并发 append | P0 | 是 | U-MEM-112 | - | - | 条数=30 | - | 无丢条、无重复 | - |
| §1.3 路径 | 三作用域落点 | 正常流程 | user/bot/group 写读 | P0 | 是 | U-MEM-101/103/113 | 见 U-MEM-203 | - | 注入侧（P1b） | - | 各落各文件、互不覆盖 | - |
| §3.6.4 安全 | 路径穿越与非法 ID | 权限角色 | `../`、`a/b`、空 | P0 | 是 | U-MEM-111 | - | - | - | - | 全部 1001，不建文件 | - |
| §2.1 scope | sessionId→scope 锁定 | 权限角色 | single/bot/group-topic/缺失 | P0 | 是 | U-MEM-201/202 | 见 U-MEM-205 | - | 文件落点 | - | 锁定正确；缺 botId/topicId/话题丢失 1002；入参 scope 无效 | - |
| §2.1 别名 | bot/group 侧栏直取 | 正常流程 | 已存在/未知 ID | P1 | 否 | U-MEM-204 | 见 U-MEM-207 | - | - | - | 已知 ID 成功；未知 1002 | - |
| §2.1 recall | 子串召回 | 查询组合 | 25 条 + 1 条过期 | P1 | 否 | U-MEM-110 | 见 U-MEM-208 | - | - | - | 最多 20 条、新的在前、跳过过期 | - |
| §8.9 迁移 | v1→v2 回填与备份 | 数据一致性 | 真实 v1 文件 | P0 | 是 | U-STORE-201/203 | - | - | 会话列表/cwd/scope | - | 版本 2、6 字段、4 空表、未知键保留、备份=原文 | - |
| §8.9 回滚 | 迁移失败还原 | 异常失败 | `.tmp` 占位致落盘失败 | P0 | 是 | U-STORE-202 | - | - | - | - | `MIGRATION_FAILED` + 原文件逐字节还原 + 备份保留 | - |
| §8.2 级联 | 非 single 会话兜底 | 数据一致性 | bot 会话带 projectPath | P0 | 是 | U-STORE-204 | - | - | 项目级联 | - | `CASCADE_KIND_VIOLATION`；全量列表不受影响 | - |
| §1.2 新表 | 4 张新表 CRUD 与唯一键 | 正常流程 | bot/group/member/topic | P0 | 是 | U-STORE-206 | - | - | scope 解析 | - | sessionId 冲突 `TOPIC_SESSION_CONFLICT`；claims 默认 [] | - |
| §8.2 cwd | 三级解析 | 正常流程 | workDir/空串/都空/null | P0 | 是 | U-CWD-001~005 | - | - | 群话题/ Bot 单聊 cwd | - | workDir 优先；空串回落；都空 free-workspace | desktop 包 |

### 覆盖汇总

| 指标 | 值 |
|---|---|
| 功能点（契约条款）覆盖 | 26/26 行全部挂用例 = 100% |
| 风险维度覆盖 | 后端 14 适用 / 14 覆盖 = 100%；前端 0 适用（P1a 无 UI，已注明原因） |
| 必测场景覆盖 | 22/22 = 100%（必测标记全部落在 22 条 P0 行；4 条 P1 为常用异常/查询类） |
| P0 覆盖 | 22/22 = 100%（全部由 unit/api 自动化覆盖） |
| P1 覆盖 | 4/4 = 100% |
| 缺口 | 无。E2E 层级不适用（本卡无页面）；`memory/*` 未注册到 `core/index.ts` 属 P1b，不计本模块缺口 |

### 未覆盖项与原因

- **自动复盘（§3.6.9）**：P2b，本卡未实现，无用例。
- **`remember/forget/recall` 模型工具（§3.6.4 三工具）**：P2，本卡只有 RPC 与存储层。
- **右栏记忆面板 UI（§3.6.3 注入的可见面）**：P2，届时补 AC 与 E2E。
- **子代理 `exclude_extensions`（§6-A）**：P1 实测项，不在本模块。
