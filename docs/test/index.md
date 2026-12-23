# 测试设计索引

> 按模块定位测试设计。只维护目录与状态，详细设计写各模块覆盖矩阵。

## 模块清单

| 编号 | 模块 | 覆盖矩阵 | 状态 | 展开文档 | 对应 PRD |
|---|---|---|---|---|---|
| 01 | 项目管理 | test/01_project/coverage-matrix.md | 已确认 | unit/api/e2e 内嵌矩阵 | 01 |
| 02 | 会话管理 | test/02_session/coverage-matrix.md + test/02_session/coverage-matrix-p2b.md（P2b 增量）+ test/02_session/coverage-matrix-p3a.md（P3a 三线 UI 增量，含 FORGE-020 单页分区变更记录）| 已确认（P2b 已合入主干；P3a：新建三线浮层/三线导航/搜索/归档折叠/并发未读；FORGE-020 左栏三线改回单页分区：项目会话 → Bot 单聊 → 群 → 已归档同屏、一个搜索框命中三线、三类归档合并一段，`dev-v0.3.0-wt15` 待 QA2 复测） | e2e.md（多窗口）| 02 |
| 03 | 对话与消息 | test/03_conversation/coverage-matrix.md | 已确认（含 CV-S14 目标可见面、CV-S15 顶部灵动岛） | e2e.md（流式/XSS/会话历史导航/斜杠命令/Todo 面板/ask_user_question 问卷/目标可见面全路径/灵动岛全路径含流程图）；test-cases-change-log.md（本次变更说明） | 03 |
| 04 | 工具执行展示 | test/04_tool/coverage-matrix.md | 已确认 | e2e.md（Diff）| 04 |
| 05 | 模型与 Provider | test/05_model/coverage-matrix.md | 已确认 | api.md（keychain）+ 扩展 MP-S05/MP-S06（思考级别/上下文 1M）| 05 |
| 06 | 子 Agent 管理 | test/06_subagent/coverage-matrix.md | 已确认 | unit.md（状态机/门控/兜底）+ e2e.md（Agent 行/行内展开/停止级联）| 06 |
| 07 | 版本更新与安装包（pi 运行时） | test/07_pi/coverage-matrix.md | 已确认 | 内嵌矩阵（unit + e2e）| 07 |
| 12 | 内置代码浏览器 | test/12_code_explorer/coverage-matrix.md | 已确认（含扩展 CE-S11）| unit.md（diff 解析/树聚合/布局降级/取数编排/头像派生）+ api.md（CE-S11 三 RPC，**真 git 仓库 fixture**）+ e2e.md（三视图/提交详情/两级取数时序/空态）| 12 |
| 13 | 引擎管理（引擎清单 / 能力表 / 会话路由 / 常驻记忆注入） | test/13_agent/coverage-matrix.md | 待 QA 复测（P1b 已与 P1a 合并后接线：生产装配 + 改用 P1a 解析）| 内嵌矩阵（unit U-AG-001~022 / U-MB-001~022 + API A-AG-001~003，共 47 行）；无 e2e（引擎下拉与右栏记忆属 P3）| —（契约 §8.1/§3.6，PRD 待 P3 补） |
| 14 | 首次使用指引蒙层 | test/14_onboarding/coverage-matrix.md | 已确认（2026-10-09 随代码交付）| e2e.md（逐步骤量洞/卡片 rect、锚点可见性探针、红探针记录、实拍脚本）；unit 内嵌矩阵（`resolveStartupFlags` 5 例）| 14 |
| 12 | 记忆（user / Bot / 群三作用域） | test/12_memory/coverage-matrix.md | P1a 存储 + P1b 注入 + **P2c 写工具与自动复盘已实现并完成返工**（FORGE-008，2026-12-21）+ **P3c pi-memory 清理 / 旧记忆只读入口 / 自动复盘开关**（FORGE-011，2026-12-21）| 矩阵内嵌 unit/API/UI 共 **111 行**（P1a 26 + P2c 52 + 返工 16 + P3c 17），列含必测 / 关联验证 ID / 边界契约 ID；第 0 步关系网含写工具三路径 / 复盘 / 游标 / 模型调用 / 重试 / 旧记忆只读 / 开关，BC-01~08；目录编号与 `api/12_memory.md` 对齐，**与 `test/12_code_explorer`（PRD 12）不是同一模块**；P3c 增补见下方变更说明（旧记忆只读 / 开关 / 子代理模板） | 无（P3 建 Bot/群 UI 时补 AC） |
| 15 | Bot / 群 / 话题（存储、API 与 UI） | test/15_bot_group_topic/coverage-matrix.md | P2a 后端已实现并复测（FORGE-006）；P3b UI 已实现（FORGE-010，2026-12-21，e2e 通过）；P4a 运行时已合入；P4b UI 接入已实现（FORGE-017，2026-12-22，e2e 通过）| 矩阵内嵌 unit/API/E2E（后端 20 行 = AC-BG-001~018 + 013a/013b，后端 15 维全适用；UI 段 10 行 = AC-BG-019~026 + 错误码映射 + 空数据防护，前端 6 维全适用；P4b 段 6 行 = AC-BG-027~032）；unit U-BOT/U-GRP/U-TOP + API U-RPC-BGT 共 34 条 + UI unit U-BO-001~007 + U-P4B-AT-001~006 + U-P4B-ISL-001 + integration P4-CORE-006 + E2E P3B-E2E-001~011 + P4B-E2E-001~013 | 15 |

## 跨模块集成（forge-core）

| 覆盖域 | 路径 | 状态 | 说明 |
|---|---|---|---|
| pi 集成（事件映射/生命周期/真实并发/后端健康） | test/integration/pi-core.md | 已确认（含 PIC-005 思考级别真实链路、PIC-006 子 agent 真实事件链路、PIC-007 斜杠命令真实链路） | 跨 02/03/04/06，补矩阵 mock 之下的真实映射层；PIC-001~007 |

## 覆盖率汇总

| 模块 | 功能点覆盖 | 风险维度覆盖 | 必测场景覆盖 | P0 覆盖 | P1 覆盖 | 缺口/备注 |
|---|---|---|---|---|---|---|
| 01 | 4/4 (100%) | 9/10 适用 (90%) | 100% | 100% | 100% | 查询组合不适用 |
| 02 | 8/8 (100%) | 10/10 (100%) | 100% | 100% | 100% | 扩展 SM-S08 导出会话交接包（AC-SM-031~041，U-SM-008~010 + A-SM-012/013 + E-SM-012）。**关键断言 AC-SM-033（转录逐字节一致）由 desktop 单测承担** —— 浏览器环境拿不到真实盘，e2e 测打包必然自证，故本组只覆盖入口与编排。**P2b 增量**（FORGE-007，见 `coverage-matrix-p2b.md`）：三线会话入参 / 列表字段与 kind 过滤 / 归档只读门禁（9 处写路径）/ workDir 删除；10 个功能点 100%、必测 22/22、边界契约 BC-SM-01~05（`假设` 0 条）；本轮无 UI，E2E 属 P3；§8.6 回灌通道实测结论见 `docs/api/02_session.md` §12 |
| 03 | 8/8 (100%) | 9/10 适用 (90%) | 100% | 100% | 100% | 查询组合不适用；E-CV-004 为 manual 补充（安全）但 P0 断言已覆盖；扩展 CV-S06 已确认（AC-CV-014~019，U-CV-006~008 + E-CV-007~011）；CV-S07 压缩（AC-CV-020~025，A-CV-008~010 + E-CV-012/013）；扩展 CV-S08 已确认（AC-CV-026~033，U-CV-011/012 + A-CV-011~013 + E-CV-014~018 + PIC-007，mock 之外含真实集成层）；扩展 CV-S11 Todo 面板（AC-CV-037~042，U-CV-016~021 + A-CV-015 + E-CV-020~025）；扩展 CV-S12 ask_user_question（AC-CV-043~050，U-CV-022~025 + A-CV-016 + E-CV-026~027）；扩展 CV-S14 目标可见面（AC-CV-056~067，U-CV-026~034 + U-GOAL-GEO-001 + A-CV-017~020 + GOAL-E2E-001~008 + SETTINGS-E2E-001 + GEOM-E2E-001~007，5 条边界契约 BC-CV-005~009）；CV-S15 顶部灵动岛（AC-CV-068~084，U-CV-035~038 + U-CV-042/043/044 + A-CV-021/022/023 + ISLAND-E2E-001~010，4 条边界契约 BC-CV-010~013）。**注：本行「功能点覆盖」计数（8/8）未随后续扩展更新，与 PRD 03 现有 15 个功能点（CV-S01~S15）不一致，待整理** |
| 04 | 4/4 (100%) | 9/10 适用 (90%) | 100% | 100% | 100% | 查询组合不适用；E-TE-004 manual 属补充 |
| 05 | 6/6 (100%) | 17/17 适用 (100%) | 100% | 100% | 100% | MP-S05/MP-S06 已全量覆盖；E-MP-008 max 动画为 visual 补充，P0 断言由 U-MP-008 覆盖 |
| 06 | 8/8 (100%) | 21/24 适用 (87.5%) | 100% | 100% | 100% | 权限角色/查询组合/持久化完整性 3 项不适用有据（单用户无角色、单维查询、列表明确不持久化）；真实链路由 PIC-006 承接 |
| 07 | 6/6 (100%) | 10/11 适用 (91%) | 100% | 100% | 100% | PU-S01/S02 已实现并验证（AC-PI-001~008）；IN-S01~04 待开发（AC-IN-001~015，manual 真机项入发布前 checklist）；权限角色不适用（单用户、无角色）；**注：模块 07 有两份矩阵（`07_pi/` 为规范版、`07_installer_update/` 为 v3.64 新建），E-IN 编号重叠语义不同，待整理** |
| 12 | 44/44 (100%) | 19/19 适用 (100%) | 33/33 (100%) | 33/33 (100%) | 11/11 (100%) | AC-CE-001~044 连续无缺口。基线 AC-CE-001~031 为已交付能力，既有 E-CE-01~29 登记追溯；扩展 CE-S11（AC-CE-032~044）新增 U-CE-03~18 / A-CE-02~12 / E-CE-30~37。3 项风险维度不适用有据（后端状态流转=服务层无状态机；后端持久化完整性=本模块无持久化；前端表单校验视图=只读视图无输入表单）。**偏差说明**：契约要求 P0 断言由 unit/api 覆盖，但 AC-CE-005/006/007/009/012/013/014/016 本质为几何与交互断言（宽度相等、elementFromPoint、拖拽手势、中键配对），只能在浏览器观测，已设计为 Playwright **自动化** e2e（非 manual）；纯逻辑部分已下沉 unit/api |
| 13 | 15/15 (100%) | 13/13 适用 (100%) | 100% | 100% | 100% | 无 PRD 功能点（引擎下拉与右栏记忆属 P3），AC 列引用契约 §8.1/§3.6；47 行 = 44 unit（U-AG-001~022 + U-MB-001~022）+ 3 API（A-AG-001~003），与测试函数名一一映射，E2E 本轮无。3 项风险维度不适用有据（权限角色=单用户无角色；查询组合=清单无查询条件；持久化完整性=本模块不写盘，写入属 P1a）。7 条边界契约 BC-13-01~07 均有官方文档或真库实测依据，无「假设」条目。**P1-1/P1-2 已关闭**：`memoryScopeFor`+`memoryRead` 已在 `createForgeCore` 接线，memoryBridge 删自带解析改用 `MemoryStore.read`；混合格式与真实旧文件 append 由 U-MB-021/022 回归（core 671 / ext 131 / desktop 515+3 skip / ui 665） |
| 14 | 21/21 (100%) | 10/10 适用 (100%) | 100% | 100% | 100% | AC-OB-001~021 连续无缺口。unit=U-SF-001~005（`resolveStartupFlags` 五态）；e2e=ONB-E2E-001~004（`e2e/onboarding.spec.ts`，1280×800 逐步骤量 rect，含零项目退路一例）。权限角色不适用（单用户本地应用）。AC-OB-015（无桥降级）与 AC-OB-018（暗/亮 × 中/英 视觉档位）为 manual 有据：前者要构造无 `window.forge.startupFlags` 的环境，后者是档位目测，写成断言等于自证。**偏差说明**：本模块 P0 的几何与可见性断言（AC-OB-008~010）只能在浏览器观测，已设计为 Playwright 自动化 e2e；纯判定逻辑已下沉 unit。红探针已做两条（摘掉 `html.ob-tour-active` 那一档 CSS → ONB-E2E-001 第 2 步必红；删掉步骤表的 `alt` → ONB-E2E-004 掉成 4 步必红） |
| 15 | 38/38 (100%) | 后端 15/15 + 前端 6/6 适用 (100%) | 后端段 17/17 + UI 段 16/16 = 100% | 后端段 17/17 + UI 段 16/16 = 100% | 3/3 = 100% | AC-BG-001~038 全部挂用例（后端段 001~018 共 18 个 AC，013a/013b 展开为 20 行覆盖基线 = 17 P0 + 3 P1，unit 28 条 + API 6 条 = 34 条，与测试函数名一一映射；另有 P3b 019~026、P4b 027~032、P5a 033~036、FORGE-021 037、FORGE-022 038；已逐条核对 PRD 与 `test/15_bot_group_topic/coverage-matrix.md`，无未覆盖 AC）。归档走真实记忆文件不 mock，删 Bot/删群保留记忆文件由 U-BOT-007/U-GRP-007 断言，多行结论折叠与 >300/1008 保持 open 由 U-TOP-007/008/009/010 断言，满 12 人换管理员 1011 由 U-GRP-010 断言）。**UI 段（P3b）**：AC-BG-019~026 8 行 + 错误码映射 + 空数据防护两行；前端 6 维全适用、必测 10/10；unit U-BO-001~007（错误码中文映射 + 空数据防护）+ E2E P3B-E2E-001~011（改引擎提示/真勾 13 人 1011/群页→话题页/归档入口开真对话框且未调用归档/1009 重读+错误态复位/群话题归档终态/普通会话取消归档/建群成功进群页/Bot 单聊可达/三类右栏+归档只读截图/窗口变窄后 hero 位移重算与净空）。3 项后端风险维度不适用有据（状态流转=仅 open→archived 单向；资源生命周期=无长驻句柄；后端段前端 4 维=该段无页面）。**P4b 段（FORGE-017）**：AC-BG-027~032 共 6 行全设计覆盖；P4B-E2E-001~013 全自动化 + unit 7 条 + integration P4-CORE-006；AC-BG-031（注入轮 watchdog）已自动化（P4-CORE-006：超时 canceled 恰一次 + abort 真中断 + 话题流可见提示行）。`P3B-E2E-010`（1024 字标不压话题头）此前为**偶发可复现**的既有布局问题（主干 `5b02efe` 首次 -60px、重复跑 6 次全过；P3b 上次过签属偶发绿）。P4b 返工首轮所称「`--repeat-each=5` 50/50 全过」经 QA 复测不成立（实为 45/50，单跑 1 过 4 败）——那次属偶发绿；**第三轮修复后**连续两轮 `botOrg.spec.ts --repeat-each=5` 均 **55/55**（共 110/110），单跑 `P3B-E2E-010 --repeat-each=5` **5/5**（修复前同命令 5/5 全败），并新增 `P3B-E2E-011` 锁定「窗口变窄后 hero 位移必须重算」。**P5a 段（FORGE-019）**：AC-BG-033~036；core P5-INT-001~012（12）、ui U-P5-FLOW-004/005/006/007/010/011/012 + countConclusion（8）、P5-E2E-001~006（6，`e2e/p5Archive.spec.ts`）；反向验证 6 组红→绿。**QA2 复测返工一轮**：旧 `P3B-E2E-004` 占位断言改写为真入口断言、落盘异常 → RPC 5000 信封 + UI 行内提示与重拉校正、`memoryAppended` 幂等口径（空结论但已有 archive 条目）、saveSession 失败后的 1007 补偿、P5-INT-006 改接真运行时（成员 stopped + 认领释放）。**FORGE-021 段**：AC-BG-037（Bot 单聊身份与私有记忆）；core U-BOT-ID-001~003 + desktop U-BOT-ID-004~005（真实 `createSessionMemoryBridge` 注入路径，含私有记忆落盘/recall/forget），反向验证 3 组红→绿。**FORGE-022 段**：AC-BG-038（新会话内就地建群）；ui unit U-NSG-001~008（8）+ E2E NSG-E2E-001~006（6，`e2e/newSessionGroup.spec.ts`，含 send 延迟不阻塞与 createTopic reject 回滚）；反向验证 6 组红→绿。**FORGE-024 段**：阶段 3 复验缺陷修复（D-01/D-06/D-07）；ui unit U-NSG-009（无项目不校验工作目录）+ core U-GRP-011（`defaultWorkDir` 回落自由工作区，显式 null/非法路径仍 1001）+ E2E NSG-E2E-007~009（`group.changed` 刷新不卸载就地建群表单、无项目省略 workDir、App 会话列表直达群话题右栏成员=群成员且 @ 候选=participants∩群成员不含管理员）；反向验证 4 组红→绿。**FORGE-031 段**：群创建/建话题/群设置保存的响应式数组跨 IPC 克隆失败；`botOrg.spec.ts` 新增 P3B-E2E-012~014（mock seed 内 `structuredClone` 入参复现真实 contextBridge 边界，三处提交均可达且数组内容正确），反向验证 3 组红→绿。**不在本模块**：`topic/dispatch`（P4）、清理与 `memory.autoReview` 开关（P3c）、P5b 起草通道 |

> P0 断言由自动化用例（unit/api）覆盖；P0 的 manual/visual E2E 仅补充（E-CV-004/E-TE-004/E-MP-008，安全/动画类，P0 断言已由对应 unit 覆盖）。P1 不满足自动化的已注明原因与替代验证方式。

## 本次测试用例变更说明（P1a 记忆存储，2026-12-21）

> 对应 FORGE-004 / P1a（契约 §1.1~§1.3、§2.1、§3.6.2~§3.6.4、§8.2、§8.9），矩阵见 `test/12_memory/coverage-matrix.md`。

- **①改了哪些用例**：新增 `test/12_memory/coverage-matrix.md`（第 0 步数据关系网 5 实体 + 验证关系网 6 条写入类全挂一跳连带 + 后端 14 维风险适用性 + 覆盖基线 26 行）；新增 core 单测 48 条（记忆 42：U-MEM-001~017/101~117/201~208；迁移 6：U-STORE-201~206）+ desktop 5 条（U-CWD-001~005）；`test/store/forgeStore.test.ts` 三处 `schemaVersion` 断言改为 `CURRENT_SCHEMA_VERSION`（未知版本改用 `+1`）。
- **②为什么改**：P1a 是新模块（存储 v2 + 记忆三作用域），无既有矩阵可挂；QA 复评指出 `docs/test` 缺 P1a 设计（本轮补齐，不拖到 P6）。同时关闭 QA 三项：P0-1 混合格式丢数据（新增 U-MEM-012/013 + 真实旧文件副本 U-MEM-115）、P1-2 多行拆条（U-MEM-014/114，改为一律 1001 拒绝）、P1-3 错误码口径（契约 1006→1002，实现本就 1002）。
- **③哪些是回归项**：`forgeStore.test.ts` 既有 25 条（项目/会话 CRUD、原子写、schemaVersion 语义）、`projectService.test.ts` 项目级联、`sessionService.test.ts` 会话 CRUD、desktop `piSessionAdapter.test.ts`（删除路径 cwd 推导）、`createForgeCore` 相关接线；均共享同一份 store / cwd 解析，优先级不低于 P1。回归实跑：core 657、desktop 507（504 pass + 3 skip）、ui 665、extensions 109。

## 本次测试用例变更说明（Bot / 群 / 话题 P2a，2026-12-21）

> 对应 FORGE-006 / P2a（PRD 15 · AC-BG-001~018），矩阵见 `test/15_bot_group_topic/coverage-matrix.md`。

- **①改了哪些用例**：新增 `test/15_bot_group_topic/coverage-matrix.md`（第 0 步数据关系网 7 实体 + 验证关系网 11 条写入类全挂一跳连带 + 后端 15 维风险适用性 + 覆盖基线 20 行 + 未覆盖项说明）；新增 core 单测 **34 条**：`U-BOT-001~008`（Bot 校验与删除级联）、`U-GRP-001~010`（群校验与删群级联，含满 12 人换管理员 1011）、`U-TOP-001~010`（建话题=建会话、参与者校验、归档沉淀、多行结论折叠与 1008 保持 open、300 字按正文剥前缀计）、`U-RPC-BGT-001~006`（RPC 信封与五类事件）；`docs/test/index.md` 登记模块 15 + 覆盖率汇总行。
- **②为什么改**：P2a 是新模块（Bot/群/话题服务 + RPC + 事件），无既有用例可挂；契约 §2.1/§2.4 的校验、级联与事件口径必须逐条钉住（QA 高风险：删 Bot/删群不得删记忆文件、归档必须真写群记忆）。QA 返工追加：成员超限码 1005→1011（1005 已被信任未通过占用）、多行结论折叠为单行且 >300→1008 保持 open、memoryStore 错误码原样透传（U-GRP-010 / U-TOP-007/008/009）；QA delta 复核追加：ipc 白名单数组无重复断言、U-BOT-007 挂覆盖基线、300 字按正文剥 `- ` 前缀计（U-TOP-010）。
- **③哪些是回归项**：`forgeStore` 的 4 张新表 CRUD 与 sessionId 唯一性、`MemoryService.appendSession`（归档结论走它）、P1b 能力表的引擎可用性、`createForgeCore` 的 methodTable 装配——均共享同一份 store 与记忆文件，优先级不低于 P1。本轮在 5f6e497（含 P2b）基线上回归实跑：core **731**、desktop **519（516 pass + 3 skip）**、ui 665、extensions 131，typecheck 0。

## 本次测试用例变更说明（FORGE-017 / P4b 补断言，2026-12-22）

> 对应 FORGE-017 / P4b（PRD 15 · AC-BG-027、API 14 §7），矩阵见 `test/15_bot_group_topic/coverage-matrix.md` P4b 段。上一轮变更说明见下节。

- **①改了哪些用例**：E2E `packages/forge-ui/e2e/p4bTopic.spec.ts` 由 11 条扩到 **13 条**：新增 P4B-E2E-012（成员行的 Bot 不在群里 → 渲染「已删除成员」，含头像首字母与「不得显示 botId 原文」负向断言）、P4B-E2E-013（同话题慢响应后到，不得覆盖已更新的条目 / 历史游标 / `hasMore`）。矩阵 P4b 段 8 → 10 行、计数 11/11 → 13/13，反向验证表 7 → 9 条。
- **②为什么改**：QA 复测点名两条断言缺口——「已删除成员」分支与旧响应丢弃路径此前无自动化覆盖。补断言时查出**真实缺陷**：话题页组件卸载时未推进请求序号，旧实例的在途响应回来后仍写回共享缓存，把历史游标从 2 拉回 1（切回后重复读旧页），已修复（卸载时推进序号让在途响应失效）。
- **③哪些是回归项**：`useTopicStream` 的缓存复用与分页语义（切回只拉增量、条目按 seq 去重）、`TopicStream` 三态渲染（成员 Bot 名 / 管理员 / 用户）、`ConversationView` 话题流渲染、BotOrgShell 话题页进出会话切换、P3b/P3a 布局与右栏。**实跑（本分支 wt13）**：`npm run typecheck` 4 包 exit 0；forge-ui **683/683**；E2E **55 passed**（P4b 13 + P3b 10 + P3a 8 + sessionTime 3 + freeSession 8 + island 13）；两条新用例均做过「改坏→红→还原→绿」。

## 本次测试用例变更说明（FORGE-017 / P4b QA 返工，2026-12-22）

> 对应 FORGE-017 / P4b（PRD 15 · AC-BG-027~032、API 14 §7），矩阵见 `test/15_bot_group_topic/coverage-matrix.md` P4b 段。

- **①改了哪些用例**：E2E `packages/forge-ui/e2e/p4bTopic.spec.ts` 由 6 条扩到 **11 条**：新增 P4B-E2E-007（历史游标不被实时超前 seq 推过未读页）、008（hasMore 续读 afterSeq 逐页推进）、009（切回乱序：旧响应不覆盖新话题）、010（话题日志非空时无 hero、输入置底不压消息行）、011（App 会话列表直达群话题：目标行/任务行 owner 回退管理员 + 实时 running 转成员 + `subagent/queryList` 首屏恢复）。integration `packages/forge-desktop/test/topicCoreIntegration.test.ts` 新增 **P4-CORE-006**（注入轮看门狗：回灌 custom 轮挂起 → 超时 canceled 恰一次 + abort 真中断 + 话题流可见提示行），harness 增加 `subagentMainTurnTimeoutMs` 注入与 `abortCalls` 计数。矩阵 P4b 段由 6 行扩到 8 行（AC-BG-027 补竞态/空态口径、AC-BG-030 补 App 直达口径、AC-BG-031 补提示行口径），反向验证表由 5 条扩到 7 条。
- **②为什么改**：QA2 复测判「不可签字」，2 条 P1（历史游标被实时事件推过未读页导致漏条；话题流被空会话 hero 与居中输入框覆盖）、2 条 P2（App 直连群话题 owner 回退成 π 且无首屏恢复；watchdog 无验证无可见提示）+ `P3B-E2E-010` 布局不稳。P1/P2 属行为缺口，必须有自动化断言锁死；`P3B-E2E-010` 属测量缺陷，本轮修正后补 1024 重复稳定性检查。
- **③哪些是回归项**：`useTopicStream` 缓存与分页语义、`ConversationView` 空态/hero/输入区布局（普通会话与 Bot 单聊的 `isEmpty` 路径不变）、`App.vue` 会话树与岛 owner 传递（普通会话/Bot 单聊不传 owner，行为不变）、`createForgeCore` 主轮看门狗（普通 `sendMessage` 路径 35 条回归不变）、`topicLog` 写入与 seq 分配、P3b 布局 10 条。**实跑（本分支 wt13）**：四包 typecheck 0；core 841/841、extensions 153/153、desktop 549（546 pass + 3 skip）、ui 683/683；P4B-E2E-001~013 全过；P3b e2e `botOrg.spec.ts --repeat-each=5` 连续两轮 55/55（修复前 QA 实测 45/50、单跑 1 过 4 败）；P3a 8、sessionTime 3、freeSession 8、island 13 全过。

## 本次测试用例变更说明（Bot / 群 / 话题 UI · P3b 二轮返工，2026-12-22）

> 对应 FORGE-010 / P3b（PRD 15 · AC-BG-019~026 + 契约 §8.5），矩阵见 `test/15_bot_group_topic/coverage-matrix.md` UI 段。

- **①改了哪些用例**：E2E `packages/forge-ui/e2e/botOrg.spec.ts` 由 7 条重写为 **10 条**（P3B-E2E-001~010），断言与标题对齐：E2E-001 真改引擎并断言提示文案 + 已有会话引擎徽标不变（`bot/updateBot` 实调参数 + 会话引擎 pi / Bot 引擎 codex 双断言）；E2E-002 真勾到第 13 人断 1011 中文提示且 `createGroup` 调用 0 次；E2E-003 右栏成员=群成员 2 行（群外 Bot 不出现）+ 群页成员角色 + 群记忆条数；E2E-004 归档占位不调 `topic/archiveTopic`；E2E-005 1009 提示 + 重读后错误态复位（重读按钮与错误提示消失）；E2E-006 群话题归档终态（只读、无取消归档、重开仍只读，含 `session.archivedAt` 判定）；E2E-007 普通会话取消归档（`session/unarchiveSession` 实调 1 次 + 参数 + 恢复可写 + 切走再回来仍可写）；E2E-008 建群成功进群页；E2E-009 Bot 单聊可达（实调 `session/createSession {kind:'bot',botId}` + Bot 右栏含指令与私有记忆）；E2E-010 三种右栏 + 归档只读截图 + 1024 字标不压话题头（几何断言改等过渡落位后测量）。unit 新增 **U-BO-007**（空数据防护：后端 `data:null` 时列表按空列表，不让启动期取数崩页面）。覆盖矩阵 UI 段基线由 8 行扩到 10 行（加错误码映射、空数据防护），必测 9/9 → **10/10**，E2E 列回填到后端段 AC 行（AC-BG-001/002/006/007/009/010/012/017）。`docs/test/index.md` 模块 15 行同步（消除「E2E 本轮无（无 UI）」「前端 4 维=无页面」与「前端 6 维全适用」的自相矛盾）。
- **②为什么改**：QA2 复测判「不可签字」，4 个 P1 全部是断言/取数缺陷——①群话题右栏成员取了全量 Bot；②Bot 单聊「新建单聊」是空按钮、会话 kind 写死 plain；③群话题取消归档后重开又只读（服务端只清 session，话题仍 archived，且产品口径已由 PM 裁定为终态）；④E2E-001/002/006 断言远弱于标题与矩阵声称。P2 侧要求右栏三类各有执行、群页补角色与群记忆入口、普通右栏上下文改真实数据、6 个组件补 i18n、事件刷新闭环、只读徽标去重、1024 字标压话题头、建群成功进群页。空数据防护是新引入的必要防线：App 启动期会调 `bot/listBots`，浏览器 mock 未 seed 时返回 `data:null`，不设防护会整页崩（本轮实测踩到，10 条 E2E 全红）。
- **③哪些是回归项**：`ConversationView` 只读 prop 默认 false 的既有对话路径、`InstructionInput` 发送与压缩链路（只加 `archivedReadonly` 缺省不锁）、`bridge.ts` 既有方法与事件、`ipc-contract` 白名单唯一性、Bot/群/话题后端 RPC（core 全量回归）。实跑：typecheck 0；**core 770（769 pass + 1 跨天漂移，见备注）**、extensions 150、desktop 529（526 pass + 3 skip）、ui **672**（665 基线 + 7）；P3b E2E **10 passed**（端口 51742）。**备注**：core `U-MR-017` 期望硬编码 `2026-12-21`，跨天到 22 日必红，主干 `7dbbc4a` 同红，属既有日期漂移（非本轮引入，按团队规则应由独立小修处理，参照 FORGE-012）。

> 对应 FORGE-016 / P4a（PRD 15 §6 群话题运行时 + PRD 03 AC-CV-085），矩阵见 `test/15_bot_group_topic/coverage-matrix.md` P4a 段。

- **①改了哪些用例**：新增 core 单测 **58 条**：`U-P4-MEN-001~008`、`U-P4-CLAIM-001~006`、`U-P4-LOG-001~005`、`U-P4-INJ-001~005、010`（007~009 在 extensions）、`U-P4-DSP-001~013`、`U-P4-BATCH-001~007`、`U-P4-RESTART-001~003`、`U-P4-GATE-001~005`、`U-P4-BOT-001/002`、`U-P4-MSG-001`、`U-P4-RPC-001/002`；其余分组与逐条说明见 `test/15_bot_group_topic/coverage-matrix.md` 的「P4a 返工后补充」表；desktop 假总线集成 **10 条** `P4-INT-001~010` + 装配层集成 **5 条** `P4-CORE-001~005`（两话题不串、requestId 唯一、spawn options、首条消息 @2 人 1 lease/1 订阅/事件不丢、活动事件透传、无 agentId 忽略、回灌轮终态 error 不补发完成、归档后批次不再注入）；探针 `P4-PRB-001`（真实 spawn 工具清单，**未验到**：本机无模型凭据，给 loader 级替代证据）、`P4-PRB-002`（回灌 custom 且起轮、无新 user 条目）。
- **②为什么改**：P4a 首次把「群里 @ 派活、成员跑、结果回灌管理员」接进运行时；@ 解析、认领、日志续号、注入截断、并发闸、批次门闩、计时、归档与重启都是新行为，必须逐点钉住。LOG/INJ/BATCH 的用例在开发中真实先红后修（seq 续号、截断预算、同 tick 双注入）。
- **③哪些是回归项**：core 既有 783 条、extensions 150、desktop 533、ui 665 全量回归；`conversationService` 普通会话/Bot 单聊发送路径（preprocess 只对 group-topic 生效）、`subagentService` 既有 done 门控（成员排除只对标记过的 agent 生效）、`memoryBridge` 注入（无附加块时行为不变）、`FORGE_EVENTS` 唯一性契约测试。反向验证：MEN/CLAIM/DSP/RESTART/GATE 每组改坏一处实跑变红、还原后全绿。

## 更新规则

- 每个 PRD 功能点与 AC 必须映射到至少一条测试设计；覆盖变化更新本索引。
- 测试执行状态（passed/failed 等）不写入矩阵。

## 本次测试用例变更说明（CV-S14 目标可见面，2026-12-18）

> 对应 PRD 03 CV-S14（AC-CV-056~067），完整版见 `test/03_conversation/test-cases-change-log.md`。

- **①改了哪些用例**：`03_conversation/coverage-matrix.md` 新增第 0 步数据关系网（5 实体）/验证关系网（AC-CV-056~064 共 9 条，其中写入类 7 条）/边界契约表（BC-CV-005~009，均标注单测/fixture 或 e2e 测试路径）；新增「CV-S14 主流程」覆盖基线 9 条 AC（056~064）+ unit（U-CV-026~034）+ api（A-CV-017~020）+ e2e 索引（GOAL-E2E-001~008 / SETTINGS-E2E-001）；几何段占位 `AC-GOAL-GEO-001~003` 回填为正式 `AC-CV-065~067`。`e2e.md` 新增「CV-S14 全路径」9 条用例正文 + 覆盖汇总。
- **②为什么改**：QA 评审 P0-1（测试设计缺档、无关系网/变更说明）、R02 配套（PRD 补 CV-S14 后 AC 需回填正式编号）；把 v6.41 已实现的 goal 可见面纳入可核验的测试设计，覆盖 3 个 P0（状态机/设置/终局 details）与相关 P1。
- **③哪些是回归项**：U-CV-028（goalStatus 14 例）、U-CV-029（goalPhase 13 例，含 waiting 映射修复）、U-CV-030（goalChipLabel 6 例）、U-CV-034（goalToolDetails 9 例，含英文前缀剥离）、U-CV-033（piGoalSettings 7 例）、U-GOAL-GEO-001（几何 6 例）、GEOM-E2E-001~007、E-CV-001 发送链路、AC-CV-009（CV-S04 cancelStream）、TE-S05 details 透传；以上均为既有功能，共享同一份数据/通道，优先级不低于 P1。新增项：GOAL-E2E-001~008、SETTINGS-E2E-001、U-CV-027/031/032/039、A-CV-017~020、BC-CV-012；阶段4返工补 AC-CV-061 取消流保护用例（`goalStatusClearGuard.test.ts` 6 条 + `goalStage2AWiring.test.ts` 6 条）。forge-ui 单测最新终值见下方（629）。
- **追加（2026-12-18，状态位隐藏轮次）**：AC-CV-058 口径改为「所有相位显示状态词、不显示自动轮次/∞」，悬停 title 剥掉 automatic 段但保留等待原因；`goalChipLabel.test.ts` / `goalMenuTitle.test.ts` 各 +1 条断言用例（forge-ui 单测 609 → **611**，实跑 611/611）；`goal.spec.ts` E-GOAL-001 与 `goalVisibleSurface.spec.ts` GOAL-E2E-003/004 断言同步；用量摘要（GOAL-E2E-007）与终局卡片（GOAL-E2E-008）不在本次范围、复跑通过。详见 `test/03_conversation/test-cases-change-log.md`。

## 本次测试用例变更说明（CV-S15 目标跟踪面板，2026-12-18，已实现并有实测数字）

> 对应 PRD 03 CV-S15（AC-CV-068~076），完整版见 `test/03_conversation/test-cases-change-log.md`。实现已交付（未提交），实测数字如下。

- **①改了哪些用例**：`coverage-matrix.md` 新增 CV-S15 第 0 步数据关系网（3 实体）+ 验证关系网（9 条 AC、写入类 6 条全挂一跳连带）+ 边界契约表（BC-CV-010/011）；新增覆盖基线 9 条 AC（068~076，含必测/关联验证/边界契约列）+ unit（U-CV-035~038）+ api（A-CV-021/022）+ e2e 索引（TRACK-E2E-001~007）。`e2e.md` 新增 §CV-S15：数据/控制流程图（谁发起→谁执行→看什么→数据往哪走）+ 7 条用例正文 + 覆盖汇总 7 行。`api/03_conversation.md` + `api/index.md` 补 `conversation/getTodoSnapshot` 契约。
- **②为什么改**：用户从 demo 选定方向 B（步骤级）+ 右侧抽屉；产品调研确认复用 rpiv-todo 转录可零改插件源码实现步骤跟踪与重启恢复。需把 CV-S15 的 9 条 AC 纳入可核验的测试设计，重点覆盖步骤全量不隐藏、跨目标归属、重启恢复、降级空态与状态位只显状态词口径。
- **③哪些是回归项**：CV-S14 状态位/操作浮窗（AC-CV-058/059/061）、CV-S11 TodoPanel 可见子集过滤（AC-CV-039）、CV-S05 历史装载（AC-CV-011）、模块 04 IPC 契约、canvasHint 注入、终局卡片与用量摘要（不在本次范围）——均共享同一份数据/通道，优先级不低于 P1，设计断言未改。新增项：TRACK-E2E-001~007、U-CV-035~038、A-CV-021/022、AC-CV-068~076、CV-S15、BC-CV-010/011（均经 grep 确认未占用）。

**实测数字（QA 返工 + 中文化 + env 钉根 + 标题字号迁移后）**：forge-ui **629/629**、forge-core 609/609、forge-extensions 109/109、forge-desktop **488 tests / 482 pass / 3 fail / 3 skipped**（3 条存量）；typecheck exit 0；E2E TRACK-E2E-001~007 7 passed、`goalVisibleSurface` **9 passed**、五 spec 合并 48 passed。实现口径变化：状态位操作浮窗并入抽屉底部，完成/清除后抽屉自动收起；已适配 pi-goal 0.58.3 状态串（`tok left`/`tok over`/`token limit`/`paused*` 等，旧格式兼容），引导仅对 active/tok left 注入；无 todo 时不渲染步骤区/引导文案；终局工具摘要去 `Goal complete:` 等英文前缀、完成报告默认中文模板（分节为标准字号加粗正文、非 Markdown 标题；旧默认自动升级、用户自定义 template 优先）；主进程启动钉根 `PI_CODING_AGENT_DIR` 使模板与 `continuationLimits` 与 pi-goal 同根（路径已打通，真实报告待真机验收）。历史数字：625/472（返工前）、627/472（QA 返工后）、629/481·475（中文化后）、629/484·478（env 钉根后）、629/488·482（标题字号迁移后）均为旧快照，当前为 629/489·483。

**追加（2026-12-19，启动 env 钉根修复）**：新增用例 U-CV-040（`piRuntime.test.ts` +3 条 `applyForgeAgentEnv`：未设置写入 / 已设置保留 / 路径原样且不碰 `PI_MEMORY_DIR`），挂 AC-CV-064；回归项 `piRuntime.test.ts` 原 6 条、desktop 全量 484、typecheck、`git diff --check`；本轮改的是主进程 env 接线，mock e2e 不经 `main.ts`、不纳入验证。详见 `test/03_conversation/test-cases-change-log.md`。

**追加（2026-12-19，完成报告标题字号迁移）**：`piGoalSummaryTemplate.test.ts` 更新标题断言并 +4 条迁移用例（旧默认升级 / CRLF 升级 / 用户自定义保留 / 已是新默认不改写），共 12 条，归 U-CV-039；desktop 由 484 → **488**（482 pass / 3 存量 fail / 3 skipped）；回归项为模板落盘、pi-goal.json 读写、desktop 全量、typecheck。

**追加（2026-12-19，Goal 气泡顺序修复）**：新增用例 U-CV-041（`loadPiSessionHistory.test.ts` +1：system 消息不得渲染成无名字工具行，用户 Goal 消息必须在工具行之前），挂 AC-CV-011；desktop 由 488 → **489**（483 pass / 3 存量 fail / 3 skipped）。`e2e.md` / PRD 已评估，无需调整（缺陷在 desktop 历史加载层，mock e2e 不经过该层；无 AC 口径变化）。详见 `test/03_conversation/test-cases-change-log.md`。

**追加（2026-12-21，CV-S15 改为顶部灵动岛）**：PRD CV-S15 由「右侧抽屉」重写为「顶部灵动岛」（统一容器 + 等宽行 + 手风琴；条目：需处理请求 → 目标 → 任务；替换右侧抽屉、输入框上方 TodoPanel、AskUserQuestionPanel、GoalDialog 四处旧入口）。测试设计同步重写第 0 步业务关系网（数据关系网 9 实体、验证关系网 17 条 AC，写入类全挂一跳连带，覆盖率 100%）、边界契约新增 BC-CV-012/013；覆盖基线扩到 **AC-CV-068~084**；新增 unit（U-CV-042 `islandEntries.test.ts` 行构建与可见性、U-CV-043 `islandAsk.test.ts` 12 例、**U-CV-044 行摘要执行者归属 4 例**）、api（A-CV-023 `goal/uiReply` 契约）、e2e（ISLAND-E2E-001~**010**）；旧 TRACK-E2E-001~007、TODO-E2E、抽屉几何用例的去向已在 `e2e.md`「旧用例去向」表逐条登记。**数字（2026-12-21 定稿后实测）**：forge-ui **665/665**、forge-core **609/609**、forge-extensions **109/109**、forge-desktop **502 tests / 499 pass / 0 fail / 3 skipped**；`island.spec.ts` **13 passed（46.3s）**、五个相关 spec 合并 **49 passed（1.8m）**、`islandEntries.test.ts` **14/14**；ISLAND-E2E 已登记 002b / 004b / **010**，008 几何断言已收紧（居中/宽度/不压按钮/内部滚动）；**执行者归属已按最终实现登记**（AC-CV-084 + ISLAND-E2E-010 + U-CV-044：只在行摘要标、请求行不标、展开卡不展示人、不做岛顶头像条）；后续如再变以最终为准。详见 `test/03_conversation/test-cases-change-log.md`。

## 本次测试用例变更说明（P2c 记忆写工具 + 自动复盘 + 返工，2026-12-21）

> 对应 FORGE-008 / P2c（契约 §3.6.2、§3.6.4、§3.6.9、§8.7），矩阵见 `test/12_memory/coverage-matrix.md` 主覆盖基线（段二）。

- **①改了哪些用例**：`12_memory/coverage-matrix.md` 把原「P2c 增补」52 行**并入主覆盖基线**（段二），补「必测 / 关联验证 ID / 边界契约 ID」三列，状态行改为「P2c 已实现并返工」，第 0 步数据关系网补写工具三路径 / 复盘写回 / 游标 / 模型调用 / 转录（含一跳连带），验证关系网补 7 条写入类 AC，风险表补「后台复盘」与资源生命周期（15s 超时 + 单飞释放），新增 BC-01~07 边界契约表。新增测试文件 4 个 + `piMemoryReview.test.ts` 1 个（原 52 条：U-MT-001~018 / U-MR-001~021 / U-RC-001~008 / U-RT-001~005）。**返工新增 16 条**：U-MR-022~027（>4000 条回夹 / seq 不连续 / 15s 超时 / 省略号计入上限 / 现有记忆围栏 / 复盘 1008）、U-MEM-118~121（全 pinned 1008 两文件不变 / 移无可移 / 只移旧条目 / 满额边界）、U-MT-019（remember 1008 回执）、U-RV-001/002（by 全作用域 / 超时信号透传）、U-RV-003/004/005（二轮返工：生产装配真起复盘 / 失败重试与清计时 / 装配层 15s 超时）。
- **②为什么改**：P2c 是新增能力，P1a 矩阵当时明确列为「P2/P2b 未实现，无用例」，实现后必须落成可核验设计；QA 独立复测又指出三条 P1（游标按 `lines.length` 回夹导致重复读、缺 15s 超时、测试设计门禁未过），PM 追加 memoryStore 溢流规则（只移本次未触碰旧条目、移无可移 1008 且两文件字节不变）与三条 P2（记忆列表进围栏、by 全作用域、省略号计入上限）。本轮按 `gen-doc-test-cases` 并入基线并补齐深度门禁，全部写成自动化断言。
- **③哪些是回归项**：`memoryFormat` / `memoryStore` / `memoryService` / `memoryMethods` 既有 42 条（P1a）、`memoryBridge` 注入 22 条（U-MB-001~022，P1b）、`piGoalSettings` / `goalPromptFilter` / `readLatestGoalState`、`createForgeCore` 装配；均共享同一份 store / 转录 / 作用域解析，优先级不低于 P1。**回归实跑（2026-12-21，本分支，二轮返工后 rebase 到 67cb004）**：forge-core **770/770**、forge-extensions **150/150**、forge-desktop **529 tests / 526 pass / 0 fail / 3 skipped**、forge-ui **665/665**；四包 `npm run typecheck` 全过。

## 本次测试用例变更说明（P3c pi-memory 清理 + 旧记忆只读入口 + 自动复盘开关 + P2 收尾，2026-12-21）

> 对应 FORGE-011 / P3c（契约 §1.3、§3.6.4、§3.6.6、§3.6.9），矩阵见 `test/12_memory/coverage-matrix.md`。

- **①改了哪些用例**：`12_memory/coverage-matrix.md` 增补 P3c 覆盖行（旧记忆只读列表/读取/越界/大文件、自动复盘开关即时生效、子代理 agent 模板两项闸、group-topic 1007/1003、归档事件仅切换时发）；新增 `legacyMemory.test.ts`（U-LM-001~005）、`memberAgentFile.test.ts`（U-MA-001~003）、`memoryService.test.ts` 的 U-MEM-209/210、`memoryReview.test.ts` 的 U-MR-028、`sessionKind.test.ts` 的 U-SM-026~028、`sessionKindHandler.test.ts` 的 A-SM-014。
- **②为什么改**：P3c 新增四个 RPC（旧记忆只读两入口 + 设置读写两入口）与开关即时生效语义；pi-memory 退出后成员子代理与普通会话都不该再拿到 `memory_*` 工具；group-topic 建会话补两条只读/冲突门禁；归档事件改为仅状态切换时发，避免重复事件。旧记忆入口属于安全边界（路径穿越、白名单、大文件），必须单测锁死。
- **③哪些是回归项**：`memoryBridge` 注入与写工具（U-MB）、`memoryStore` 溢流（U-MEM-101~121）、自动复盘（U-MR-001~028）、会话归档只读门禁（U-SM-021~025 / A-SM-012/013）、推荐清单与启动更新（`startupUpdate.test.ts`、`shellProbe.test.ts`）、`piRuntime` 的 `applyForgeAgentEnv`。**实跑（本分支，rebase 到 7dbbc4a 后）**：forge-core **783/783**、forge-extensions **150/150**、forge-desktop **533 tests / 530 pass / 0 fail / 3 skipped**、forge-ui **665/665**；四包 `npm run typecheck` 全过。



- 功能点设计覆盖率 = 已覆盖功能点 / 总功能点 × 100%
- 风险维度设计覆盖率 = 已覆盖适用维数 / 适用维数 × 100%
- 必测场景设计覆盖率 = 已分配必测场景 / 必测场景总数 × 100%

**必测场景口径**：必测场景 = P0 场景 + 写入/删除/审批/状态流转/权限/幂等/数据一致性类 + 一眼可见问题维度场景（页面健康/视觉布局/状态渲染/后端健康/集成完整性等，见 contract §B）。

说明：当前各模块“必测场景覆盖 100%”= 所有必测类 AC 均有测试设计，非“逐行有必测标记列”；按增强后的 contract，各矩阵应逐步给覆盖行标“必测=是/否”以可审计（随 F2/F3/F4 更新落地）。
