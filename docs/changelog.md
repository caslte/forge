# 变更日志

## v6.68（E-CE-17 字体计时假红 / E-CE-29 批量偶发，FORGE-033）

> 来源：FORGE-033（中风险），基线 `e76b584`，分支 `dev-v0.3.0-wt25`。只改测试与文档，不改产品代码。

### E-CE-17 字体 URL 来源（`codeExplorer.spec.ts`）

- 根因：用例从 `performance.getEntriesByType('resource')` 找 woff2 URL；Chromium 实测字体请求（woff2 200、`document.fonts` 里 FontFace loaded）不一定留 resource timing 条目，于是假红在「产物里没找到 latin 切片」。
- 修法：URL 改从应用自己的 `@font-face` 规则（CSSOM）取 latin 切片；后续断言原样保留（FontFace 真加载、特征字宽 151.2、与通用等宽不同、400/600/700 墨量递增、零 CDN）。

### E-CE-29 批量偶发（`codeExplorer.spec.ts`）

- 根因：右键落点按行号列几何估算（`.cv-lc` 左 + 40px），只保证「大致在代码区」而不保证在选区内；批量负载下点落在选区外时，mousedown 会清掉 Ctrl+A 选区，contextmenu 读到空选区，浮窗不弹。
- 修法：新增 `selectionSpot`，从当前选区的 client rects 里挑一个完整在视口内的矩形取中心右键；无选区的第二段仍用原 `visibleCodeSpot`。断言未放宽、未加 sleep。

### 证据

- 修前整批：codeExplorer 全套 1 failed（E-CE-29）/ 47 passed / 2 skipped；单跑 E-CE-29 5/5 过（批量条件下才复现）。
- 修后：整批连跑 2 次均 48 passed / 2 skipped；E-CE-17 ×5、E-CE-29 ×5 全过；6 个相关 spec 整批 113 passed / 2 skipped / 0 红。
- 四包 typecheck 0；单测 core 857 / desktop 556（553+3skip）/ ui 701 / ext 153 / scripts 9。

## v6.67（v12 复验缺陷：私有记忆错误态未复位 / 长消息滚到岛下，FORGE-032）

> 来源：FORGE-032（中风险），基线 `28c4449`，分支 `dev-v0.3.0-wt24`。v12 真实浏览器复验发现 C-03 与 E-06。

### C-03 Bot 私有记忆 1009 冲突后错误提示残留（`BotSettingsPanel.vue`）

- 根因：`selectBot` / `loadMemory` 切换 Bot 时不清 `hint` / `hintTone`，上一个 Bot 的 1009 错误一直显示。
- 修复：`selectBot` 切换时清空提示并复位 `hintTone`；保存成功提示不受影响（不切换不丢）。

### E-06 长消息滚动后钻到灵动岛下面（`ConversationView.vue`）

- 根因：消息区顶部留白用的是内容 `paddingTop`，列表滚动后消息会滑到岛下面（岛半透明模糊，正文透出来）。
- 修复：留白改到滚动容器本身 `marginTop`（`paddingTop` 置 0），消息可视区从岛底之下开始，滚动内容被容器裁掉，不再钻到岛下。

### 测试与文档

- 新增 `ISLAND-E2E-013`（v10 同款长 Markdown + ask 自动展开：1280/1024 可见区无遮挡、滚回顶部原始矩形不相交、不压顶栏按钮、无横向溢出）与 `P3B-E2E-020`（1009 后切走再切回：提示复位且重读新内容）。
- `ISLAND-E2E-008` 的留白量法与分支判断改按滚动容器 `marginTop` / 主行顶（公式不变）。
- 同步 `docs/test/03_conversation/e2e.md` 与 `docs/test/15_bot_group_topic/coverage-matrix.md`。
## v6.66（群创建 / 建话题 / 群设置保存的响应式数组跨 IPC 克隆失败，FORGE-031）

> 来源：FORGE-031（中风险），基线 `28c4449`，分支 `dev-v0.3.0-wt23`。v11 真实浏览器复验发现 D-02 新建群、D-04 群页「开始一个任务」、D-13 群设置保存在提交时报 `An object could not be cloned.`，RPC 根本没发出；同一 payload 直调 RPC 成功。

### 根因与修复

- 根因：`window.forge.invoke` 经 contextBridge 结构化克隆，Vue 响应式数组是 Proxy，不可克隆。三处提交入参直接传了 `ref<string[]>` 的 `.value`。
- 修法（与 `NewGroupInline.vue` 既有写法一致）：
  - `GroupCreateDialog.vue`：`members: [...selected.value]`
  - `GroupPage.vue`：群设置保存 `members: [...editMembers.value]`；建话题 `participants: [...editMembers.value]`
- 不改 IPC 协议、不改 core/RPC/schema/methodNames。

### 测试与文档

- `botOrg.spec.ts` 新增 `P3B-E2E-012/013/014`：在 mock seed 里对入参做 `structuredClone` 复现真实 IPC 边界，断言三处提交都能克隆、数组内容正确、流程真正走通。
- 反向验证：三处浅拷贝同时还原为 `.value` → 三条用例全红（payload 未到达）；恢复后 14/14 全绿。
- 同步 `docs/test/15_bot_group_topic/coverage-matrix.md`、`docs/test/index.md`。

## v6.65（1024 右栏展开时灵动岛遮挡顶栏按钮，FORGE-028）

> 来源：FORGE-028（中风险），基线 `28f3326`，分支 `dev-v0.3.0-wt22`。v4 复验 E-07 发现 1024×768 + 右栏展开时岛与顶栏按钮相交；B-12「暂停 3.5s 仍 active」经 QA2 复核为非法 seed 误报（缺 startedAt/updatedAt/baselineTokens，合法 seed 下点暂停 3s 后 status=paused），本卡不为此改产品代码。

### 修复（会话视图的 `measureIslandAnchors`）

- 根因：左右对称边距被「岛最小可用宽度 240」截断后，岛仍按会话主行居中，左侧按钮（1024 下的「多窗口」）落在岛矩形内。
- 修法：先按原对称公式计算；若推算出的岛矩形仍与任一顶栏按钮相交，且左右各自的安全边距 + 最小宽度放得下，则改用非对称边距（左右各满足 12px 间隙）就地让位；放不下则退回原逻辑。可行时仍保持水平居中（ISLAND-E2E-008 断言不变）。

### 测试与文档

- 新增 `ISLAND-E2E-012`（1024×768 + 右栏展开：岛不与任何 `.app-toolbar-btn` 相交、无横向溢出）；island 套件 15/15。
- 同步 `docs/test/03_conversation/e2e.md`。
## v6.64（斜杠命令清单加载修复，FORGE-027）

> 来源：FORGE-027（中风险），基线 `28f3326`，分支 `dev-v0.3.0-wt21`。阶段 3 复验 B-07：FORGE-025 后浮窗能弹，但一直停在「正在加载命令…」≥5s 无命令、无法回填。

### 根因（`packages/forge-desktop/src/pi/slashCommandResources.ts`）

- 轻量资源查询走 `DefaultResourceLoader.reload()`，其中 `DefaultPackageManager.resolve()` 会解析 settings 里配置的 npm 扩展包；沙箱内包未安装时直接执行 npm 安装，冷启动实测 40–60 秒，UI 等不到清单。

### 修复

- 给轻量 loader 传入过滤后的 settings 视图（`settingsWithoutInstalls`，Proxy 全量转发真实 `SettingsManager`）：已安装扩展包的 skills/模板照常收集，缺失包跳过、不触发 npm 安装；local 来源原样保留。
- 单次扫描 2 秒超时兜底为空清单（不挂住输入，AC-CV-033；超时后丢弃该 loader，结果不缓存不复用）；成功结果按 cwd 缓存 30 秒，重复触发浮窗不重复扫盘。

### 测试与文档

- 新增 4 条单测（`packages/forge-desktop/test/pi/slashCommandResources.test.ts`）：缺失包配置不触发安装且 2 秒内返回、已安装扩展包内 skill 仍被收集、reload 永不返回时超时降级、同 cwd 缓存复用（不同 cwd 重新加载）。
- 真实 Electron 探针（隔离沙箱、无头、非桌面模式）：临时还原包解析时 2023ms / 0 条命令；修复后首次 100–118ms / 22 条，第二次 5ms（缓存）。
- 同步 `docs/api/03_conversation.md` §9 与 `docs/test/03_conversation/coverage-matrix.md` CV-S08 说明。
- 返工（QA2 复核后）：原实现清空全部 packages 会丢失已安装包内的 skills/模板（P1），且手写 6 方法假对象有崩溃风险（P2）；现改为只过滤缺失包 + Proxy 转发 + 超时隔离。

## v6.63（会话输入与灵动岛复验缺陷，FORGE-025）

> 来源：FORGE-025（中风险），基线 `b3795a8`，分支 `dev-v0.3.0-wt20`。阶段 3 真实浏览器复验确认：B-07 切会话后首次输入 `/` 不弹命令浮窗；B-12/E-06 本地 transcript 里 goal/status 正常但灵动岛不显示目标行。

### 斜杠命令浮窗不等 RPC（`InstructionInput.vue`）

- 根因：首个 `/` 会 `await conversation/getSlashCommands`，该资源扫描冷启动实测可耗 41–61 秒，浮窗被卡在 await 之后才出现（复验 10 秒等待内为空）。
- 修复：检测到斜杠上下文先开浮窗，再异步拉清单；返回后用同一光标位刷新过滤结果。清单加载中显示「正在加载命令…」（新增 `input.slash.loading` 中英文案），不再误报「无可用命令」。

### 灵动岛目标行由快照兜底（`ConversationView.vue` / `islandEntries.ts` / `useGoalState.ts`）

- 根因：`islandGoals` 只读实时 `goal.statusChanged`；打开已有会话时 pi-goal 不会再推一次状态，而宿主已经从转录读到 `goal/status` 快照 → 岛只剩任务行。
- 修复：新增纯函数 `goalStatusTextFromSnapshot`（`usage_limited`→`usage`、`budget_limited`→`budget`，空值→null），实时状态串缺失时用已取回的快照状态兜底；**清除抑制期（AC-CV-061）不兜底**，新增 `goalSuppressedOf` 防止旧快照把已清除的目标行复活。

### 测试与文档

- 新增：ui unit `goalStatusTextFromSnapshot`（islandEntries）、E2E `TSC-E2E-006`（getSlashCommands 延迟 2.5s：浮窗 ≤1s 出现 + 加载中 + 返回后可选中回填）、`ISLAND-E2E-011`（只种 goal/status + todo 快照、不发 goal.statusChanged：目标行/任务行并存且可展开目标全文）。
- 反向验证 2 组红→绿：去掉快照兜底 → ISLAND-E2E-011 红；把开浮窗移回 await 之后 → TSC-E2E-006 红。
- 同步 `docs/test/03_conversation/e2e.md`（TSC-E2E-006、ISLAND-E2E-011 行）。
- 证据：四包 typecheck exit 0；单测 core 856 / ext 153 / desktop 549+3skip / ui 700 / scripts 9；全量 E2E 329 passed / 2 skipped，剩余 3 条为既有环境/偶发（E-CE-17 字体环境基线红，E-CE-29、E-CA-006 单跑通过）；ISLAND-E2E-004 曾因兜底复活被挂红，修后连跑 3 次全过。
## v6.62（阶段 3 复验缺陷修复：群话题主链 D-01/D-06/D-07，FORGE-024）

> 来源：FORGE-024（中风险），基线 `b3795a8`，分支 `dev-v0.3.0-wt19`。阶段 3 真实浏览器复验 + QA2 复测确认的三个产品缺陷。

### D-01 一步建群成功但浮层不关 / 无项目工作目录必填

- **根因**：`group/createGroup` 发 `group.changed` → `App.vue` 的 `loadBotOrg` 把群列表填非空 → `NewSessionDialog` 的 `hasGroups` 翻真，卸载 `NewGroupInline`；Vue 3.5 的 `emit()` 对已卸载实例直接返回，`created` 事件丢失，浮层不关。
- **修复**：`NewSessionDialog.vue` 加 `inlineCreating` 锁（`NewGroupInline` 提交开始时 `emit('creating')`），就地分支保持挂载直到 `created` 发出；浮层关闭时复位。
- **无项目工作目录**：`GroupService` 构造器新增可选 `defaultWorkDir`，`create()` 在 workDir 未传/空白时回落；`createForgeCore` 注入 `() => ensureFreeWorkspaceDir(agentDir)`（`<userData>/free-workspace`，惰性创建）。`NewGroupInline` 无项目时留空并省略该字段提交，不再报「工作目录不能为空」；显式 null 或非法路径仍 1001。

### D-06 群话题右栏「成员 0」/ D-07 群话题 @ 候选为空

- **根因**：会话列表直达群话题路径（非 `BotOrgShell`）在 `App.vue` 渲染 `ConversationView` / `RightSidebar` 时没传群、话题、成员与 @ 候选。
- **修复**：`App.vue` 补 `appCurrentGroup` / `appCurrentTopic` / `appGroupMembers` / `appMentionCandidates`（口径与 `BotOrgShell` 一致：成员取 `group/getGroup`，@ 候选 = participants ∩ 群成员且不含管理员），并接到两个组件。

### 测试与文档

- 新增 `U-NSG-009`、`U-GRP-011`、`NSG-E2E-007/008/009`；反向验证 4 组红→绿。
- 同步 `docs/prd/15_bot_group_topic.md`、`docs/test/15_bot_group_topic/coverage-matrix.md`、`docs/test/index.md`。

## v6.61（主区「新会话」按钮改开新建浮层，FORGE-023）

> 来源：FORGE-023（低风险），基线 `9c7bfc1`，分支 `dev-v0.3.0-wt18`。用户 2026-12-23 真实浏览器验收记录 A-02：主区顶部「新会话」只弹 tooltip，不开浮层。

### 入口修复（`App.vue`）

- `app-toolbar` 的「新会话」按钮 `@click` 由 `onCreateSession()` 改为 `newSessionOpen = true`，与左栏「＋」同弹 `new-session-overlay`（三页签：普通会话 / Bot 单聊 / 群话题）。
- 「草稿态」入口不丢：浮层内「快速草稿」按钮仍走 `quick-draft` → `onCreateSession()`；`data-onboarding="newsession"` 锚点、tooltip 与样式均未动。
- 受影响的旧 E2E（branchBadge / contentWidth / conversationHistoryTimeline / freeSession / session / slashCommands / thinkingLevel）由「点按钮即草稿」改为「点按钮 → 浮层内快速草稿」，语义不变；新增 `P3A-E2E-010` 断言主区按钮开浮层、三页签齐全、不建会话、左栏「＋」不回归。

## v6.59（Bot 单聊身份与私有记忆注入，FORGE-021）

> 来源：FORGE-021（中风险），基线 `9c7bfc1`，分支 `dev-v0.3.0-wt16`。用户反馈 Bot 不知道自己的名字和身份信息（实机 Bot「祐」单聊问「你是谁」答「我是 SubQ Savant」）；根因是 `extraSystemBlocks` 只为群话题管理员返回身份块，Bot 单聊返回空数组。

### 修复

- `@forge/core` 新增 `buildBotIdentityBlock({ name, role, instructions })` 与 `BOT_IDENTITY_MAX=2000`：`<!-- forge-bot-identity -->` 标记 + `## 你的身份`（名字、非空角色）+ `## 私有指令`（非空时）+ 身份回答口径；整块截断并标注，空 role 不填空括号。与群话题的 `<!-- forge-topic-context -->` 严格分开。
- `createForgeCore` 抽出 `sessionExtraSystemBlocks(store, piSessionId)` 供生产回调与单测共用：`topicIdOfSession` 为 null 时查 `store.getSession`，`kind='bot'` 且 `botId` 存在则取 `store.getBot(botId)` 返回身份块（每轮现算）；普通会话仍为空；群话题管理员身份块/群公告/工作目录约定行为不变。
- 私有记忆通路核对：`createMemoryBridgeOptions` 的 `resolveScope` 已把 Bot 单聊锁到 `{kind:'bot', botId}`，`memoryBridge` 每轮注入 `<userData>/memory/bots/<botId>/MEMORY.md` 并注册 `remember/forget/recall`，本轮补真实注入与读写回查测试证明生效、不串 user/group。不新增 RPC、不改工厂 API、不改 UI。

### 测试与文档

- 新增单测 5 条：core `topicPrompt.test.ts` U-BOT-ID-001~003（含名字/角色/指令、空 role、超长截断）；desktop `createForgeCore.test.ts` U-BOT-ID-004~005（Bot 身份块隔离、普通会话空、群话题不混、真实 system prompt 注入 + 私有记忆落盘/注入/recall/forget 刷新）。反向验证 3 组红→绿（关 Bot 分支、去长度上限、空 role 强填括号）。
- 同步 `docs/prd/15_bot_group_topic.md`（AC-BG-037）、`docs/test/12_memory/coverage-matrix.md` 与 `docs/test/15_bot_group_topic/coverage-matrix.md` 变更说明。
- 证据：typecheck 四包 exit 0；全工作区 build exit 0；单测 core 856 / ext 153 / desktop 549+3skip / ui 691 / scripts 9；相关 E2E `botOrg + p4bTopic` 24/24 通过。
## v6.60（新会话浮层内一步拉群，FORGE-022）

> 来源：FORGE-022（中风险），基线 `9c7bfc1`，分支 `dev-v0.3.0-wt17`。

### 新会话 → 群话题 → ＋ 新建群（`NewSessionDialog.vue` / 新增 `NewGroupInline.vue`、`newGroupInline.ts`）

- 无群时不再「去新建群」跳群管理页：就地选 pi 管理员 + ≥1 成员 + 第一句话，一次提交 `group/createGroup` → `group/createTopic`（用返回的 groupId）→ 首条消息 → 直接进入群话题。
- 群名自动生成并去重，公告为空，工作目录默认取第一个项目（仅无项目时要求填写）——群名/工作目录不再挡路。
- 校验（管理员 / 成员 / 上限 12 / 第一句话 / 工作目录）给中文提示；建话题失败删除刚建的群，不留半建群；已有群仍走原选群建话题流程。
- 不新增 RPC、不改 `group/createGroup` 校验、不动 `App.vue` 与 core/desktop。

### 测试与文档

- 新增 ui unit U-NSG-001~006（`test/newGroupInline.test.ts`）与 E2E NSG-E2E-001~004（`e2e/newSessionGroup.spec.ts`）；反向验证 3 组红→绿。四包：core 853、extensions 153、desktop 550（547+3skip）、ui 697。
- 同步 `docs/prd/15`（AC-BG-038；021 已占 037）、`docs/test/15_bot_group_topic/coverage-matrix.md`、`docs/test/index.md`。

### QA2 复测返工（同日）

- **P1-1**：建话题成功后**立即**切会话，首条消息改为非阻塞发送（真实 pi 适配器会 await 整轮回复，不能把用户卡在「创建中…」）；新增 `NSG-E2E-005`（send 延迟 2.5s，浮层 1s 内必须关）。
- **P2-1**：自动群名按 60 字上限生成（与服务端 `GROUP_LIMITS.name` 一致，先为「等 N 人」/（N）后缀留预算），长 Bot 名不再撞 1001；新增 `U-NSG-007/008`。
- **P2-2**：`createGroupTopic` 直接 reject 时同样 `deleteGroup` 回滚（失败才附「请在群管理页清理」）；新增 `NSG-E2E-006`。
- 文档笔误（回归 E2E 条数）已按实际更正。ui 单测 697 → 699。
## v6.58（左栏三线改回单页分区，FORGE-020）

> 来源：FORGE-020（中风险），基线 `4d8c75b`，分支 `dev-v0.3.0-wt15`。用户反馈左栏被做成「会话 / Bot / 群」三个互斥页签，与原型 `prototypes/bot-org-v2.html` 的单列分区不符，本次改回。

### 左栏单页分区（`App.vue` / `BotOrgSidebar.vue` / `app.ts`）

- 删除 `botorg-scope` 三页签与 `botOrgScope`，左栏改为**一个滚动区、四段同屏**：项目会话（含项目/任务分段与项目树）→ Bot 单聊（Bot 行 + 其最近会话，默认 3 条可展开更多）→ 群（群行 + 进行中话题）→ 已归档（折叠）。分区顺序与视觉以原型 `navListHTML()` 为准。
- 左栏**只有一个搜索框**（`sidebarSearch` 120ms 防抖），一次命中三线；三线都没命中才出整栏空态，任一段有命中就照常显示该段。
- 三类归档（普通会话 / Bot 会话 / 群话题）合并成同一段折叠，计数互不重复（话题按 topic 记一条，其会话不另计）；归档行显示名与项目树一致（`会话 <末6位>`），搜索复用同一口径；归档行只读，点行进对应会话。
- 群行右侧显示「N 人」（与原型 `navListHTML()` 一致）；群成员数来自 `bot/listGroups` + `group/getGroup` 既有数据，无新增 RPC。
- 整栏一个滚动容器（`.sidebar-sections`），项目树不再自滚，避免双滚动条；`ProjectTree` 始终挂载，展开/折叠/选中状态不因分区改造丢失。
- 三线数据首屏拉取一次 + 既有事件增量刷新（不再靠切页签触发）；`NewSessionDialog` 内部三页签原样保留（创建表单，不是页面模式）。
- 壳（Bot/群）开着时点左栏 Bot 行：先收壳再进新会话（`onBotOrgCreated` 补 `botOrgOpen.value = false`），不再出现「点了没反应、只白建空会话」。

### 测试与文档

- E2E 选择器全面同步：P3a 9 条（新增 P3A-E2E-009 壳开着点 Bot 行 + E2E-004 归档会话同名可搜回归）、P3b `selectSession` 助手、P4b `setupTopicApp` + E2E-011、tooltip 2 条滚动容器；`mock-bridge` 新增 `emitGlobal` 供测试触发全局刷新事件。
- 同步 `docs/prd/02_session_management.md`（P3a-补注记）、`docs/test/02_session/coverage-matrix-p3a.md`（FORGE-020 变更记录 + 反向验证 + 回归实测）、`docs/test/index.md`。
- 证据：`_pm/forge/evidence/P3a-single-page-20261223/` 15 张 1440/1024 截图；四包 typecheck 0，单测 core 853 / ext 153 / desktop 547+3skip / ui 691，P3a 9/9、P3b 11/11、P4b 13/13、P5a 6/6、tooltip 2/2；全量 E2E 除既有偶发（`E-CE-17` 字体环境问题、`E-CE-29`、`ISLAND-E2E-004`、`E-CA-006`，均在基线主干同现或单跑通过）外全绿。
- QA2 复测返工另关闭：P1 归档搜索名口径不一致、P2 壳开着点 Bot 行无反馈、P2 构建根因更正、P3 死 i18n 键删除与群行「N 人」。

## v6.57（P5a QA2 复测返工：5000 信封 + 归档一致性补强）

> 来源：FORGE-019 / P5a 的 QA2 独立复测（2×P1 阻断 + 2×P2 + 1×P3），基线 `86a547b`。

### 落盘异常不再让 UI 卡死（P1-2）

- `topic/archiveTopic` 捕获 `saveTopic`/`saveSession` 抛错并转 **5000 失败信封**（原先异常直接 reject 穿到 IPC，UI 会停在「归档中」直到 60s 兜底）。
- UI 侧：归档调用再兜一层 catch（传输层 reject 也转 5000），5000 走行内错误 + **重拉话题校正**（真实归档状态以重拉为准）；1008 等其它错误不触发重拉。
- 修复既有回归红：`P3B-E2E-004` 仍是旧「P5 占位」断言，与真入口冲突 → 改写为「点开归档对话框、确认前不调用 `topic/archiveTopic`」。

### 归档一致性补强（P2-2）

- `memoryAppended` 改为幂等口径：群记忆里已有该话题的 archive 条目即为 true（空结论也要对账，不再一律 false）。
- 归档落盘改用**归档钩子之后**重读的记录：此前用旧快照会把钩子释放的认领（`topics.claims`）覆盖回去，成员停了认领却还在。
- 补用例：saveSession 失败后的 1007 分支 best-effort 补偿（会话归档时间补齐）。

### 测试与文档

- core P5-INT-001~012（+3）、ui U-P5-FLOW-012（+1）、E2E P5-E2E-001~006（+1）；`P5-INT-006` 改接真运行时（断言成员 stopped + 认领释放）；P5-E2E-001 补「继续新话题开建话题框且不预填」与「输入禁用 + 只读条」。
- 反向验证 3 组 → 6 组红→绿。同步 `docs/prd/15`（AC-BG-034/035）、`docs/api/14`（5000 + memoryAppended 口径）、`docs/test/15_bot_group_topic`、`docs/test/index.md`。
- 收口（QA2 点名的 P3 小尾巴，仅文档）：矩阵与索引的汇总数字改为按实际——功能点 **36/36**（AC-BG-001~036 全覆盖，已逐条核对 PRD；旧「20/20」只算了后端段，漏 P3b 8 条与 P4b 6 条）、UI 段必测 **14/14**（P3b 10 + P5a 4）、E2E **17 条**（P3b 11 + P5a 6）。

## v6.56（P5a 归档主流程：完成并归档真入口 + 并发/半归档一致性）

> 来源：FORGE-019 / P5a（设计 v2 `P5-design-20261222.md` 评审冻结），基线主干 `f011859`。

### 完成并归档（`TopicHeader.vue` / `ArchiveTopicDialog.vue` / `useArchiveFlow.ts`）

- 「完成并归档」从占位接成真入口：确认对话框手填结论（可空）→ `topic/archiveTopic` → 只读归档 → 返回群页/继续新话题；取消不改状态、busy 防重、1007 收敛、1008 分类（`conclusion-too-long` / `memory-full`）、60s 兜底可关闭（RPC 后台继续）。
- 归档后话题头展示单行结论（可展开）；已归档按钮 `aria-disabled` + toast；1024 窄窗结论行不压话题头。
- 群页「继续新话题」直接打开建话题框（`GroupPage.openCreate`），不自动新建、不预填。

### 归档一致性（`topicService.ts` / `topicMethods.ts`）

- `TopicService.archive` 按 topicId 串行（锁内重查 state，第二次 1007），修复并发归档双写群记忆并互相覆盖 conclusion。
- 写记忆前按 `source: archive` + `topic: <id>` 对账：命中跳过 append，修复「记忆已写、saveTopic 失败」的半归档，重试不双写；`saveSession` 失败 best-effort 修复。
- `TopicResult` 失败变体加可选 `data`，1008 带 `reason` 透传到 RPC。

### 测试与文档

- 新增 P5-INT-001~009、U-P5-FLOW-004/005/006/007/010/011、P5-E2E-001~005；反向验证 3 组红→绿。四包：core 850、extensions 153、desktop 550（547+3skip）、ui 690。
- 同步 `docs/prd/15`（AC-BG-023 改写 + AC-BG-033~036）、`docs/api/14`、`docs/test/15_bot_group_topic`、`docs/test/index.md`。
## v6.55（P4b 第三轮：修 P3B-E2E-010 的 1024 hero 净空——RED→GREEN）

> 来源：QA2 第二轮复测 `15a56cf` 判不可签字（P1-3：`P3B-E2E-010` 在 1024 下 hero 仍压话题头），任务卡 FORGE-017 第三轮返工。

### 话题页 hero 净空（`components/ConversationView.vue`）

- **修复（阻断根因）**：`ResizeObserver` 原在 `onMounted` 的 `!viewIsEmpty` 提前 return 之后安装；话题页挂载时日志仍在加载（`viewIsEmpty=false`），Observer 未建立，窗口 1440→1024 后无人重测。改为无条件建立，回调内再判 `viewIsEmpty`。QA2 反向验证：改回旧写法后 `P3B-E2E-011` 立即变红，还原后变绿——这是本轮阻断项的根因。
- **顺带加固（非必需）**：净空公式原混用「相对 `offsetParent` 的 `offsetTop`」与视口坐标（offsetParent 是 `MAIN.content`，含视图外约 177px），且 hero 高度只取盒子高（字标 `margin-bottom:44` 溢出未计）。改为全程视口坐标，位移取实际 transform 的 `translateY`（不用 `heroLift.value`，避免过渡中自反馈），hero 自然顶由当前 rect 反推，净空下限取话题头底边 +8px。**QA2 实测：把旧公式配新 Observer 跑 5 次也全过（5/5），说明这一步不是修阻断项所必需，只是让测量口径更严谨；新公式本身全量通过。**
- RED→GREEN：修复前单跑 `-g P3B-E2E-010 --repeat-each=5` 5/5 全败（-97）；修复后 5/5 全过，`botOrg.spec.ts --repeat-each=5` 连续两轮 55/55（共 110/110）。

### 测试与文档

- 新增 `P3B-E2E-011`：锁定「窗口变窄后 hero 位移必须重算 + 字标不压话题头」（改回 Observer 的 `viewIsEmpty` 条件即红）。
- 按实测改写三处与事实不符的「50/50 全过」：`docs/test/index.md:42,76`、`docs/test/coverage-matrix.md:292`、`docs/changelog.md:32`。

## v6.54（P4b 补断言：已删除成员渲染 / 旧响应丢弃，并修组件卸载后旧响应回写缓存）

> 来源：FORGE-017 / P4b QA 复测点名补齐的两条断言（`deleted member` 渲染、旧响应 `readSeq` 丢弃）。

### 已删除成员渲染（`components/TopicStream.vue`）

- 成员行的 Bot 已不在群里时显示「已删除成员」（不显示 botId 原文）；补 E2E 断言锁定。

### 旧响应丢弃（`composables/useTopicStream.ts`）

- **修复**：话题页组件卸载时未推进请求序号，旧实例的在途响应回来后仍会写回共享缓存，把历史游标拉回（如从 2 退回 1），导致切回后重复读旧页。卸载时推进序号即可让在途响应失效。
- 补 E2E 断言锁定：慢响应后到不得覆盖已更新的条目 / 历史游标 / `hasMore`。

### 测试与文档

- E2E P4B-E2E-001~011 → 001~013（新增 P4B-E2E-012 已删除成员、P4B-E2E-013 旧响应丢弃）；反向验证表 7 → 9 条。
- 文档：PRD 15 AC-BG-027（补卸载失效与「已删除成员」口径）、API 14 §7、测试矩阵 P4b 段、test/index、本 changelog。

## v6.53（P4b QA 返工：历史游标竞态 / 话题流空态 / App 直达群话题 owner / 看门狗提示行 / 1024 布局稳定）

> 来源：QA2 对 `d2f48d9` 的复测结论（2 条 P1 + 2 条 P2 + `P3B-E2E-010`），任务卡 FORGE-017 返工。

### 话题流历史游标（`composables/useTopicStream.ts`）

- 修复漏条：历史游标改用响应里的 `nextSeq`（本页最后一条的 seq），不再从合并后的 entries 取最大 seq——实时事件（如 seq150）不再把游标推过未读页，`loadMore` 不会跳过 seq101~149。

### 话题流空态与布局（`components/ConversationView.vue`）

- 话题模式的空态改看话题日志（`topicEntries`/`topicLoading`）：日志有内容时不再渲染空会话 hero、不启用 hero-mode，输入区固定底部，不压消息行。
- 1024 窄窗净空测量改看话题头真实底边（不再固定 8px），字标不再压话题头；注：v6.53 所称「50/50 全过」经 QA 复测不成立（实为 45/50、单跑 1 过 4 败），已在 v6.55 修复为两轮 55/55。

### App 直达群话题（`App.vue`）

- 会话列表直达群话题时补传岛目标行 owner（群管理员），任务行无 running 也回退管理员；并登记「会话→话题」、接 `subagent/queryList` 首屏恢复在跑成员。@ 候选与完整成员态仍只在 Bot/群话题页提供。

### 注入轮看门狗（`createForgeCore.ts`）

- 看门狗真中断回灌轮时，在话题日志写一条 `injected:true` 的可见提示行（说明本轮无响应已自动停止），不再只留控制台日志；普通会话无话题日志，行为不变。

### 测试与文档

- E2E P4B-E2E-001~006 → 001~011（新增竞态、hasMore 续读、切回乱序、空态、App 直达 owner 五条）；integration 新增 P4-CORE-006（watchdog 超时真中断 + 可见提示行）。
- 文档：PRD 15 §7（AC-BG-027/030/031 修订）、API 14 §7、测试矩阵 P4b 段与反向验证（5 → 7 条）、test/index（含本轮测试用例变更说明）、本 changelog。

## v6.52（群话题 UI 接入：话题流 / @ 候选 / 成员状态 / 岛 owner / 注入轮 watchdog：P4b）

> 来源：P4 设计稿 v2 §6.5/§8/§10，任务卡 FORGE-017；只读消费 P4a 的日志与事件，不新增 RPC/事件。

### 话题流（`components/TopicStream.vue`、`composables/useTopicStream.ts`）

- 群话题页以话题日志为唯一显示源：`topic/getMessages`（`afterSeq` 增量 + `limit`/`hasMore`）+ `topic.message` 实时按 `seq` 去重；模块级缓存让切回只拉增量，请求序号防旧响应回写。
- role 三态渲染：成员 Bot 头像 + 名字（找不到显示「已删除成员」）、管理员、用户；`injected:true` 行标「系统汇总」；分页有「加载更多」。

### @ 候选与成员状态（`InstructionInput.vue`、`composables/topicMemberStore.ts`）

- 群话题输入 `@`/`＠` 弹成员候选：只列 participants ∩ 群成员、不含管理员；选中插入 `@名字`；发送仍只走 `conversation/sendMessage`（UI 不调 `topic/dispatch`）。
- 右栏成员区与话题头成员条订阅 `topic.memberStatus`：queued（agentId 可空）→ running → completed/failed/stopped；同 runId 单调覆盖、旧 run 不抢新 run；首屏用 `subagent/queryList` 恢复，按 agentId 收编不重复。

### 岛 owner 与 watchdog（`utils/islandEntries.ts`、`GoalIsland.vue`、`createForgeCore.ts`）

- `buildIslandRows` 新增可选 `taskOwner`：任务行 owner = 最新 running 成员，无 running 回退管理员；目标行仍用 `owner`（契约 §4）。
- 回灌起的 custom 轮在 `injectAdmin` 期间布防主轮看门狗（无活动且仍 streaming 时真中断并复位），普通 `sendMessage` 路径不变。

### 测试与文档

- UI unit 676 → 683（@ 成员解析/过滤 6 条 + island taskOwner 1 条）；P4B-E2E-001~006 新增（mock-backend，5 条做过改坏→红→还原→绿）。
- 文档：PRD 15 §7（AC-BG-027~032）、API 14 §7、测试矩阵 P4b 段、test/index、本 changelog。

## v6.51（群话题运行时：派活 / @ 路由 / 成员子代理 / 话题日志与批次汇总 / 群共享注入 / 归档停成员 / 重启恢复：P4a）

> 来源：P4 设计稿 v2（`P4-design-20261222.md`）与 P0 契约冻结修订（§2.1、§2.4、§3.1、§3.3、§3.4、§6-1、§6-4）。

### 派活与 @ 路由（core：`topic/mentions.ts`、`topicRuntime.ts`）

- 用户消息进群话题时先写 `topics/<topicId>.jsonl`（`role:'user'`），再解析 @：必须带前导 `@`/`＠`，后边界只认 ASCII 词字符（中文散文紧邻可命中，`@阿岚2` 不命中），最长名字优先，同一 Bot 多次 @ 只算一次。
- @ 候选只取话题 `participants`；为空 = 无人可派（不扩展为全体）。
- `topic/dispatch` RPC：await spawn 回执，返回真实 `agentIds` 与合并后的 `claims`；认领冲突 1010 带 `data.conflicts`，不派活不改表；归档话题 1007。
- 产品路径（`sendMessage` 内的 preprocess）fire-and-forget：不等回执，不阻塞管理员首答；`agentId` 由 `topic.memberStatus` 补。

### 成员子代理（desktop：`spawnSubagent` / `memberAgentRuntime.ts`）

- 顺序固定：`ensureLease → bindSubagentBus → spawn`，lease 与消息发送共用串行门，首条消息 @ 2 人也只建 1 个管理员 lease、只订阅一次。
- spawn options：`isBackground:true`（才进并发队列）、`cwd`、`inheritContext:false`、`model` 缺省不带。
- 单话题同时最多 3 个成员在跑，其余排队；`type = bot-<botId>`。
- 回执 30 秒超时后用 `subagents:rpc:list` 对账：同 type、非终态、未被认领、启动时间不早于发送时刻，按最近配对收编，避免孤儿。
- 成员不参与管理员会话的 done 门控，也不被新一轮孤儿清理删除，但仍出现在子代理列表。

### 话题日志与批次汇总（core：`topicLog.ts`、`topicRuntime.ts`）

- 日志是唯一显示源：per-topic 串行 append，seq 单调续号，坏尾行容错，分页 `afterSeq/limit/hasMore`；归档后只读可回看。
- 批次门闩的「本轮」= 本批 `runIds` 全部终态（含失败/停止）；重复终态事件不重复汇总；汇总注入在 `summarized` 置位后执行，避免同 tick 双注入。
- 摘要口径：每成员「名字[状态] + 结果前 400 字 + 未决项」，总长 ≤6000；未决项整行匹配取最后一行，缺失标「未决项：未标注」。
- 回灌只走 `sendCustomMessage({customType:'forge-topic-summary', display:true, details}, {triggerTurn:true})`，落 custom 条目并起轮；`followUp` 不作回灌通道。
- 管理员轮次结束（done/idle/error/canceled）都冲刷；管理员 streaming 时挂起；用户消息待起轮时摘要不抢先。
- 管理员每轮只写最终一条回答（按轮聚合，工具中间文本不写）。

### 群共享注入（extensions + desktop）

- 管理员话题 systemPrompt：身份块 → 群公告 → 群记忆 → 工作目录约定；**不含管理员私有记忆**。
- 成员 prompt：群公告 + 群记忆 + 任务正文 + 规则，≤8000；超长按「群记忆 → 群公告 → 任务正文」削，规则行永不截，标注计入上限。
- `extraSystemBlocks` 是每轮现算的回调（群公告改了立即生效），不是建会话时冻结的数组。

### 计时 / 归档 / 重启恢复

- 4 分钟无事件 → 成员「未回应」+ failed：只从 `started` 起算（queued 不计时）；`usage/steered/compacted` 重置该成员计时；归档清计时。
- 归档/删除四入口（`topic/archiveTopic`、`session/archiveSession`、`deleteGroup` 级联、`deleteBot`）统一：先停活跃成员、清队列、释放认领、批次标 summarized、删 runtime.json，再落盘；在途回执/终态/注入丢弃。
- 重启恢复：queued/running → failed「应用重启，任务中断」；只写日志、释放认领、清 runtime，**不自动起模型轮、不补注入摘要**；已归档话题的 runtime 直接删；坏文件与遗留 tmp 清理。
- 同 Bot 可重入：新消息新批次，新 run 排队；该 Bot 在话题内无其它 queued/running run 时才释放认领。

### RPC / 事件

- 方法清单不变（115 项）：`topic/dispatch`、`topic/getMessages` 沿用既有登记。
- `FORGE_EVENTS` 新增 `topic.message`、`topic.memberStatus`；`bridge.ts` 的 `ForgeEvent` 联合同步。
- `topic.memberStatus` 入队即发：`agentId` 可空（queued 尚未 spawn），带可选 `runId`。

## v6.50（三线 UI：新建浮层 + 左侧栏三线导航 + 搜索/归档折叠 + 并发未读 + 后台请求回放：三线 MVP 的 P3a）

> 来源：P0 契约 §2.1、§2.4、§8.4；原型 `prototypes/bot-org-v2.html`（六段旅程 ①⑤⑥）。
> 本段只记本轮已实现的渲染层行为；Bot 设置 / 群页 / 右侧栏在 P3b，派活在 P4。

### 新建三线浮层（`NewSessionDialog.vue`）

- 三个页签同屏可切（普通会话 / Bot 单聊 / 群话题），不切整窗模式。
- 普通会话：选项目或自由会话 + 引擎（只列 `agent/queryAgentList` 的 available 项，v1 仅 pi）→ `session/createSession {kind:'single', engine, projectPath}`。
- Bot 单聊：选 Bot → `session/createSession {kind:'bot', botId}` → 进入新会话。
- 群话题：选群 → 标题/目标 → 参与者（默认群成员，可取消）→ `topic/createTopic` → 用返回的 `sessionId` 进入。
- 无群时给空态与「去新建群」占位（建群入口属 P3b，占位处有注释）。
- 失败一律中文提示，不弹裸错误码；旧「新会话」草稿入口保留（浮层内「快速草稿」+ 顶栏原按钮）。

### 左侧栏三线导航（`BotOrgSidebar.vue` + `App.vue`）

- 三线视角（会话 / Bot / 群）与既有「项目 / 任务」分段共存，默认仍是会话视角，旧树不回归。
- Bot 视角：Bot 列表（名字、**角色**（行内可见，不只悬浮提示）、引擎徽标）；点 Bot 行直接开干净新会话；下方按 Bot 列历史会话。
- 群视角：群列表 → 展开话题（进行中 / 已归档折叠带计数；归档话题带只读标识）。
- 搜索：120ms 防抖，三线过滤，无结果空态，清空恢复。
  - **三线过滤口径**：群按「群名 **或** 任一话题标题/目标命中」保留群并显示命中话题（命中话题时群自动展开）；
    Bot 按「Bot 名 **或** 名下历史会话标题命中」保留；会话视角新增搜索框，按普通会话显示名过滤项目树里的会话。
  - 空态按**实际渲染结果**判定（Bot 视角含历史会话计数、群视角含话题命中）。
- 归档折叠：普通会话、Bot 会话、群话题各自一个「已归档」组，计数不重复（普通会话从项目树移入归档组）。
- 群话题不显示全局 agent/引擎标记（群不是 agent）。

### 多会话并发未读（契约 §8.4，渲染层内存态）

- 切走不中断：后台会话继续流式，回到该会话能看到已完成的回复。
- 后台会话的请求（ask_user 等）不弹当前会话的灵动岛，只在该会话行打「待处理」徽标。
- 后台会话进入 streaming 时该行打「新消息」徽标；选中会话即清除；v1 只存内存，刷新清零。
- **普通会话行也有徽标**（`ProjectTree` 新增 `pending` / `unread` 两个 prop，三类会话行都渲染）：
  项目树里的普通会话同样打「待处理 / 新消息」，此前只有 Bot / 话题行有。
- **后台请求不丢**（按 sessionId 存请求对象，不再只存布尔徽标）：
  - 问卷状态仓（`composables/askQuestionStore.ts`）新增共享入口 `acceptSharedAskQuestion` /
    `applySharedAskCompletion` / `isAskUserQuestionRequestPayload`，表组与岛读的是同一张表；
  - App 层收到 `conversation.askUserQuestionRequested` 即写入共享表（按 sessionId 隔离），
    **后台期间当前岛不显示它**，切回该会话时请求自动回放到岛；
  - 请求生命周期：工具 `tool.completed`（ask_user_question）→ 释放请求与倒计时 → 徽标与岛行一起消失
    （徽标不再因「选中会话」而清，避免用户还没处理就被抹掉）。
- **新建后真正进入会话**：`onBotOrgCreated` 先等会话列表刷新完再选中会话
  （此前列表未刷新就选中 → 归属项目查不到 → 对话视图不挂载，停在零项目 hero）。

### 测试与文档

- 新增 e2e `packages/forge-ui/e2e/botOrgP3a.spec.ts`（**8 条**：三种新建、搜索、归档折叠、并发未读、普通会话徽标、1024 布局）。
- 新增 `docs/test/02_session/coverage-matrix-p3a.md`（第 0 步关系网 + 必测/关联验证/边界契约列 + BC-P3A-01~05）。
- `bridge.ts` 只补类型（三线 RPC 与事件），未改运行时代码；`botOrgApi.ts` 新增取数封装。

### 返工修正（QA2 P2）

- 话题参与者显示 **Bot 名字**（此前显示裸 `botId`）。
- `botOrgApi.ts` 与 P3b 信封版统一：共用 `invokeRaw` 与错误码中文映射，不再有两套信封。
- `NewSessionDialog` 改用项目对话框令牌（`--overlay` / `--card` / `--radius-xl` / `--shadow-lg` / `--destructive`）。
- 搜索框 `aria-label` 走 i18n（此前硬编码中文）。

---

## v6.49（Bot/群/话题 UI：可收起右侧栏、Bot 设置、建群、群页、话题壳、归档只读 + 返工收口：三线 MVP 的 P3b）

> 来源：QA2 对 `788a546` 的「不可签字」结论（4 个 P1 + P2）+ PM 裁定（契约 §8.5 群话题归档为终态、合并顺序 P3b → P3a）。本段只记已实现的 UI 行为。

### 修复

- **群话题右栏成员**：改用 `group/getGroup` 的 `members`（群成员），不再是 `bot/listBots` 全量；群记忆条数按 `group/getMemory` 正文非空行数显示。
- **Bot 单聊可达**：Bot 设置「新建单聊」真调 `session/createSession {kind:'bot', botId}` 并进入会话；`App.vue` 按**会话真实 kind**（`single`/`bot`/`group-topic`）给右栏选形态，不再写死 plain；Bot 形态补「指令」字段。
- **群话题归档终态（PM 裁定，契约 §8.5）**：群话题页与右栏只显示「已归档 · 只读」，**不渲染取消归档、不本地翻 state**；只读判定以 `topic.state==='archived'` 或 `session.archivedAt` 为准，重开仍只读。普通会话与 Bot 单聊保留「取消归档」，成功后重拉会话列表验证恢复可写。
- **只读徽标去重**：外层只留「取消归档」按钮，徽标由 `ConversationView` 一处呈现。
- **1024 话题页字标压话题头**：`ConversationView` 的 hero 位移按可用高度钳制，保证字标顶边与视图顶至少 8px 净空。
- **建群成功进群页**：创建成功后刷新群列表并直接进入新群页。
- **群页补项**：成员显示角色；共享区加群记忆「查看 / 编辑」入口（读+写，带 mtime/1009）。
- **普通会话右栏上下文摘要**改真实数据（`conversation/getContextUsage` 的 tokens / 窗口 / 占比 + 进度条），不再写静态说明句。
- **i18n**：6 个新组件全部文案走 `useI18n`（新增 `i18n/domains/botOrg.ts`，zh 为键集基准、en 同步），不再硬编码中文。
- **事件刷新闭环**：`BotOrgShell` 与 `GroupPage` 订阅 `bot.changed` / `group.changed` / `topic.created|archived` / `session.archived|unarchived`，事件到达即重拉群详情与话题列表，不靠本地改状态。
- **RightSidebar 重读后 hintTone 复位**：重读成功后「重读」按钮与错误提示消失。
- **空数据防护**：`botOrgApi` 列表型方法在后端返回 `data:null` 时按空列表处理（新增 `asList`），避免启动期取数崩整页。
- **布局回归修复**：会话区补 `min-height: 0` 约束（消息区恢复内部滚动，回看提示条/历史浮窗等既有交互不回归）；右栏默认收起、开合状态 localStorage 记忆，不默认挤压会话宽度；「Bot / 群」入口放顶栏右侧簇，1024 下灵动岛不压顶栏按钮。

### 改动

- `App.vue`：新增 `openBotChat`（真建 Bot 单聊）、`rightSidebarKind` / `currentSidebarBot` / `archivedSessionIds` 计算属性、`loadSidebarBots`（启动 + `bot.changed` + 切到 Bot 会话时按需补取）。
- `types.ts`：`SessionItem` 补 `kind` / `botId` / `topicId` 可选字段。
- `InstructionInput.vue`：输入框加 `data-test="instruction-input"`（供 e2e 断言只读禁用）。

### 测试与文档

- `e2e/botOrg.spec.ts` 由 7 条重写为 **10 条**（P3B-E2E-001~010），断言与标题对齐：真改引擎并验已有会话引擎不变、真勾 13 人断 1011 且不调 `createGroup`、群页→话题页验群成员与群记忆条数、归档占位不假归档、1009 重读后错误态复位、群话题归档终态（无取消归档、重开仍只读）、普通会话取消归档（实调 + 恢复可写 + 重开仍可写）、建群成功进群页、Bot 单聊可达（实调 `createSession`）、三类右栏 + 归档只读截图 + 1024 字标不压话题头。
- `test/botOrgApi.test.ts` 新增 U-BO-007（空数据防护），UI 单测 665 → 672。
- 覆盖矩阵 UI 段基线扩到 10 行（必测 9/9 → 10/10）、后端段 AC 行回填 E2E 列、消除「本模块无 UI」自相矛盾；`docs/test/index.md` 模块 15 行与变更说明同步；`docs/prd/15` AC-BG-019~026 按实现校准；`docs/api/14` §6 补 UI 消费口径。


### 首轮交付（2026-12-21）

> 来源：P0 契约 §1.2 / §2.1 / §2.4 / §3.5 / §3.6.4 / §8.5；PRD 15（AC-BG-019~026）。本段只记已实现的 UI 行为。

#### 新增前端组件（`packages/forge-ui/src/components/`）

- `BotOrgShell.vue`：Bot/群/话题容器，自管理视图切换、数据加载与事件订阅（`bot.changed` / `group.changed` / `topic.created|archived` / `session.archived|unarchived`），入口在应用工具栏「Bot / 群」。
- `BotSettingsPanel.vue`：Bot 列表 + 新建/编辑（名字/角色/颜色/引擎/私有指令/工作目录/私有记忆），保存 `bot/createBot|updateBot`；改引擎提示「对之后新建的会话生效，已有会话不变」；删除确认（管理员拒绝显示「请先移交管理员」）。
- `GroupCreateDialog.vue`：群名/公告/工作目录/管理员（只列 pi）/成员多选，实时计数 ≤12，超限显示 1011 中文提示。
- `GroupPage.vue`：群公告、成员（管理员标记）、共享区、进行中/已归档话题、开始任务（`topic/createTopic`）、群设置（`group/updateGroup`，1011 边界）、删除群（`group/deleteGroup`）。
- `TopicHeader.vue`：群名/话题名/状态，**无全局引擎标记**，「侧栏」开关 +「完成并归档」贴最右；「完成并归档」本轮只做入口占位（提示 P5），不调用 `topic/archiveTopic`、不静默假归档。
- `RightSidebar.vue`：每个会话都有，三类形态（群话题=成员+群共享；Bot 单聊=Bot 信息+私有记忆；普通=项目/引擎/上下文摘要）；记忆查看/编辑带 mtime，1009 提示「文件已被改过，请重读」并可重读；切换会话按序号防旧请求回写；开合状态 localStorage 持久。
- `botOrgApi.ts`：`invokeRaw` 封装 P2 方法，保留错误码信封并映射中文文案（1003/1011/1002/1008/1009/1007），不弹裸码。

#### 改动

- `bridge.ts`：`ForgeMethod` 登记 bot/group/topic/memory/session 归档/agent 方法，`ForgeEvent` 登记五类新事件（与 `ipc-contract.ts` 同步）。
- `ConversationView.vue`：新增 `readOnly` prop（归档时顶部「该会话已归档，只读」徽标、发送拦截）；`InstructionInput.vue` 新增 `archivedReadonly` 并入输入锁定。
- `App.vue`：追加 Bot/群入口、普通会话可收起右栏、归档只读条与「取消归档」（`session/unarchiveSession`）；`types.ts` 的 `SessionItem` 补 `archivedAt` / `engine` 可选字段。

#### 测试与文档

- 新增 `test/botOrgApi.test.ts`（U-BO-001~006，错误码中文映射）与 `e2e/botOrg.spec.ts`（P3B-E2E-001~007：入口/列表、建群计数、话题头无引擎标记、归档占位不假归档、1009 重读、归档只读+取消归档、1440/1024 截图）。
- 覆盖矩阵补 UI 段（第 0 步 UI 关系网 + AC-BG-019~026 基线 + 边界契约）；`docs/test/index.md` 登记；`docs/api/14` 补 UI 消费口径。
- 证据目录 `C:\works\ai_work\_pm\forge\evidence\P3b-20261221\`（7 张 1440/1024 截图 + 日志）。

## v6.48（pi-memory 清理 + 旧记忆只读入口 + 自动复盘开关：三线 MVP 的 P3c）

> 来源：P0 契约 `docs/plan/mvp-bot-org-p0-contract.md` §1.3、§2.1、§2.2、§3.6.4、§3.6.6、§3.6.9。
> pi-memory 退出按契约 §3.6.6 的顺序落地：**先实测子代理 `exclude_extensions` 生效**，再动清单/过滤，最后删 env。

### pi-memory 清理（契约 §3.6.6）

- 推荐清单 `recommendedPlugins.ts` 移除 `pi-memory`，`RECOMMENDED_LIST_VERSION` 2 → 3；**只追平版本、不卸载已装包**（老用户机器上的包保留，但不再被加载）。
- `createPiAgentSessionFactory`：`extensionsOverride` 在原有过滤基础上追加全局排除 `pi-memory`（所有会话，不只项目会话）。
- 子代理：`packages/forge-desktop/src/pi/memberAgentFile.ts` 固化成员 agent 模板——`exclude_extensions: pi-memory` + `disallowed_tools`（goal/todo/ask_user/memory/scratchpad 第二道兜底）；P4 生成 `<userData>/agent/agents/bot-<botId>.md` 时调用。
- `main.ts` 删除 `PI_MEMORY_DIR` 钉根（新系统不读），`piRuntime.ts` 注释同步。
- 旧数据**只读不删**：`SCRATCHPAD.md`、`daily/`、`recovery/` 原样留档。

### 旧记忆只读入口（`memory/listLegacy` / `memory/readLegacy`）

- `forge-core/src/memory/legacyMemory.ts`：根固定 `<userData>/agent/memory`，白名单只允许 `SCRATCHPAD.md`、`daily/**`、`recovery/**`（`MEMORY.md` 是新系统在用的文件，不列）；入参只收根内相对路径，resolve + realpath 双重 containment 防穿越/符号链接逃逸；单文件上限 512KB（1008）。
- 设置页「个人」Tab 新增「旧记忆（只读）」入口 + `LegacyMemoryDialog.vue`：列表 + 内容，**无任何写入口**。

### 自动复盘开关（`memory/getSettings` / `memory/setSettings`）

- 读写 `settings.memory.autoReview`（默认开）；`MemoryReview.setEnabled` 即时生效：关闭撤掉所有已排计时器并记住挂起会话，重开补排一次；`scheduleIdle` / `scheduleRetry` 在关闭期间不排期。
- 设置页「个人」Tab 新增「自动复盘」开关。

### P2 收尾

- `session/createSession` kind=`group-topic`：话题已归档 → **1007**、已绑定会话（`topics.sessionId` 非空）→ **1003**；不建会话。
- `session/archiveSession` / `unarchiveSession`：服务层返回 `changed`，RPC **仅在实际状态切换时**发 `session.archived` / `session.unarchived`（重复操作不再发事件、不再重复释放运行时）。

## v6.45（会话层三线化 + 归档只读门禁 + 回灌通道实测：三线 MVP 的 P2b）

> 来源：P0 契约 `docs/plan/mvp-bot-org-p0-contract.md` §1.1、§2.1、§2.2、§8.2、§8.3、§8.5、§8.6。
> 本段只记**已实现**的内部行为；归档徽标、输入框禁用等 UI 属 P3，未做。

### 会话层认可三线会话（`forge-core/src/session/sessionService.ts`）

- `createSession(projectPath, options)`：新增可选 `kind` / `engine` / `botId` / `topicId` / `workDir`，
  **不传 = 旧行为**（`kind='single'`、`engine='pi'`）。
  - `kind='bot'`：`projectPath=null`、`workDir=bots.workDir`（空则回落 free-workspace）、`botId` 必填；
  - `kind='group-topic'`：`projectPath=null`、`workDir=群 workDir`（**群目录优先于管理员 Bot 目录**）、`topicId` 必填；
  - `engine` 只接受能力表里 `available` 的引擎（v1 = pi），显式空串/未知引擎 → 1001，不静默回落；
  - `workDir` 非空必须是已存在目录 → 否则 1001（不静默回退 free-workspace，避免 Bot 在错目录写文件）。
- `querySessionList(projectPath?, kind?)`：列表项带 `kind/botId/topicId/engine/archivedAt`，支持按 `kind` 过滤；
  非法 `kind` → 1001（不返回空列表冒充成功）。

### 归档只读（契约 §8.5）

- 新增 core 公共函数 `assertWritable(store, sessionId)`（`session/writableGuard.ts`）：`archivedAt` 非空 → **1007**
  「该会话已归档，只读」；会话不存在时放行（不存在性由调用方先报 1002，门禁不越权造第二个口径）。
- 九处写路径各自在**副作用之前**过门禁：`ConversationService` 的 `sendMessage` / `compact` /
  `replyAskUserQuestion` / `replyGoalUi` / `removeQueuedMessage` / `sendQueuedMessageNow`、
  `SessionService.updateSessionAlias`、`ModelService.setSessionModel` / `setSessionThinkingLevel`。
  只读接口（历史 / 用量 / 目标 / 步骤 / 斜杠命令 / 状态）放行。
- 新增 RPC `session/archiveSession` / `session/unarchiveSession`（幂等），事件 `session.archived` /
  `session.unarchived`（已登记 `FORGE_EVENTS` 白名单）；归档时经 `onArchived` 端口停流并释放运行时，
  之后发送路径先过门禁，不会再把会话拉起。

### workDir 会话删除（P1a 遗留）

- `PiSessionAdapter.deleteSession(sessionId, projectPath, workDir?)`：按三级解析（`workDir` → `projectPath` →
  free-workspace）推导转录与子 agent 输出目录。此前只认 `projectPath`，Bot 单聊 / 群话题的转录永远删不掉。

### §8.6 成员结果回灌通道（实测结论，供 P4 用）

- 探针 `scripts/probe-member-result-injection.mjs`（真实 pi 1.10 会话 + 本地假 provider、临时目录、零网络）：
  - `sendCustomMessage({customType,content},{triggerTurn:true})` → 落 `custom`（**非 user**）条目并起一轮：**采用**；
  - `sendCustomMessage(...,{triggerTurn:false})` → 只落条目不起轮：用于「只记录」；
  - `followUp(text)` → 排队后被消费为 **`user`** 消息（占用户消息位）：**不作回灌通道**。
- 结论已写入 `docs/api/02_session.md` §12 与契约 §8.6。

### 测试与文档

- 新增 28 个 test（core 26：`U-SM-010~026`、`U-CV-101~107`、`U-MP-101/102`；desktop 1：`U-SM-027`；API 4：`A-SM-010~013`）。
- 新增 `docs/test/02_session/coverage-matrix-p2b.md`（第 0 步关系网 + 必测/关联验证/边界契约列 + BC-SM-01~05），
  `docs/api/02_session.md` 补 §1/§2 参数、§9 事件、§10 错误码 1007、§11 归档、§12 回灌结论。

---
## v6.46（Bot / 群 / 话题：多 Bot 群聊 MVP 的 P2a 存储与 API 层）

> 来源：P0 契约（`docs/plan/mvp-bot-org-p0-contract.md` §1.1/§1.2/§2.1/§2.4/§3.5）。
> 本段只记**已实现**的内部行为；派活（`topic/dispatch`）、会话归档 guard、UI 属 P4/P2b/P3，未做。

### 新增服务与 RPC（`packages/forge-core/src/{bot,group,topic}/` + `rpc/{bot,group,topic}Methods.ts`）

- `bot/createBot|updateBot|deleteBot|listBots`：名称唯一（1003）、引擎须可用（v1 仅 pi）、
  workDir 须为已存在绝对目录；**群管理员换非 pi 引擎直接拒绝**（1001，提示先移交）；
  删除级联按契约：管理员拒绝（1002）、解除群成员、Bot 单聊会话转只读、**私有记忆文件保留**。
- `group/createGroup|updateGroup|deleteGroup|listGroups|getGroup`：群名唯一 ≤60、公告 ≤2000、
  管理员必须是 pi 引擎的 Bot、成员 ≤12 且必须存在（管理员自动计入）；删群级联归档群内话题与
  会话、解除成员、删群记录，**群记忆文件保留**。
- `topic/createTopic|listTopics|archiveTopic`：**1 话题 = 1 会话**（同时落 `topics` 行与
  `SessionRecord{kind='group-topic', workDir=群 workDir, engine='pi', projectPath=null}`，
  不启动运行时）；归档时结论经 memoryStore 串行队列写群记忆（`source: archive`），
  随后话题与会话转归档只读；空结论不写记忆，重复归档 1007。
- 事件：`bot.changed` / `group.changed` / `topic.created` / `topic.archived` / `session.archived`。

### 与既有模块的边界

- 记忆读写仍由 P1a 的 `MemoryService` 承担，本模块只调用、不直接碰文件。
- 引擎可用性取自 P1b 能力表；`createForgeCore` 的 methodTable 新增三组 RPC。

### QA 返工（2026-12-21，第二轮）

- **成员超限错误码 1005 → 1011**：1005 已被全局「信任未通过」占用。群成员上限（create / 带 members 的 update / **换管理员自动入群**）统一改用 1011，换管理员满 12 人时拒绝且成员不变（U-GRP-010）。同步 `api/14`、`api/index` 全局错误码表、PRD 15、覆盖矩阵。
- **多行结论规范化成单行**：`archiveTopic` 写群记忆前把换行折叠为空格、连续空白压成一个并 trim（`topics.conclusion` 保留用户原文含换行）；折叠后 >300 字 → 1008 且话题保持 open、不写盘（U-TOP-007/008）。
- **错误码原样透传**：memoryStore 的 1001/1008/1009 不再被改成 1002；1008（含全 pinned 移无可移）时话题保持 open、会话未归档、状态不落盘（U-TOP-009 替身验证）。
- 测试计数对齐：矩阵 20 行、必测 17/17、unit 27 + API 6 = 33，与测试函数名一一映射；补 U-BOT-007 引用。

### QA delta 复核（2026-12-21，第三轮）

- **ipc 白名单去重**：rebase 后 `FORGE_EVENTS` 的 `session.archived` 被重复登记（P2b 与 P2a 各一次），`main.ts` 逐条注册 → 事件转发两次；删掉 P2a 侧重复两行，白名单测试加「数组长度 = Set 大小」显式判重断言。
- **矩阵补 U-BOT-007**：挂到 AC-BG-015 覆盖基线行，矩阵 ID 与测试函数一一映射。
- **300 字按正文口径**：`archiveTopic` 判长先剥行首 `- `（与 memoryStore 一致，前缀不占额度），带 `- ` 前缀的 300 字正文可归档、301 字 → 1008（U-TOP-010）；计数 unit 28 + API 6 = 34。

## v6.47（P2c 返工：游标边界、15s 超时、溢流保护与测试设计门禁）

> 来源：QA 独立复测 FORGE-008 的三条 P1、PM 追加的 memoryStore 溢流口径与三条 P2。
> 本段只记返工后与 v6.46 的差异；未改动的能力仍以 v6.46 为准。

### 游标与超时（QA P1-①/②）

- 游标上限改为**最后一条转录的 `seq`+1**（原按 `lines.length` 回夹）：转录只保留最近 4000 条，
  >4000 条老会话二次复盘不再回读到已读段、不再重复写记忆；seq 不连续时同样按末条 seq+1 判。
- 新增 `REVIEW_READ_MS = 15000`：每次模型调用包 15s 硬超时 + AbortSignal，超时按 failed 走
  30/120/600 退避、单飞释放；信号由 core 透传到 pi 侧 `completeAuxModel`，真能 abort 底层请求。

### 溢流保护（PM 追加 / QA P2a 副作用）

- `append` / `replace` / `remember` / 复盘 `keep`|`change` 超上限时，只从**本次未触碰**的非 pinned
  条目里按最旧移出到 `earlier.md`；本次写入/改写条目受保护。
- 改为**先规划后落盘**：移无可移（其余全 pinned 或只剩本次那条）→ 1008 且 `MEMORY.md` 与
  `earlier.md` 字节不变。`remember` 把 1008 作为失败回执告知模型；复盘该轮记失败、退避、游标不推进。
- `clipLine` 省略号计入上限（用户行 ≤3000、其它 ≤800 不再超）。

### 信任与写入者（QA P2-①/②）

- 提示词里的**现有记忆列表**也进动态长度围栏（历史记忆文本不再能闭合并注入）。
- review 条目 `by` 全作用域：user → `user`、bot → `botId`、group → 管理员 `botId`。

### 生产装配计时器（QA 二轮 P1）

- `MemoryReview` 内 `setTimer` / `clearTimer` 统一缺省全局 `setTimeout` / `clearTimeout`：生产装配
  不注入计时器时 `scheduleIdle` / `scheduleRetry` / `noteActivity` / `dispose` 也真排期、真清除
  （此前 `setTimeoutFn?.(…)` 可选调用全是空操作，真实应用空闲永不复盘、失败也不重试）。
- `createPiMemoryReview` 显式透传可选计时器（生产用全局、测试可注入）；补 U-RV-003/004/005
  走真实装配的回归：不注入时 2s 真起复盘、失败排 30s、`noteActivity`/`dispose` 清计时、15s 超时按 failed。

### 测试设计与实跑

- P2c 52 行并入主覆盖基线，补「必测 / 关联验证 ID / 边界契约 ID」三列，第 0 步关系网补写工具
  三路径 / 复盘 / 游标 / 模型调用 / 重试，风险表补后台复盘，新增 BC-01~07（BC-07 真实模型形状
  标假设、列入缺口）。返工累计新增 16 条自动化用例（含二轮装配回归 U-RV-003/004/005）。
- 实跑：core **770/770**、ext **150/150**、desktop **529（526+3skip）**、ui **665/665**；
  四包 `npm run typecheck` 全过。

## v6.46（记忆写工具 + 空闲自动复盘：三线 MVP 的 P2c）

> 来源：P0 契约 §3.6.4（写路径与工具契约）、§3.6.9（自动复盘）、§8.7（独立模型调用）。
> 本段只记**已实现**的内部行为；右栏记忆面板 UI 属 P3，未做。

### 记忆写工具 `remember` / `forget` / `recall`（`forge-extensions/src/memoryBridge/tools.ts`）

- 三个工具与常驻注入同住 `memoryBridge` 扩展：作用域由**宿主**按会话推导后闭包进扩展，
  **入参没有 `scope`** —— 模型写不了别的 Bot、别的群（安全边界，不是提示词约定）。
- `remember`：单行、≤300 字；满额**不拒绝**，把最旧非 pinned 移到 `earlier.md` 并回执
  「已移 N 条」；模型不能自我钉扎（钉扎是用户的动作）。
- `forget`：按 id 或正文子串删；pinned 删不掉并明确告知。
- `recall`：正文子串（大小写不敏感），最多 20 条，返回带 8 位 id。
- **写能力显式授予**：工厂没拿到写端口就不注册这三个工具（只配读 = 只有注入）。

### 自动复盘（`forge-core/src/memory/memoryReview.ts` + `reviewCursors.ts`）

- 会话空闲约 **2 秒**后，用当前会话模型读「游标之后」的新转录，输出 keep / change / remove：
  `keep` 追加（`source: review`）、`change` **保留原 id** 就地改写、`remove` 只删非 pinned。
- 有界：单次输入 ≤16000 字（用户行 ≤3000、其它行 ≤800）、一次最多 4 轮（深积压按前向窗口
  分轮推进）；首次复盘只覆盖**最近**一段（锚点在模型调用前落盘，老会话不从头读）。
- 调度：**单飞**（同一时间只跑一个复盘，其它会话排队）；失败退避 **30s/120s/600s** 最多 3 次；
  失败与解析失败都**不推进游标**，不猜着应用。
- 游标 `<userData>/memory/cursors.json`（按 sessionId）：成功才推进、只增不减、写盘成功后才
  更新缓存（缓存永不领先磁盘）。
- 信任边界：只有**用户本人原话**有规则权威，模型回复/工具结果只作素材；转录一律进
  **动态长度围栏**（围栏长度 = 内容里最长尖括号 run + 1）。pi-goal 注入的目标提示词是模型
  生成的，复盘里**降级为素材**——否则模型能把自己的话升级成用户的规则。
- 开关 `settings.memory.autoReview`，**默认开**（键缺失 = 开）；关闭期间不读不推进，重开后
  一次性补读积压。
- 模型调用走 `ModelRuntime.completeSimple`（同源 `resolvePiModel`）：**无工具、不进对话
  转录、不触发审批**，费用记在当前会话模型上。

### 替换关系（写进 PRD 的口径）

旧 pi-memory 的能力是「会话退出时让模型写一份摘要」；本版**不沿用退出摘要**，改为
**空闲复盘**：会话不结束也能沉淀，且不占退出路径。P3 清 pi-memory 时按这条替换说明处理。

### 边界（本轮不做）

每日整理（tidy）、批次撤销（`retired.jsonl`）、增量推送、自动召回（BM25 / 向量）、团队层、
记忆面板 UI（P3）均未做。

## v6.44（引擎抽象端口 + 常驻记忆注入：三线 MVP 的 P1b 底座）

> 来源：P0 契约（`docs/plan/mvp-bot-org-p0-contract.md` §8.1 引擎边界、§3.6.3 记忆注入）。
> 本段只记**已实现**的内部行为；引擎下拉、Bot 设置等 UI 属 P2/P3，未做。

### 引擎端口（`forge-core/src/agent/`）

- 新增 `AgentRuntime`（引擎 ID + 能力表 + 会话适配器）与 `AGENT_ENGINES` 能力表：
  目标 / 步骤 / 提问 / 审批 / 子代理五项能力逐项声明，**v1 只声明 pi**。
- `ConversationService` 改持**路由后的 adapter**（`createRoutedAgentAdapter`）：按
  `SessionRecord.engine` 分发；缺省/空串按 pi（旧数据没有该字段）。
- **未接入的引擎不静默回落 pi**：该会话第一条消息即明确失败（`引擎未接入: <id>`）。
  回落会让用户以为引擎选对了，实际在用 pi 跑。
- 新增 RPC `agent/queryAgentList`：只返回 `available=true` 的引擎，UI 引擎下拉与建会话
  校验共用这一份（见 `docs/api/13_agent.md`）。
- 可选能力（队列编辑 / 压缩 / 回填 / goal / todo）按目标引擎是否实现**动态挂载**；
  未实现时返回与「adapter 未实现」同形的降级值，服务层既有判据不变。

### 常驻记忆注入（`forge-extensions/src/memoryBridge/`）

- 新内联扩展 `forge-memory-bridge`：`before_agent_start` 每轮把该会话作用域的
  `MEMORY.md` 拼进系统提示（与 `canvas_hint` 同款，只对本轮生效）。
- **快照按会话**（key = sessionId）：同段会话内该块逐字节稳定；文件 mtime 变化 /
  压缩后 / 会话切换才重读。不能用进程级单份快照——同进程多会话会串。
- 预算 `residentChars = clamp(2% × 模型上下文窗口, 4000, 作用域上限)`；作用域上限
  user 32000 / bot 8000 / group 12000。超预算**保留最新 + pinned**，块尾附
  「另有 N 条未注入，可用 recall 查询」，不静默丢。
- 只读：本扩展不写任何文件。写入是 P2 的 `remember/forget/recall` 与侧栏/归档的事。
- 开关由宿主工厂 `memoryScopeFor` 决定：**未注入 = 不装该扩展**，旧调用行为不变。

### 边界（本轮不做）

- pi-memory 仍在推荐清单里、仍会加载（清理在 P3）——普通会话此时会有短暂双份注入。
- Bot 身份块 / 群公告注入（P2/P4）、`remember/forget/recall` 写工具（P2）、自动复盘
  （P2b）、引擎下拉 UI（P3）均未做。

### 返工（QA 复核后，`dev-v0.3.0-wt2` 第二次提交）

- **`until` 过期条目不再注入**：按元数据 `until` 与今天比较过滤（第一版只过滤，不清理文件）。
- **注入块剥掉行尾元数据**：`[id: …; source: …; pinned: …; added: …]` 不再出现在正文里，
  与 P1a 序列化口径一致（模型看到的只有正文）。
- **pinned 只按元数据判定**：正文里出现 "pinned" 一词不再误判为置顶（此前会让普通记忆
  挤掉真正该保留的条目）。
- **一条都放不下时也给提示**：单条就超预算时不再静默返回空块，仍输出
  「另有 N 条未注入，可用 recall 查询」。
- **测试设计补齐门禁**：`docs/test/13_agent/coverage-matrix.md` 补第 0 步业务关系网
  （数据关系网 + 验证关系网）、覆盖基线新增「必测 / 关联验证 ID / 边界契约 ID」列、
  38 条用例与 `U-AG/U-MB/A-AG` ID 一一映射、补 5 条边界契约与覆盖率统计。
- 仍延后（PM 决定，待 P1a 合入后一次改到位）：`memoryScopeFor` 的生产接线、
  旧/新混合格式改用 P1a 的 `memoryFormat` 作为唯一解析来源。

### 与 P1a 合并后接线（P1b 收口，`dev-v0.3.0-wt2` 第三次提交）

- **记忆注入真正生效**：`createForgeCore` 新增 `createMemoryBridgeOptions()`
  （`MemoryService.resolveScope` + `MemoryStore.read`），随 pi 会话工厂
  `memoryScopeFor` / `memoryRead` 一起传入；此前只有扩展实现、生产路径不安装。
- **删掉 memoryBridge 自带的 Markdown 解析**：解析与读盘统一走 P1a
  `MemoryStore.read`（`memoryFormat`），旧/新混合格式不再出现「旧段吞新条目」；
  作用域上限也改读 `MemoryStore` 返回的 `cap`（与 `MEMORY_LIMITS` 同源，不再写第二份常量）。
- **注入文本口径**：新格式条目补回行首 `- `（P1a 正文口径不含前缀），旧格式段原样输出。
- **记忆 RPC 注册进方法表**：P1a 的 `memory/*`、`bot|group getMemory/saveMemory`
  并入 `createForgeCore` 方法表；记忆根目录 = `<userDataDir>`（缺省 `dirname(piAgentDir)`）。
- 回归：混合格式（3 旧段 + 60 新条）与「真实旧文件副本 append 后注入」两条探针纳入单测。

### 验证

`npm run typecheck` 0；`@forge/core` 671、`@forge/extensions` 131、
`@forge/desktop` 515 pass + 3 skip、`@forge/ui` 665，全绿。


## v6.43（目标跟踪改顶部灵动岛：统一容器 + 等宽行，CV-S15 重写）

> 来源：用户 2026-12-19~21 三轮反馈定稿——「顶部设计不对，用上一半窄边的这种」「展开面积太大，尽量缩小但是能把事情说清楚」「多目标和任务是一个整体而不是几个个体，统一折叠，点击每条展开对应的」「灵动岛的作用应该是一个需要给用户看的多功能的一个提示窗，类似 iphone 一样」。
> 设计稿 `prototypes/goal-island-v8.html`（用户拍板最终稿）。本段只记**已实现**的行为与口径。

### 定位与边界

- 灵动岛 = 对话窗顶部「需要你看一眼 / 需要你处理」的**统一提示窗**，不只跟目标；像 iPhone 灵动岛那样，平时收成安静的一小条，有事才亮出来，点开就是那件事本身，处理完或结束就自动退场。
- **只管当前会话**：不跨会话聚合，不显示项目名/会话名。
- **只负责展示**：岛按传入条目渲染，不存业务状态、不调度、不调 IPC；多目标运行归目标组件，任务归 todo 快照，请求归提问/目标弹窗各自模块。数据与操作仍归各自模块。
- 无任何条目时**整个岛不渲染、不占位**。

### 条目与顺序

- 三类条目按优先级纵向排列：**需处理请求 → 目标 → 任务**。
- **需处理请求**（最高，警示色强调点、置顶）：`ask_user` 提问（问题全文、选项、推荐标记、自由输入；多题逐题作答、单选自动进题、多选勾选后提交）与目标裁决（`confirm` 确定/取消、`select` 选项列表、`input`/`editor` 输入框）。**新请求到达时自动展开该行**（要用户动手的事应立刻可见）；响应后该行消失，其余条目保留。
- **目标**（1..N）：行摘要为状态词 + **仅已运行**时长（不显示 token / 迭代轮次 / 无进展计数）；展开的目标卡只有目标全文（默认 2 行，超出给「展开全文」）、已运行、按相位显示的操作按钮，**卡内不显示步骤**。
- **任务**（0..1）：行摘要为进度圆点 + 完成数 `x/y`（>5 步压 4 点 + `+N`）；展开的任务卡有步骤轨道（完成/当前/待办）与**单块描述区**（点任一节点切换到该步骤完整描述并高亮，默认当前步骤），**卡内无目标按钮、无已运行**。任务全部完成时该行自动隐藏，新任务到达重新出现。

### 形态（用户第三轮反馈的核心）

- 整岛是**一个统一容器**（统一外框/背景/圆角/阴影），条目是容器内的**等宽行**（不是各条独立胶囊），行间 1px 分隔线；容器宽度上限 360px。
- **手风琴**：同一时间只展开一条；点该行展开、再点收起、点岛外或按 Esc 收起；某行消失后其展开态自动复位。

### 替换的四处旧入口

右侧抽屉、输入框上方的 TodoPanel、`AskUserQuestionPanel`、`GoalDialog` **均不再挂载**，功能改由岛的对应条目承接；**输入框工具行的运行态目标状态位也已移除**（`InstructionInput` 传 `hide-status-chip`，非目标模式不渲染 `.goal-chip`；目标模式下的「目标」标记保留）——「目标在跑」只由岛内目标行表达，输入框里再挂一个就是重复；点岛内目标行展开目标卡（无目标/已完成时安全无操作）。旧组件文件暂留，待清理阶段统一删除。

### 布局

岛**上移到对话顶栏那一行**（岛顶 = 顶栏顶，实测 46），水平居中、不压顶栏左右按钮、不遮输入框；展开时消息区按**超出顶栏下沿的部分**下推（`padTop = max(0, 岛高 − 顶栏高) + 14`，岛体全落在顶栏带内时回落 18），任何展开都不遮第一条消息；窄窗（1024）不横向溢出、岛宽 292.5 居中且不压按钮；卡内限高内部滚动。

### 行摘要执行者归属（2026-12-21 用户两次裁定后定稿）

用户原话：「灵动岛上面，可以像我之前说的 dsbot 的截图，把做这个任务的 bot 头像列出来」→ 首版做成**岛顶一排头像**后当场否决：「你是把干活的放到了顶部是吗？但是你这个问题是不知道是谁干什么任务…第一个是向用户提问不管，第二进行中的谁在 doing 不知道，第三个任务列表谁在做不知道」→ 改为**行级归属**；随后再收一次：「这个我箭头表的这些地方都不要展示人，就在每个任务项横条展示就行了，也没有需要这么细，只要知道谁大概在干什么事就可以」。

最终形态（只在行摘要上标）：

- **目标行 / 任务行**摘要右侧：16px 圆形头像 + 名字（`.iowner > .iavatar + .oname`）；干活中（`working`）加绿色状态环；窗口 ≤1100px 时**只留头像**、全名走 `title` 提示。
- **请求行不标**：那是要用户处理的事，没有执行者。
- **展开卡一律不展示人**：目标卡与任务卡内无头像、无「执行者」字样；任务卡步骤节点只留 完成 / 当前 / 待办 + 编号。
- **不做岛顶头像条**：一排头像只能说明「有人在干」，看不出「谁在干哪一件」。
- 数据：`IslandRow` 的 goal / task 分支带 `owner`（`IslandAvatar{id,label,color?,working?}`），`rowOwner()` 取行归属、请求行返回 `null`；未传时回退 `defaultIslandOwner()`（单引擎会话 = 1 枚 `π`，`working: true`）；`avatarLabel()` 取名字首字符、空串兜底 `?`。宿主 `ConversationView.vue` 传 `islandOwner = defaultIslandOwner()`；**多 Bot / 群的多归属待 Bot 实体接入后由宿主按会话成员传入**，岛侧接口不改结构。
- 样式全部由中性 token 推导（`color-mix(... var(--muted-foreground) ...)`、绿环 `var(--success)`），`color` 仅作覆盖用，不写死品牌色；无新增 RPC / 轮询，无新数据源，文字走 `{{ }}` 插值自动转义。

### 验证

- forge-ui 全量单测 **665/665**、forge-core **609/609**、forge-extensions **109/109**、forge-desktop **502 tests / 499 pass / 0 fail / 3 skipped**；typecheck exit 0（来源：2026-12-21 定稿后实测；后续如再变以最终为准）。
- 单测：`islandEntries.test.ts` **共 14 条 / 14 通过**——原 10 条（行构建与可见性、islandTasks、formatElapsed、goalElapsedSeconds）+ **行摘要执行者归属 4 条**（`defaultIslandOwner` 回退 / `avatarLabel` 取首字符 / 目标行与任务行带 owner 且请求行不带 / 未传 owner 回退 π，与 `U-CV-044` 对齐）；`islandAsk.test.ts` **12 条**（ask 逐题作答与提交载荷）。
- e2e：ISLAND-E2E-001~010（含 002b / 003b / 004b）已全部落地并执行——`island.spec.ts` **13 passed（46.3s）**；五个相关 spec（island + goalVisibleSurface + goal + goalFloatingMenuGeometry + settings）合并 **49 passed（1.8m）**；`islandEntries.test.ts` **14/14**（来源：2026-12-21 定稿后实测；后续如再变以最终为准）。

### 文档

- PRD `03_conversation.md`：CV-S15 重写为顶部灵动岛，AC-CV-068~**084**（原 068~076 中与抽屉绑定的条款按新形态改写，070/071/072/075/076 继续适用；新增 077~083；**084 = 行摘要执行者归属**）。
- 测试设计：数据/验证关系网重写（**9 实体、17 条 AC**）、边界契约新增 BC-CV-012/013、覆盖基线扩到 **17 条 AC**、新增 U-CV-042/043/**044**、A-CV-023、**ISLAND-E2E-001~010**；旧 TRACK-E2E-001~007 / TODO-E2E / 抽屉几何用例的去向逐条登记在 `e2e.md`。
- API / DB：**已评估，无需调整**——本轮无新增 RPC、无表结构变化，`goal/status`、`conversation/getTodoSnapshot` 与 TodoSnapshot 形状均沿用既有契约。

### 遗留

- 多目标数据源当前每会话仍只有 1 条（多目标运行归目标组件，尚未支持多目标并存）；岛侧结构已按 1..N 参数化，届时无需改结构。
- 短时提示（错误、排队中的待发消息）属第二批，本轮未做。
- 四个旧组件文件已无挂载点，留待清理阶段统一删除。

## v6.42（目标跟踪面板：步骤级跟踪 + 右侧抽屉，CV-S15）

> 来源：用户看完 goal 可见面后提出「差一个这个目标的跟踪」，从 demo（`prototypes/goal-tracker-demo.html`）选定方向 B（步骤级跟踪）+ 位置 A（右侧抽屉）。

### 改动（已实现，待 QA 复评）

- **目标跟踪抽屉**：点输入框状态位打开右侧抽屉（`GoalTrackerPanel.vue`），展示目标全文（长文展开/收起）、状态、用量（来自 `goal/status`）与全量步骤清单（completed ✓ / in_progress ● 高亮 / pending ○、完成数、进度条）；点遮罩/关闭按钮收起；目标完成 / 清除后抽屉自动收起（`ConversationView.vue` 监听状态串为 null/空/complete）。
- **状态位操作浮窗并入抽屉**：点状态位不再弹小型操作浮窗，改为打开抽屉，原浮窗的编辑 / 暂停·恢复 / 清除动作移到抽屉底部操作区（命令语义与相位规则沿用 CV-S14，清除仍走 AC-CV-061 时序守卫）。这是相对 v6.41 的口径变化。
- **步骤数据零改插件**：复用 `@juicesharp/rpiv-todo` 写进会话转录的 `rpiv-todo-state` custom entry，经新 RPC `conversation/getTodoSnapshot` **只读**最后一条（last-write-wins）投影为 TodoSnapshot；**不写转录、不自建步骤存储、不改 pi-goal / rpiv-todo 源码**。抽屉读 `tasks` 全量（过滤 deleted、按 id 排序），**不套 `selectVisibleTasks` 的跨轮隐藏**。实时快照优先、RPC 不反覆盖；转录缺失/损坏/空 → `snapshot:null` 降级。
- **目标模式引导**：forge 自有 goalBridge 扩展在 `before_agent_start` 钩子向系统提示追加「先用 todo 拆 3–8 步、做一步标一步」引导；对 `messageType: 'user' | 'custom'` 都注入（pi 1.10 联合事件，续跑轮是 custom），非目标轮零注入，含幂等；不改插件源码。
- **步骤归属与恢复**：goal id 以 `goal/status` 转录读取值为准；新建/清除用代次立即清空、编辑/恢复打一次性保留标记；id 轮换原因不明时保守保留。重启恢复读转录 `rpiv-todo-state`。
- **降级**：无 todo / RPC 失败 / 空 snapshot 时**整块步骤区不渲染**（无引导文案 / 空步骤区 / 进度条），只显全文/状态/用量；状态位仍只显状态词不出现 0/25，完成态沿用 R04 隐藏 chip。

### QA 返工（pi-goal 0.58.3 状态串 + 4 项 P1，2026-12-18）

- **0.58.3 状态串适配**（`goalStatus.ts`）：识别 `active 3m`、`82k tok left`、`20k tok over`、`token limit`、`paused*`（含 `paused · stalled` / `paused prev limit` / `paused auto 25/25`）、`waiting`、`blocked`、`usage limit`、`complete`；旧 `… · automatic x/y` 格式继续兼容。
- **口径**：`tok left` = 进行中 + 剩余预算标签；**`tok over` = 预算用尽 + 超出标签，动作 编辑/恢复/清除**；`token limit` = 预算用尽；`paused*` = 已暂停；`waiting` = 等待中；`usage limit` = 额度用尽；`blocked` = 受阻；`complete` = 已完成。
- **引导活跃判定收紧**（`goalTodoPrompt.ts`）：`isActiveGoalStatus` 只对旧 `active …`、新 `active 3m`、`… tok left` 注入 todo 引导；paused*/blocked/waiting/usage limit/token limit/tok over/complete 不注入。
- **长文展开/收起**（`GoalTrackerPanel.vue`）：目标全文 >240 字符或 6 行才显示「展开全文/收起」原生按钮，`aria-expanded` 同步，关闭抽屉复位。
- **跨会话竞态**（`ConversationView.vue`）：RPC await 后校验会话未变且序号最新，切会话作废在途请求，`snapshot:null` 显式清零；判别性负向验证（临时删守卫 → 用例复红 → 恢复通过）。

### 空态口径调整（2026-12-19）

- **无 todo 时整块步骤区不渲染**（`GoalTrackerPanel.vue`）：删掉「目标进行中，暂无步骤；可让模型先拆步…」引导文案与空进度条，抽屉只保留头部状态、目标全文、用量；有步骤时清单 / 完成数 / 进度条不变。用户口径：目标进行中就够了，没有步骤时后面不要显示。
- **配套**：`trackGoalPanel.spec.ts` 无步骤场景断言改为 `toHaveCount(0)`，PRD AC-CV-073 / 测试设计 / 变更说明同步；e2e `trackGoalPanel` 7 passed（改前 4 条因 `.empty-hint` 可见失败 → 改后全绿），typecheck exit 0。

### 关闭按钮几何修正（2026-12-19）

- **现象 / 根因**：目标跟踪抽屉头部 `.tk-close` 是固定 26×26 图标按钮，但未覆盖全局 `button { padding: 6px 14px }`；`box-sizing: border-box` 下横向内边距 28px 超过 26px 宽度，内容盒被挤成 0，`×` 向右溢出，实测按钮被撑到 **30px 宽**，视觉上像被拉宽的胶囊。不是设计改动，是全局按钮内边距回归。
- **修复**：`.tk-close` 补 `padding: 0; flex: none;`（`line-height: 1` 原有），保持 26×26、圆角、边框、背景、悬停与 `title`/`aria-label` 不变；不改 `global.css`。原型 `prototypes/goal-tracker-demo.html` 同步同一口径。
- **回归锁**：`trackGoalPanel.spec.ts` TRACK-E2E-001 增加几何断言（宽高均 26 且相等、`scrollWidth <= clientWidth`、`scrollHeight <= clientHeight`）；判别性验证：未修代码上 RED「关闭按钮宽度应为 26，实测 30」，修后 GREEN。forge-ui 单测 **629/629**、typecheck exit 0；e2e `trackGoalPanel` **7 passed**。

### 完成报告分节标题改为标准字号加粗（2026-12-19）

- **现象 / 根因**：报告分节标题写作 `## 目标` 等 Markdown 二级标题，对话渲染为大号 h2；模板是交给模型的提示词，模型会照抄结构。用户口径：标准字号加粗即可。
- **修复**（`piGoalSummaryTemplate.ts`）：`GOAL_SUMMARY_TEMPLATE_ZH` 五个分节标题 `## X` → `**X**`，正文、注释、占位提示不变；旧 `##` 版保留为 `GOAL_SUMMARY_TEMPLATE_ZH_LEGACY` 仅用于识别。
- **迁移**：`ensureGoalSummaryTemplate` 发现模板内容等于旧默认（忽略 CRLF / 首尾空白）时升级为新默认；已是新默认不改写；用户改过的模板（哪怕带 `##`）逐字节保留。不改 Markdown 渲染器的全局 h2 样式。
- **回归锁**：`piGoalSummaryTemplate.test.ts` 更新标题断言并新增 4 条迁移用例（旧默认升级 / CRLF 旧默认升级 / 用户自定义保留 / 已是新默认不改写）；独立迁移演练脚本三项均通过（旧默认→新默认、自定义字节不变、新默认 mtime 不变）。真实 agentDir 的迁移由重启后程序执行，未手动触碰。

### 步骤区圆圈/连线对齐修正（2026-12-19）

- **现象 / 根因**：步骤列表的圆圈不在同一竖线（当前行 `border: 1px` 占位，内容整体右移 1px），连接线 `.step-line` 写死 `left:20px; top:30px; bottom:-3px`，只覆盖本行剩余高度，盖不到下一行上内边距 + 行距，每段线下方留约 11px 断缝；线心 20.75px 也未对准圆心 20.5px。
- **修复**（`GoalTrackerPanel.vue`）：把圆圈尺寸、行内边距、行距、线宽收敛为 `.steps` 上的一组 CSS 变量，`.step` / `.mk` / `.step-line` 全部由 `calc()` 推导；线从本圈底边画到下一圈顶边，线心 = 圈心；`.step.current` 的边框改为 `inset box-shadow`（不占盒内空间），高亮不再挤动圆圈与连线。不改 HTML 结构、不改数据/文案。
- **回归锁**：`trackGoalPanel.spec.ts` TRACK-E2E-002 增加几何断言（圈心两两差 ≤0.5px、线与上下圈间隙 ≤1px、线心对准圆心 ≤0.5px、完成段颜色保留）；判别性验证：未修 CSS 上 RED 汇总 `圆圈 1 与圆圈 0 偏差 1.00px`、`线段 0/1 与下圈顶边间隙 11.00px`，修后 GREEN。forge-ui 单测 **629/629**、typecheck exit 0；e2e `trackGoalPanel` **7 passed**。原型页同步同一变量口径。

### 目标完成输出中文化（2026-12-19）

- **完成报告默认中文模板**：forge 启动时在**显式注入的** agentDir 写一次中文模板 `forge-goal-summary.zh-CN.md`（`piGoalSummaryTemplate.ts`），并在 `pi-goal.json` 写入 `completionSummary.template` 指向它。分节标题用 `**目标**` 等加粗正文（标准字号），不用 `##` Markdown 标题（会渲染成大号 h2，用户反馈字号过大）；旧默认（`##` 版）模板在启动时自动升级为新默认（忽略 CRLF / 首尾空白差异），用户改过的模板永不动。**只在用户没有自定义 `completionSummary.template` 时写入**——用户自定义模板优先、不覆盖；保留 JSON 未知键、损坏的 JSON 不动、原子写；未注入 agentDir 的调用点（如测试回退）不执行，避免误写系统 `~/.pi`。
- **工具行去英文前缀**：`goalToolDetails.ts` 新增 `stripGoalToolResultPrefix`，`ToolCallCard.vue` 行摘要与展开正文都去掉 `Goal complete:` / `Goal blocked:` / `Goal waiting:` 三种英文前缀（大小写不敏感、多空格），中文摘要保留；非 goal 工具不处理。GOAL-E2E-008 对三个终局工具均断言英文前缀不出现。
- **口径边界**：模板最终文案由模型按提示词生成，单测只保证模板 / 配置正确；前缀正则只覆盖上述三种英文前缀；用户 `pi-goal.json` 已损坏时按设计不动（中文模板不生效，但不影响 Forge 启动）。
- **根因修复（PI_CODING_AGENT_DIR 钉根）**：此前主进程只设 `PI_MEMORY_DIR`、**没有设 `PI_CODING_AGENT_DIR`**；in-process 的 pi-goal 走 pi SDK `getAgentDir()`，无该 env 就回落 `~/.pi/agent`，那里没有 `pi-goal.json`，所以上面的中文模板与设置页轮次配置（`continuationLimits` 的 `automaticTurns` / `noProgressTurns`）都读不到、报告仍是英文标题。现 `piRuntime.ts` 新增 `applyForgeAgentEnv(agentDir, env)`，用 `??=` 钉根（外部已设该 env 则保留、不覆盖）；`main.ts` 在 `forgeAgentDir` 解析后、`createForgeCore` 之前调用一次。模板与轮次配置从此与 pi-goal 同根、都从 `<userData>/agent` 读取。进程级验证：重启实例的环境变量确已指向该目录、`~/.pi` 无文件被改写、配置与中文模板都在；**真实模型报告标题与轮次值生效仍待真机发一次目标验收**。

### Goal 气泡顺序：system 消息不再渲染成工具行（2026-12-19）

- **现象 / 根因**：发目标后对话区顶部先出现 `FORGE ✓ 工具`，Goal 气泡在下面。真实转录 `forge-de08a2b2-….jsonl` 里 entry[6] 是 pi 每个会话开头写入的 `role:"system"` 消息（content 为空、带 sections），entry[7] 才是目标用户消息；`loadPiSessionHistory.ts` 的角色映射把「非 user / 非 assistant」一律当 `tool`，system 消息因此变成一条无名字、无正文、已完成的工具行，历史回填后排在用户气泡之前。实时 `todo` 工具行会显示「更新任务清单」并有正文，与截图不符，所以那一行只可能是 system 消息。
- **修复**（`loadPiSessionHistory.ts`）：`message.role === 'system'` 直接跳过——system 是模型上下文，不是对话内容；`toolResult` 仍映射为 tool，compaction 分隔标记（单独构造的 `role:'system' + compacted`）不受影响。
- **回归锁**：`loadPiSessionHistory.test.ts` 新增 1 条：含 system + user(`/goal …`) + toolResult 的转录 → 历史必须为 `[user, tool]` 且无无名字工具行。判别性 RED：未修时实际为 `[{role:'tool',content:''}, user, tool]`；修后该文件 13/13 通过。
- **口径**：不改 2026-11-03 的产品口径（`/goal <目标>` 仍保留用户 Goal 气泡，控制命令仍不留气泡）；不改普通消息、排队派发、历史回放的既有顺序。

### 验证（已跑）

- **单测（四包全量）**：forge-ui **629/629**、forge-core **609/609**、forge-extensions **109/109**、forge-desktop **489 tests / 483 pass / 3 fail / 3 skipped**（3 条为存量失败，非本轮）。历史对比：返工前 625/609/107/472 → QA 返工后 627/609/109/472 → 中文化后 forge-ui 629 / desktop 481/475 → env 钉根 +3 后 desktop 484/478 → 标题字号迁移 +4 后 desktop 488/482 → 气泡顺序回归 +1 后 desktop 489/483（各旧值为当时快照，非当前值）。
- **定向新增**：`goalTracker.test.ts` 13、`goalTodoSnapshot.test.ts` 7、`goalTodoHint.test.ts` 10、`goalStatus.test.ts` 14（0.58.3 表驱动）、`readLatestTodoState.test.ts` 4；中文化轮新增 `piGoalSummaryTemplate.test.ts`（现 12 条，含标题格式与旧默认迁移）、`createForgeCore.test.ts` +1、`goalToolDetails.test.ts` +2（共 9）、GOAL-E2E-008 三终局工具英文前缀断言；env 钉根新增 `piRuntime.test.ts` +3（该文件 9/9）；气泡顺序新增 `loadPiSessionHistory.test.ts` +1（该文件 13/13）。
- **typecheck**：`npm run typecheck` exit 0；`git diff --check` exit 0。
- **E2E（`FORGE_E2E_PORT=51732`）**：`trackGoalPanel` TRACK-E2E-001~007 **7 passed**；`goalVisibleSurface` **9 passed（28.9s）**（含 GOAL-E2E-008）；五 spec 合并（goalFloatingMenuGeometry + goalVisibleSurface + goal + trackGoalPanel + settings）**48 passed**。
- **存量失败（非本轮）**：`todoPanel.spec.ts` 的 TSC-E2E-009b（把本轮 `ConversationView.vue` 改动 stash 后重复 5 次仍 5/5 失败，hero 抬升过渡期 TodoPanel 与输入框相交）。
- **遗留风险**：应用重启后的真实恢复、真实 `before_agent_start` 注入目前只有 mock E2E + 单测，真实 pi 进程验证需重启应用后补；代次清空只在内存，清除后立即重启可能重现转录旧步骤（此时无状态位、抽屉不可达，影响有限）。
- **历史遗留**：`goalMenuTitle.ts` 已无生产调用方（旧状态浮窗移除后只剩测试引用），按返工单不清理、不影响计数。

### 改动文件（23：修改 14 + 新增 9）

- 修改：forge-ui `ConversationView.vue`/`InstructionInput.vue`/`GoalTools.vue`/`useGoalState.ts`/`bridge.ts`/`mock-bridge.ts` 与 `goal.spec.ts`/`goalVisibleSurface.spec.ts`/`goalFloatingMenuGeometry.spec.ts`；forge-core `conversationService.ts`/`conversationMethods.ts`/`index.ts`；forge-desktop `ipc-contract.ts`/`pi/piConversationAdapter.ts`；forge-extensions `goalBridge/extension.ts`。
- 新增：`GoalTrackerPanel.vue`、`utils/goalTodoTracker.ts`、`pi/readLatestTodoState.ts`、`goalBridge/goalTodoPrompt.ts` 及 `goalTracker.test.ts`/`goalTodoSnapshot.test.ts`/`goalTodoHint.test.ts`/`readLatestTodoState.test.ts`/`e2e/trackGoalPanel.spec.ts`。

### 文档

- PRD `03_conversation.md` CV-S15 + AC-CV-068~076；API `03_conversation.md` + `index.md` 补 `conversation/getTodoSnapshot`；DB `schema.md` 补 rpiv-todo 转录只读语义；测试设计两网 + 流程图 + 7 条 e2e；《本次测试用例变更说明》见 `test-cases-change-log.md`。


## v6.41（goal 可见面补全：从"装了插件"到"用户能看懂、能控制、能配置"）

> 来源：2026-11-03 用户「我记得我加入过 goal 的插件，把这个插件集成进来，你设计一下」，
> 经多轮交互定稿（`+` 圆钮 / 状态位独立 / 附件不可被顶掉 / 不加含糊按钮 / 轮次上限留空）。

### 状态位隐藏自动轮次（2026-12-18 用户裁定）

- 用户反馈状态位上的 `0/25` 干扰，明确「不想看这个数字，后台计数就行」。
- **状态位**（`goalChipLabel.ts`）：所有相位统一显示状态词（进行中 / 已暂停 / 受阻 / 等待中 / 预算用尽 / 已完成），不再显示 `12/25` / `12/∞`。
- **浮窗标题**（`goalMenuTitle.ts`）：改为「进行中」+ token 预算，去掉「自动 x/y」；**悬停 title**（`GoalTools.vue`）：从 pi-goal 原文剥掉 `automatic` 段，保留等待原因 / 耗时 / 预算等排障信息。
- 轮次计数、上限判断、设置页 `automaticTurns`、状态解析全部不变；编辑面板用量摘要与终局工具卡片不受影响。
- 验证：`goalChipLabel.test.ts` / `goalMenuTitle.test.ts` 15/15；forge-ui `npm test` 611/611（609 + 新增 2 条）；typecheck exit 0；goal + geometry + settings 四 spec 合并 e2e 41/41。

### 解决的问题

2026-10-10 已补过一轮宿主能力（uiContext + 徽标 + 弹窗），但用户可见面仍有 8 个缺口：
**目标全文看不到**（状态串只有 `active 3m · automatic 12/25`）、裸 `/goal` 的 TUI 菜单
GUI 不可达、设置页无目标配置、`GoalPanel.vue` 设计里列了却从未实现、三个终局工具只翻了名字
（summary / reason / evidence / resume_at 全没露出）、徽标不可点、`goal_wait` 语义无呈现、
**且 `GoalBadge` / `GoalDialog` 用了 8 个 `design-tokens.css` 里根本不存在的变量名**（全靠
`var(--x, 兜底字面量)` 活着，于是长期是米色 + 紫色的"外来户"；`GoalDialog` 主按钮
`background: var(--accent, #534ab7)` 在浅色主题下是极浅灰配白字，基本看不见）。

### 改动

**令牌对齐（P0）**
- `GoalBadge.vue` / `GoalDialog.vue` 全部换成真令牌（`--card` / `--input` / `--muted-foreground` /
  `--primary` / `--brand-accent` / `--elev-1`）；徽标 active 态由紫 `#534ab7` → 青瓷绿 `--brand-accent`，
  弹窗主按钮由浅灰 `--accent` → 近黑 `--primary`。
- 新增 **`test/designTokens.test.ts` 守卫**：扫全量源码，任何 `var(--x)` 引用了未定义的令牌即红
  （白名单只留 `--radius-full` 这一处与目标无关的存量）。

**目标状态读取（P1）**
- 新增 `forge-desktop/src/pi/readLatestGoalState.ts`：读会话转录里**最后一条** `goal-state`
  custom entry（pi-goal 的持久真源），复用 pi 自己的 `SessionManager.getBranch()`，不手写 JSONL 解析。
- 新增 RPC `goal/status`（core 定契约 `GoalStatusSnapshot`、desktop 注入 `resolveSessionFile`）。
- 踩坑记录：pi 的 entry 必须带 `id` + `parentId` 才串成树，缺了 `getBranch()` 返回空 ——
  最初 fixture 就这样假绿过，已在测试注释里写明。

**目标交互（P2 / P2c）**
- 新增 `GoalTools.vue`：输入框工具行的 **`+` 圆钮**（28px，与发送钮同尺寸）→ 浮窗两项
  「附件 / 目标」；**目标状态位**独立一格（`+` 右侧，仅目标存在时出现，显示 `12/25` +
  青绿呼吸点）→ 浮窗「编辑目标 / 暂停·恢复 / 清除」。`+` 恒定不灭，附件永远点得到。
- 设定 / 编辑目标改为**输入框目标模式**（`goalMode`，`InstructionInput.vue` / `GoalTools.vue`）：
  点「+」→「目标」进入目标模式，目标全文回填输入框，按 Enter 发 `/goal <目标>` 或 `/goal edit <目标>`；
  不新增对话框组件。原设计稿写「新增 `GoalEditor.vue` 对话框」，**实际仓库无此文件，属不实条目，此处订正**。
- 新增 `utils/goalPhase.ts`：`status → 相位` 与 `相位 → 动作` 的显式映射
  （`usage_limited` / `budget_limited` 归"需介入"；`complete` / `unknown` 只给「清除」）。
- 所有动作只发 `/goal …` 斜杠命令文本，由 pi-goal 自己解析执行 —— **forge 不复制状态机**。

**浮窗几何：写死像素 → 实测法（2026-11-03）**
- **病灶**：目标状态位浮窗（`.status-menu`）与「+」浮窗（`.add-menu`）的垂直位置写死成
  `bottom: calc(100% + 105px)`，而触发器（目标标记 / 「+」圆钮）是**钉在输入框底边**的 ——
  输入框高度一变（用户拖 `.cb-resize`、正文自动增高），「触发器底边 → 卡片上沿」这段距离跟着变，
  写死的偏移必然漂：浮窗压进输入区、盖住正文（正是第一轮被用户否掉的错）。
  实测偏差：拖高 120px 后浮窗下沿落进卡片 **120px**，正文自动增高时落进 **157px**。
- **改法**：新增纯函数 `utils/goalMenuGeometry.ts`（`computeGoalMenuLift` / `goalMenuGap`）——
  浮窗打开那一刻量「触发器底边 → 卡片上沿」的真实距离 + 8px 间隙，写进 inline style；
  卡片尺寸再变由 `ResizeObserver` 重量；CSS 里的 `calc(100% + 105px)` 降级为**兜底**
  （拿不到参照盒时用它，而不是让浮窗压在触发器上）。
  口径从「相对某个像素」改成「相对输入框」—— 这条公式天然跟着输入框高度走。
- **测试**：`test/goalMenuGeometry.test.ts`（纯函数单测）+ 浏览器级几何用例
  `e2e/goalFloatingMenuGeometry.spec.ts`（GEOM-E2E-001~007）：
  贴卡片外侧、与输入区零相交、对齐触发器、不出视口、拖高与自动增高后**间隙不漂移**。
  反向验证：落位改回写死像素（去掉 inline style，退回 `calc(100% + 105px)`）后
  **7 条里 6 条红**（静息态间隙 −0.2px、拖高后 −120px、开着自动增高后 −157px、矮窗口顶出视口、
  「+」浮窗拖高后漂移），只有 GEOM-E2E-005 仍绿 —— 正因如此补了 GEOM-E2E-007
  （「+」浮窗在输入框变高后的漂移），把这条盲区堵上。
  这条「改动前必红」是用例存在的意义。

**设置（P3）**
- 新增 `forge-desktop/src/pi/piGoalSettings.ts` + `goalSettingsMethods.ts` +
  RPC `goal/getSettings` / `goal/saveSettings`：读-改-写 `<agentDir>/pi-goal.json`，
  **保留未知键**、原子写、非法值拒绝且不动文件。
- 语义关键：`automaticTurns` **留空 = 删除该键** → pi-goal 回落默认 25 轮；
  写成 `null` 才是「不限」，两者不可混。`noProgressTurns` 默认 3。
- 新增 `GoalSettings.vue` 挂「个性化」Tab，并提示"新开会话生效"（pi-goal 只在会话启动时读设置）。

**终局工具卡片（P4）**
- 新增 `utils/goalToolDetails.ts` + `ToolCallCard` 渲染 `details` 证据行：
  `goal_complete` → 目标 / 轮次 / token / 完成说明；`goal_blocked` → 受阻原因 / 证据 / 连续轮次；
  `goal_wait` → 等待原因 / 唤醒时间（绝对优先，无则回落毫秒）。

### 验证

| 项 | 结果 |
| --- | --- |
| forge-ui typecheck（vue-tsc） | 通过 |
| forge-ui 单测 | **609/609**（源码实跑 `node --experimental-strip-types --test` 实测，tests 609 / pass 609 / fail 0）。阶段4 QA 复评为 602/602，其后因阶段4返工新增 AC-CV-061 取消流保护用例 7 条升至 609（PM 核定）。goal 相关测试文件用例数经源码实测：goalStatus 12 + goalPhase **13** + goalChip **10** + goalChipLabel 6 + goalMenuGeometry 6 + goalMenuTitle 7 + goalNotice 8 + goalToolDetails 7 + commandInput 7 + designTokens 1 + goalStage2A 13 + goalStatusClearGuard 6 + goalStage2AWiring 6 |
| forge-core 单测 | **602/602** |
| forge-extensions 单测 | **98/98** |
| forge-desktop 单测 | **467 tests / 459 pass / 5 fail / 3 skipped**（干净基线 434/426/5/3 → 本轮净增 **33 例全过**；5 条失败经干净基线 worktree 对照**同名同数、存量**：工厂注入 adapter 2、ensurePiShellPath 2、建窗底色令牌同源 1） |
| 全部 workspace typecheck | exit 0（QA 阶段4复评实测） |

### 未做（明确不做）

- `GoalPanel.vue` 详情面板（用户裁定：面板只是"现在怎么样"，信息已由编辑对话框 + 状态位 tooltip 覆盖）。
- 目标履历 / "查看详情"按钮（用户裁定：不明确的东西不加）。
- 裸 `/goal` 的 TUI 菜单等价物（由 `+` 浮窗 + 编辑对话框承担）。
- 受管运行 RPC（`rpc.enabled`）：会把"任何扩展可替用户启动/取消目标"的通道暴露出去。

### 文档

设计：`docs/plan/goal-ui-completion-20261103095500.md`；API：`docs/api/03_conversation.md`
新增 `goal/status` / `goal/getSettings` / `goal/saveSettings` 三节；PRD 索引新增 goal 扩展条目
（编号 CV-S14；CV-S12 已归 ask_user_question，见 `prd/index.md`）。

> 注：v6.41「未做」里的「GoalPanel 详情面板」在后续 CV-S15 中以**右侧抽屉目标跟踪面板**形态落地（方向 B 步骤级跟踪），该项不再成立；其余未做项不变。


## v6.40 (插件市场暂不开放：从设置页摘除「插件」Tab 入口)

> 来源：远端 release-notes.md v6.40 条目（本次合并据其补入 changelog，原 changelog 缺该版本号）。

### 改动

- 设置页摘除「插件」Tab 入口，插件市场暂不开放。
- e2e `shortcuts.spec.ts` 设置页 Tab 断言由 6 个改为 5 个。

## v6.39 (子 Agent 展开体限高：长报告不再把整页拉高)

> 来源：用户 2026-11-01 真机自测反馈——「现在这种工具展开的高度，做一个最大上限，
> 不然像截图的这种，非常多内容，整个就把页面拉高，正文也看不到，控制一定高度，然后滚动」。

### 问题

子 agent 一次能跑几十次工具、再吐几千字报告。v6.37 把过程流改成**行内原地展开**后，
展开体没有任何高度上限：内容有多少就铺多少，一个长报告能把消息流撑到两三屏高，
主对话正文与输入框被整体挤出视口——展开本是为了「愿意看就看」，结果变成「一展开就
没法干活」。普通工具行（`ToolCallCard` 的 `.tool-summary`）早有 `max-height: 180px`，
唯独 Agent 行漏了这层保护。

### 处置

`.agent-body` 内部新增滚动视口 `.agent-scroll`：

| 项 | 取值 | 理由 |
|---|---|---|
| 高度上限 | `clamp(236px, 46vh, 520px)` | 约半屏；矮窗口有 236px 托底，不剩一条缝 |
| 滚动 | `overflow-y: auto` | 超出即内部滚 |
| 穿透 | `overscroll-behavior: contain` | 滚到底不把主对话一起带着滚（同 `MessageListItem.tg-scroll`） |
| 滚动条 | `3px` 半透明圆角 | 与 `TodoPanel` 同一口径 |
| 边缘 | `mask-image` 上下 18px 渐隐 | 暗示「还有内容」而非硬切；**未溢出时用 `.is-short` 关掉**，短报告不被虚化 |

**为什么限高不直接加在 `.agent-body` 本身**：折叠动画走外层
`.agent-shell { grid-template-rows: 0fr↔1fr }`。body 一旦自带
`max-height + overflow`，`0fr` 收缩时高度会被自身滚动容器吞掉而不是塌成 0，
展开/收起会出现「半截内容残留」。所以限高只加在 body **内部**的滚动视口上。

配套交互：运行中内容持续增长时**贴底才自动跟随**，用户往回翻即停止跟随（同主对话
的 followGate 取舍）；首次展开默认停在底部看最新进度。

失败/终止错误块留在限高区**外**：错误必须一眼可见，不该藏在滚动里。

### 验证

- `npm run typecheck -w @forge/ui` → 0 错误
- `e2e/subagent.spec.ts` + `contentWidth.spec.ts` + `conversationHistoryTimeline.spec.ts`
  → **21/21 通过**
- 新增两条用例锁住行为：
  - `SUB-E2E-013`（P0）超长过程（seed 60 段 JSONL）展开后：`scrollHeight` 明显超出
    可见高、可见高 ≤560px 且 < 视口 60%、`scrollTop` 可推进 —— 证明「限住了且真能滚」
  - `SUB-E2E-014`（P1）短内容（单行结论）展开后带 `.is-short`、高度 <236px ——
    证明没有把短报告也套进限高/虚化

## v6.38 (pi 引擎 0.84.3 → 1.4.0：修通子 agent「createCodemodeExtension is not a function」)

> 来源：用户 2026-11-01 反馈——子 agent 三种类型（Explore / general-purpose / 自定义）全部
> 立即失败，报 `createCodemodeExtension is not a function`，子代理机制整个不可用。
> 定位结论：不是 UI、不是子 agent 功能本身，是**引擎与插件版本错配**。
> 处置：按用户选择走「B = 整体升级引擎」，而非把插件钉回旧版（A）。

### 根因

forge 的 pi 引擎锁在 **0.84.3**，而扩展目录里装的 `@tintinweb/pi-subagents` 已是
**0.22.0**——其 `peerDependencies` 要求 `@earendil-works/pi-coding-agent >=1.1.0`，
`dist/agent-runner.js` 顶层 import 了 `createCodemodeExtension` / `createMcpExtension` /
`createToolSearchExtension` 三个工厂函数，而这三个在 0.84.3 里**根本不存在**。

失败发生在子 agent **进程启动阶段**，与 agent 类型无关——这正是「三种类型报同一个错」
的指纹。插件靠 pi 的 jiti 加载器解析宿主 SDK（扩展目录自身没有 pi 依赖），所以升级前
解析到的是 forge 的旧 SDK，必然缺导出。

补充事实：release 环境装的 0.19.0（peer `>=0.84.0`）一直正常，只有 dev / 被
`pi update --extensions` 升过级的目录才坏。但 `startupUpdate` 每次 forge 版本变化都会
无上限更新插件，**正式版迟早也会踩**——这是结构性缺陷。

### 改动

| 层 | 文件 | 内容 |
|---|---|---|
| 依赖 | `packages/forge-desktop/package.json` | `@earendil-works/pi-ai`、`@earendil-works/pi-coding-agent` 0.84.3 → **1.4.0**（同步装上 `pi-tui` / `pi-mcp` / `pi-codemode` / `pi-agent-core`） |
| 扩展 | `canvasHint/extension.ts` | `before_agent_start` 在 1.0 起是 user/custom **联合类型**：只有用户提交的消息带 `prompt` 原文，`pi.sendMessage(triggerTurn)` 那一路没有。改为按 `messageType` 分支取 prompt，custom 一路按空串处理（仍追加常驻段，只是不做出图意图判断） |
| 端口 | `piConversationAdapter.ts` | `steer`/`followUp` 返回值 `Promise<void>` → `Promise<unknown>`：pi 1.0 起返回 `QueuedInputDisposition`，而 forge 从不读它；钉死旧类型会让真实 AgentSession 不再满足端口 |
| 修正 | `theme.ts` | 顺手修本源漂移：`design-tokens.css` 的 dark `--background` 早已是 `oklch(0.235 0.008 265)`，`theme.ts` 却还停在 `oklch(0.215…)` = `#18191d`；按令牌换算改为 `#1c1e22`（v6.36 令牌调整时漏同步，测试一直红） |
| 测试 | `canvasHint/extension.test.ts` | 补 `messageType` 字段；新增一条 custom 分支用例（缺 prompt 不得抛错） |
| 测试 | `piConversationAdapter.test.ts`、`createPiAgentSessionFactory.test.ts` | 去掉对「模型凭据未配置」中文改写的断言——CV-ERR-01 起 adapter 层只透传 raw，文案由 UI `errorPresentation.ts` 按分类生成。旧断言与实际契约不符，属陈旧测试 |
| 测试 | `e2e/goal.spec.ts` | 三处陈旧写法修正（项目树展开 / `.conv-view` 类名 / `emit` 补 sessionId 位），15 项由全红转全绿 |
| 测试 | `e2e/session.spec.ts` | SESSION-E2E-001 断言由「末位」改「首位」：v6.26 起按激活序排序，新建会话置顶 |
| 测试 | `e2e/contentWidth.spec.ts` | 宽模式「铺满」判据由硬编码 `vw-400` 改为占会话视口 ≥90% ∧ 绝对宽 >1100px |

### 破坏性变更的实际影响面（勘察结论）

pi 1.0 把系统提示与对话历史搬进 session transcript，官方称「mentions clone 在旧版
pi 上会丢对话历史」。对 forge 而言影响面**极小**：全仓只有 2 处编译错误，均为签名收窄，
无行为变更。forge 用到的 API（`createAgentSession` / `DefaultResourceLoader` /
`ProjectTrustStore` / `SessionManager` / `SettingsManager` / `ModelRuntime` /
`calculateContextTokens` / `estimateTokens` / `getShellConfig` / `loadSkillsFromDir`）
在 1.4.0 全部保留。

### 验证

- `npm run typecheck`（4 包）→ **0 错误**
- `npm test` → **1663 项通过 / 0 失败**（core 591、desktop 444、ui 520、extensions 99、根 6）
- **全量 e2e → 283 passed / 0 failed / 2 skipped（exit code 0）** —— 这是本仓库历史上
  第一次全量绿；升级前该套件有 18 项红
- **子 agent 实证**（走 pi 自己的 `discoverAndLoadExtensions` + jiti 解析路径，加载真实
  `@tintinweb/pi-subagents` 0.22.0）：`extensions: 1`、`errors: 0`、工具注册
  `Agent` / `SubagentWorkflow` / `get_subagent_result` / `steer_subagent` —— 原故障消除
- **真实会话级实证**：用 forge 同款装配（`SettingsManager` + `DefaultResourceLoader`
  + `createAgentSession` + `bindExtensions`）创建会话，`getCallableToolNames()` 返回
  29 个可调用工具，其中含全部 4 个子 agent 工具；`extensions: 7`、`bindExtensions` 无报错
- **旧会话向后兼容**：`SessionManager.open()` 读取 0.84.3 时代写入的 6 个真实会话文件
  （最大 609KB / 316 entries），全部解析成功、历史消息正确重建；
  `CURRENT_SESSION_VERSION` 仍为 `3`，无迁移动作
- 关键套件：`subagent` 11/11、`goal` 15/15、`session` 11/11、`contentWidth` 4/4、
  `thinkingLevel` 5/5、`todoPanel` 10/10、`branchBadge` 5/5、`gitHistory` 8/8、
  `mw-restore` 2/2、`codeCopy` 2/2

### 顺手修通的三组「既有失败」（升级前就红，与引擎无关）

原本准备留作独立排期，但深入后发现在同一轮就能干净收掉——三组都是**陈旧测试断言**，
不是产品缺陷：

| 失败组 | 真实根因 | 处置 |
|---|---|---|
| `e2e/goal.spec.ts` 15 项全红 | 三处叠加：① v6.26 项目树默认折叠，`openSession` 未展开 → 点击被 `.project-tree` 拦截；② 断言 `.conversation-view`，组件根类名早已是 `.conv-view`；③ **`__forgeMock.emit` 是三参数 `(sessionId, event, payload)`，spec 全用两参数** → 事件名占用了 sessionId 位，通道错位、订阅端永不触发且不报错 | 补 `expandAllProjects`；改 `.conv-view`；emit 补齐 sessionId 位 |
| `e2e/session.spec.ts` SESSION-E2E-001 | 断言新会话排在**末位**（`.last()`），而 v6.26 起排序按**激活序**，新建即置顶 | 改断言 `.first()`，并在注释写明现行排序契约 |
| `e2e/contentWidth.spec.ts` 宽模式 | 阈值 `vw - 400` = 1200 是硬编码估算；实测会话视口 1290、正文列 1168（让出 rail 46px + 内边距），占比 90.5% | 改为「占会话视口 ≥90% ∧ 绝对宽 >1100px」双条件，语义即铺满且不随 rail 微调假红 |

> 其中 ③ 最值得记：mock 的 emit 漏参数会让事件**静默丢失**（不报错、不警告），
> 表现成「功能完全不工作」。goal 的订阅与回填链路本身是通的，纯粹被测试写法骗了。

### 又清掉五组（其中两处是真产品缺陷，不是测试问题）

接着把全量 e2e 剩余的历史红也逐个查到底。**五个组里有两个真 bug**——它们一直藏在
「反正这几个用例本来就红」的假设后面：

| 失败组 | 真实根因 | 性质 | 处置 |
|---|---|---|---|
| `e2e/thinkingLevel.spec.ts` 5 项 | seed 在 reload 之后注入，App 手里的 `modelOptions` 还是默认模型 ⇒ `currentModelId` 恒为 null ⇒ `loadThinkingState()` 在 `if (!modelId) return` 提前返回 ⇒ 切换器永不渲染 | 测试时序 | seed 后补发 `model.providersChanged`（真机由主进程主动推，mock 环境没有推送方） |
| `e2e/todoPanel.spec.ts` 1 项 | `.todo-panel` 的 `z-index: 0` 与 `.compose-box` 的 `z-index: auto` 同层，**后渲染的输入框整块盖住面板**；hero-mode 再上移后头部落到 textarea 底下，`elementFromPoint` 命中 `compose-input`，用户点不动 | **产品缺陷** | 面板 `z-index: 0 → 1`；断言从「零像素接触」改为「头部中心点命中自身」（原断言与 009c 的「延伸贴合」设计直接冲突） |
| `e2e/branchBadge.spec.ts` 3 项 | ① `.git-item` 还包含底部「提交或推送…」入口（`.git-commit-entry`），分支计数永远多 1；② 忙态徽标**缺 `data-tooltip`**，用户不知道「为什么点不动」；③ seed 晚于组件挂载，组件一直用默认 `dirty:true` | ②**产品缺陷**，①③测试 | 补 `project.branchBusy` i18n 键 + `:data-tooltip`；分支计数排除入口；seed 后 `git.branchChanged` 触发重拉 |
| `e2e/gitHistory.spec.ts` 3 项 | ① **`loadLog` 追加时 `commits.push()` 就地改数组**，computed 拿到的新旧值引用相同 ⇒ Vue diff 跳过更新 ⇒「加载更多」点了不追加（IPC 确实发了、也返回了数据）；② 断言用 `.is-add`，组件实际类名是 `.cell-added`；③ 分页用例 seed 早于挂载 | ①**产品缺陷**，②③测试 | 改用不可变替换 `commits = merged`；`.cd-dcell.cell-added`；seed 改为 goto→seed→进代码态 |
| `e2e/mw-restore.spec.ts` 2 项 | 贴边几何公式过期：测试写 `x/y=4、w=(cw-12)/2、h=ch-8`（早期「四周留 4px」方案），现行 `snapRectFor` 是「窗口贴满边缘、只在**窗间**留 `MW_GAP=4`」⇒ `x/y=0、w=(cw-4)/2、h=ch` | 测试 | 按 `forge-core/multiwin/windowLayout.ts` 现行实现改公式（实现有 core 单测锁，不动实现） |
| `e2e/codeCopy.spec.ts` 1 项 | 切英文后侧栏重排，会话行被项目分组容器遮住，Playwright 坐标点击一直重试到超时 | 测试 | 用 `evaluate(el => el.click())` 直达事件目标（被测的是 i18n tooltip，不是「能否用鼠标点中」） |

**一次性脚本移出正式测试集**：`playwright.config.ts` 新增 `testIgnore`
（`__repro-*` / `__tmp-*` / `tmp-filmstrip`）。这几个文件是历次问题的临时取证工具
（文件头自己写着「一次性」「跑完即删」），依赖当次环境的几何与截图产物，全量跑必然红。
放进 ignored 后「全量绿」才有意义——否则每个维护者都得记住哪几个红是"正常的"。

## v6.37 (子 Agent「工具化」：胶囊 Tab 栏 + 结果视图 → 消息流内一行 Agent 行)

> 来源：用户 2026-11-01 反馈——「输入框胶囊状的设计感觉有点落后了，理由是现在大家越来越黑盒
> 开发，不再会去看这个 agent 内容，所以我觉得把他做到工具里面吧，和其他一样，愿意看就看，
> 但是能看得出来是一个 agent 在工作，其他不变」。
> 对齐结论：绑定按描述优先 + 顺序兜底（A 接受）／并发每个一行（B）／结果直接行内展开（C）。

### 核心认知：这是「呈现位置」变更，不是功能变更

状态机、事件源（`subagents:*` 事件总线）、主会话 done 门控、级联终止、过程 JSONL 解析、
Token 用量全部原样保留。改的只有两件事：**在哪显示**（输入框上方 → 消息流内，锚定派发它的
`agent` 工具调用位置）和**长什么样**（胶囊 Tab + 整页结果视图 → 与工具行同族的一行）。

理由成立的关键是**没有新增任何「数据入口」**：Agent 行复用已有的 `subagent.updated` 与
`subagent/queryOutput`，`agent` 工具调用本来就在消息流里、只是此前被当普通工具卡渲染。

### 改动

| 层 | 文件 | 内容 |
|---|---|---|
| UI | `AgentRow.vue`（新） | 一行说清：状态图标 + 描述名 + agent 类型 + 「阶段 · N 次工具 · 耗时」；点行原地展开过程/结果/用量；运行中 hover 出「终止」 |
| UI | `MessageListItem.vue` | 新增 `agent-row` 展示项 kind（与 `message` / `tool-group` 并列） |
| UI | `useSessionConversation.ts` | `displayItems` 把 `agent` 工具调用从工具序列里剔除、改为单独成项；遇到的 Agent 行会**打断连续工具聚组**；孤儿记录追加到流末尾；`activeAgentId` → `expandedAgentIds`（多行独立展开） |
| UI | `utils/subagentRow.ts`（新） | 纯函数配对：描述精确匹配优先 → 按 startedAt asc 顺序兜底 → 剩余算孤儿 |
| UI | `utils/toolLabels.ts`（新） | 工具名映射表从 ToolCallCard 抽出（Agent 行也要用，避免两张表漂移） |
| UI | `ConversationView.vue` | 删除 `SubagentTabBar` / `SubagentResultView` 挂载与互斥 `v-show`；删除 `.subagent-tabbar` hero 同宽规则；消息区恒渲染 |
| 删除 | `SubagentTabBar.vue`、`SubagentResultView.vue` | 整组件移除（含「主会话 Tab」「清除已完成」「单个关闭」） |
| i18n | `chat.ts` / `panels.ts` | 新增 `chat.agentRunningTool/agentToolCount/agentToggleExpand`；删除 Tab 栏与二次折叠组相关的 10 条死键 |
| 测试 | `test/subagentRow.test.ts`（新） | 8 个单测：描述匹配/顺序兜底/同名多开/调用多于记录/孤儿/降级空入参/描述提取 |
| 测试 | `e2e/subagent.spec.ts` | 12 个 E2E 全部改到 `.agent-row` 口径，新增「绑定兜底」「行内展开/收起」 |
| 测试 | `e2e/contentWidth.spec.ts` | 「Tab 栏跟随列宽」+「结果视图跟随列宽」两条 → 合并为「Agent 行不溢出正文列」 |
| 测试 | `e2e/conversationHistoryTimeline.spec.ts` | 断言反转：Agent 行出现/展开时时间线**保持可见**（旧形态是必须隐藏） |
| 测试 | 删除 `__repro-stg-head.spec.ts`、`__repro-subagent-bar.spec.ts` | 两个一次性排查脚本，针对已删除的 `.stg-*` / Tab 栏 |
| 文档 | PRD 06 / API 06 / test 06 / PRD 03 / test 03 / 三处 index | 形态与 AC 口径同步 |

### 关键决策与坑

- **Agent 行必须在工具聚组之外**：`displayItems` 原本把「连续 role=tool」整体聚成一组，
  agent 工具调用混进去就会被折叠掉——一眼看不出「有 agent 在跑」。所以聚组循环遇到
  Agent 行就 break，Agent 行自己成项。
- **两路数据没有共享 ID**：`agent` 工具调用的 `toolEventId` 与子 agent 的 `agentId` 无关。
  绑定是 `displayItems` 每次重算的**纯函数**（不做可变缓存）——事件到达顺序不定
  （`subagents:created` 可能早于也可能晚于 `tool.started`），重算即收敛。
- **配对不上不能让内容消失**：调用多于记录时多余调用降级为普通工具行；记录多于调用时
  多余记录（孤儿）追加成行。宁可多一行，不可少一行。
- **业务不再需要「清除已完成」**：Agent 行就是历史痕迹，批量清空反而抹掉「这轮干过什么」。
  `subagent/clearFinished` RPC 保留（headless / 脚本可用），只是 UI 不再给入口。
- **过程工具行去掉二次折叠**：旧结果视图里连续 ≥2 工具会聚成可折叠组，但新形态的容器
  本身就是「用户主动点开的展开态」，再嵌一层折叠纯属多余——直接平铺。
- **`expandedAgentIds` 随会话清空**：避免长会话无限增长，也符合「重新进来先看一行摘要」的默认。

## v6.36 (插件市场：设置页新增「插件」Tab + 插件库弹窗，数据来自 npm registry)

> 来源：用户 2026-10-25 需求——「设置里有一个专门的 tab 显示市场的所有插件，可以在这里安装」
> 「插件放到关于前面」「做一个比较大的弹窗来展示这个插件库」。

### 核心认知：安装 = 写两处，加载完全在启动时

插件 = pi 扩展 = npm 包。**安装只是把包下到 `<userData>/agent/npm/node_modules/<pkg>`
并把名字追加到 `settings.json` 的 `packages`**；解析、拼路径、`jiti` 动态 import、
汇总成工具表全部发生在**启动时**。所以「装完必须重启」是结构性的，不是实现偷懒——
UI 必须明说，否则用户只会以为装坏了。

与预装的关系：**同一个 CLI 命令**（`pi install npm:<pkg> --no-approve`），
差别只在触发者与反馈——预装静默失败（下次启动重试），市场必须显式报错。

### 改动

| 层 | 文件 | 内容 |
|---|---|---|
| 主进程 | `pi/pluginService.ts`（新） | 5 个 RPC：list 本地零网络 / search+inspect 走 registry / install+remove 走内置 CLI。端口全可注入 |
| 主进程 | `createForgeCore.ts` | 挂 `pluginMethods` + 三个测试接缝（`pluginRunCli`/`pluginFetchJson`/`pluginRegistry`） |
| 契约 | `ipc-contract.ts`、`bridge.ts` | 方法名 + 5 组响应类型 |
| UI | `PluginSection.vue`（新） | 已安装清单（内置带标记不可卸 / 自装可卸）+ 插件库弹窗（搜索 + 卡片 + 详情 + 安装 + 输出回显） |
| UI | `SettingsPanel.vue` | 新增「插件」Tab，位置在**快捷键之后、关于之前** |
| UI | `i18n/domains/settings.ts` | 中英各 40 条文案 |
| mock | `mock-bridge.ts` | 5 个 RPC 的 mock（内存清单 + 假 registry + 安装失败分支 `pi-broken-pkg`） |
| 测试 | `pluginService.test.ts`（新） | 13 个单测 |
| 测试 | `e2e/pluginMarket.spec.ts`（新） | 8 个 E2E（PL-MKT-01~08） |

### 关键决策与坑

- **spec 只收 npm 包名**：不接受 git / 本地路径。否则「用户以为装插件、实际把任意
  本地目录挂进扩展链」，这个面不该开。包名校验后统一补 `npm:` 前缀——引擎把裸名
  当本地路径解析，报错是误导性的 `Path does not exist`。
- **`unpackedSize` 在版本级 `dist` 上**：包级 `dist` 是空的（实测踩过）。
  `@scope/name` 请求时 `/` 必须编码成 `%2f`。
- **搜索失败不抛错**：回 `error` 字段让 UI 降级，避免网络一抖整弹窗白屏。
- **内置项后端也拒绝卸载**（1001），不只 UI 隐藏按钮。
- **弹窗 `z-index: 2000`**：项目弹窗统一值。写 60 会被 `shell-topstrip`（205 拖拽区）
  盖住，窗口左上角点不到——E2E 抓到的真 bug。
- **装完详情要强制重拉**：`pick()` 原本有「同项不重拉」短路，装成功后按钮停在
  「安装」不动。加 `force` 参数（E2E 抓到的第二个真 bug）。

### 验证

- 单测：pluginService 13/13 通过；desktop 全量 447 测试 / 440 通过（4 个失败为基线既有，
  已用 `git stash` 在干净树复跑确认）
- E2E：pluginMarket 8/8 通过；settings + skillsBatch + shortcuts 33/33 通过
  （`shortcuts.spec.ts` 的 Tab 计数断言从 5 改 6，属预期跟随改动）
- 类型检查：core / desktop / ui / extensions 全通过
- 构建：forge-ui、forge-desktop 均成功

### 未做（待定）

- **镜像源**：现在固定 `registry.npmjs.org`。国内网络建议加 npmmirror 探测
  （DSH 那套 ping 竞速），后端已留 `pluginRegistry` 注入点。
- **安装并发队列**：UI 用 `installing` 状态挡重复点击，未做真正队列。引擎内部有
  lockfile 会串行化，第二个请求会排队等待、体感偏慢。

## v6.35 (P2 样本 #1：暗色主题 porcelain 派生色翻车 —— paper/ink 上收宿主按主题计算)

> 来源：2026-10-15 用户真实截图（暗色主题的 forge 分层架构卡）：
> 「黑色主题的时候，这个颜色有点不对劲」。

### 病灶与根因

旧配方让模型自建两个 color-mix：纸底 = `warn 7% 混 bg`、瓷墨 = `accent 40% 混 fg`。
**同一个比例跨主题不成立**：

- 暗色纸底：warn 是亮黄，混进近黑 bg = **浑浊橄榄底**（整卡泛黄发脏）
- 暗色瓷墨：accent 是亮青，混进浅灰 fg = **洗白的淡青**（标题发虚，墨感全无）

浅色档两公式都成立，问题只在暗档——正好是「写死浅色」问题的镜像：
这次不是模型写死颜色，而是**宿主给的派生公式只对浅色成立**。

### 修法：token 上收宿主，模型只引用不自建

| 层 | 改动 |
|---|---|
| `canvasSandbox.ts` | `CanvasTokens` 新增 `paper`/`ink`；preflight 注入 `--c-paper`/`--c-ink` |
| `HtmlCanvasBlock.vue` | 按主题分别给配方：浅色维持原公式；暗色 paper = bg 叠 fg 4% + accent 5%（冷暖极轻不浑），ink = accent 75% 提白（比正文亮、比 accent 沉） |
| `CANVAS_STYLE_SPEC` | 规则 01/02 改为引用 `var(--c-paper)`/`var(--c-ink)`；开头明令「never rebuild them with color-mix yourself」；图例引用改为 porcelain 图例页 |
| 契约测试 | 变量清单加 `--c-paper`/`--c-ink`；新锁：两 token 必须在场、SPEC 不得教模型用 color-mix 重建它们 |
| 对照页 | `prototypes/canvas-style-dark-fix.html`（暗色值下旧公式 vs 新配方 A/B，截图自查通过） |
| 文档 | `canvas-style.md` 规则 01/02 同步 + 头部修订注记 |

### 验证

- typecheck / build 全绿；canvasHint + fence contract **31/31 绿**。
- A/B 对照页暗色截图：旧公式橄榄底+发虚标题 vs 新配方干净纸底+瓷墨标题，差异成立。

### P2 取证记录

- **样本 #1**（2026-10-15，暗色架构卡）：派生色跨主题失效 → 本轮修复（改宿主 + SPEC + 测试，代码路径 3 处）。
- 取证教训入档：**风格规则里凡是「从 token 派生」的公式，跨主题一律不可信；要派生就宿主算好注入 token**。

## v6.34 (P0+P1：画布单一风格定调「青瓷数据」+ 风格规范注入)

> 来源：2026-10-15 用户拍板。P0 demo（prototypes/canvas-style-candidates-v2.html 三候选）选定
> **C+ 青瓷数据（porcelain-data）**，并裁定「固定一种风格先拟好，后期再做各种主题」——
> 不做多风格并立，先钉死一种。

### P0 · 风格定调（demo → 拍板）

- `prototypes/canvas-style-candidates.html`（v1 三候选：编辑/档案/数据）→ 用户反馈「素了」。
- `prototypes/canvas-style-candidates-v2.html`（v2 打开三杠杆）：**color-mix 派生色**
  （暖纸/瓷青/荧青全部由语义 token 低比例混出，深浅主题自动成立）、**纯 CSS 纹理**
  （纸纹/蓝图网格/光晕）、**系统字体三员**（衬线/楷体/等宽）。零脚本零外链，真机沙箱原样可用。
- 用户选定 C+（暖纸底 + 瓷青墨 + 衬线数字 + dashed 徽章，强调收敛 accent 一族）。

### P1 · 单一风格落地（本轮代码改动）

- **`CANVAS_STYLE_SPEC`**（`canvasHint/prompt.ts` 新增第三段）：porcelain 风格 8 条规则
  （纸底/瓷墨/字体三员/明度层级/结构线/青瓷纪律/▼箭头/来源行）+ 禁止清单 + 图例引用，
  全英文写给模型。与 CANVAS_SPEC 的分工：SPEC 管能不能渲染（硬），STYLE 管好不好看（软），
  注入顺序 SPEC → STYLE（先能活再好看）。
- **注入链路**（`canvasHint/extension.ts`）：命中出图意图时 SPEC + STYLE 一起追加；
  常驻段与幂等守卫不动。**单一风格不需要检索机制**——一份文档直接随 SPEC 注入，
  消掉「模型不检索就漏规则」的风险。
- **图例页** `prototypes/canvas-style-porcelain.html`：视觉基准（卡左则右，8 条一一对应），
  是 CANVAS_STYLE_SPEC 的对照基准；后续改风格 = 改 SPEC + 本页两处同源。
- **测试**（新增 3 锁）：注入顺序锁（SPEC 在 STYLE 前）；风格段禁裸 hex/rgb + 字体三员在场 +
  「one style/consistent」声明在场；**跨包变量锁**——风格段引用的每个 `--c-*` 都必须在宿主
  preflight 注入清单内（派生色的根基，preflight 改名即红）。
- **文档**：新增 `docs/plan/canvas-style.md`（定调理由/8 条语法/改动清单/注入链路/P2 验收/P3 进化机制）。

### 验证

- typecheck（extensions/desktop）+ build 全绿；canvasHint + fence contract **31/31 绿**。
- 图例页双主题截图自查通过（浅/深各一，`prototypes/.shots/style-porcelain-*.png`）。

### 遗留（P2/P3）

- **P2 取证**：≥20 轮真实对话逐卡对照风格打分（≥80% 无返工达标），失败归类按类改文档不改代码。
- **P3 进化**：好卡存档 → 提炼技法回填 SPEC + 图例页（三处同源）。
- 高度自适应（320/560）维持现状：被 `sandbox=""` 卡住（测量脚本也不执行），
  三条路的取舍推迟，不影响风格主线。

## v6.33 (移除 IR 链路：canvas-ir 整体下线，AI 直出 HTML 成为唯一画布通路)

> 来源：2026-10-15 用户「去掉 forge 中所有 IR 相关代码，我觉得无用，就让 AI 直出吧」。
> 上承 v6.32《IR 投入重估》的分析结论。

### 一句话结论

**IR（canvas-ir）链路整体移除**：模型写受限 JSON → 宿主编译 SVG 这条路不再存在。
画布回归**唯一通路**：`canvas` 围栏，模型直接写 HTML/CSS → iframe 沙箱渲染。
理由（v6.32 已论证）：布局工程是永久债、IR 从未被真实用过（152 转录 0 条）、
直出 + 风格知识库复利率高得多。

### 删除范围（约 2 万行）

| 层 | 删除内容 |
|---|---|
| forge-core src | `canvasIr.ts`（校验器 806 行）、`canvasIrRender.ts`（编译器 355 行）、`canvasIr/` 目录 10 个文件（schemaSpec / promptSpec / shapes / svg / textFit / labelPlace / layoutLayered / layoutTimeline / layoutTree / layoutTypes） |
| forge-core test | 15 个测试文件（canvasIr / Flow / Tree / Sequence / Routing / Tiers / Fence / Extract / Spec / Render / LabelOcclusion / Edge / labelPlace） |
| forge-extensions src | `canvasIrHint/`（提示词契约 + FORGE_IR_CANVAS 开关）、`canvasIrRepair/`（修复回路 + IR_RETRY_TAG） |
| forge-extensions test | `canvasIrHint/`、`canvasIrRepair/`、`canvasLinkage/`（互斥测试，双方已有一方消失） |
| forge-desktop src | `canvasIrStats/`（extractIrSamples + irPassRate，采样通道） |
| forge-desktop test | `canvasIrFenceContract.test.ts`、`canvasIrStats/` |
| forge-ui | `IrCanvasBlock.vue`（IR 卡片）、`utils/irCardTheme.ts`（--c-* 映射表）、`test/irCardTheme.test.ts` |
| scripts | `ir-probe.mjs`、`ir-gate.mjs`、`ir-samples.mjs` + package.json 三条命令 |
| 会话链路 | createPiAgentSessionFactory 的两个 IR 扩展注册、piConversationAdapter 的 IR_RETRY_TAG 过滤、loadPiSessionHistory 的同口径过滤、对应测试 |

### 保留与回退

- **`canvas` 链路一行未动**：canvasSandbox 判据体系（looksLikeHtmlCanvas / PROSE_* / SHELL_*）、HtmlCanvasBlock 四态、iframe `sandbox=""` 安全口径全部原样。
- **canvasHint 扩展简化为单契约**：删掉 IR 互斥逻辑（`IR_EXTENSION_ENV` / `isIrExtensionEnabled` / env 参数），现在是唯一画布契约，无条件注入。
- `renderMarkdown.ts` 的 canvas 分支与 sanitize 白名单的 IR 属性（`data-md-canvas-ir` / `-receipt` / `data-ir-source`）移除；渲染前的 `repairIrFenceOpeners` 预处理也一并移除。
- `splitDiagramSegments` 正则从「canvas + canvas-ir 双分支」收窄为单一 canvas；IR 测试用例删除。
- `detect.ts` 出图触发器的注释改为不引用 IR（"整段画布输出契约没注入"）。

### 验证

- `npm run typecheck`：**4 个工作区全绿**（core / desktop / ui / extensions）。
- `npm run build`：**全绿**（含 vue-tsc + vite）。
- canvas 链路回归：`canvasSandbox.test.ts` + `canvasCorpus.test.ts` + `splitDiagramSegments.test.ts` **54/54 绿**。
- 全量 `npm test` 剩 5 条红，**均为 HEAD 既有失败**（已用 git stash 在 HEAD 上复跑确认，与本次无关）：
  1. `piConversationAdapter`「工厂可注入…文本流映射」——本机无模型凭据（`No API key found`）。
  2. 同上第二条「发送异常时映射 error」——同一个凭据问题。
  3. `shellProbe` 两条 `ensurePiShellPath`——本机 Git Bash 探测环境差异。
  4. `theme.test.ts`「建窗底色同源」——`theme.ts` 与 `design-tokens.css` 的 hex 漂移（v6.33 之前的既有问题）。

### 文档

- `docs/plan/canvas-ir-stage1-test-design.md`、`canvas-ir-archify-analysis.md`、`canvas-render-routes.md` 标为**历史存档**（内容保留，不再维护）。
- `canvas-vcp-comparison.md`、`canvas-ir-cost-reassessment.md` 的分析结论已由本次落地，保留为决策依据。
- `docs/plan/canvas-card.md` 是唯一现行画布契约文档。

## v6.32 (文档：IR 投入重估——模型能自己画了，宿主还要不要代劳？)

> 来源：2026-10-15 用户「我突然觉得 IR 并不香，模型自己画更自由；IR 固定了这些东西，
> 很多时候需要 FORGE 自己把画做好才能体现，但模型智能度越来越高，我们岂不是在限制模型的运用？」

### 本轮性质

**纯文档轮，零代码改动。** 新增 `docs/plan/canvas-ir-cost-reassessment.md`（分析稿，待拍板），
对 `canvas-render-routes.md` 的投入优先级做**立场修订**（技术结论不推翻）。

### 核心判断

1. **用户质疑成立的部分**：「宿主把画画好」= 无限期布局工程（每加一类图 = 一套布局算法 +
   一轮几何 debug，与模型能力降价无关；archify 为 5 类图是独立项目，状态机图被砍就是这条税的证据）。
2. **需要修正的部分**：IR 限制的不是模型的**表达力**运用，而是模型的**坐标计算**——
   自回归 token 流 vs 全局耦合 2D 约束求解，属架构层短板，模型换代治不了它
   （实证：archify 的美观来自 renderers/shared 几何模块而非模型自由发挥；
   Next AI Draw.io 作者自述「AI 对空间布局的理解有时会飘」）。
3. **最锋利的一条（如实记账）**：IR 至今**从未被验证**——FORGE_IR_CANVAS 默认关、
   152 个转录 0 条真实 IR、G5 通过率未执行。默认关的这两年用户实际在用的就是 canvas 直出。
4. **本轮认知增量——第三条路**：不限制模型画什么，给直出喂 styles/ 风格知识库
   （VCP 已验证：常驻只注检索指引、知识按文档 read、复利高于布局工程）。

### 修订后的分工（与 canvas-render-routes.md 的差异 = 优先级倒转）

- **canvas 直出 + styles 知识库 = 主线**；IR = 冻结的「精确模式」后备，不再扩图类型。
- 更正前两轮说重的一条：**主题税其实很小**——`buildCanvasDocument` 已注入宿主 tokens，
  `remapDarkBackgrounds` 只是兜底模型写死浅色的情况。
- 真正剩下的两条 canvas 税：**高度**（iframe postMessage 上报 scrollHeight，标准解，小改）、
  **脚本/可信模式**（`allow-scripts` 可开但永不 `allow-same-origin`，比 VCP 内联更安全；待需求确认）。

### 行动清单（按投入产出排序）

① 跑 G5 真实对话门禁（IR 香不香的唯一硬数据）→ ② canvas 高度自适应 →
③ 建 forge styles 知识库（3-5 份起步）→ ④ IR 冻结 → ⑤（可选）可信模式。
**不做**：patch 流式、IR 第 5 类图、canvas 改内联渲染。

### 文档

- 新增 `docs/plan/canvas-ir-cost-reassessment.md`（六节：结论/质疑解剖/第三条路/分工修订/行动清单/开放问题）。
- `canvas-vcp-comparison.md` / `canvas-render-routes.md` 一字未动；本文档为其上的优先级修订，三份并读。
- 待用户拍板 4 条开放问题（分工认不认 / G5 何时跑 / styles 先建哪几类 / 可信模式有无需求）。

## v6.31 (文档：画布三条链路对照 —— 补 VCP v2 外部方案盘点与可信模式评估)

> 来源：2026-10-14 用户「`github.com/plolpl789/dsh-raw-html-v2` 这个给 deepseek 做的插件是怎么
> 实现 HTML 对话框输出的，和我们 IR 现在的实现区别是什么，哪种更好」。

### 先做一处更正

用户首轮把 **forge 默认的 `canvas` 围栏**认成「就是 VCP」。事实是**三条互不相同的链路**：
`canvas` 与 VCP 只同属「模型直出 HTML」这一类，承载机制完全不同——
VCP 是**主文档内联**（Slot 换渲染器 + 选择器改写防污染），`canvas` 是 **iframe `srcdoc` + `sandbox=""`**。

### 本轮性质

**纯文档轮，零代码改动。** 新增 `docs/plan/canvas-vcp-comparison.md`（分析稿，未拍板），
补齐 `canvas-render-routes.md` 未覆盖的两块：**外部方案（VCP v2）盘点** 与 **`canvas` 可信模式评估**。

### 核心结论

1. **三条链路是三种取舍，不是竞争关系**：IR = 宿主算布局（准确/一致/可修复/可回归）；
   `canvas` = iframe 隔离的模型直出（安全但固定 320/560 高、主题靠 `remapDarkBackgrounds` 正则、无脚本）；
   VCP = 内联的模型直出（高度自适应、变量继承、可信模式下可跑脚本，但隔离靠选择器改写）。
2. **`canvas` 现状「卡在中间」**：比 IR 缺精确与可修复，比 VCP 缺自适应高度/主题跟随/脚本。
3. **与 VCP 唯一的能力级差距是脚本**——高度与主题是 iframe 隔离的必然代价，只有脚本是纯策略选择。
   VCP 把它做成了用户可见开关（盾牌徽章），forge 是一刀切 `sandbox=""`。
4. **值得抄的三条与渲染方式无关**：知识层 RAG 化（常驻只放检索指引 + 动态写本机文档路径）、
   用户可见开关（而非 `FORGE_IR_CANVAS` 这类环境变量）、错误边界防全局降级。

### 评估（未实施）

`canvas` 加可信模式：存储（新增偏好）× 安全（`buildCanvasDocument` 加 `trusted`，
`sandbox` 加 `allow-scripts`）× UI（开关 + 卡片级徽标）× 契约（单测锁默认关）
× 文档（`canvas-card.md` 安全口径章节需从「不可放宽」修订为「默认不放宽，用户可显式放宽脚本」）。
**三条纪律**：永不 `allow-same-origin`；默认关且每卡可见当前态；`remapDarkBackgrounds` 不可省。

**优先级低于 IR「默认开」**：IR 现在靠 `FORGE_IR_CANVAS` 环境变量，对用户等于不存在；
而 `canvas` 已能用——先让 IR 可见，再谈能力扩展。

### 文档

- 新增 `docs/plan/canvas-vcp-comparison.md`（含 VCP v2 关键代码位置速查表）。
- 未改代码、未改 `canvas-render-routes.md`（其路由契约结论仍成立，本文档是在其「核心 C」上补「表现力内容」一类）。
- 遗留门禁照旧：G5 通过率仍处**未验证状态**（本机 152 个转录、含 `canvas-ir` 围栏 0 个），IR 默认开之前绕不过去。

## v6.30 (架构图跨层箭头：按「相邻层缝隙」归并，每道缝隙最多一条)

> 来源：2026-10-13 用户看 v6.29 修复后的 43 节点架构图截图，原话——
> 「你这个箭头是什么意思，这么乱，层和层之间需要这么多箭头吗」。

### 一句话结论

v6.29 把「层内不画线」定下来之后，剩下的乱源是**跨层箭头的粒度**：上一版按**层对**画，
每一对 (层 a → 层 b) 一条箭头。那份文档有 8 个不同层对 ⇒ 8 条箭头，其中 5 条跨越了
中间层、只能挤到右侧留白里绕行（长横段 + 一捆平行竖线）。现在按**相邻层缝隙**归并：
一道缝隙只要有依赖穿过就画且只画一条短线，箭头数 ≤ 层数−1，右侧绕行通道彻底消失。

### 改动

1. **`layoutArchitecture` 跨层边改为「按缝隙归并」**：
   - 第 k 道缝隙（第 k 层与第 k+1 层之间）只要有依赖穿过——不管它跨几层、由哪个块发起
     ——就画**一条**短箭头，落在两道泳道之间的留白里。
   - 方向：只有下向依赖 ⇒ 向下；只有上向 ⇒ 向上；两者都有 ⇒ **双向箭头**（一条线两个头）。
   - 删掉 pairMap / 右侧通道（`archGutters`）/ 双向层对 ±7px 主轴偏置——都不再需要。
2. **`LaidOutEdge` 新增 `bidir?`**，渲染层据此同时输出 `marker-start` 与 `marker-end`
   （marker 定义本来就用 `orient="auto-start-reverse"`，起点箭头会自动反向朝外指）。
3. **标签规则：只有这道缝隙上恰好一条依赖时才显示它的 label**。多条依赖汇总成一个箭头时，
   任何一个标签都只代表其中一部分——「汇总标签」正是「这箭头是什么意思」的来源。
   被略去的条数/跨层折算了多少条记进 `issues`（可被门禁与测试看见）。
4. **提示词与校验器不动**：IR 仍允许任意跨层边（verdict 不变），折算是**绘制层**的取舍。

### 效果（43 节点真实文档）

| 指标 | v6.29 | v6.30 |
| --- | --- | --- |
| 箭头数 | 8（3 条在缝隙 + 5 条绕右侧通道） | **4**（= 层数−1，全部在缝隙里） |
| 画布宽 | 917 | 843（右侧通道不再需要） |
| 最长箭头 | 跨 3 层的长折线 | 层间 28px 短线 |
| 几何审计 ①②③④ | 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 |

### 测试

- `canvasIrRouting.test.ts` §2 重写为三条：**每道缝隙最多一条短竖线**（含跨多层折算 +
  issue 记录 + 不穿节点的兜底）、**双向依赖合成一条双向箭头**（含 SVG 的
  `marker-start`/`marker-end` 双头锁）、**汇总缝隙不显示标签 / 单条缝隙保留标签**。
- `canvasIrLabelOcclusion.test.ts` 收敛为两条：**标签锚点落在层间留白里**（这是「药丸
  不可能压节点」的结构性原因，变异：把锚点挪进泳道带内部立刻红）+ 渲染顺序。
  集成层不再重复一个在当前几何下不可能红的「药丸压盒」断言——那条不变量的非空转证据
  留在 `labelPlace.test.ts` 的单元用例里。
- 变异验证：取消跨多层折算 → 1 红；汇总缝隙仍显示标签 → 1 红；`bidir` 恒 false → 1 红；
  锚点挪进泳道带 → 1 红。四项逐一命中后全部恢复。
- 回归：`test/markdown/*` 248 条全绿，`forge-core` tsc 通过；流程图（6 边 0 命中）与
  小图审计无副作用。

### 已知取舍（供后续按需调整）

汇总缝隙不显示任何标签 ⇒ 依赖名（如 `RPC` / `持久化`）在「同一道缝隙有多条依赖」时
会看不到。这是拿「不误导」换「不啰嗦」：一个只描述部分依赖的标签会让人以为箭头就那一个
含义。若后续更看重信息量，可改为「显示这两层之间**直接**依赖的标签（封顶 2 个 + …）」，
但那会让「箭头还包含从更远层折下来的依赖」这一点变得不显眼。

## v6.29 (架构图规则变更：层内不画线，只画层与层之间)

> 来源：2026-10-13 用户看 v6.28 修复后的 43 节点架构图截图，原话——
> 「你这画的是啥，你能看得懂吗，我反正看不懂，这样吧，架构图，我们层内不画线，
> 层和层之间可以划线，不然完全看不懂，本身就是架构，画大方向的内容」。

### 一句话结论

前两轮都在修「同层边**怎么画**才不难看」（v6.28 Fix C 的夹块穿越 → 加挡路检测；
挡路检测补 y 分量 → 修折行带误判），用户仍然读不懂——**方向本身错了**。
架构图要回答的是「谁在哪一层、层与层之间怎么走」；块到块的横向箭头把注意力从
「层」拉回「块」，块级连线一多（该真实文档 43 节点有 15 条同层边）整张图就退化成
一张没有层次的流程图。本次按用户裁定改**规则**：架构图层内不画线，只画跨层。

### 改动（三处，一处生效点）

1. **`schemaSpec.ts` 架构图 fieldNotes 改写**（提示词由它派生 ⇒ 改一处全链路生效）：
   边只写跨层依赖（`from`/`to` 必须属于不同层）；**层内不要写边**，给了也会被略去。
2. **`layoutArchitecture` 删除同层边绘制**：连同挡路检测、`routeOrtho` 调用、
   层下留白绕行、`archBottomPad` 一并移除（`routeOrtho` import 随之清掉）；
   改为计数 + `issues.push('模型给了 N 条同层依赖……已略去')`。
   画布高度不再需要「为绕行临时加高」，`height` 从 `let` 收成 `const`。
3. **校验器不动**：同层边在结构上仍然合法（verdict 不变）——IR 只卡结构，不卡表达
   取舍；修复回路也不会因同层边触发（`judgeIr` 判 ok）。让模型别写同层边是**提示词**
   的职责，让图别画出来是**布局层**的职责，两者不混。

### 为什么不是「再修一次画法」

| 轮次 | 判断 | 动作 | 结果 |
| --- | --- | --- | --- |
| v6.28 | 同层边穿过夹在中间的块 | 加挡路检测 + 绕行 | 用户仍读不懂 |
| v6.28 | 折行带下一子行被误判挡路 | 挡路检测补 y 分量 | 用户仍读不懂 |
| v6.29 | **同层边本身与架构图语义冲突** | **不画** | 层清晰可读 |

### 证据

- 43 节点真实文档几何审计（`tmp/_audit-big-arch.mjs`）：修复前 ④药丸跨界压带 2 处，
  现在 **①②③④ 全为 0**；边数 20 → 8（15 条同层边略去，跨层边按层对归并为 8 条
  「层到层」箭头）。
- 截图 `tmp/fixc-arch-after.png`（用生产「另存自含 HTML」导出，含全套 CSS 变量）。
- 测试：`canvasIrRouting.test.ts` §3 重写为「同层不画 + 记 issue + 跨层照画」
  三条 + 「流程图边一条不略去」反向锁；`canvasIrLabelOcclusion.test.ts` 删掉随同层边
  消失的两条场景，改为「药丸不压节点、也不互压」性质断言（含双向层对样例）；
  `canvasIrRender.test.ts` 新增跨层样例 `IR_X` 与「同对层多条边归并成一条」锁；
  `canvasIrSequence.test.ts` 的边色用例改跨层边。
- 变异验证：去 issue 记录 → 2 红；重新画同层边 → 3 红；关标签消歧 → 2 红。
- 回归：`test/markdown/*` 248 条全绿，`forge-core` tsc 通过，
  `forge-extensions` 4 个相关文件 28 条全绿；流程图/小图审计 0 命中（无副作用）。

### 与 v6.28 的关系

v6.28 Fix C 的第 2 项（同层挡路检测补 y 分量）随本次删除同层边绘制而**整体作废**——
它修的是一条不该存在的线。保留在日志里作为「修对了 bug、修错了方向」的记录。

> ⚠ 后续 v6.30 又推翻了本版第 3 项的**箭头粒度**：按「层对」画会让跨多层依赖挤到右侧
> 留白绕行，用户判「这么乱」。现改为按「相邻层缝隙」归并，每道缝隙最多一条。

## v6.28 (IR 会话体验：内部重试不再冒泡给用户 + 架构图字遮挡/箭头难读修复)

> 来源：2026-10-13 用户三张带红框标注的真机截图。
> ① 对话区出现两条深色 `[IR 修复回执]` 用户气泡——「为什么会自己做一次回复去修复？
> 这个就算有也是内部重试，不应该暴露给用户吧」。
> ② 不合格卡片里直接展示模型向修复指令（「可用修复：…」「只做上述 supportedFixes」）。
> ③ 架构图字遮挡、流程箭头看不懂（标签骑节点盒、边绕整层底下走、双向层对重合成一条线）。

### 一句话结论

IR 修复回路（canvasIrRepair）的设计意图是「模型收到、用户无感」，但回执以
**用户消息身份**回灌，实时路径与历史回放两条路都把它当成了用户说的话冒泡出来；
卡片失败态又把**模型向**回执原文直接展示。已两路全拦。架构图的三处几何缺陷
（标签锚点撞盒、挡路检测缺 y 分量、双向层对共用主轴）已修，附 43 节点真实大图
复现与四项变异验证。

### Fix A：IR 修复回执不再以用户气泡出现（实时 + 历史两路全拦）

canvasIrRepair 在 `agent_end` 判定图示不合格时，用
`pi.sendUserMessage(回执, { deliverAs: 'followUp' })` 把修复指令回灌给模型。
followUp 进 pi 队列 → `queue_update` → `pendingDelivery` → `message_start(user)`
——与真实用户消息**同一条气泡渲染路径**，于是内部重试指令泄漏到了对话区。

- `piConversationAdapter.ts`：`message_start` user 分支先判回执标签，命中则
  只消费队列记账、不转发气泡（队列进度条照常工作）。
- `loadPiSessionHistory.ts`：历史回放同口径过滤——转录文件里回执仍是
  role=user 记录，不过滤则切会话/重启后泄漏复现。
- 测试：两个文件各 2 条回归（含「回执之后的正常排队消息仍按序派发」的记账
  不被带偏、用户正文含回执字样不误滤）；两侧均过变异验证。

### Fix B：失败卡片改展示用户向说明，模型向指令不进 DOM

`renderMarkdown` 的 codeRenderer 把 `judgeIrFence` 的 `outcome.receipt`
（**模型向**：含 supportedFixes、回灌指令）写进 `data-md-canvas-ir-receipt`，
而该属性唯一消费方是 UI 的失败卡片——模型向话术直接亮给了用户。

- 新增 `formatIrUserReceipt(judgement)`：只留缺陷码 + evidence 事实短句，
  条数封顶 3 条（失败卡片不成字墙）；`IrFenceOutcome` 增补 `userReceipt` 字段
  与模型向 `receipt` 并存（后者继续供 canvasIrRepair 回灌用，两不相干）。
- 测试：DOM 属性断言「有缺陷码、无 supportedFixes/可用修复/只做上述」；
  退化变异（用户向函数改吐模型向文本）4 条测试精准变红。

### Fix C：架构图三处几何缺陷（43 节点真实大图复现 + 变异验证）

用门禁首轮 arch-modules 的 43 节点文档做几何审计，复现用户标注的全部问题后修复：

1. **标签骑节点盒（字遮挡）**：节点画在药丸之后，锚点压盒即被盖半个字。
   实测 4 处压盒（最长 206px 药丸压住两个盒子）。
   - 新增 `canvasIr/labelPlace.ts` 锚点消歧：撞盒时沿环形候选（环放到 72px，
     实测逼出来的距离）找干净位置，先放药丸进阻挡集；布局返回前统一执行。
   - 折行带子行间隙 12px → 22px：19px 高的药丸原本永远塞不进子行间隙。
   - 药丸改为**画在节点之后**：消歧逃不掉的拥挤残留，「带底色的标签压盒边」
     远好于「标签被裁半个字」。
2. **边绕整层底下走（箭头看不懂）**：同层挡路检测只看 x 重叠，折行带**下一
   子行**的节点误判挡路，边先坠到层底再绕回。补 y 分量（同子行取中线、
   跨子行取折线中点），只有纵向也压线的节点才算挡路。
   > ⚠ 已被 v6.29 整体作废：同层边不再绘制，这条检测连同绕行代码一并删除。
   > 它修的是一条不该存在的线——留着是因为「修对了 bug、修错了方向」值得记一笔。
3. **双向层对重合成一条线**：pairMap 按 (ra>rb) 归并，同对层最多一上一下
   两条相邻层箭头，首版都画在中轴上——线重合、标签同锚点完全重叠。下行偏左
   7px、上行偏右 7px。

复现方式：`tmp/_audit-big-arch.mjs`（几何审计脚本：药丸压盒 / 药丸互压 /
线段穿节点 / 药丸跨界压带）。修复后 ①②③ 全为 0。
测试：`labelPlace.test.ts`（7 条）+ `canvasIrLabelOcclusion.test.ts`
（4 条集成：跨子行标签不压盒、同层边不绕行、双向主轴分离、渲染顺序），
五项退化变异逐一打红对应测试。
> ⚠ v6.29 后该文件为 3 条（「同层边不绕行」随同层边一起删除）。

## v6.27 (dev 工具：端口预检堵住「残留 vite 让 electron 连到旧服务」的静默故障)

> 来源：2026-10-13 用户截图——`npm run dev` 报 `Port 51731 is already in use`，
> 且终端后半段出现 `dist/notifyToast.js` 在裸 node 下 import electron 的 SyntaxError。

### 一句话结论

`npm run dev` 有一个**静默失败模式**：上次 dev 的 vite 残留还在 51731 上服务时，
新 vite 绑定失败退出，而脚本的就绪轮询「照旧通过」⇒ 一路走到第 5 步把 electron
连到**旧服务**上，表面启动成功。已加启动前端口预检（双栈探测 + PID 诊断 +
`--free-port` 一键清理），并顺手把裸 node 跑 `dist/notifyToast.js` 的加密失败
写成了人话。用户机器上的残留 vite（PID 8908，只听 [::1]）已清掉，端口已释放。

### 故障全貌（两个错误在同一屏，根因不同）

1. **`Port 51731 is already in use`**：vite strictPort，端口被上次残留占着。
   残留只在 `[::1]`（IPv6）监听——只探 127.0.0.1 的探测会漏判，这是预检最容易
   写错的地方，已用真实 socket 锁进测试。
2. **`notifyToast.js` SyntaxError**：那个文件是**主进程库模块**（被 main.ts import），
   裸 node 下 `electron` 只导出一个路径字符串，命名导入必然失败。不是代码 bug，
   但失败信息完全看不出这点——已在文件头写清运行时约束与正确看法（跑 app 看真机）。

### dev.js 改动

- 启动 vite **之前**探测端口（占用了连 90 秒构建都不必等）：双栈探测
  （`127.0.0.1` + `::1`，IPv6-only 残留的真实形态）、netstat/lsof 取 PID、
  带处理命令快速失败；`--free-port` opt-in 自动清掉占用方并等待端口释放。
- vite 子进程**提前退出**要立刻失败：原先只有 spawn error 分支，vite 绑定失败
  退出后脚本还要傻等 15 秒才报一句与真实原因无关的「未就绪」。
- 端口预检挪到构建**之前**：占用时不该让用户等完整构建再失败。

### 测试

`scripts/dev.test.mjs`（新增，已挂进根 `npm test`）：真实 socket 锁双栈探测
（v4 占用 / v6-only 占用 / 空闲），实测 netstat 行锁 PID 解析格式。
dev.js 的助手函数导出、main() 加直接执行守卫，import 无副作用。

### 顺手修的文档矛盾

计划书「怎么启用」一节还写着「**默认已开启**」（回退裁定时的残留，与下一节「开关
语义：默认关」自相矛盾），且只写了怎么**关**、没写怎么**开**。用户照 bash 写法
在 PowerShell 里执行 `FORGE_IR_CANVAS=1 npm run dev` 直接被术语报错打回。
已订正为默认关，并补齐三种 shell（bash / cmd / PowerShell）的开与关写法。

## v6.26 (交互：项目树项目文件夹默认全部收起——启动只见项目行，点开再看会话)

> 用户诉求：「默认进来的时候，项目树的文件夹折叠，现在是默认展开」。
> 用户裁定：**全部折叠**（含启动自动打开的当前项目），不做「当前项目例外展开」。

### 行为变更

- 启动/进入应用时，侧栏项目树的**所有项目文件夹默认收起**：只显示项目行，不显示会话行；
  点项目行或行首箭头展开该项目的会话列表。
- 折叠状态仍为渲染层 UI 态、**不落盘**（与 PRD SM-S06 一致）：刷新/重启回到默认全折叠。
- 之后新增的项目同样默认收起；点行尾「＋ 新建会话」自动展开归属项目（创建后立即看到新会话行，原行为保留）。
- 「收起全部/展开全部」两态按钮语义不变：默认全折叠 ⇒ 按钮初始即显示「展开全部」（外扩图标），
  点一次全部展开、再点全部收起；单项目折叠/展开不受影响。

### 实现（TDD）

- `packages/forge-ui/src/utils/sessionView.ts`：新增纯函数 `defaultCollapsedPaths(projects)`
  —— 返回全部项目路径的归一化集合（反斜杠→正斜杠，与 `projectTagOf` 同规则），
  语义与 `nextFoldAllAction` 的折叠集一致（单测 `U-SM-005` 扩 4 例，18/18 通过）。
- `packages/forge-ui/src/components/ProjectTree.vue`：初始 `collapsedPaths` 改为
  `defaultCollapsedPaths(props.projects)`；watch 增量同步（新项目默认收起、移除的项目清出集合防脏键）；
  折叠集读写统一走 `normPath` 归一化键（Windows 盘符路径稳定比较）。
- 移除 `ProjectItem.expanded` 字段（`types.ts`）——历史上从未被写入，本次默认折叠后语义失效，顺手清理死代码。
- 原型同步（AGENTS.md 规则）：`prototypes/index.html` 主屏项目树改默认折叠 + 点行展开交互 + 折叠动画 CSS，
  与真实 UI 视觉/交互一致。

### 测试

- 新增 e2e 助手（`e2e/helpers/index.ts`）：`expandProject(page, pathOrName)`、`expandAllProjects(page)`。
- 默认态断言更新：`smoke.spec.ts`（启动 0 会话行 → 展开后 4 条）。
- 凡启动后直接点会话行的 e2e 用例统一补「先展开项目组」前置（boot 助手或用例内一步），
  覆盖：projectMenu / tooltip / bootGate / freeSession / session 及批次 A/B/C 共 30+ spec。
- 新增用例组：E-SM-013（AC-SM-042，docs/test/02_session/e2e.md）。

### 文档

- `docs/prd/02_session_management.md`：SM-S06 业务规则补「默认折叠」条目 + AC-SM-042。
- `docs/test/02_session/coverage-matrix.md`：U-SM-005 扩 `defaultCollapsedPaths`；AC-SM-042 行；E-SM-008 操作更新。
- `docs/test/02_session/e2e.md`：新增 E-SM-013 用例卡；E-SM-006 操作注明默认折叠；汇总表补行。

## v6.25 (阶段 1 门禁通过：26 轮真实对话首次通过率 21/22 = 95%；修掉一处「合格样本被静默挤出分母」)

> 来源：v6.24 门禁首跑 57% 后的第二轮完整重跑（触发器已修）+ 由此挖出的两处新缺陷。

### 一句话结论

修好触发器后用**同一条门禁驱动**重跑 26 条 prompt：**26/26 全部拿到模型回复（量具零故障）**，
首轮通过率 **21/22 = 95% ≥ 80% 门槛 ⇒ 阶段 1 通过，进入阶段 2**。
6 条对照 prompt 全部正确地没有出图；20 条出图 prompt 类型全部符合预期。
更重要的是这一轮又抓到一个**会让数字撒谎的缺陷**：一条本来合格的样本因围栏被
运输层混入的标记劈开，被静默挤出分母——已修，且修完计数单列，不再让「0 条围栏」单独撒谎。

### 首轮通过率的账（口径：每个用户请求只取第一次产出）

| 项 | 数值 | 说明 |
|---|---|---|
| 对话数 | 26 | 20 条出图 + 6 条对照（对照全部正确地未出图） |
| 首轮样本 | 22 | 21/22 通过 |
| 失败 | 1 | `tree-mindmap` 首轮围栏里写字面占位 `"nodes": [...]` ⇒ IR000 |
| 修复轮 | 3 条 | 已按首轮口径剔除，不计入分母 |
| 修好的围栏开口 | 1 | `flow-ci`：`canvas-ir` 被漏出的思考标记劈开，修复后样本归位 |

### 缺陷 1：思考标记劈开围栏开口，合格样本三级静默失踪（`canvasIr.ts`）

mx 模型把 reasoning 块的起止标记**直接吐在正文流里**——26/26 条会话的可见正文都有。
它大多落在围栏外（无害），但 `flow-ci` 落在 ` ```canvas-ir ` 开口行内，把语言名劈成
` ```canvas ` + 标记 + 空行 + `-ir`。并且这条样本还**叠了第二个缺陷**：围栏开口紧跟在一行
prose 尾部（`finalize.```canvas-ir`，缺换行）。后果分级、且全无声：

1. 产品级：`extractIrFences` 提不到 ⇒ 卡片不渲染、修复回路也看不见，用户只看到裸文本；
   （渲染路径更隐蔽——marked 只认**行首**围栏，粘连的开口会被解析成行内代码 span。）
2. 度量级：采样端把这条**合格**样本当成「模型没画」挤出分母，通过率虚低；
3. 报告级：「无 IR 围栏的文件：8 个」这个数字里混进了一个本不该在的条目。

修法：`repairIrFenceOpeners()` 四个形状（语言名被劈 / 标记插在围栏后 / 标记跟在完整
语言名后 / 开口与 prose 粘连），幂等、只动开口行，不碰正文与 JSON 体。
**接入点有三处、必须都在**：`extractIrFences`（提取前）、`renderMarkdown`（**parse 前**
——tokenize 之后就再也分不回来）、采样端显式记账。散文里反引号**提到**围栏名的形态
（实测大量存在）靠「紧跟换行 + `{`」的 lookahead 区分，不误伤。
采样端新增 `repairedOpeners` 计数并在报告里单列。10 条回归测试锁行为（含变异验证）。

### 缺陷 2：模型在围栏里写占位骨架，首轮自残（`promptSpec.ts` 规则 12）

`tree-mindmap` 首轮先吐了一个 `"nodes": [...]` 字面占位的骨架围栏（⇒ IR000），
紧接着又吐了一个完整围栏。三重代价：首轮通过率白丢一分；用户看到一张坏卡片；
修复回执把 `[...]` 回灌给模型，它反而怀疑「校验器截断了我的输出」，又空转两轮才修对。
契约此前只禁了「拿围栏放示例」，没说「围栏里不许写半成品」——这是不同的错法，已补规则 12
并加回归锁。

### 开关默认值决策：门禁通过也不翻默认

`FORGE_IR_CANVAS` 维持**默认关**（2026-10-10 回退裁定不变），两条实测理由：

1. 阶段 1 门槛只验「模型能产出合规 IR」，不验「卡片渲染出来能不能看」——后者是阶段 2
   的九项门禁（重叠 / 标签溢出 / 视口溢出），尚未开始；
2. 同一次门禁里 26/26 条会话正文都带 reasoning 块的起止标记（显示层缺陷未解决），
   默认开等于把它推给所有用户。

量通过率本来就不需要默认开：探针与门禁驱动都自行注入契约、自行跑会话（§八）。
`extension.ts` 三处自相矛盾的「默认开」注释已全部订正，测试文件里同款误导注释一并修掉。

## v6.24 (阶段 1 真实对话门禁：首跑 55% → 57%，定位到触发器漏网与一处严重的 dev 产物漂移)

> 来源：2026-10-13 用户「把必做的先做了，现在 npm run dev 已经切换到 IR 了吗」。
> 必做项即 `canvas-ir-stage1-test-design.md` §八「阶段 1 仅剩一件事」：≥20 轮真实对话首次通过率 ≥80%。

### 一句话结论

建起了**不起 GUI 的真实对话门禁**（走生产会话工厂），首跑 **18/33 = 55%**；
修正两处量具缺陷后同一批数据是 **13/23 = 57%**，仍不达标。但真正的收获是**根因只有一个、
且它长在探针永远照不到的地方**——`looksLikeDiagramRequest` 漏掉 7/20 条真实说法，
契约整段没注入，模型于是自创 schema。顺带挖出一个**更严重的工程 bug**：
`npm run dev` 从不构建 `@forge/extensions`，dev 链路一直跑在过期产物上。

### 先回答用户：`npm run dev` 没有切到 IR

口径是「默认关，显式 `1/on/true` 才开」（2026-10-10 回退裁定）。要开：`FORGE_IR_CANVAS=1 npm run dev`。
`extension.ts` 里有一段自相矛盾的注释（Header 写「为什么默认开」、函数上写「回退默认关」），
是回退时只改函数体没删注释。计划文档 `stage1-test-design.md` 里「为什么默认开（不是偷懒，是纪律）」
同样是残留，已订正。

### 门禁驱动：`scripts/ir-gate.mjs`（`npm run ir:gate`）

不起 Electron，直接调**生产**的 `createPiAgentSessionFactory`——于是真实链路全在：
两段式注入、canvasHint 让位、修复回路回执、真实转录落盘。隔离 agentDir 到
`tmp/ir-gate/run-<时间戳>/agent`，凭据从真实 `~/.pi/agent` 复制；判定**不自造裁判**，
复用生产 `extractIrSamples` + `reportSamples`（与 `npm run ir:samples` 同一条路）。

与「真人打字的真实对话」的唯一差别仍是**谁选 prompt**；setup 里 26 条 prompt 全部是
真实用户口吻（含 6 条**不该出图**的对照）。产物可无限重算，不烧模型额度。

### 抓到的最严重 bug：dev 链路跑在过期的 extensions 产物上

`scripts/dev.js` 只构建 `@forge/core` + `@forge/desktop`，**从不构建 `@forge/extensions`**。
而 `@forge/extensions` 的 exports 指向 `dist/index.js`——运行时加载的是 **dist 不是 src**。
于是改 extensions 的 src 不生效、**没有任何报错**。

实测后果：`canvasIrHint/promptIr.ts` 早已改成「提示词由 schema 派生」（v2），
dist 里却还是 v1 手抄版写着 `forge-ir/1`，而校验器要 `forge-ir/2`
⇒ **用户一开开关就 100% 失败**（门禁首条冒烟样本正是如此）。

修法两处：
- `dev.js` 构建列表加 `@forge/extensions`（带注释说明为什么不加就会静默）。
- 新增 `packages/forge-extensions/test/canvasIrHint/distContract.test.ts`，**刻意走包名**
  `import ... from '@forge/extensions'` 才能经 exports 命中 dist，断言契约版本与四类图清单
  与 core 一致。已做变异验证（把 dist 换成 v1 内容 → 3/3 变红）。

探针查不出这一类：它 import 的是 `@forge/core/markdown`（新 dist），绕开了 extensions。

### 55% 的真根因：出图触发器漏网

`looksLikeDiagramRequest` 只认「…图」结尾的体裁名词。实测 20 条出图 prompt **7 条未命中**：
思维导图×3、树形图、「整理成一张树」、「画一下这个项目的模块组成」、「用图讲一下…」。

漏网代价比本文件原先假设的重得多：不是「markdown 照样讲清楚」，而是**IR 契约整段没注入**。
模型只拿到常驻段，没见过 `schema_version` 取值 / `diagram_type` 枚举 / `kind` 词表 /
label 24 字上限，于是自创一套 JSON（实测出现 `{"type":"layered-architecture", ...}` 这种
完全另一套 schema），表现为 IR001/IR003/IR009/IR012 成片爆——
**看起来像模型不听话，实际是没人告诉它规则**。

修 `detect.ts`：
- 体裁词表加 `思维导图 / 脑图 / 树形图 / 树状图 / 部署图 / 类图`；
- 新增不带「图」字的祈使式 `[画绘](一下|一画|下)`（**不收**「画 + 任意名词」，
  否则会扩到「画个分割线」这类非出图场景，与本文档「泛词一律不命中」的纪律冲突）；
- 新增工具性表达 `用图… / 配图`；
- `树` 进「体裁 + 意图动词」受限通道（⚠ 已知代价：红黑树这类数据结构提问也会命中，
  按不对称原则有意接受，若日后再出「文字塞卡片」伪图示，优先改提示词判据而非收回此通道）；
- 英文加 `mind map / mindmap / tree diagram / org chart`。

新增 `detectDiagramIntent.test.ts` **双向锁**：20 条真实出图 prompt 必须全命中，
12 条真实非出图必须全不中（只有一侧的话，放宽迟早退化成泛主题词全命中）。
修后本地验证 20/20 + 9/9。

### 契约两个缺口（也只有真实对话能暴露）

1. **模型把 `canvas-ir` 围栏当示例用**。问「解释 canvasIrRepairExtension 是干什么的」，
   模型在解释里引用了两张相同的 IR 片段（缺 `schema_version` / `diagram_type`）⇒ judgeIr 判 fail
   ⇒ 修复回路回灌回执 ⇒ 模型以为自己的 IR 有错，**真的画了一张同内容的 flow 图**。
   代价：一次纯解释白烧两轮模型调用 + 一张用户没要的图。
   → `promptSpec.ts` 增加规则 11：示例必须用普通 `json`/`text` 围栏，canvas-ir 只留给真正想渲染的图。
2. **多余字段被静默丢弃**。同一场景里模型写 `"shape":"diamond"`，而 v2 里形状由 `kind` 决定、
   没有 `shape` 字段 ⇒ judgeIr 判 **ok**，菱形意图凭空消失、零诊断。
   → 增加规则 10：多余字段静默丢弃，并点名没有 `shape`。

两条都落了回归锁并做过干净变异（同义改写 → 恰好这两条红，其余 20 条不受影响）。

### 量具第二个缺陷：修复回执被当成新用户请求

修复回执是**以 user 消息身份回灌的**（`IR_RETRY_TAG = '[IR 修复回执]'`），而抽取器对每条
user 消息都重置 `takenThisRequest` ⇒ 每个修复轮都算一次「首轮」。26 次对话抽出 33 个样本，
多出来的正是修复产物。

双向错：分母被灌水；而修复产物若通过又会被算成「首轮通过」把通过率算高。净效果取决于
模型是修好了还是越修越坏，不可预测。

→ `extractIrSamples.ts` 识别 `IR_RETRY_TAG` 前缀直接 continue（判定用内容自证，与扩展自身
的防循环口径一致）。修正后同一批数据：18/33 = 55% → **13/23 = 57%**，跳过的修复轮 2 → 12。

### 当前结论（待修复触发器后复测）

| 口径 | 首次通过率 | 门槛 | 结论 |
|---|---|---|---|
| 修一切（含触发器）前 | 13/23 = 57% | 80% | 不通过 |
| 修复触发器后（重跑中） | 待测 | 80% | — |

已知残留失败样本：`tree-repo` 命中契约但 label 仍超 24 字（`pkg` 27 字、`packages` 25 字）——
这是独立于触发器的真问题，模型没有尊重已写明的字数上限。

### 踩坑（本轮新增）

1. **跨包运行时加载的是 dist**。改 src 必须重建，而 dev.js 原先漏了 extensions。这是本项目
   **第二次**因「改了没生效」烧掉整轮验证（上次是 forge-core 必须在 desktop typecheck 前构建）。
2. **`npm run ir:gate` 别用 `tail -80`**：门禁跑 35 分钟，通过率行在头部会被截掉。
   转录都在盘上，用 `npm run ir:samples -- --sessions <dir>` 重出报告，零模型成本。
3. **轮询进度会骗人**：会话文件先建后写，飞行中读到只有 user 消息会误判成「模型空回复」。
   判量具故障必须在 dispose 之后读盘（脚本已如此）。
4. **`grep canvas-ir` 不能当围栏判定**：散文里引用围栏名也会匹配，必须走 `extractIrFences`。

---

## v6.23 (重构：IR 从 2 类图扩到 4 类 + 单一事实来源 —— 探针实测通过率 59% → 100%)

> 来源：2026-10-12 用户「你继续开始实现吧，然后 forge 过程当中你可以自行启动建立会话测试 ir 的图，直到把所有的图例都完成，并且符合要求，forge 使用 mx 的模型就可以对话」。

### 一句话结论

把「提示词手抄 schema」改成「提示词由 schema 派生」，同时把图类型从 2 类扩到 4 类（+流程图、+树/思维导图）。**真实模型首次通过率 59% → 88~100%**（17 条覆盖四类图的 prompt，门槛 80%；连跑三轮分别拿到 100%、88%、修正后 100%——**单轮 n=1 的数字有抖动，不要当精确值引用**，见下文「第三个问题」）。之前 4 条流程图 prompt 有 3 条产出了时序图——现在 4/4 全部正确，且三轮都没再错。

### 根因：两个事实源 + 一条错误的分类规则

- **两份手抄的事实**：`IR_DIAGRAM_TYPES` / `IR_NODE_KINDS` / `IR_MAX_NODES` 在 `canvasIr.ts`（校验器）有一份，在 `promptIr.ts`（提示词）**手抄**了另一份。加一类图要改三处，且漂移静默——没有任何测试守得住。
- **一条把流程图判成时序图的规则**：v1 契约规则 3 原文 `流程/时序/先后/调用链 → sequence`，把「流程图」并进「时序图」。模型完全照做、校验器也放行（结构合法），**只有人看得出不对**。探针实测：4 条 flow prompt 里 3 条产出 `diagram_type: "sequence"`。

### 新增：schema 单一事实来源 + 派生提示词

- `packages/forge-core/src/markdown/canvasIr/schemaSpec.ts`（新）—— 四类图的判据（互斥的 `when`）、每类必需字段、节点 kind 枚举、上限，全部收成一份数据。
- `packages/forge-core/src/markdown/canvasIr/promptSpec.ts`（新）—— **不存任何事实**，只把 schema 渲染成提示词。加一类图 = 改 `schemaSpec` 一处，提示词与校验器同时跟上。
- `promptIr.ts` 改为纯转发（`export { IR_STANZA } from '@forge/core/markdown'`）。**不引入 Zod**：forge-core 依赖只有 `highlight.js`/`marked`/`sanitize-html`，且回执需要的是可读诊断码，不是 issue 对象。

### 降刚性（用户「少点脆弱」诉求的落点）

v1 把 `col`/`row` 定为**所有节点必填**——漏一个 `col` 就判错、要花一整轮 LLM 调用去补一个字节，而宿主本来就能推出来。v2 逐条放开：

| 项 | v1 | v2 | 理由 |
|---|---|---|---|
| `col` | 必填 | 可选，缺省按同层顺序补 | 是布局意图不是语义；首版 `n.col \|\| 0` 还导致**整层节点叠成一个点**（真机表现为整层静默消失） |
| `row` | 必填 | 仅架构图必填 | 其余类型没有「层」的概念 |
| `kind` | 必填 | 可选，缺省 `component` | 树/思维导图的节点本就没有「进程/存储」语义，硬要只会让模型塞无意义枚举值 |
| `tiers` | （无） | 架构图**建议**但非必填 | 缺了退回「按 row 分带」，连 row 也没有就退回分层布局——降级但不出错。质量由提示词要，不由校验器卡 |
| `mustBeEmpty` | 判错 | 只进提示词 | 编译器本就会忽略无关字段，判错只白烧一轮调用换来零视觉收益 |
| `meta` | 必填 | 缺省补 `{}` | 同上 |
| 节点上限 | 全局 12 | **按类型**：tree 16、其余 12 | 实测 tree prompt 的节点数稳定落在 11~13，统一 12 让约 20% 的请求恰好超一个；而 13 节点的思维导图渲染出来是 774×402、不触发高度上限——那个 12 对树没保护任何东西 |

新增两个诊断码：**IR016**（必需字段缺失/为空）、**IR017**（树根不唯一）、**IR018**（节点间无任何连接）。

### 渲染器重写：558 行单文件 → 6 个分层模块

v1 把布局与渲染揉在 `canvasIrRender.ts` 一个文件里，改任一边都要通读全文、也没法分别回归。拆为：

| 文件 | 职责 |
|---|---|
| `canvasIr/textFit.ts` | 文本度量与折行；**度量器可注入**（引擎默认系数估算，UI 可注入真实字形表） |
| `canvasIr/shapes.ts` | 8 种 kind → 形状 + 配色（形状是颜色之外的第二条冗余通道） |
| `canvasIr/svg.ts` | 转义 / 箭头 / 节点外形 / 边标签药丸 / 正交路由 |
| `canvasIr/layoutLayered.ts` | **流程图 + 架构图**（层次来源不同，共用「分层→定序→定位→路由」四步） |
| `canvasIr/layoutTimeline.ts` | 时序图（自带生命线/激活条结构，与「节点+边」模型对不上，故独立类型） |
| `canvasIr/layoutTree.ts` | 树 / 思维导图（后序遍历定 y；`mindmap` 把一级分支交替分居根的两侧） |

### 用户三轮视觉反馈的修复（都在实现里锁住）

1. **流程图重叠的线看不清方向** —— 四条走法按层关系分派：同层水平直连 / 回边绕左侧通道（虚线）/ 跨多层绕右侧留白 / 相邻层正交折线（同源水平段按 14px 通道错开 + 汇聚点 ±16px 摊开）。箭头改**实心**三角——空心箭头在细线上看不出朝向。
   > ⚠️ 这一轮只按「看图觉得清楚」验收，**没有量化**。下一节用样本体检证明当时的走法其实仍在穿过节点，真正的成因是「横线走在节点中线上」，与「留白通道够不够宽」无关。
2. **时序线头要对准** —— 首版画到生命线中心（在激活条内部，看着像插进块里）。现改为 `cx ± ACT_HALF`（激活条半宽 4.5），落在条的**边缘**。
3. **架构箭头应该到层不到块** —— 同层依赖保持块到块；**跨层依赖归并成一条「层到层」箭头**，画在两层之间的留白里，不落到任何块上。同层箭头是否画由 IR 决定（给了才画）。

### 顺带修掉的真 bug

- **边标签被静默丢弃**：`IrEdge.label` 声明了但 v1 的 `compileIrToSvg` 从不读它。现在渲染成药丸（带底色，压在线上也不糊）。
- **窄高图被放大**：只给 viewBox 时 SVG 无固有尺寸 ⇒ 383×572 的分层架构被拉满卡片宽、高度涨到约 800px。现在同时给 `width`/`height`（声明自然尺寸），配合 `max-width:100%; height:auto` ⇒ 只缩不放。
- **卡片固定 320px 会裁切**：改为随图自适应，上限 480px，且**只增不减**（骨架态固定在 320，若终态能变矮，闭合瞬间会「缩一下」——这正是「骨架与终态同高」那条不变式要避免的跳变）。
- **`--c-accent-bg` 变量缺失**：渲染器新用到它，卡片侧没有 ⇒ `fill` 解析失败回落黑色（真机「黑块吞字」）。已补，并加了**双向锁**：渲染器导出 `IR_REQUIRED_CSS_VARS`，UI 单测断言自己全都提供了；forge-core 单测断言独立 HTML 文件也都定义了。

### 真机复核：用探针的 17 条真实样本做「连线体检」，又抓出 3 处缺陷

第一轮修复只看了渲染出来的图片，靠肉眼判断「线清不清晰」。这一轮换了个更硬的量具：把**每条边的 `d` 按 1px 插值成点列，逐个节点框做包含判定**，对全部 17 条真实样本跑一遍。

为什么必须插值：这三处 bug 的**折点全都在框外**，只有线段横穿框——只看折点的检查会全部漏掉。

三处成因各不相同，但后果同源：**渲染顺序是「先连线、后节点」，所以穿过节点的连线会被节点盖住。读者看到的不是「一条被挡住的线」，而是「这条线从那个被穿过的节点出发」——连线的真实起点被静默改写。产物 SVG 完全合法，任何结构校验都发现不了。**

| # | 位置 | 旧写法 | 实测受害者 |
|---|---|---|---|
| 1 | 流程图**回边** | `M A.x Acy H laneX …`——第一段横线走在 A 所在层的**节点中线**上 | flow-branch 的 `重新处理→接收数据` 穿过 `写入存储` |
| 2 | 架构图**跨多层**箭头 | `M spineX yFrom V yTo`——中轴竖线穿过**中间那一层** | arch-processes 的 row0→row2 穿过 row1 的 `gpu` |
| 3 | 架构图**同层**箭头 | 直接交给 `routeOrtho`——它只保证两端接得上，**不看中间有没有东西** | arch-modules 的 page→html 穿过 `store`、main→ipc 穿过 `win` |

修法统一为一条原则：**要横着走，先竖着退到层间留白**（层与层之间的空隙按构造一定没有节点），再横走。

- 回边：离开起点后先退到**起点层上方**的留白，再进左侧通道；回来时走**目标层上方**的留白，最后从目标节点**顶部**进入（与正向边共用同一套落点展开，箭头不会叠）。`lb === 0` 时上方没有留白，故有「回到第 0 层」的回边时给画布顶部预留 24px 通道（与既有 `LEFT=30` 左侧通道同一套路）。
- 跨多层：先下沉到起点层**下方**的留白再进右侧通道，其余不变。
- 同层：先判断两者之间是否夹着别的块，夹着就下沉到层下留白绕过去；不夹着仍走最短直连（**不把简单情形也绕弯**）。

结果：**12 张非时序图全部 0 穿越**。新增 `canvasIrRouting.test.ts` 8 例把它锁成**性质测试**（不变量而非坐标断言），并逐条做了变异验证——把三处旧写法分别注入回去，对应测试确实变红（3/8 红 → 恢复后 8/8 绿）。

### 又一处「契约里有、模型不知道」：`tree.variant` 让 mindmap 成了死代码

体检时顺手核对了 17 条样本的产出，发现 **没有一条**带 `variant`——包括那条 prompt 原文就是「画一个**思维导图**梳理…」的。追下去：`tree.variant` 被 `layoutTree` 读、被 `judgeIr` 放行，**却从没进过提示词**。模型不可能产出它没被告知过的字段 ⇒ 根居中那套画法**实际不可达**。

这与 v1 那条 `流程/时序 → sequence` 是同一类缺陷（契约与模型认知不同步），只是这次更隐蔽：不是「教错了」，而是「没教」。

- `schemaSpec.ts` 的 `tree` 补 `variant` 说明，并把触发词写死（用户说「思维导图 / mind map / 脑图」才用 mindmap；说「目录 / 层级 / 分类」走水平树）。
- 新增结构化字段 `IrDiagramTypeSpec.optionalFields`，提示词里**显式列出**可选字段。
- **加了总锁**：`canvasIrSpec.test.ts` 现在**直接扫 `canvasIr.ts` 的接口定义**抽出「校验器接受的全部字段」，断言每一个都出现在提示词里。手写清单会跟着实现一起漏（`variant` 就是这么漏的），扫源码则无从撒谎。并附「探针自检」断言抽出的字段数 ≥16，防止格式变更导致正则失效、测试变成空转。
- **顺手删掉一个死字段**：`meta.quality_profile` 声明了但**没有任何代码读过它**——与 v1 的 `IrEdge.label` 同类（契约里挂着一个「写了也白写」的字段，只诱导模型多输出 token）。
- **实测验证**：重跑 tree 组（mx / MiniMax-M3）——`tree-mindmap` 现在给出 `variant:"mindmap"`，`tree-repo` 给 `"tree"`，`tree-taxonomy` 不给（分类体系本就该是水平树）。3/3 通过，且**按用户意图区分了两种画法**。

### 复测暴露的第二个问题：统一节点上限对树是过紧的

第一次全量复测只有 **15/17 = 88%**，两条 tree prompt 都报 **IR011（节点数超限）**。查下来不是提示词改坏的，而是**模型本来就在上限边界上抖**：

| 运行 | tree-repo | tree-mindmap | tree-taxonomy |
|---|---|---|---|
| 第 1 轮 | 12 | 12 | 12 |
| 第 2 轮（仅 tree 组） | 12 | 11 | 12 |
| 第 3 轮 | 11 | **13** | **13** |

三条 prompt 的节点数稳定落在 **11~13**，而统一上限是 12 ⇒ 约 20% 的请求**恰好超一个节点**被判废、白烧一轮重出。

关键是那个 12 **对树没有保护任何东西**：把被拒的那张 13 节点思维导图直接编译出来量，**画布 774×402，在卡片里按原尺寸渲染、不触发 480px 上限、不需要缩小字号**。也就是说 12 对树是拍脑袋的数字；对流程图/架构图才是有依据的——后两者的边会随节点数增多而开始交叉、图会变宽变高，树按深度分列、结构上不会交叉。

**改法**：把节点预算做成 `IrDiagramTypeSpec.maxNodes`（单一事实来源），`tree: 16`、其余 `12`。提示词改成在**字段矩阵里逐类型写预算**（顺带把这条约束从规则 6 移到模型做决策的地方），校验器 IR011 与回执建议都改走 `irMaxNodesOf(type)`，并加回归锁断言「提示词说的数 == 校验器卡的数」。

**改完复测 17/17 = 100%**。且模型确实用上了新额度：`tree-repo` 这次给 16 个节点（旧上限 12 必然判废）。其余三类的产出与改前一致，说明放宽只影响树。

> 顺带核对、**结论是没有问题**：`tree` 的节点变多会不会把卡片撑爆？量了 17 张图的画布尺寸——最宽 922（seq-http，缩到 0.93×），最高 855（flow-ci）。`.ir-frame` 是 `overflow:auto` 且 SVG 是 `max-width:100%; height:auto`，即**只缩宽不压高**：窄高的图按固有尺寸显示、超出部分滚动，字号始终是原始大小。所以高度上限 480 不构成可读性缺陷，无需改动。

### 复测暴露的第三个问题：n=1 的「通过率」不是通过率

同一份契约连跑三轮拿到 **17/17、15/17**——说明单轮 17 条的样本量下，这个数字有肉眼可见的抖动，**不该当成一个精确值来引用**。

- 如实修正口径：**「59% → 100%」应读作「59% → 约 88~100%」**；门槛（80%）两轮都过，但「100%」是运气好的一轮。
- 探针本身支持 `--n k` 重复采样，此前一直用默认的 `n=1`。这是**方法论上的偷懒**，已记在案。

### 量具自身的缺陷（不修的话数字不可信）

1. `max_tokens` 用 4096，而 MiniMax 的思维链计入 `completion_tokens` ⇒ **4/17 个样本把整个额度烧在思考上、正文为空**。那是量具故障不是契约失败。现在默认 16384，且 `finish_reason=length` 的样本单列为 `truncated` 并**剔除出分母**。
2. 3 条 prompt 写成「这个项目的模块组成」「这个仓库的目录结构」「这个功能的设计要点」，而探针没有仓库上下文 ⇒ 模型合理地先调工具、或反问「哪个功能」。测的是提示词歧义不是契约。现在要求**每条 prompt 自包含**。
3. `npm run ir:probe` 现在**先构建 forge-core**：探针 import 的是 `@forge/core/markdown`（走 dist），不重建就会拿旧校验器去判新契约——实测因此误报过一条 IR009。

### 测试

- forge-core `test/markdown/*` **216 全绿**（新增 `canvasIrFlow.test.ts` 10 例、`canvasIrTree.test.ts` 13 例、`canvasIrSpec.test.ts` 19 例、`canvasIrRouting.test.ts` 8 例；既有 165 例同步到 v2）。
- 新增 **`canvasIrRouting.test.ts` 布线不变量**：把每条边的 `d` 插值成点列、逐个节点框做包含判定，锁住「连线不得穿过节点」。三处实测缺陷各配一个最小复现样例，且**逐条做过变异验证**（注入旧写法 → 对应测试变红）。
- 新增 **`canvasIrSpec.test.ts` 双向一致性**：schema 的每个类型/kind/上限都出现在提示词里；**反向**断言「提示词里的类型清单 == schema 的类型清单」（既不能缺、也不能多承诺）；**扫源码**抽出「校验器接受的每个字段」并断言提示词都教过；锁死 v1 那条 `流程/时序 → sequence` 的硬套映射不再出现。
- forge-desktop canvasIrStats **35/35**、forge-extensions canvasIrRepair **8/8**、forge-ui irCardTheme **6/6**。
- `tsc --noEmit`（core / desktop / extensions）+ `vue-tsc`（ui）全部 0 错。

### 已知未完成

- `architecture.groups`（容器分组）未做——原型未验证该形态。
- 卡片自适应高度上限 480px 需真机确认。
- 阶段 1 的**真实对话**门禁仍未执行（本机 152 个转录文件、0 条真实 IR 产出）；本次用探针替代，两者差别是「谁选 prompt」，不是「谁产 IR」。

## v6.22 (开发工具：阶段 1 IR 采样通道 —— 从「无来源」到「就绪但缺样本」)

> 来源：2026-10-12 用户「接下来做什么」。排查 P0 门禁可行性时发现**采样通道根本不存在**。

- **补齐缺失的一环**：此前数据源（pi 会话 JSONL 转录）与判定器（`reportSamples`）两端都在，中间「转录 → `IrSample[]`」这段代码不存在，且 `reportSamples` 连一个生产调用方都没有 ⇒ 阶段 1 的通过率门禁**无法执行**。新增 `packages/forge-desktop/src/canvasIrStats/extractIrSamples.ts`（抽取器）+ `scripts/ir-samples.mjs`（CLI）+ `npm run ir:samples`。
- **围栏语法不重新实现**：复用 `canvasIr` 的 `extractIrFences`。自己再写一份正则，采样口径与生产渲染口径会悄悄分叉，算出来的通过率就不代表线上真实表现。
- **首次通过率口径落到代码里**：每个用户请求只取**第一次**产出；被回执打回后重出的属修复轮，**不计入分母**（否则通过率被系统性算低）。跳过的修复轮数在报告里单列。新用户消息重置计数，故一个会话里的多个请求各取首轮。
- **`model` 过滤放在汇总阶段**：若在单文件循环里过滤，「被过滤掉的首轮」会消失，导致后续修复轮被误认成首轮。
- **未命中围栏时明确报错退出**并解释「这通常不是脚本问题，而是还没有真实 IR 产出」——避免把「没触发」误读成「脚本坏了」。这条设计直接来自实测：本机 **152 个 forge 转录文件、含 `canvas-ir` 围栏 0 个**（只有 2 个含旧链路 `canvas` 的 HTML 围栏），即真实 IR 对话从未发生过。
- **测试**：新增 `test/canvasIrStats/extractIrSamples.test.ts` **12 例**（首轮口径 / 新请求重置 / 模型回退 `model_change` / 字符串与 parts 两种 content / 损坏行跳过 / 无围栏文件单列 / 旧 `canvas` 围栏不误判 / 递归只认 `forge-*.jsonl` / 路径不存在不抛错 / 过滤不干扰首轮判定）。写测试时咬出自己一处误判（把同请求的第二条当成独立样本），已修正。定向回归 `canvasIrStats` + `canvasIrFenceContract` **35/35 绿**，`tsc --noEmit` 0 错。
- **文档**：`canvas-ir-stage1-test-design.md` §三补「采样通道」小节、§八状态改为「通道就绪、真实产出为 0」；`canvas-render-routes.md` 把 P0 门禁从「阻塞一切」调整为「阻塞 P3」，并如实记录 G5 通过率**处于未验证状态**。

## v6.21 (功能：Skills 批量管理删除 + 多选目录导入)

> 来源：2026-10-10 用户「Skills 这边增加批量删除功能；导入 Skill 目录是否可以多选」。`think` 收敛 → `dev-tdd`（e2e 先红后绿）。交互形态用户拍板：**开关式「批量管理」**，不常驻复选框。

- **批量管理（批量删除）**：头部新增「批量管理 Skill」按钮，点击进入批量模式——按钮变「退出批量管理」、每行出现复选框（选中行红色描边高亮）、行内单个删除图标隐藏、「批量删除 Skill (N)」危险按钮出现（N=0 禁用）；退出即全部还原。确认弹窗列出全部所选目录后**逐条调既有 `skill/deleteSkill`**（单条接口复用 containment 校验 + 回收站回退，后端零改动）；单条失败不中断，结束汇总 toast（成功数/永久删除数/失败数）；**全部成功自动退出批量模式**，有失败保留批量模式便于重试。删除中按钮禁用防重入。
- **多选导入（含导入预览，无效项禁选）**：「导入 Skill 目录」改为一次可选多个目录。新增 `IPC_DIALOG_OPEN_DIRECTORIES` 通道（Electron `multiSelections`，标题「选择 Skill 目录（可多选）」，与「选择项目目录」单选通道隔离）+ `dialog.selectDirectories` 桥方法。系统窗口选完后**先弹「导入预览」**：新增只读 RPC `skill/checkImport`（与 `skill/importSkill` 共用抽出的 `validateImportSource` 校验函数 → 预览判断与真正导入永远同源口径），逐个标记 可导入/同名冲突/无法导入 三态徽标；**无效目录整行置灰且复选框禁用——用户点不了**，同名冲突标记可选；确认「导入所选 (N)」后仅勾选项入队（0 选中/校验未完成时按钮禁用），冲突项逐个弹既有 4090 确认框（新增「跳过」选项），取消/关闭冲突弹窗=终止剩余队列（已完成项保留）；结束 toast「导入完成：成功 N 个，跳过 M 个」。预览取消=什么都不导入。**不放宽「一次一个 skill」语义**：每个所选目录仍须自身含 SKILL.md，选父目录在预览中即标「无法导入」。
- **实现要点**：`SkillsSection.vue` 导入重构为队列状态机（`importQueue/importStats/importing`），4090 挂起时队列头不弹出、确认或跳过后继续；批量选择用 `Set<dirPath>` + computed 条目列表（确认弹窗按展示顺序列名称+路径），批量操作条含「全选/全不选」切换按钮（只作用于实际渲染的全局+其它来源组，project 作用域不渲染不参与；SK-BATCH-04 咬出初版误计不可见条目后改用渲染集合）；i18n 新增 13 对 zh/en 键（`importSummary` 为简单 `{name}` 插值，i18n 核心不支持 ICU 复数）。`mock-bridge` 补 `selectDirectories`（返回 null=取消，E2E 直接覆盖注入）。**布局修复（SK-BATCH-03）**：批量模式隐藏行尾删除按钮后，`space-between` 会把短描述行的信息列挤到行右缘（偏移随内容长度漂移）——`.skill-info` 补 `flex:1` 占满剩余宽度（原型页本有此属性，真实代码漏同步）；新增 e2e 几何断言锁死（RED 实测 gap=616px → GREEN）。
- **测试**：新增 `e2e/skillsBatch.spec.ts` **6 例全绿**（SK-BATCH-01 开关还原 / SK-BATCH-02 勾选两项批量删除+自动退出 / SK-IMPORT-MULTI 预览全选→冲突覆盖+汇总 / SK-IMPORT-MIXED 混合选择：无效项预览中禁选、仅有效项入库 / SK-IMPORT-PREVIEW-CANCEL 预览取消零副作用 / SK-IMPORT-MULTI-CANCEL 系统对话框取消无反馈）；RED 阶段实测全红后转绿。desktop `skillService` 单测 **18 pass**（新增 checkImport 三态只查不拷用例）+ `ipcEventContract` **3 pass**；回归 `settings.spec.ts` **10/10**、`i18n.test.ts` **7 pass**、vue-tsc 0 错。实施中 vue-tsc/回归咬出两个真 bug：① `onImport` 重置 `importStats` 漏了后加的 `skippedNames` 字段——4090 覆盖确认后的收尾汇总对 undefined 调 `.slice()` 抛 TypeError，toast 与列表刷新全部中断（快照比对定位）；② `mock-bridge` 的 `skill/importSkill` 无 SKILL.md 校验语义，E2E 无法模拟混合选择——补 `invalid-` 前缀目录拒绝规则（对齐真实端校验）。已知：`forge-ui` 普通 `tsc` 报 `useSessionConversation.ts` DisplayItem 1 错为工作区在途改动（canvas IR）既有问题，与本次无关（`vue-tsc` 构建链路 0 错）。
- **文档**：PRD `09_skill_management.md` 新增 SK-F06（AC-09-14/15）+ SK-F02 多选增强（AC-09-16）+ §3.4 操作条更新；原型 `prototypes/skills-batch-delete-multi-import.html` 同步开关式交互。

## v6.20 (修复：pi-goal 宿主适配 —— 目标模式从「静默失效」到真正可用)

> 来源：2026-10-10 用户「forge 已经接入了 goal 插件，想把这个功能加到 forge 中，检验是否已集成、存在哪些问题，不完整就接入」。

- **先纠正一个前提：pi-goal 早就装上了，但处于「半接通」状态。** 它已在预装清单内（`pi/recommendedPlugins.ts:22`），`/goal` 也已出现在斜杠命令浮窗里。真正的问题是 forge **没给扩展真实 UI 上下文**：`createPiAgentSessionFactory` 调 `bindExtensions({ mode:'rpc' })` 时未传 `uiContext`，pi 回落到 `noOpUIContext`（`pi-coding-agent/dist/core/extensions/runner.js:88`）—— `confirm: async () => false`、`notify`/`setStatus` 空实现。pi-goal 对 `ctx.ui` 有 13 处依赖（`menu.ts` 9 + `settings-ui.ts`），全部落在这三个空实现上。
- **最严重的一条是静默失效，不只是体验差**：pi-goal 替换未完成目标时 `await ctx.ui.confirm("Replace goal?", …)`（`commands.ts:59`）恒得 false ⇒ **目标永远换不掉，而用户既看不到失败、也看不到原因**。同一个空实现还吞掉全部状态通知（「目标已启动 / 已自动 12 轮 / 预算耗尽」用户零感知）。
- **修法是补宿主能力，不重写插件**：`ExtensionBindings.uiContext`（`agent-session.d.ts:145`）是 pi 官方注入点。新增 `forge-extensions/src/goalBridge/`（`channels.ts` + `uiContext.ts` + `extension.ts`）实现真实 `ExtensionUIContext`，四类交互（confirm/input/editor/select）转发到会话事件总线由 Vue 渲染、回填后 resolve。**pi-goal 侧零改动**，它那套被验证过的自治安全机制（25 轮上限 / 无进展熔断 / token 预算 / stale goal_id 守卫 / `agent_settled` 单飞续跑）整体复用。
- **刻意不开 pi-goal 的受管运行 RPC**（`pi-goal.json` 的 `rpc.enabled`，本机原为 `false`）：该通道只额外提供 `summary`/`reason`（徽标与交互都不需要），而开启即等于**把「任何扩展可替用户启动/取消目标」的通道暴露出去**。不开更安全。用户控制目标的手段是斜杠命令（`/goal pause|resume|clear|status`），裸 `/goal` 的 TUI 菜单在 GUI 下本就不可达，UI 不提供该入口。
- **`setStatus` 才是状态徽标的唯一完整数据源**（实现期修正了设计阶段的误判）：pi-goal 每次状态变化调 `ui.setStatus("goal", …)`（`runtime.ts:567`），覆盖 active/waiting/paused/blocked/usage/budget/complete 全部形态且带 `automatic 已用/上限` 与 token 用量。UI 侧 `utils/goalStatus.ts` 只做**拆片段**（`parseGoalStatus`），不二次拼装 —— 格式由 pi-goal 定义，自己拼一套必然随上游改版漂移。未知形态原样透传并用虚线框标出，**不猜测语义**。
- **写测试时抓到三个真 bug**（都靠单测咬出来，不是靠肉眼）：
  ① `confirm` 用户取消时 resolve 的是 `undefined` 而非 `false` —— truthiness 上等价，但 SDK 契约签名是 `Promise<boolean>`，上游加运行时断言就会抛。改为按 kind 收敛（`defaultForKind`）。
  ② 宽限定时器加了 `unref()` —— Node 事件循环会在用户尚未作答时判定「无事可做」而退出（Electron 主进程同理会提前结束应用）。去掉；进程退出由 `dispose()` 收敛，不是靠定时器维持存活。
  ③ `automatic Unlimited` 形态解析不出：`pi-goal` 的该形态是**裸词无数字**（`runtime.ts:1398`，只有有限上限才拼 `${used}/${limit}`），正则的 `(\d+)` 前缀匹配不进来。改为先判 Unlimited。
- **一个刻意的反直觉决定：徽标清除后不做「保留旧值」兜底。** 目标已清空却还显示「进行中 12/25」，用户会以为它还在烧 token —— 那比徽标消失严重得多。载荷 `text: null` 即如实清空（E2E E-GOAL-003 锁此行为）。
- **测试**：
  - `forge-extensions` 单测 **85/85**（新增 `test/goalBridge/uiContext.test.ts` **16 例**：confirm 回填 / 四类交互 / notify 与 setStatus 转发 / 宽限收敛 / 迟到回填幂等 / dispose 收敛 / 总线抛错 / 并发不串扰）。
  - `forge-ui` goalStatus **12/12**。
  - IPC 事件契约测试 **3/3**（新增 2 例锁 desktop↔UI 双侧 `goal.*` 与 `goal/uiReply` 登记同步 —— 漏登记=静默丢弃，且浏览器 dev 下测不出）。
  - `forge-ui/e2e/goal.spec.ts` **14 例**（mock-backend：徽标渲染/清除/警示态、confirm 点确定真回填 `value:true`、input/editor/select 四态、倒计时、跨会话不认领、运行期健康）。
  - 四个包 typecheck 全绿；`ipcEventContract.test.ts` 全量通过（证明 4 条新事件白名单登记完整）。
  - **已知：本机真机单测极慢**（单用例 331 秒，jiti 预热 `settings.packages` 全包）。跑 desktop 全量回归需预留 20 分钟以上，或走定向 `--test-name-pattern`。
- **文档**：API `03_conversation.md` 新增「goal 通道（pi-goal 宿主适配）」章节（四事件 + `goal/uiReply` + 桥接约定 + 为何不开 RPC）；设计与实施记录 `plan/goal-integration-20261010101023.md`。
- **未做**：裸 `/goal` TUI 菜单的 GUI 等价物（终端组件渲染，实测不可达）；`pi-goal.json` 设置页入口（`automaticTurns` / `noProgressTurns` 暂走手改文件）。
- **顺带修复（会话列表错误徽标）**：用户反馈红色感叹号方块看不清「!」。根因是 24 网格里竖线只画了 5 格（y8→13）再缩到 8px，实际描边约 1px。放大字形（竖线 5.5→13.5、点 18.5→19）、描边 3→4、底板 11px→12px 占满槽位，实际描边约 1.5px、字形长度近乎翻倍。仅 `ProjectTree.vue` 三处模板与对应 CSS，无逻辑改动。
- **顺带修复（终端白底用户输入字太淡）**：用户反馈浅色终端里自己键入的命令几乎看不清。根因：shell 交互输入的着色来自 PSReadLine 的 ANSI 16 色（命令=Yellow、参数=White），而 `TerminalPanel.vue` 的 xterm 主题只给了 `background/foreground/cursor/selection`，**ANSI 调色板缺省** → 用的是 xterm 内置暗底默认色，其中 white=`#d3d7cf`、yellow=`#c4a000`，压纯白底即隐形。修复：亮档显式注入白底校准的 ANSI 16 色（VS Code Light+ 终端口径，white→`#555555`、yellow→`#949800`）；暗档不传 ansi、维持 xterm 默认（暗底本就正常，避免无谓回归面）。xterm 重设 theme 时以默认调色板为底合并，切换配色档不会残留另一档的 ansi。仅 `TERM_PALETTE`/`xtermTheme()` 两处，`vue-tsc` 通过。

## v6.19 (功能：导出会话交接包 SM-S08 —— 代码 + 文档交付)

> 来源：2026-10-09 用户要求「增加一个下载会话的功能，把用户和 AI 的聊天记录下载下来，方便递交给其他 agent 做上下文分析来继续工作」。`think` 收敛 → `gen-doc-prd` 两轮 → 开发。

- **真实需求不是"把文字弄出来"**：项目已有"复制整轮文本"（`useTurnFooter.computeTurnFooters`），缺的是**自包含交接包** —— 接手方无需追问即可续上。
- **导出物 = ZIP，里面只有 `transcript.jsonl` 一份**：磁盘原始完整转录。
  **原设计还带一份 `meta.json`（会话名/项目路径/时间/消息数/格式版本等十字段），用户复核后要求去掉** ——
  参照 deepseek harness 的导出（那份同样只有 JSONL，无旁挂 meta）。
  **根本原因是 meta 完全冗余**：会话身份信息本来就在转录首行里
  （pi 原生 `{type:'session', version, id, timestamp, cwd}`），模型与思考级别在紧随其后的
  `model_change` / `thinking_level_change` 行里。两处描述同一事实 = 以后必然漂移的维护债。
  顺带发现：**pi 与 deepseek 那套格式是同源的**（后者就是 pi v4 序列化，`thinking`→`reasoning`、
  `toolCall`→`tool-call`，envelope 从 `id/parentId/timestamp` 换成 `seq/time/data`），
  所以"参考它的字段"对本案不构成格式转换需求 —— 原生转录已经是那个形状。
  该决策登记为 **TD-SM-09**（新增），并把原先"用户裁定①按拟定元信息清单"标为被推翻。
- **TD-SM-06 直读磁盘原生转录，不走界面加载链路** —— 全案最关键的技术决策。`loadPiSessionHistory.ts` 的 JSONL→消息转换是为界面显示做的有损处理：thinking 被 `stripThinkingContent`(L105) 丢弃、压缩掉的早期上下文被折叠成单个 system 标记(L71-80)、tool 入参靠预扫描回填重建(L52-66/L116-128)。**这些丢弃的恰是 AI 决策链所在**，交给下游 agent 时不可恢复。单测里点名锁了 thinking 行 / 空行 / 工具入参 / 非 ASCII 四类内容。
- **TD-SM-07 零新增依赖自建打包器**（`src/export/zipWriter.ts`，~140 行）：根 node_modules 那份 `archiver@5.3.2` 是 electron-builder 的**间接依赖**，`forge-desktop/package.json` 未声明，打进 asar 后可用性无保障。改用内置 `deflateRaw` + 手写本地头/中央目录/EOCD。两个细节：**空内容退回 store**（deflate 空输入产 2 字节，比 store 的 0 字节还大）；**时间戳固定 1980-01-01**（取当前时间会破坏"重复导出等价"这条幂等要求，也让单测无法断言）。
- **TD-SM-08 沿用既有落盘围栏**：扩展名限 `.zip` + 路径必须等于 `showSaveDialog` 最近一次返回值（`lastDialogSavePath` allowlist，CV-TRUST-03），**不新增更宽松的写盘通道**。`showSaveDialog` 的过滤器从写死 `['html','htm']` 改为按 `kind` 分流（`canvas` 保持原样 → 画布另存零回归）。
- **实现期改过一次设计：包不在渲染层打包。** 原计划复用 `writeText` 写二进制，但转录里图片是 base64 内嵌的，包体可达数百 MB —— 穿 IPC 结构化克隆要再吃两份内存 + 一份缓冲。改为**主进程就地读盘打包直写**（`IPC_SESSION_EXPORT_BUNDLE`），中途不落任何明文中间文件。这也让该通道成为 shell 级而非 core RPC（core 还没组装完，用晚绑定引用，同 `bootState` 手法）。
- **路径解析复用 `createForgeCore.resolveSessionFile` 的多候选链**（含 free-workspace 回落），并把它和 `getSessionRecord` 挂到 `ForgeCoreBundle` 上。另写一份会把「自由会话移入项目后继续对话」判成记录不存在（文件仍在创建时的 cwd 目录）。
- **失败不留残件**（AC-SM-038）：读盘在打包之前完成，写盘是最后一步且只发生一次 —— 中途抛错不会在目标路径留下任何文件去误导接手方。
- **用户四项裁定已落**：元信息按拟定清单 / **运行中允许导出**（快照语义 + `sessionStatusAtExport` 标注完整性，入口**不置灰**）/ **不设体积上限** / **入口只定在会话项右键菜单**（重命名之上、删除之下，不在工具条另设）。
- **踩到的两个真 bug**：
  ① `0o100644 << 16` 溢出成负数 → `writeUInt32LE` 抛 `ERR_OUT_OF_RANGE`（JS 位运算按 32 位有符号处理，须 `>>> 0`）。单测立刻咬住 —— 8 个用例全挂在第一个包上。
  ② 写文件名清洗正则时手滑写进了**字面 NUL 字节**（本想写控制符范围），文件被识别为二进制、Grep 失效、`vue-tsc` 报键类型错。改用 `\x00-\x1f` 转义写法修掉。
- **红探针实测留证**：把导出菜单项加 `disabled: s.status === 'streaming'` → SESSION-E2E-013 变红。**首版探针写成 `'running'` 没咬住** —— `SessionStatus` 实际取值是 `idle|streaming|error|done`，探针自身得先过 typecheck，否则"红探针"是假的（已记入 e2e.md）。
- **测试分工（刻意不做自证）**：`zipWriter` 用**两条外部路径**验证格式 —— 仓库里的 `yauzl` + 测试内手写的独立解析器（只按 ZIP 格式读，不复用写入端代码；字段错位会互相抵消照样绿）。`transcript.jsonl` 逐字节一致等包内容断言全在 desktop 单测；浏览器 e2e 只测入口与编排。
  - desktop 新增 17 例（`test/export/`：`zipWriter` 10 + `buildSessionBundle` 7）全绿。
  - e2e 新增 5 例（`e2e/sessionExport.spec.ts` SESSION-E2E-012~016）全绿。**新增 `window.forge.session.exportBundle` mock 与 `__forgeMock.getSessionExports()` 账本**供断言。
  - `forge-desktop` 全量 433 例：427 pass / **5 fail 为既有基线红**（`PiConversationAdapter`×2 / 软链×2 / 建窗底色×1）。已用 A/B 排除法验证：把本次改动全部 `git stash` 还原后这 5 条照红。
  - `forge-desktop` 与 `forge-ui` typecheck 0 错。
- **文档**：PRD `02_session_management.md` 增 SM-S08 场景 + TD-SM-06~09 + 功能点（AC-SM-031~041）+ 自检（43 PASS / 1 N/A）；API `02_session.md` 增 §8 导出会话（含 `saveFile` 载荷形态变更的兼容性说明）；测试 `02_session/coverage-matrix.md` 增 11 行矩阵 + U-SM-008~010 + A-SM-012/013 + 三条红探针登记，`e2e.md` 增 E-SM-012 分组；`overview.md`、`prd/index.md`、`test/index.md` 同步登记；需求收敛产物 `plan/think-20261009104016-plan.md`。
- **一处既有兼容性变更（已在 API 文档标注）**：`forge:dialog:saveFile` 载荷从裸字符串改为 `{ name, kind }`。preload 保留旧签名包装，**渲染层既有调用方零改动**。
- **待真机验收**：主进程改动不热更，需重启 `npm run dev` —— 重点看真实保存对话框的 ZIP 过滤器、以及真导一个含图片的会话验证包体与解压结果。

## v6.18 (功能：首次使用指引蒙层 —— 新装首启带用户走一遍六个入口)

> 来源：2026-10-09 用户要求「想给首次使用 app 的用户加一个蒙层的使用指引，你设计一下」。两轮 AskUserQuestion + 一支三形态 demo 定档：**形态 A 分步聚光灯**、**仅全新安装首启自动弹**、重看入口**只放设置「关于」Tab**、蒙层期间**全部不可操作**（不做逐锚点放行）。步骤清单由用户改写：「对话框的步骤不用说，输入框也不用指引，要带上 2 个：一个是终端在哪里，然后左侧树旁边的目录视图在哪里」，并附一句落地铁律 ——「你的锚点要对齐我们的真实代码」。

- **改动前的现状**：首启只有一层 `BootWelcome` 开屏动画，讲品牌不讲功能，散场后什么都不留；`WhatsNewDialog` 与侧栏更新入口都只在**升级**路径出现，新装用户永远碰不到。于是最关键的三个入口（项目行尾 18×18 的 `<>`、工具条右端 26×26 的终端、侧栏底部 50×19 的「设置」）对第一次打开的人是隐形的。
- **新装判定必须在主进程同步快照**（这条是整个模块唯一有坑的接口）：口径 = `updater-state.json` 里没有 `lastRunForgeVersion`。但 `startupUpdate` 在启动流程后段就会把它回写成当前版本，**渲染层任何时候再问都已经分不出「新装」和「平运行」**。所以 `main.ts` 在 `readUpdaterState` 之后、任何回写之前算好 `{ isFreshInstall, isUpgradeRun }`，新增 shell 级通道 `forge:startup-flags`（与 `forge:boot-state` 同族，不进 forge-core RPC 目录）把这份常量镜像出去。判定逻辑单独成 `startupFlags.ts` 纯函数，因为 forge-desktop 的单测只覆盖纯模块。**已知降级（接受）**：状态文件缺失与损坏都归一为 `null` → 都判成新装首启；损坏文件本来就该重写，多弹一次比少弹一次更可接受。
- **锚点契约用 `data-onboarding` 标记，不用 class**：六个锚点分别落在 `App.vue`（`.tree-view` / 设置 `.sidebar-link` / 工具条「新会话」/ `.term-toggle`）、`ProjectTree.vue`（`.code-entry`）、`UpdateEntry.vue`（根按钮）。class 会随重构漂移，标记漂移了组件和 e2e 都立刻咬得住。**锚点缺失即自动剔除该步**：没有更新入口行（`UpdateEntry` 的 `v-if`）时那一步不出现，所以实际步数不是写死的 6 —— 计数与圆点都按剔除后的清单走（mock 实测 5 步）。
- **零项目新装的「浏览目录」一步：退到备用锚点，不剪步**（用户拍板）。`<>` 挂在项目行上，而**全新装首启必然还没有项目**：实测清空项目后 `codeentry` 与 `update` 两个锚点都不在位，蒙层只剩 **4 步** —— 用户点名要讲的功能在最该讲的人群里反而不讲，这是设计洞不是边界情况。修法给 `TourStep` 加可选 `alt`：**备用锚点和配套文案一起换**，零项目时圈住侧栏「暂无项目」空态行（`ProjectTree.vue` 的 `.tree-empty`，实测 292×65 → 洞 304×77），标题走 `onboarding.step.code.empty.*`「浏览目录要先有项目」，正文改成「添加项目后它的行尾会出现 `<>` 图标」。只换锚点不换字是不行的：对着还没有的图标讲「点这个 `<>` 图标」是假话。备用文案刻意比主文案短（英文主 225px / 备 184px）。`ONB-E2E-004` 钉住这条，红探针：删掉 `alt` 立刻掉回 4 步。
- **实测挖出来的真坑：被高亮的控件在蒙层下是透明的。** `<>` 图标住在 `.tree-node-actions` 里，那块基类是 `opacity: 0`、只有 `.tree-project:hover` 才显形 —— 而蒙层吃掉了全部指针事件，用户永远 hover 不到，第 2 步的高亮洞等于圈住一团空气。修法：`OnboardingTour` 在 `visible` 变化时给 `<html>` 挂/摘 `ob-tour-active`，`ProjectTree.vue` 加一档 `html.ob-tour-active .tree-project .tree-node-actions { opacity: 1 }`。**只提 opacity、不给 pointer-events**，看得见但点不到，与「全部不可操作」的拍板一致。这条有红探针：把那一档 CSS 改废，`ONB-E2E-001` 在第 2 步必红。
- **三条几何硬结论（都是 rect 量出来的，写进组件头注释）**：① 洞有最小尺寸 76×30 —— 设置入口实测 50×19、`<>` 18×18，原样挖洞是针眼；锚点外扩 6px 再兜底，并把整洞夹回视口。② 卡片落位顺序右 → 左 → 下 → 上，候选先水平夹取、再要求完整在窗内且不压避让清单（清单里至少含自己的洞）；终端图标钉在工具条右端（1280 窗宽下 x≈1230）右侧无余量，实测退到左侧。③ 卡片高度按实测 —— 六步文案长短差一倍（zh 159~181px），写完文案先 `nextTick` 再量 `offsetHeight`，兜底常量只在量不到 DOM 时用。z 档 6000/6001/6002 压在 `ConversationView` 的 5000 之上；`Teleport to="body"`（祖先带 `transform` 会让 `position: fixed` 失效，仓内既有蒙层类组件的统一做法）。
- **不留一层点不动的蒙层**：清单为空（一个锚点都没找到）立刻散场；首帧就位后才加 `is-open`，否则洞会从窗口左上角飞进来（`position` 过渡是常驻的）；点遮罩 / `Esc` / 末步「开始使用」三条出口都落盘 `forge:onboarding:seen:v1`；`Esc` 在**捕获阶段** `stopPropagation`，指引期间的 `Esc` 不许再冒给 App 的分层退出逻辑。
- **关于页重看入口顺手挖出的第二个坑**：工具条是 `v-if="activeView !== 'settings'"`，如果点「重看」时不先关掉设置视图，「新建会话」「终端」两步会因为锚点不存在被静默剔除，用户看到的就是「重看怎么少两步」。所以那一行是 `emit('close')` → `nextTick` → `openTour()`。
- **第三个坑是本轮自己踩出来的（邻域回归）**：那一行的按钮长得和「检查更新」一模一样，就顺手复用了 `.up-btn` —— 结果 `e2e/updater.spec.ts` 有 14 处用**裸 `.up-btn`** 选更新按钮，关于页多一个同类直接选中两个元素，5 例 `strict mode violation` 全红。样式并入基类选择器（`.up-btn, .tour-btn { … }`）保住视觉同款、类名拆成 `.tour-btn` 保住选择器唯一。**教训**：往一个已有页面加控件前，先 grep 一遍同类名被哪些用例当选择器用；「样式复用」不等于「类名复用」。改完 onboarding + updater 共跑 8/8 绿。
- **不砸存量 e2e**：`mock-bridge.ts` 的 `startupFlags()` **默认报 `isFreshInstall: false`**，只有 `localStorage['forge-mock-fresh-install']='1'` 才为真。否则全部既有用例都会被一层蒙层挡住 —— 这是本期唯一一处「为测试而设的默认值」，理由写在注释里。
- **i18n**：新增第 15 个域文件 `i18n/domains/onboarding.ts`（`zhOnboarding`/`enOnboarding`，键前缀 `onboarding.`），六步标题+说明（含零项目那一步的备用一套）、`eyebrow/skip/prev/next/done`、关于页三键；文案逐字取自已定稿的 demo，中英各量过一遍真实卡片高度（英文 step 2 主文案 225px，是六步里唯一超两行的，再加字会顶到窗口下沿）。关于页那句描述原先写死「逐步高亮六个入口」，实际步数会随锚点剔除而变，已改成不计数的说法。
- **本期不做**：① 对话框/输入框讲解（用户明确砍）；② 洞内可点击 / 逐锚点放行；③ 分步截图、GIF、可拖拽卡片、进度条；④ 升级路径的指引（升级首启由 `WhatsNewDialog` 承接，两者互斥天然成立：新装 ⇒ `isUpgradeRun` 必假，故不写额外互斥代码）；⑤ 埋点。
- **测试**：单测新增 `packages/forge-desktop/test/startupFlags.test.ts` 5 例（`null`→新装 / 落后→升级 / 相等→都不触发 / 回滚装→按升级不重弹 / 空串不算新装）。e2e 新增 `packages/forge-ui/e2e/onboarding.spec.ts` 3 例，视口钉 1280×800（窄窗会触发兜底落位、卡片压洞，量不到正常路径）：`ONB-E2E-001/002` 逐步骤断言洞反查到哪个 `data-onboarding`、锚点四边在洞内、洞 ≥76×30 且不越窗、卡片完整在窗内且**不与自己的洞相交**、锚点沿祖先链 `opacity≥0.9`、五步序列等于 `treelist→codeentry→newsession→terminal→settings`、末步按钮文案「开始使用」；`ONB-E2E-003` 覆盖 `Esc` 跳过即落盘 + `<html>` 类摘净 + reload 不再自动开 + 关于页重看回到 `1/5`；`ONB-E2E-004` 把 mock 的项目与会话清成 `[]` 复刻真实新装，断言主锚点计数为 0、圆点仍是 5（不是掉回的 4）、锚点清单含 `codeentry-empty`、第 2 步标题是「浏览目录要先有项目」。夹具里 `addInitScript` **只在本次 context 的首次导航**清 seen，否则 reload 也被清就测不出幂等。全仓 typecheck 0 错、forge-ui 单测全绿；`@forge/desktop` 7 例红是本机基线（`PiConversationAdapter`×2 / `ensurePiShellPath`×4 / `建窗底色`×1），与本模块无关。**全量 e2e（257 例）227 passed / 21 failed / 2 skipped**，21 例红无一在本模块（`branchBadge`×3、`gitHistory`×3、`thinkingLevel`×5、`subagent`×4、`mw-restore`×2、`contentWidth`×1、`todoPanel`×1、`session`×1、`__repro-*`/`tmp-filmstrip` 探针×2），单独重跑 6 个 spec 仍是同样 15 红 —— 稳定红非抖动；`subagent` 4 例与 `session` 1 例是 v6.16/v6.17 已登记的基线红，其余集中在最近两个提交（d8773ac 模型别名重构、70956d7 提交历史视图）动过的邻域，本期没碰这些文件，留待各自模块处理。
- **视觉实拍**：`node prototypes/_shot-onboarding.mjs` → `prototypes/onboarding-shots/`，五个组合各五步：`{light,dark}-step-*`（zh 有项目）、`dark-en-step-*`、`{light-empty,dark-en-empty}-step-*`（零项目退路），各配一张 `-about.png`；脚本顺带打印每步「洞尺寸 / 卡片高 / 卡片底边」，改一句文案就要回来看这张表（窗口高 800，zh 第 2 步 184 / en 主文案 225 / en 零项目 184）。注意 browser-use 那条通道量不得动画：页面处于 hidden 时 rAF 全停，`.ob-spot` 的 `left/top/width/height` 过渡永远停在起始值，`getComputedStyle` 也会把 `opacity` 报成 0 —— 本轮两次「看起来是 bug」的现象都是这么来的，改用内联 `style` 目标值 + `getAnimations().finish()` 才看清真实状态。
- **文档**：新增 `docs/prd/14_first_run_onboarding.md`（范围与不做清单 / 新装判定为何必须在主进程 / 锚点契约表含备用锚点 / 强制显形那一档的来由 / 三条几何硬结论 / 改动清单 / 验收），`docs/test/14_onboarding/coverage-matrix.md`（AC-OB-001~021）与 `e2e.md`（夹具、逐步骤断言口径、两条红探针记录），`docs/prd/index.md`、`docs/overview.md`、`docs/test/index.md` 登记模块 14；原型 `prototypes/onboarding-overlay-variants.html`（A/B/C 三形态同屏对比，定档依据；「模拟零项目新装」勾选框已同步退路行为）。
- **待真机验收**：主进程改动不热更，需重启 `npm run dev` 后在真实 Electron 窗口走一遍 —— 重点看暗色主题的压暗档位与洞边框粗细（这两项是目测判断，没写成断言，写了等于自证）。

## v6.17 (功能：设置页「快捷键」Tab + 四个全局键位，主修饰键跨平台收口)

> 来源：2026-10-08 用户要求「配置里面加一个快捷键的tab，扫描一下本项目已存在的快捷键，罗列进去」，并先同步值得配置的键。三轮拍板定档：**只读清单**（本期不改键）、**主修饰键抽象**（Mac 显 `⌘` 判 `metaKey`，其他平台显 `Ctrl` 判 `ctrlKey`）、接入**四个全局动作**。用户口径「先落文档再动代码」→ PRD 13 先行，确认后才落地。

- **改动前的现状**：全应用只有 1 个组合键 `Ctrl+\``（开合终端），其余全是组件内上下文单键（`Enter`/`Esc`/`↑↓`）散在 11 个文件里；没有任何地方告诉用户「连按两次 `Esc` 能打断流式」「`Esc` 是逐级退出」。新建会话/打开设置/折叠侧栏只有鼠标入口。
- **顺手修掉的既有缺陷**：终端复制键判 `ctrlKey || metaKey`（`TerminalPanel.vue`），终端开合键只判 `ctrlKey` —— Mac 上 ``⌘` `` 按了没反应。本期新增渲染层第一处平台判定 `packages/forge-ui/src/utils/platformKey.ts` 并接好这一条。**平台事实来源用 `window.forge.platform`**（preload 注入的 `process.platform`，`App.vue`/`TitleBar.vue` 早已在用；`preload.ts` 明确说明 contextIsolation 下 `navigator.platform` 不可靠），只在纯浏览器/e2e（桥报 `'browser'`）才回落 navigator，避免造第二个事实来源。
- **四个全局键**（`App.vue` 里原 `onTerminalHotkey` 换成单个 `onGlobalHotkey`，内部按修饰键+key 分派；`onCodeEscape` 保持独立，它管逐级退出语义）：``Ctrl+` `` 开合终端、`Ctrl+,` 打开/关闭设置（toggle 双向）、`Ctrl+B` 折叠/展开侧栏（与标题栏 `.shell-toggle` 同一状态，不分叉）、`Ctrl+Shift+N` 新建会话（与顶栏「新会话」按钮**完全同参**）。`Ctrl+N` 刻意不占用（留给将来多窗口）。
- **两处关键取舍**：① **草稿保护砍掉** —— 原本想给新建会话键加「输入框有未发送内容时不生效」，核查后确认草稿按会话 key 实时落仓（`utils/composerDrafts.ts`）、切走不丢切回自动回填，且既有三个新建入口都不判草稿；加了保护反而让快捷键成为全应用唯一一个会拦的入口，「时灵时不灵」。② **设置页作用域例外**（本期唯一例外）—— 设置视图里只响应终端键与设置键，侧栏键与新建会话键不响应：设置页没有可见侧栏，`Ctrl+B` 是去折一个看不见的东西。
- **清单口径**（终态 12 行 3 组：全局 3 / 输入与发送 5 / 打断与关闭 4）：布局 B 分组收进单卡 + 行间 1px 分割线；Tab 排在 **Skills 之后、关于之前**；`@` 与 `/` 以**触发符**呈现（无边框等宽 chip `.sc-sym`，与带边框键帽 `.sc-kbd` 视觉区分）。删掉「翻阅历史输入」「建议导航方向键」「滚出消息流」三行——它们是输入框里的普通按键，占快捷键条目只会稀释真正的全局键。
- **首版给用户看后按反馈收的口径**：「终端的去掉」→ **「终端内」整组（复制终端选区 / 粘贴到终端）移出清单**，连带删掉 `shortcuts.group.terminal`、`copySelection.*`、`paste.*` 六个键与只为此组存在的 `ScRow.none` 字段/`.sc-none` 样式。附带暴露的一个真 bug：`capLabels` 的令牌表里 `'C'` 就是 Control，**字母 C 没法用令牌表达**，首版把「复制终端选区」渲染成了 `Ctrl + Ctrl`（用户截图正是这条）。该组本就只是终端内部行为、不是应用级快捷键，删组同时把这条误导性渲染一起带走；令牌冲突这颗雷记在 PRD 13 §3.3 末条，将来做改键注册表时必须先解决。
- **第二轮反馈（同一日，用户看图再收）**：「设置这个也去掉」「开发者工具去掉」「本版新增去掉吧」→ 清单再删 2 行（打开/关闭设置、打开开发者工具）并**整类摘除「本版新增」徽标**（`ScRow.badge` 字段、`.sc-badge` 样式、`shortcuts.badge.new` 中英文案全删），清单由 14 行收到 12 行。**注意 `Ctrl+,` 的接线没动**：设置键仍是 toggle、设置页作用域例外仍按它成立（SC-E2E-002 / SC-E2E-006 继续覆盖），只是不再出现在清单里。
- **同轮修掉的卡片双线（用户问「外层边框还是内层边框多了线」）**：答案是**两者都多了一条**。基类 `.pref-row` 自带 `border + border-radius + background`（服务「个性化」Tab 的一卡一行形态），`.sc-card` 又画一圈外框 → 卡片左右沿叠成 2px，行间分割线再与行自身的 `border-top` 叠一层。修法是在 `.sc-card .pref-row` 里显式 `border:none; border-radius:0; background:transparent`，外框只由卡片画、分割线只由 `.pref-row + .pref-row` 画。原型 `prototypes/settings-shortcuts-demo.html` 按布局作用域写样式（`.win[data-layout="B"] .pref-row`）所以没这个 bug，落到组件的全局 `.pref-row` 才暴露；e2e 已逐行数 `computed border-*` 钉住（12 行里 3 个组首行四边皆 0，其余 9 行只有 `1px` 上沿）。
- **键位不再写死在文案里**：`terminal.toggle` 由「终端 (Ctrl+\`)」改成 `终端 ({hotkey})`，`App.vue` 与 `CodeViewer.vue` 的 tooltip/aria-label 一律用 `formatCaps()` 按平台注入（Mac 下记法连写成 ``⌘` ``，`capsSeparator()` 对 `⌘` 开头返回空串，其余平台用 `+`）。
- **i18n**：新增第 14 个域文件 `i18n/domains/shortcuts.ts`（`zhShortcuts`/`enShortcuts`，键前缀 `shortcuts.`），**字典里不写任何按键字面量**，只写文案；`settings.tab.shortcuts` 补 zh/en 两处；`zh-CN.ts`/`en.ts` 合并新域。
- **本期不做**：① 改键/录制框/冲突检测（要把三处硬编码判断改成读集中注册表，会动到已验收的「`Esc` 逐级退出」与「连按两次打断流式」；也只导出判定/展示函数，不预建 keymap 注册表——注册表是为改键准备的，届时搬这 4 个键进去，判定逻辑不返工）；② Electron `Menu`/`accelerator`/`globalShortcut`（会改变无边框窗口与默认菜单行为）；③ 终端粘贴 `Ctrl+Shift+V`；④ 全局搜索/主题切换/上下一会话的键位（功能尚不存在或非高频，加了是键位噪音）。
- **测试**：单测新增 `test/platformKey.test.ts` 11 例（Mac/非 Mac 交叉不命中、`⌘+Ctrl` 混按排除、`Alt` 一律排除、裸键不命中=输入框打字不受影响、`Shift` 作为要求项、`key` 大小写不敏感、`key`/`code` 或关系兜底、展示记法与 `P`/`C` 令牌区分）；forge-ui 单测 449/449、全仓 typecheck 0 错。e2e 新增 `e2e/shortcuts.spec.ts` 7 例：四键各按一次的状态翻转、`Ctrl+N` 不生效、`⌘` 通道在非 Mac 不响应、`Ctrl+Alt+B` 不劫持、设置页作用域两键不响应、快捷键 Tab 3 组 12 行 + 徽标/占位行计数为 0 + 逐行 computed 边框宽度核对外框不重画 + 中英各一遍逐行量 rect（标题右沿与键帽区左沿 ≥12px、键帽不溢出卡片）+ thumb 落位贴齐当前 Tab。邻域 `settings`/`tooltip`/`terminalTopEdge`/`updater` 21 例全绿。
- **实测到的一处滑动块事实（用例写法）**：Tab 选中块走的是「水滴」时序（左右两条边错峰启停，途中宽度会**过 0**），点完立刻 `boundingBox()` 量到 0 不是缺陷。`SC-E2E-007` 因此改成轮询等落定后比对 thumb 与 `.settings-tab.active` 的 `left`/`width` 差 ≤1px——五个 Tab 全部逐位贴合（含新插的快捷键位）。
- **顺手修掉的存量红**：`e2e/updater.spec.ts:88` 点的 `.settings-close` 在 HEAD 上就已不存在（关闭控件实为 `.settings-back`，同仓 `codeExplorer.spec.ts` 用的是并集选择器），E-IN-001 长期挂在超时上；换成真实选择器后 updater 6 例全绿。与本模块无关，属用例侧失配。
- **顺手修掉的侧栏回归**（用户追问「之前左侧任务树是好的，什么改动造成变形」查出来的）：`ProjectTree.vue` 任务视角行尾的项目药丸在 bce8c2a（2026-10-04「添加 Git 单文件 diff 能力及变更视图功能」，提交主题与侧栏无关）里从 `flex: 0 0 auto; max-width: 88px` 被改成 `flex: 0 1 88px` —— **`flex-basis` 是"宽度"不是"上限"**，于是 4 个字符的项目名也把药丸边框画满 88px（用户看到的「空一段」就是药丸内部右侧那 48px），而标题是 `flex: 1 1 0%`（basis 0 → 不参与收缩分配），被预留的宽度全从标题身上扣。同一提交还在行尾加了永不收缩的相对时间槽（`.tree-session-meta`，26px）。实测默认 292px 侧栏：标题 110px 且被截断 → 恢复内容宽后 158~167px，药丸 88px → 31~40px；最窄 220px：标题 56px（约 4 个字）→ 86~95px。修法就是把契约改回内容宽并保留封顶与收缩口：`flex: 0 1 auto; max-width: 88px; min-width: 0`（长项目名仍在 88px 处省略号，窄栏仍可继续缩）。
- **排查该回归时撞到的存量红（未动）**：`e2e/session.spec.ts:37` SESSION-E2E-001 期望新建会话排在树尾，实际排在「已有会话」之后 —— 把上面这条 CSS 逐字节还原到 HEAD 后**同样失败**，与本改动无关（两条会话的 `lastActiveAt` 同为"刚刚"，排序疑似平手时不稳定），本次没碰。
- **文档**：新增 `docs/prd/13_keyboard_shortcuts.md`（范围与不做清单 / 四个键位表 / 清单口径 / 9 文件改动清单 / 验收），`docs/prd/index.md` 与 `docs/overview.md` 登记模块 13；原型 `prototypes/settings-shortcuts-demo.html`（布局 A/B × 中英 × Win/mac 记法 × Tab 位置 × 明暗可切）。
- **待真机验收**：Mac 上 ``⌘` `` 开合终端是本期修复的既有缺陷，本机 Windows 只能证伪 `Ctrl` 通道，需要真机点一次。

## v6.16 (增强：选区复制浮窗补右键触发，落在光标处)

> 来源：2026-10-08 用户在代码纸里 `Ctrl+A` 全选后反馈「希望能增加一个右键，也是弹出复制」。浮窗形态（变体 B tooltip 反色）早已定稿，本次只加一个触发入口，用户拍板落点=**跟随光标**、直接落代码不出 demo。

- **原行为**：`selectionPopover.ts` 只挂 `document.mouseup`，而 `Ctrl+A` 全选不产生 mouseup，所以全选后什么都不弹；右键在应用里也是空动作（主进程没接 `context-menu`，Electron 不弹原生菜单）。触发区域清单此前已是 `.msg` + `.cv-pre`，代码纸本身在范围内，缺的只是入口。
- **新增右键这一路**：`document` 上补 `contextmenu` 监听——选区非空、**锚点在登记区域内**、且**右键点本身也在登记区域内**才弹（选区留在代码纸上、鼠标点到签条/面包屑时不弹：这些外壳元素 `@contextmenu.prevent` 之后事件仍会冒泡到全局，只判锚点会漏）。三条都不满足就原样放行，终端（xterm 自己管右键复制）与画布口径不受影响，无选区时右键依旧什么都不发生。
- **两条触发各用各的锚点（关键取舍）**：拖选保持「选区上方 8px 居中」不动；右键走新的 `placeAtPoint()`——pill 左上角贴光标、贴边钳进视口，与共享 `ContextMenu` 同一套落位口径。**不能给右键复用选区锚点**：`Ctrl+A` 的选区矩形有整份文件那么高（用户截图那份 310 行 ≈ 7000px，上下都溢出视口），「选区上方」算出来落在屏幕外，表现为「右键弹了但看不见」。
- **配套修掉一处时序**：`mouseup` 改为**只认主键**。右键的事件序是 `mousedown → contextmenu → mouseup`，那次 `mouseup` 选区没变、锚点判定照样通过，会把刚落在光标处的浮窗搬回「选区上方」——也就是刚弹出来就搬出视口。
- **顺手收口**：选区文本与锚点判定抽成 `readSelection()`，`elementOf()` 统一「文本节点取父元素」，两条触发路径共用；`show()` 收拢 is-visible + aria-hidden + 文案复位。
- **测试**：新增 `E-CE-29`（代码纸：`Ctrl+A` 全选 → 右键 → 浮窗落在光标处且完整在视口内、复制的仍是整段选区；复制完选区清空后再右键必须不弹）与 `E-SC-004`（对话区：拖选后在选区内右键，浮窗从选区上方搬到光标处）。两条都做过 RED 探针——把右键落点换回 `place(选区矩形)`、或把 `mouseup` 的主键判断去掉，用例即红。e2e codeExplorer.spec.ts + selectionCopy.spec.ts 53 例全绿（2 跳过为存量）、forge-ui typecheck 0 错。
- **写用例时量到的一处存量事实（未改）**：面包屑条 `.cv-crumbs` 会盖住代码纸最上面几行的 hit-test——按 `getBoundingClientRect` 挑「视口内第一条代码」再点，命中的其实是面包屑。E-CE-29 的取点因此改用 `document.elementFromPoint` 复核落点真的落在 `.cv-pre` 上。这层遮挡本身是独立问题，本次没动。
- **不做的**：① 不做「`Ctrl+A` 之后自动弹浮窗」（只在用户主动右键时才出现，避免每次全选都被一个按钮挡字）；② 不加「复制为 Markdown / 全选」等菜单项（右键只承载已经定稿的那一个动作，不铺成真菜单）；③ 不给终端、画布、应用外壳开这个口（触发区域仍是清单，不是页面里任何文本）。

## v6.15 (修复：代码纸盖住对话时，「回到底部」提示条浮在代码正文上)

> 来源：2026-10 用户实测截图——在对话里上滚进回看态，再切到内置代码浏览器读文件，纸正中间浮着对话的「回到底部」提示条。

- **根因（层叠上下文缺失，不是 z 值写小了）**：回看提示条 `.review-backdown` 是 `position:absolute; z-index:30`，定位上下文是 `.conv-main-row`；后者只有 `position:relative`，而 **z-index:auto 的定位元素不构成层叠上下文**，于是提示条的 z-30 与代码纸 `.cex-cover`（cover 布局 `absolute inset:0; z-20` 整张盖住对话区）在同一祖先上下文里直接比大小 → 30 > 20 → 提示条压在文件正文中间。cover 布局的立身之本就是「对话纸保持挂载、宽度零变化、流式不丢」（PRD 12 §3.3），所以纸一直在，只是对话区的浮层能「越狱」出去。
- **修法**：`packages/forge-ui/src/components/ConversationView.vue` 的 `.conv-main-row` 加 `isolation: isolate`，把行内一切悬浮物关进本行自己的层叠上下文（提示条在行内相对次序不变）。**收敛点刻意选在行、不是 `.cex-conv`**：代码态终端抽屉（`.content.code-mode .term`，z-30）是该行的**兄弟**、必须继续浮在纸面上，上提到列会把终端一起关进去、纸又盖回终端（v6.13「点了按钮看不见终端」刚修过的那条）；既有 `E-CE-26` 的 hit-test 断言（终端中心点必须命中终端自身）在本改动后仍绿，等于反向钉住了这个取舍。
- **测试（TDD，RED→GREEN）**：`packages/forge-ui/e2e/codeExplorer.spec.ts` 新增 `E-CE-28`——种 8 轮长会话 → 鼠标上滚进回看态（提示条出现；先做「对话态下中心点 hit-test 命中提示条本体」的对照组）→ 打开 README.md 进 cover 布局 → 断言提示条仍在 DOM 且**中心点 hit-test 落在 `.cex-cover` 内**（遮挡只能这样证伪，Playwright 的 `toBeVisible` 不看遮盖）→ 关掉最后一个签后提示条回到对话上、可点、点了滚到底并消失。修复前红（`inPill:true / inCover:false`），修复后绿。
- **验证**：forge-ui typecheck 0 错、单测 438/438；e2e `codeExplorer`+`terminalTopEdge`+`changedFiles` 58 过 2 跳过；`conversationHistoryLocate`/`selectionCopy`/`codeCopy`/`todoPanel`/`contentWidth`/`subagent`/`askUserQuestion` 32 过 6 红——6 红与改动前**基线逐条一致**（`git stash` 只回退本文件复跑同一批，失败集完全相同：`contentWidth` 1 + `subagent` 4 + `todoPanel TSC-E2E-009b` 1，均为存量失败）。另 `E-CV-009` 单独跑时偶发一次「mock delta 未渲染」的时序 flake，连跑 2 次均过；断言对象是事件文本渲染，与层叠无关。
- **文档**：PRD 12 §3.3 布局 A 补「盖住的是纸、不是纸上的洞」不变量（含为何不能上提到 `.cex-conv`）、§6 验收补覆盖完整性一条；`docs/test/03_conversation/{e2e.md,coverage-matrix.md}` 的 E-CV-009 / AC-CV-016 挂 E-CE-28 回归引用。
- **不做的**：① 不下调提示条 z 值（改小只是把「压在纸上」换成「被别的浮层压住」，同层里下一个 z 高的照样越狱）；② 不在 cover 态把提示条 `display:none`（回看态是真实状态、关掉纸还要用，藏掉等于让状态无出口）；③ 不给 `.cex-conv` 加 `isolation`（会连带压掉终端抽屉）；④ 不动 split 布局（那里纸是流内兄弟元素，无覆盖关系）。

## v6.14 (功能：无项目「自由对话」会话——不选项目直接开聊)

> 来源：2026-10-06 需求讨论 + 交互原型定稿（prototypes/no-project-session-demo.html）。用户裁定：启动时不绑定项目即为自由对话，**不做会话内绑定入口**，归属变更只走侧栏；多窗口场景零特判。

- **数据模型**：`SessionRecord.projectPath: string | null`（forge-store，null = 自由会话；不 bump schemaVersion，旧数据全 string 天然兼容）。`sessionService.createSession` 放宽：null/undefined/空白路径跳过项目校验直接建自由会话；新增 `updateSessionProject`（归属双向移动，只改元数据 + `session.updated` 事件），RPC 层 `session/createSession` 同步接受 null/空白，注册 `session/updateSessionProject`。ipc-contract 补齐缺失的 `session/markSessionRead` 声明。
- **引擎 cwd 语义（关键裁决）**：自由会话没有项目 cwd，pi 不接受空 cwd（会落到 process.cwd() = Electron 主进程目录，转录散落不可恢复）。统一映射到 `<userData>/free-workspace` 专用目录（`piSessionPaths.resolveSessionCwd/ensureFreeWorkspaceDir` 单点映射），转录目录名因此恒定——历史恢复、磁盘删除、子 agent 输出全部有解。`resolveSessionFile` 改**多候选解析**（当前归属 → 自由目录回落），覆盖「自由会话移入项目后继续对话」：转录留在创建时目录，归属变更不迁移文件。
- **UI 入口三处**：① 顶栏「新会话」去掉零项目 disabled（零项目时默认归属即自由对话，有项目仍默认第一项——v3.38 裁定不变）；② 输入框归属选择器菜单置顶「自由对话（不选项目）」选项（draft 态 `freeOption`）；③ 自由分组头的「+」（分组可见时，hover 显形）。零项目落地 hero：发送即创建自由会话（`start-free-chat` + `autoSendText` 直发一次，「发送即创建」无两段确认），「打开项目…」入口保留在菜单底部。侧栏 footer 不设自由对话入口（用户裁定，保持 footer 只有设置）。
- **侧栏「自由对话」虚拟分组**（ProjectTree）：项目视角置顶、点划分隔线、折叠、VISIBLE_LIMIT+「更多」；**仅在确有自由会话时渲染**（空分组不占位，保持界面干净），标题与项目行同色阶、无图标无计数。**不是真项目**：无 path、不可删除、不参与 MRU/重排，自由分组头刻意不复用 `.tree-project` class（树语义与 E2E 选择器都不污染）。任务视角自由会话带「自由」徽章。
- **管理（只走侧栏）**：会话行新增右键菜单（重命名 / 自由会话「移入项目…」列全部项目 / 项目会话「移出到自由对话」/ 删除两阶段确认）；跨分组拖拽——会话拖到项目行 = 移入、拖到自由分组头 = 解绑（与项目重排拖拽共用行节点、dragstart 来源区分互不干扰）。移动成功 toast 反馈，当前会话被移动时 currentProjectPath 跟手（终端/代码树随归属启用或降级）。
- **自由会话内降级**（按用户裁定「安静的边界」，无任何绑定入口）：无分支徽标、无 @ 补全、无 git 提交入口、代码树收起（ConversationView `project` prop 放宽可空）、终端新建 tab 禁用（现有 null 降级）；归属选择器为只读「自由对话」标签。
- **多窗口零特判**：拖自由会话进画布走同一 `text/forge-session` 通道；窗口标题归属 tag——项目会话显示项目名，自由会话显示青瓷绿「自由对话」（`mw-proj-free`）；`MultiWindowConversation` 假 ProjectItem 合成改为可空直传。
- **测试**：core `test/session/sessionService.test.ts`（自由会话创建/列表过滤/updateSessionProject 双向+幂等+1002）、`test/rpc/sessionHandler.test.ts`（createSession null 语义矩阵 + updateSessionProject 事件发射）；ui typecheck 0 错、单测 438/438；e2e 新增 `freeSession.spec.ts` 5 例（hero 直发落分组 / 右键移入 / 任务视角徽章 / 画布拖入带 tag / **FREE-05 回归：项目视图草稿切自由归属发送不得落回原项目**）；landingHero.spec 3 例按新语义重写；session-007 选择器更新、tooltip/codeExplorer/projectMenu 的宽泛选择器补过滤（自由对话元素入树后 `.tree-project`/`.sidebar-link`/`.tree-node-title` 计数口径收紧）。
- **实测 bug 修复（归属泄漏）**：草稿态切「自由对话」后 ConversationView 仍拿到 `currentProject`（侧栏选中态），发送时把项目路径带进 `session/createSession`，会话落错分组。修法：新增 `convProject` computed，对话视图归属一律按**当前会话/草稿的实际归属**解析（自由草稿/自由会话 → null；项目会话按会话自身 projectPath，多窗口聚焦层同样按聚焦会话取值）；自由草稿期间 `currentProjectPath` 同步置空（终端/底部 git 状态条跟随，不再显示原项目分支）；多窗口聚焦会话时归属对齐（与 onSelectSession 同口径）。
- **实测 bug 修复（自由会话丢用户气泡）**：草稿发送后 `onSessionCreated` 先置 currentSessionId，而会话入列表要等事件驱动的 loadSessions——这个窗口期里 `activeIsFree` 的草稿分支（要求 currentSessionId===null）失效、会话又尚未入列表，`showConversation` 翻 false 把对话视图**整体卸载重挂**：乐观 user 气泡随组件实例丢弃，重挂后 loadHistory 与用户消息落盘存在竞态（读早了拿到空转录），表现为「自由会话没有用户气泡、只剩工具行/回复」。修法：`activeIsFree` 在「会话已创建但未入列表」的窗口期沿用草稿归属（freeDraft 回落），视图全程连续不重挂；FREE-005 补用户气泡上屏断言。
- **验证**：e2e 受影响 spec 全绿；全量 e2e 失败集与改动前基线逐条一致（branchBadge/mw-restore/subagent/todoPanel/contentWidth/updater/session-001/repro 共 15 条均为存量失败，与本次无关）。
- **不做的**：① 会话内不做「绑定项目」按钮（用户裁定，归属变更只走侧栏右键/拖拽）；② 不迁移转录文件（移入项目后历史经多候选解析尽力续接，续不上降级为历史不可见、不报错）；③ 不放宽 pty/fileService 的项目 containment（自由会话开终端仍 1002，cwd 无来源是硬约束）；④ 转录目录名沿用 encodeURIComponent(cwd) 约定不改（与 pi 逐字节一致是删除正确性的前提）。

## v6.13 (增强：代码树右键「复制路径」+ 代码区右上角改终端开关)

> 来源：2026-10-02 用户反馈（截图）——①右键菜单加一个复制路径；②代码区右上角的「关闭当前文件」与签条 × 功能重复，换成终端图标，随手唤醒终端。

- **复制路径（代码树行右键菜单）**：文件行与目录行通用项（文件=文件本体、目录=目录本体，都是绝对路径），置于「打开所在目录」之前；走 `navigator.clipboard`（与选区复制浮窗同通道），写失败静默。i18n `tool.copyPath`（复制路径 / Copy path）。
- **代码区右上角 `cv-close` → `cv-term`**：原按钮「关闭当前文件」与签条 × 完全重复（Esc 也能关），改为与顶栏同款 `>_` 终端图标——`setTerminalOpen(!terminalOpen)` toggle，代码态不必回对话区就能拉起终端（Ctrl+` 的鼠标入口）。按钮从 `v-if="activeFile"` 改为常驻（终端开关不依赖打开文件）。i18n 复用既有 `terminal.toggle`，删除不再被引用的 `code.close`。
- **代码态终端落位 = 全宽底部抽屉**（用户实测「点了按钮看不到终端」的修复）：cover 布局的代码纸是 `absolute inset:0; z-20` 整张盖上去的，流内终端被压在纸**下面**；split 下终端又只缩在左列底部，两种布局落点不一致。修法：`.content` 代码态挂 `code-mode` 类（`codeOpenPath !== null`），`.content.code-mode .term` 提为 `absolute bottom:0; z-30` 的**全宽抽屉**（z 高于纸的 20），宽度横贯 .content、grip 拖拽调高照旧；对话态（无 code-mode）保持原流内行为不动。
- **测试**：E-CE-20 扩为断言「复制路径」（目录行/文件行菜单元素 + 剪贴板内容，`grantPermissions` 与 E-CE-24 同款）；新增 E-CE-26（点 `.cv-term` → `.term.open` 出现、再点收起）。
- **验证**：e2e codeExplorer + changedFiles 32 过 2 跳过（存量）；forge-ui 单测 385/385、typecheck 0 错。渲染层纯改动，vite 热更新直达运行中的应用。
- **不做的**：① 不复制相对路径/双反斜杠变体（Windows 资源管理器与终端都吃正斜杠绝对路径，需要再说）；② 不动顶栏终端开关与 Ctrl+`（三者共用同一 `terminalOpen` 偏好，状态互通）。

## v6.12 (增强：代码浏览器签条跟随磁盘变化自动刷新)

> 来源：2026-10-02 用户追问「现在编辑器的内容会不会更新？」——内置代码浏览器此前是「打开那一刻的快照」，agent 在会话里改文件、用户开着签条看，内容永远停在打开时的版本。

- **原行为**：`useCodeExplorer.openFile` 打开时经 `file/readFile` 读一次存入状态，再点同签只切激活态不重读（注释明示是刻意取舍）；无 fs.watch、无轮询、无失焦重读。只有关签重开才能看到新内容。
- **修法（core + ui 两端）**：
  - `forge-core/src/file/watcher.ts`（新增）：`OpenFileWatcher` 纯管理逻辑——监听**父目录**而非文件本身（编辑器保存常用「临时文件 + 原子替换」，文件级 watch 会在替换瞬间失效，真机实测目录级能扛住）；同目录多文件共享一个 watcher；事件按「当前打开集合」过滤；按 relPath 防抖 300ms（编辑器一次保存常触发多轮 fs 事件）；`watchDir` 注入（真实实现 `fsDirWatcher` = fs.watch 薄包装，`persistent:false` + error 静默）。
  - `fileMethods.ts`：新增 `file/watchSync`（渲染层在打开/关闭文件后发**该项目**的全量 relPaths，主进程做目录级 diff），逐条过 `resolveInside` 与 readFile 同一道越界校验（6103/6104 条目静默剔除）；变化经共享 eventBus 发 `code.fileChanged` {projectPath, relPath}，主进程按 FORGE_EVENTS 登记转发渲染层。
  - `useCodeExplorer.ts`：模块内订阅 `code.fileChanged` → `refreshOpenFile` 静默重读（只读查看器无 dirty 态，直接覆盖 data，无需确认弹窗；失败不清空已载入 data，6104 打「已删除」标）；`loading` 中的签跳过避免竞态；打开/关闭文件后 `syncWatchers` 对齐监听集合；项目缓存失效时顺带撤监听。旧 preload / 浏览器 mock 无此通道时全部静默降级。
- **测试**：`test/file/watcher.test.ts`（7 例，RED→GREEN：目录去重、relPath 分发、未打开过滤、防抖、移除停回调并关 watcher、目录不存在容错、dispose）；`test/file/watchApi.test.ts`（4 例：事件发射、越界/失效剔除、参数校验 6101、默认防抖 300ms）。真机 fs.watch 端到端：覆写 / 原子替换 / 关闭后静默三场景全过。
- **验证**：core 526/526、ui 385/385、desktop 382 过（7 失败为 v6.7/v6.8 已记账存量）；双包 typecheck 0 错。
- **不做的**：① 不做目录树/搜索结果的自动刷新（树是懒加载缓存，下次展开自然新数据；要做须另评估扫盘开销）；② 不弹「文件已更改」确认框（只读无 dirty，静默覆盖 + 保持滚动位置即可；将来做内置编辑才需要冲突检测）；③ 不做全仓库递归 watch（只监听打开文件的父目录，句柄数与打开数解耦）。

## v6.11 (调整：隐藏代码树「最近打开」分组)

> 来源：2026-10-02 用户反馈（截图：代码浏览器左栏）——「最近打开这个功能先隐藏，我感觉用处不是很大」。

- **做法（隐藏而非删除）**：`CodeTreePanel.vue` 新增 `SHOW_RECENT_GROUP = false` 开关，分组模板挂在该开关后面；`recentFiles` 计算属性、`onPickRecent`、样式与 i18n 文案全部保留，恢复时把开关翻回 `true` 即可。打开历史（`history`）数据层照常记录，不受隐藏影响。
- **e2e 同步**：`codeExplorer.spec.ts` 中依赖该分组 DOM 的用例同步调整——E-CE-13 去掉「上限 5 个」分组断言（tab 中键关闭/横滚/滚进视野部分保留）；E-CE-15 选中行底色断言改用树内激活文件行（同一套 `.ctp-row.is-active` 样式）；E-CE-18/19（历史与标签页解耦、历史顺序语义）整体标 `test.fixme` 并注明恢复条件。

## v6.10 (修复+增强：编辑器目录三层扫描——右键按已装编辑器分项打开，修掉 Windows 上点了没反应)

> 来源：2026-10-02 用户反馈两轮（截图：代码树右键菜单「用外部编辑器打开」）——①「好像没有用」；②「不仅仅扫描这三种，能不能扫描出来是编辑器」。

- **根因（两个叠加，缺一不会复现全部症状）**：
  1. **「点了没反应」**：旧实现在 PATH 上 `where code` 只取**首行**（Windows 上那是无扩展名的 sh 脚本，`code.cmd` 在第二行），把 spawn 不了的东西交出去；且 Node ≥18.20 的 spawn **禁止直接启动 .cmd/.bat**（CVE-2024-27980，同步抛 EINVAL），异常被 `try/catch` 吞掉后返回 false——菜单在、文案对、点了静默失败。
  2. **「进程起来了但窗口永远不出现」**（首轮修复后用户实测：有时能打开、多数不行、但有东西在启动）：spawn 选项里的 **`windowsHide: true`** 会让 Windows 在 STARTUPINFO 写入 `SW_HIDE`，Electron 系编辑器（Code.exe / Cursor / Trae）的首窗口用 `SW_SHOWDEFAULT` 启动时**继承它**——进程活着、窗口永不出现，还会留下无窗口的僵尸实例持续占用单实例管道，让后续 spawn 全部转发进黑洞。偶尔能打开 = 恰好有一个健康实例在跑，新进程把文件转交后退出。真机 A/B 矩阵：`{detached,ignore,hide}` → 0 窗口；`{detached,ignore}` / `{detached}` / `{ignore}` / `{}` → 全部出窗。**修法：编辑器 spawn 只用 `detached + stdio:'ignore'`，绝不加 `windowsHide`**（该参数只对 where/which/reg 这类控制台工具使用）。候选还写死只有 code/cursor 两家。
- **修法（主进程，不写死厂商）**：
  - 新增 `shell/editorScan.ts`：内置 **20+ 款编辑器目录**（VS Code / Insiders / VSCodium / Cursor / Windsurf / Trae / Zed / Sublime / Notepad++ / EditPlus / Emacs / Visual Studio / JetBrains 全家 / Android Studio），逐款三层解析，装了什么菜单出什么：
    1. **PATH**：`where`/`which` 的**全部**命中行（`whichCommand.ts` 改回数组）；`.exe` 直接用、`.cmd` 垫片沿目录**向上最多 3 层**找 GUI 主程序（VSCode：`<root>\bin\code.cmd` → `<root>\Code.exe`；Cursor 垫片嵌在 `resources\app\bin` 要爬 3 层）——覆盖装在 `D:\tools\...` 这类自定义目录的情况；
    2. **注册表 App Paths**（HKLM+HKCU，`shell/editorProbe.ts`）：先枚举子键，**只对基名命中目录白名单的**再查默认值（不能每个子键都发一次 reg query）；路径必须真实存在——真机验证时 VS 卸载残留的 `devenv.exe` 注册条目正是被这道 lstat 拦掉的；
    3. **安装根目录扫描**：`%LOCALAPPDATA%\Programs` / `%ProgramFiles%` 向下两层 readdir，按目录名前缀匹配（EditPlus、JetBrains 独立安装这类没进 PATH 也没进注册表的靠这层）。
  - Windows 上放行条件是**解析出真实存在的 .exe**，绝不 spawn .cmd/脚本；三层并行采集（`editorProbe.gatherScanData`，Promise.all），真机实测 345ms；每次右键现扫，装了/卸了不用重启。reg 输出按控制台代码页（GBK）解码，兼容中文安装路径。
- **修法（渲染层）**：`CodeTreePanel.vue` 右键菜单按扫描结果分项——「用 VS Code 打开 / 用 Trae 打开 / …」（`tool.openInEditorWith`），一个都没装时保留一条**置灰提示**「未检测到已安装的编辑器」（不再是无声失败）；挂载时扫一次 + 每次右键后台刷新。mock-bridge 回 VS Code + Cursor 供浏览器 dev/e2e 演示。
- **测试**：新增 `test/shell/editorScan.test.ts`（12 例：目录契约、PATH 全行遍历、垫片解析/拒绝、App Paths 命中/残留拒收、安装目录匹配/防御、层优先级、目录序稳定、全空→空数组，依赖全注入不碰真机）；E-CE-20 断言更新为分项文案 + 校验 `editorId` 通道。
- **真机验证**：本机 `D:\work\tools` 自定义目录下的 VS Code / Cursor / Trae / Zed 全部扫出并解析到真实 .exe（PATH 层），卸载残留的 Visual Studio 注册条目被正确拒收；`npm run typecheck` 双包 0 错；e2e codeExplorer 25/25。
- **不做的**：① 不做「选择编辑器」系统对话框（宁可置灰提示也不猜）；② 不做任意 exe 的「启发式识别」（exe 上没有「我是编辑器」的标记，按文件描述猜会误报，目录白名单 + 三层扫描已覆盖主流）；③ 不给自定义命令留后门（渲染层传命令 = 把 spawn 的钥匙交出去，与 CV-TRUST-02 冲突，真有需要再加主进程侧的显式设置项）；④ Trae 与 Trae CN 共用 `trae` 命令名，只出先命中的那个菜单项。

## v6.9 (修复：待办面板不再跨轮次累积旧已完成任务——新轮次起点隐藏上一轮 completed)

> 来源：2026-10-02 用户反馈（截图：任务清单标题「已完成 15 / 共 20 个」，#16~#20 是新批次，#1~#15 是上一轮做完的旧任务）——「任务列表老的结束了，但是新任务加进去了，为什么没有把老的那批任务删掉」。

- **根因（不是模型没删，也不是插件 bug，是 forge 缺了 pi TUI 的一条显示层规则）**：todo 工具来自 rpiv-todo 插件，其状态设计为「只增不自动删」（数据层保留全量是它能扛住 /reload 与 compaction 的基础），每次调用都返回包含所有已完成任务的全量快照。pi 终端不堆积，是因为它的 overlay 在**渲染层**做了收口：`agent_start` 时调 `hideCompletedTasksFromPreviousTurn()`，把上一轮完成的行从面板中过滤掉（数据还在，只是不显示；README："Completed rows stay visible for the rest of the turn, then drop at the start of the next one"）。forge TodoPanel 只做了「工具完成 → `applyTodoCompletion` 全量替换快照」，没有这条规则，插件数据层的只增不删被原样暴露给用户。面板的自动隐藏条件又是「全部 completed」，新任务一到，旧 completed 就被顶得长期可见。
- **修法（仅 forge-ui 三个文件，纯显示层，不碰插件与主进程）**：
  - `src/utils/todoPanel.ts`：`TodoSnapshot` 新增两个可选集合——`hiddenCompletedIds`（上一轮及更早完成，不再显示）与 `pendingHideCompletedIds`（本轮新完成、本轮内保持可见、下轮起点转入隐藏集），空则缺省省略（旧形状快照不受影响）。`applyTodoCompletion` 透传并修剪两个集合（任务复活 completed→pending 移出隐藏集重新显示）、把新出现的 completed 记入待隐藏集、`nextId` 回退（clear 动作）时重置（对应 overlay 的 `resetCompletedDisplayState`）；新增纯函数 `applyTodoTurnStart`（对应 `hideCompletedTasksFromPreviousTurn`）：把快照中全部 completed 并入隐藏集；`selectVisibleTasks` 在墓碑之外再过滤隐藏集中的 completed。
  - `src/composables/useSessionConversation.ts`：`onStatus` 收到 `streaming`（新轮次起点）时对当前会话快照调用 `applyTodoTurnStart`。
  - **关键细节：不能只在轮次起点滤一次**——工具每次返回的全量快照会把旧 completed 反复带回快照，隐藏集必须随快照持久并在每次 `applyTodoCompletion` 后重新生效，这也是终态兜底 `applyTerminalCleanup` 补成的 completed 能在下一轮被正确隐藏的原因（轮次起点并入的是「全部 completed」，不依赖集合成员资格）。
  - `TodoPanel.vue` 零改动：`selectVisibleTasks(snapshot)` 签名不变，标题计数与「全部完成自动收起」自动只统计可见任务。
- **新增回归用例** `packages/forge-ui/test/todoHideCompleted.test.ts`（9 例，node:test 纯函数）：用户报告场景（15 条旧 completed + 新批次 → 面板只显示新 5 条）、核心缺陷回归（同轮后续全量快照带回旧 completed 不得再显示）、本轮新完成停留到本轮结束的时序、复活重新显示、clear 重置、引用稳定性、畸形任务项防御。基线 `todoPanel.test.ts` 的 initial-replace 用例显式更新（事件中的 completed 现在记入待隐藏集，属本次行为扩展，非弱化）。
- **验证**：RED 先行（`applyTodoTurnStart` 不存在时新用例按预期失败）；GREEN 后 forge-ui 全量单测 **385/385** 通过，`vue-tsc --noEmit` 0 错。
- **不做的**：① 不真删数据——快照本就随进程消失，隐藏是纯显示层语义，与 pi TUI 一致；② 不依赖模型自觉调 `delete`/`clear` 清旧任务（工具虽有该动作，TUI 端也没赌这个）；③ 不改自动收起/折叠的交互与时长。

## v6.8 (修复：选区复制浮窗的「已复制」在鼠标停留时变成隐形的灰药丸)

> 来源：2026-09-30 用户反馈（截图：深色主题、对话区拖选后点复制）「复制点了之后看不清」。截图像素实测：药丸底 `rgb(180,181,183)`，字与勾 `rgb(198,198,203)`——两者亮度差 18/255，肉眼就是“一片灰”。

- **先量后判，根因不在配色而在 CSS 特异性**：把截图里的药丸色/字色反查回令牌，两个值都精确命中「`--foreground` @ 0.9 opacity」与「`--brand` @ 0.9 opacity」。全局 `button:hover { border-color/color: var(--brand) }` 的特异性是 **(0,1,1)**，压过 `.selection-pop-btn` 自己那条 (0,1,0)——鼠标一停在按钮上（点完复制手还搁在那儿），字色就被改写成 `--brand`。深色主题下 `--brand`≈近白、`--foreground`≈浅灰，**对比度 1.22:1**（本该 8.32:1）；浅色主题是另一种倒挂（`--brand` 压 `--foreground` 底）**1.11:1**。反馈态本身没问题，是被 hover 规则吃掉了。
- **为什么此前没被发现**：`.md-code-copy`（代码块复制）已经踩过同一个坑并修好了——它把 `color: var(--success)` 写在 `.md-code-copy.is-copied` (0,2,0) 上，刚好压过 `button:hover`；选区浮窗没写 `:hover` 字色，就没人挡。同一个全局规则，两处结局不同。
- **修法**（`packages/forge-ui/src/global.css`）：`.selection-pop-btn:hover` 里显式重申 `color: var(--background)`，让反色配对在 hover 态也成立；hover 反馈同时从 `opacity: 0.9` 换成 `background: color-mix(in oklab, var(--foreground) 90%, black)`（opacity 会连字一起压暗，且不像“可点”）。深浅两主题 hover 对比度分别回到 ~8.1:1 / ~13.6:1。
- **新增回归用例** `packages/forge-ui/e2e/selectionCopy.spec.ts`（3 例，mock-backend）：`E-SC-001` 深色 / `E-SC-002` 浅色，均拖选正文→浮窗在**常态 / hover / 「已复制」三态**断言字底对比度 ≥ 4.5:1（WCAG AA 正文），并校验剪贴板内容 = 选区原文、1.4s 后自动收起且清空选区；`E-SC-003` 非消息区（会话树）选字不弹窗。
  - **对比度不靠正则解析颜色字符串**：在页面里用 1×1 canvas 把 `getComputedStyle` 的 `color`/`background-color` 画出来读像素（canvas 的颜色解析覆盖 `oklch()` / `color-mix()`），半透明底合成到 `--background` 令牌上；解析失败（`fillStyle` 停在哨兵值）直接报错，而不是拿一个错的颜色算出一个漂亮的对比度。
  - **踩过的坑（已写进用例注释）**：首版断言“时绿时红”且回退改动后**仍然全绿**。原因是 `button` 有 `transition: color var(--transition-fast)`（120ms，且 color 在 oklab 里插值），刚 hover 完就去读 `getComputedStyle` 拿到的是**中间帧**——运气好读到过渡前的深色就过了。改成 `await pop.getAnimations({subtree:true}).map(a => a.finished)` 等过渡跑完再读，才得到稳定的真值。
  - **做过红色检查**：把 `.selection-pop-btn:hover` 改回 `opacity: 0.9` 复跑，深浅两条**均必红**（1.217 / 1.111，与截图实测 1.21 逐位一致）；改回修法后 `selectionCopy` + `codeCopy` 共 8 例（`--repeat-each=2`）全绿。
- **真机像素复核**：修法落地后在 mock 应用里按相位冻结截图（深/浅各一张），确认「已复制」为浅灰底深字 / 深底白字，勾与字都清楚。
- **契约同步**：`docs/prd/03_conversation.md` 的 CV-S13 交互与反馈新增一条——**反色配对必须在 hover 态也成立**，并写明 `(0,1,1) > (0,1,0)` 这个坑与凡是自带底色的按钮都要写 `.x, .x:hover { color }` 的口径。
- **验证**：`npm run typecheck` 四包 0 错；`npm run test`：core 473/473、ui 341/341、extensions 69/69，desktop 355/363（6 红即 v6.7 已记账的存量 `piConversationAdapter` 2 + `shellProbe` 4，与本次无关）。
- **不做的**：① 不改全局 `button:hover` 的 `--brand` 字色（它对绝大多数裸按钮正是想要的效果，改了会连带动整个应用）；② 不逐个审 30+ 个缺 `:hover` 字色的自定义按钮（`.send-btn` / `.ce-retry` / `.dlg-ai` …，多数本来就想要 brand 悬停色，真出事的只有“自带底色”那一类，浮窗是当前唯一一例）；③ 不改 CV-S13 的形态、时机与 1.4s 反馈时长。

## v6.7 (修复：自动重试期间不再弹「回复出错」系统通知——出错先挂起，宽限期后再判定)

> 来源：2026-09-30 用户反馈（附对话区截图：正文栏正显示「正在自动重试（第 1/3 次）…」）——「刚才应该是重试的时候，给我右下角弹出了一个窗口，说是 AI 回复失败的窗口，错误提示是对的，但是像这种情况，应该比如 3 次重试之后还不行再弹那个提示框，而不是第一次不行，自己还在重试的时候就弹出来」。

- **根因（不是文案问题，是事件顺序问题）**：pi 在 `message_end(stopReason=error)` 的瞬间就把轮次状态打成 `error`，**之后**才判断这个错误可不可重试——可重试就紧接着发 `auto_retry_start`（`createForgeCore` 的 `onAutoRetryStart` 随即 `setStatus('streaming')` 把状态改回进行中，对话区因此正确显示成「正在自动重试（第 1/3 次）」）。而右下角系统通知（`main.ts` 里 `conversation.statusChanged` 的监听）见到 `status==='error'` 就直接弹「回复出错」。也就是说**通知比「要不要重试」的判定更早到达**：重试中的中间失败，被当成了轮次终态。用户看到的正是「还在重试 + 先弹失败通知」的自相矛盾。
- **为什么不直接在 core 层把中间 error 压掉**：`error` 状态同时驱动会话树红点、错误横幅、`lastError` 持久化等多处语义，延迟整条链路会波及 CV-ERR-01 已定稿的错误分类/展示口径（也会拖慢真终态的反馈）。改在**通知这一层**：status 是否终态是 core 的事实，通知只需在「可能是终态」时多等一小会儿再确认。
- **修法（`packages/forge-desktop/src/notifyGate.ts`，新增）**：把原先埋在 `main.ts` 事件回调里的弹/不弹规则（前台聚焦、3s 冷却、done 紧随中断/出错、**出错宽限期**）抽成纯逻辑模块，输出决策 `notify | defer | skip(reason)`。`error` 到达时不再直接弹，而是 `defer`——挂起 1s，期间任何后续状态事件都会作废这次挂起（`auto_retry_start` 会把状态改回 `streaming`）；1s 后复问，**状态仍是 `error` 才弹**（重试耗尽 / 不可重试 = 真终态），已被 `streaming` 接管则静默跳过。窗口在这一秒里切到前台同样不弹（复问时重新判定）。
- **顺带修掉一个真 bug**：冷却/抑制判定原写作 `now - (lastToastedAt.get(id) ?? 0) < 3000`，把「从未弹过」当成时间戳 0，于是任何小于 3s 的时钟域下首个通知会被误判成「冷却内」而静默丢失。改为「以是否真的弹过为准」（`undefined` 判空），这也是把时间注入化之后单测立刻照出来的。
- **验证**：`tsc --noEmit` 0 错；新增 `test/notifyGate.test.ts` 11 例全绿（重试期间不弹 / 重试耗尽才弹 / 不可重试仍弹 / 宽限期内切前台不弹 / error 后到 done 作废挂起 / settle 幂等 / 前台不弹 / 3s 冷却 / done 紧随中断不覆盖 / 非终态不弹 / 多会话互不干扰）。`@forge/desktop` 全量 363 例 355 过 6 红，6 红逐个 stash 对拍确认**与本改动无关**（`piConversationAdapter` 2 例 + `shellProbe` 4 例，改动前后完全一致）。**未做实机验证**：需要一次真实的 provider 失败+自动重试才能看到通知时序，本次没有触发真实 5xx/429。
- **已知代价与边界**：① 真终态的失败通知晚 1s 出现（横幅早就在界面上了，不可感知）；② 宽限期是**时序兜底**而非精确信号——若 `auto_retry_start` 因极端卡顿晚于 1s 到达，仍会先弹一次；pi 侧这两个事件同属一次 agent run 的相邻事件（毫秒级），1s 余量足够。③ 不做「重试开始时也发一条右下角通知」——重试进度已经有对话区提示条 + 思考计时，再加一条只会更吵。
- **不做的**：① 不改 core 的 `error` 状态语义与 CV-ERR-01 错误分类；② 不改通知卡片的视觉/文案（`notifyToast.ts` 原样）；③ 不动对话区已有的「正在自动重试（第 N/M 次）」提示条（那条本来就对）。

## v6.6 (视觉：流式「进行中」从边框呼吸改投影呼吸——与抬升不再打架)

> 来源：2026-09-30 用户反馈（截图：深色主题、助手回复中、1m25s）「现在 AI 回复中的时候会有呼吸边框，我觉得和你现在的这个改动有点不匹配，而看不出你的悬浮效果」。先出 `prototypes/streaming-elevation-coexist-demo.html`（现状 + A 投影呼吸 / B 上缘流光 / C 收窄边框呼吸 / D 蚂蚁线 / E 琥珀呼吸 五档对比），用户选定 **A**。

- **诊断（先量再改，结论和直觉不同）**：实测流式期间**抬升并没有掉**——投影仍是完整 4 段 `--elev-2`，输入框也仍持焦点。问题出在**信号位冲突**：`.compose-box.streaming` 把 `border-color` 换成 `--foreground` 并按 35%↔85% 呼吸，深色主题下那条 1px 线实测在 `rgb(89,91,94)` ↔ `rgb(163,166,169)` 之间摆动（**亮度摆幅 1.9 倍**，盒内底色只有 `rgb(32,34,38)`），比盒内的柔和投影显眼得多——人眼先读到「一个忽明忽暗的亮框」，读不到「浮着的一层」。盒子的轮廓同时只能讲一件事：要么「受光的发丝边 + 柔和投影」（浮起来），要么「一条会呼吸的实线」（一个框）；旧实现让后者盖住了前者。
- **另一个事实：边框呼吸是冗余信号**。流式中框内有 `⠋` 转轮 + 「助手回复中，Enter 排队发送…」、框外有「助手正在思考 1m25s」计时、右下角有红色停止按钮——边框呼吸是第四个，却占用了最贵的那个位置（轮廓）。
- **令牌（`design-tokens.css`）**：新增 `--elev-2-active`（level 2 的呼吸峰值档，深浅各一套）。它与 `--elev-2` 的差别**只在环境阴影更远更深**（浅色 16px/34px → 22px/48px、α 6~7% → 10~11%；深色 16px/34px → 22px/46px、α 30/34% → 42/46%），**接触阴影保持不动**——读起来是「盒子被抬得更高」而不是「影子变黑了」，底面始终贴着页面。用令牌而不是把值写进 keyframes：以后调呼吸幅度只动一处，且深浅主题分开可调。
- **组件（`InstructionInput.vue`）**：`.compose-box.streaming` 不再碰 `border-color`（那行 `border-color: var(--foreground)` 删除，边框回到基础的发丝边），改为 `animation: stream-breathe 2.4s ease-in-out infinite`，`@keyframes stream-breathe` 改成在 `--elev-2` ↔ `--elev-2-active` 之间摆 `box-shadow`。
  - **关键细节：呼吸的起始档就是 `--elev-2`，不是从 `--elev-1` 起**。用户刚在聚焦态（`--elev-2`）按的 Enter，若动画从 `--elev-1` 起，盒子会先**塌下去再浮起来**；现在是在已抬起的档位上继续加深。靠 CSS 层叠顺序保证：`.compose-box.streaming` 与 `.compose-box:focus-within` 特异性相同（0,2,0）且排在后面，动画的 `box-shadow` 覆盖聚焦态那条。
  - 呼吸时长 2s → **2.4s** 并有意偏慢：这是「在工作」的氛围提示，不是加载进度，不该催人。
  - 删掉 `.compose-box.streaming:focus-within { animation: … }`（它存在的唯一理由是让聚焦时用另一套边框色呼吸，现在两个状态同一套动画，这条例外没有意义了）。
  - 新增 `.compose-box.streaming.dragover { animation: none; box-shadow: var(--elev-2); }`：转发中把文件拖进输入框时两个状态会同时命中，动画会持续覆盖拖拽态的 `box-shadow`，明确落回静态抬升档。
- **验证**：`vue-tsc` 0 错。真实应用（vite dev + mock 后端）按相位冻结实测：**边框在静息 / 聚焦 / 流式三态完全恒定**（浅色都是 `oklch(0.92 0.004 286.32)`、深色都是 `rgba(255,255,255,0.114)`）；流式 0% 相位阴影 = `--elev-2`（16px/34px），50% 相位 = 峰值（22px/48px）。
  - 新增 `e2e/composeElevation.spec.ts`（4 例，浅/深主题各 2 条）：`ELEV-E2E-001` 断言边框色三态恒定；`ELEV-E2E-002` 断言抬升档位（静息环境段 <14px、聚焦 ≥14px、流式挂着 `stream-breathe` 且环境段 ≥33px）。
  - **这两条用例做过红色检查**：按文件粒度 `git stash` 回退 `InstructionInput.vue` + `design-tokens.css` 后复跑 **4/4 全红**（`聚焦不应改边框色` 与 `静息态必须有抬升投影` 两条断言分别命中旧行为），确认它们真能拦住这次的回归。
  - **踩过的坑（已写进用例注释）**：首版断言对 `boxShadow` 字符串做子串匹配（`toContain('16px')`），流式期间 animation 正在跑、`getComputedStyle` 返回的是**插值中间帧**（实测读到 `0px 6.25903px 16.5181px`），必然随机失败。改成解析每层第三个长度值取最大模糊半径，再按档位区间判定——与动画相位无关。
- **文档/原型同步**：`prototypes/index.html`（令牌 + `.compose-box.streaming` 改投影呼吸）、新增 `prototypes/streaming-elevation-coexist-demo.html`（五档对比 + 已选定方案的三相位对照）。`prototypes/streaming-border-options.html`（更早那版边框方案对比）**保留原样不动**：它是历史决策记录，改它等于篡改当时的候选集。
- **不做的**：① 不改「进行中」的其它三个信号（框内转轮文案、框外思考计时、停止按钮）——它们各占各的位置，本次只回收被边框占掉的那个；② 不引入上缘流光 / 蚂蚁线 / 新色相（B/D/E 三档未采纳，见 demo）；③ 不给呼吸加峰值上限之外的额外动画（`prefers-reduced-motion` 下由既有全局口径关掉，与项目其它动效一致）。

## v6.5 (视觉：会话状态点家族——运行中盲文点阵扫过／已完成对勾／出错方块叹号 + 图标落进行内留白修文字跳动)

> 来源：2026-09-30 用户反馈——「换一下进行中的状态点的显示，很多是转圈，有的是截图右侧那种动画」，并附 VS Code 资源管理器加载指示器截图作参照；另一条独立诉求「现在有点的时候文字会被后移，字应该对齐，状态图标等在前面」；随后追加两条——「图标应该往左移动」（对齐对了但图标吃了标题宽度）、「浅色主题是不是该用黑光扫」。原型：`prototypes/session-status-spinner.html`（占位策略 + 五款动画）、`prototypes/status-sweep-theme.html`（扫过色的四款浅/深方案，**待用户确认后再落地**）。

- **跳动根因（不是「间距不对」）**：状态点用 `v-if="shouldShowDot(session)"` **条件挂载**。状态点一出现就把标题整体右推 14px（8px 圆点 + 6px gap），消失时又推回去；且状态流转（运行→完成→空闲）本身就会让行内内容横向抖一下，扫视一列时每行起点都不同。
- **对齐改法（两轮才对）**：① 先做「恒占位」——去掉 `v-if`，无状态时只加 `is-blank` 档做 `visibility: hidden`，`title` 改为 `shouldShowDot(session) ? statusTitle(session) : ''`（否则每行空闲会话都弹「空闲」tooltip）。标题左边界确实齐了，但**图标作为 inline 槽位把整列标题右推了 18px**，用户截图红框标的就是这条被占掉的留白。② 最终改为**图标彻底退出 flex 流**、绝对定位进行内 24px 留白：`.tree-session > .tree-session-status-dot { position: absolute; left: 8px; top: 50%; transform: translateY(-50%); }`（选择器带 `>` + 类是为了压过 `.tree-session > *` 那条 `position: relative; z-index: 1`）。标题回到**改动前的原始 24px 起始位置**，且因为不占任何宽度，对齐不再依赖「占位不塌陷」这个前提。
- **动画选型（`ProjectTree.vue`）**：`.tone-streaming` 由「8px 黄点 + 1.6s 光晕脉冲（`tree-status-pulse`）」换成 **2×4 盲文点阵斜向波**——即用户截图里 VS Code 资源管理器那种 8 个小点依次点亮。选中它的理由：光晕脉冲在 1.6s 周期里弱到**分不清是在动还是只是亮着**；点阵不依赖颜色就能读出「进行中」，密度上又比 SVG 圆弧安静，密集列表里远看只是一列小方块在闪。
- **节奏（首版被判太快后调）**：周期 **1.6s**、相邻点波峰步进 **0.15s**（右列再延后半拍 75ms → 波形自左上向右下扫过，全程 0.525s）。首版是 1.05s/0.09s，实测 8 个点的波峰糊成一片闪烁、看不出方向，只觉得「在跳」；放缓后能看清单个点走完对角线。关键帧同步放缓（18% 达峰、45% 回落到底亮度）。
- **槽位几何**：圆点 8px → **12×12 框**（`display: grid` + `place-content: center`），给点阵留余量。点阵尺寸 2.3px、间隙 0.85px——`4×2.3 + 3×0.85 = 11.75px`，**必须刚好收进 12px**，首版按 2.4/1.26px 排出来是 13.38px、溢出槽位 1.4px（6× 截图才看出来）。出错红点 / 完成绿点下沉为 `::after`（`grid-area: 1/1/span 4/span 2` 居中），tone 色不变、仍是静态常显。
- **两个顺手的收敛**：① 点阵 `<i>` 默认 `display: none`、只在 `.tone-streaming` 下显形，否则 error/done 行的 8 个黄点会从红色实心点后面透出来；② `is-blank i { display: none }`——空闲行连动画一起停，20 行 idle 不会白白跑 160 条 keyframes。③ `prefers-reduced-motion: reduce` 下退回静态黄点（`animation: none` + 显示 `::after`），语义不丢。
- **验证**：`vue-tsc` 0 错，单测全绿。Playwright 临时 spec 实测（同一屏 streaming/error/done/idle/已读 done 五种行）：标题 `left` <b>全部 = 36</b>（= 改动前的原始位置，图标不吃标题宽度），图标列固定 x=20；字形实测 `.dot-check` 12×12、<code>color: oklch(0.55 0.16 145)</code>（深色下自动切 <code>oklch(0.72 0.14 145)</code>）、<code>.dot-bang</code> 11×11 且 <code>ink #fff / bg oklch(0.577 0.245 27.325)</code>（深色下 bg 自动切 <code>oklch(0.7 0.18 27.325)</code>）；点阵 8 个 <code>&lt;i&gt;</code>、<code>animation: 1.6s@0s…0.525s</code>、<code>display: grid</code>，而 idle 行为 <code>none</code>（不跑空动画）；5× 放大截图两主题各一帧 + 三个图标各一张，字形无畸变。`session.spec.ts` + `lastErrorRestore.spec.ts` 11 过 1 红，唯一红的 `SESSION-E2E-001` 按文件粒度 `git stash` 回退本文改动后复跑**同样红**= 改动前既有。
- **扫过色分主题（v6.5 追加，用户选定 C 档）**：点阵原先两主题同色（静息 = `--warning` 16%、扫过 = 满 `--warning`）。**根因**：`thinking-shimmer` 那套扫光能成立是因为「**亮带扫过深色文字**」，靠比底色更亮被看见，所以它在白底上照样成立；点阵是「亮点在**浅色点阵**上移动」，浅色主题下静息点几乎没画出来、扫过点也只是同色相深一档，**方向感消失**。结论：扫过元素必须相对**本地底色**有最大反差 → 浅底改用暗点扫、深底仍用亮点扫。
  - **令牌（`design-tokens.css`）**：新增 `--status-run-rest`（静息点）/ `--status-run-peak`（扫过点），**深浅两套值分开写**（同 `--shade` / `--elev-*` 先例）：浅色 `rest oklch(0.93 0.045 85)` / `peak oklch(0.46 0.11 62)`（**深琥珀棕，不用纯墨**——保住「暖色 = 运行中」这层语义），深色 `rest oklch(0.42 0.07 85)` / `peak oklch(0.85 0.14 92)`。
  - **组件（`ProjectTree.vue`）**：`i` 的底色从 `background: var(--warning)` + **opacity 呼吸**改为 `background-color: var(--status-run-rest)`，峰值关键帧切到 `var(--status-run-peak)`——`background-color` 在两枚令牌解析出的实色之间插值，浅色主题里就是**一个暗点在淡点阵上走**（同色相的「深一档」在白底上拉不开）。`transform: scale` 保留。`prefers-reduced-motion` 下的静态点也改取 `--status-run-peak`（两主题下都醒目）。
  - **四个备选**（`prototypes/status-sweep-theme.html`，只换这两个色、节奏几何全不动）：A 现方案 / B 反相扫·深墨（用户提议）/ **C 反相扫·深琥珀棕（采用）** / D 反相扫 + 静息点去色。
- **白底看不清「哪个在跑」——静息点提亮 + 三档尾巴（v6.5 第四轮，用户选 C）**：用户截图指出白底上「轮到全白的时候就看不到哪个在跑」。**根因不是扫得不够明显，是静息点几乎不存在**：浅色静息色 <code>oklch(0.93 0.045 85)</code> = <code>rgb(246,230,199)</code>，**对白底只有 1.23:1**（深色主题的 <code>rgb(95,74,26)</code> 对深底 <code>rgb(25,25,29)</code> 也只有 2.07:1）——8 个点里能看见的只有正在扫过的那 2~3 个，**2×4 的网格结构整个丢了**。
  - **令牌（<code>design-tokens.css</code>）**：<code>--status-run-rest</code> 浅 <code>0.93 0.045 85</code> → <code>0.80 0.05 85</code>（1.87:1）、深 <code>0.42 0.07 85</code> → <code>0.50 0.08 85</code>（2.89:1）；**新增 <code>--status-run-mid</code>**（尾巴档）浅 <code>0.64 0.10 70</code>（3.42:1）、深 <code>0.65 0.12 88</code>（5.39:1）。
  - **组件（<code>ProjectTree.vue</code>）</b>：<code>@keyframes tree-status-wave</code> 从两档改<b>三档</b>——<code>0%/46%/100%</code> → rest、<code>14%</code> → peak（急升）、<code>32%</code> → mid（缓落），<code>transform: scale</code> 同步走 <code>0.72 → 1 → 0.88</code>。<b>多出来的中间档就是尾巴</b>：点冲到最深后不是瞬间消失，而是经 mid 滑回静息，于是「一个暗点拖着一条淡尾从左上走到右下」——<b>方向感来自尾巴，不来自闪烁</b>。尾巴跨度 0.32×1.6s = 0.51s ≈ 3 个点距（0.15s 步进），所以场上同时只有「一个头 + 一条尾」。点阵几何、1.6s 周期、0.15s 步进、12px 槽位全部不动。
  - <b>刻意的取舍</b>：C 档静息只有 1.87:1，<b>比只提亮的 B 档（2.22:1）还低</b>——静息点只负责「网格存在」不负责「在动」，真正承载动的是 3.42 → 7.37 那一段。峰值/静息的<b>落差</b>才是方向感来源。
  - **四帧钉帧的坑（首版钉帧没生效）</b>：把负 <code>animation-delay</code> 写在容器上（<code>.frozen i</code>）会被 <code>.mtx i:nth-child(n)</code> 的更高特异性（0,2,1 > 0,1,1）盖掉，<b>四帧结果完全一样</b>，差点误判成「A 已经清楚了」。修法：逐 <code>nth-child</code> 写 <code>calc(自身错峰 + var(--d))</code>，且必须配 <code>animation-play-state: paused</code>。<b>凡「在静态图上看动画」都要先确认帧真的错开了。</b>
  - **验证口径</b>：<code>getComputedStyle</code> 实测两主题令牌均取到新值；<code>getAnimations()[0].effect.getKeyframes()</code> 返回 <b>5 帧</b>且色/缩放与设计一致（浅：<code>0→rest@0.72 / 0.14→peak@1 / 0.32→mid@0.88 / 0.46→rest@0.72</code>）；5× 钉帧截图两主题各 4 相位逐帧确认「8 点全部可见 + 一个头 + 一条尾」。
  - **其他三个备选</b>（<code>prototypes/status-run-contrast.html</code>）：A 现状 / B 只提亮静息点（最小改动，仍两档跳变）/ **C 提亮 + 三档尾巴（采用）** / D 静息点去色成中性灰（形状说话，不依赖色相，红绿色觉异常也跟得上）。
- **已完成 / 出错 改字形（v6.5 第三轮，用户圈定）**：原先两者都是 8px 实心点，与运行中的点阵**不同形**，看不出同源。`prototypes/status-done-error.html` 出了 5+5 款后用户选定 **done = 绿色对勾 ✓ / error = 红色方块感叹号 !**，统一信号从「形状」换成「<b>位置恒定 + 只有运行中在动</b>」。
  - **为什么字形反而更合理**：运行中是<b>持续态</b>，已完成/出错是<b>离散事件</b>——持续态值得一个会动的形态；离散事件用 1× 就认得出的字形更划算（点阵每点只有 2.3px，1× 看过去就是一团糊）。
  - **图形必须是现成图标，不能手搓**：我前两版用「两条 <code>div</code> 转 ±45°」画勾，第一版两臂 <code>left/top</code> 摆反出来是「人」字（开口朝下），第二版形状对了但<b>接缝对不齐</b>——拼两条独立线段没有交点约束，缩到 1× 就是个歪的。**最终直接用仓库现成的 Feather 路径** <code>viewBox="0 0 24 24"</code> + <code>&lt;polyline points="20 6 9 17 4 12"/&gt;</code>（<code>SettingsPanel</code> 的 <code>.swatch-check</code> / <code>GitCommitDialog</code> / <code>MessageCard</code> / <code>HtmlCanvasBlock</code> / <code>selectionPopover.ts</code> 五处同款），<code>stroke-width="3"</code>（24 网格缩到 12px 时 2 偏细）。矢量路径转角是同一点，天然闭合，不用算。
  - **实现（<code>ProjectTree.vue</code>）**：槽位从 <code>display: grid</code> 改回 <code>flex</code> 居中（点阵缩进 <code>.dot-matrix</code> 子元素），<code>::after</code>（原画 8px 实心点）<b>只留给 <code>prefers-reduced-motion</code> 降级</b>。新增 <code>.dot-check</code>（12px，<code>color: var(--success)</code> + <code>currentColor</code>，主题自动跟随）与 <code>.dot-bang</code>（11px 圆角方块 + CSS 底板 / SVG 描边的 <code>!</code>）。<b>不新增任何令牌</b>。
  - **白赚**：字形方案没有一次性动画 → <b>不需要给状态图标加 <code>:key</code> 强制重挂载</b>（原方案里唯一有实现成本的那处消失）。
  - **判定逻辑一行未动</b>：done 仍只在未读（<code>doneReadAt == null</code>）时显示、error 常显、idle 不显示但占位、<code>title</code> 原样。
- **流程纠偏（用户明确提出）**：本轮先写了原型、紧接着就把 `ProjectTree.vue` 改掉了，等于没给选择余地。以后**画 demo 与改代码必须分开**：要么只出原型停下等确认，要么直接实现，不能并行。已写入长期记忆。
- **不做的**：① 不动 `SubagentTabBar.vue` / `SubagentResultView.vue` / `ConversationHistoryPopover.vue` 的状态点（它们本来就是恒占位/已有独立动画，本轮不顺带统一，避免扩大回归面）；② 不用 `prefers-reduced-motion` 之外的机制做动效降级；③ 不动状态语义与判定逻辑（`shouldShowDot` 的 done 未读规则原样保留）；④ 不用 `div` 转角手搓图标——仓库已有成体系的 Feather 内联 SVG 口径，一律复用。

## v6.4 (视觉：输入框抬升层级——去掉焦点边框变色，改「浮起来」)

> 来源：2026-09-30 用户反馈——自截图与 DeepSeek 输入框对比「我们（图1）比较平，图2 会有悬浮感」，并附一条明确指令「输入框的鼠标焦点边框变色也去掉」。先出 `prototypes/compose-box-elevation-demo.html`（A 现状 / B 轻 / C 中 / D 强四档 + E 底色分层）与 `prototypes/compose-box-elevation-design.html`（设计规格稿：抬升层级模型 / 现状拆解 / 前后对比 / 细节放大 / 令牌与改动点），用户圈定 **C 档**。

- **根因（拆信号，不是「缺个阴影」）**：`.compose-box` 是 `background: var(--background)` + `border: 1px solid var(--input)`。浅色主题下 `--background` 是纯白，**框底与页面底同色**，盒子只剩一圈 1px 灰线——读起来是「画在页面上的矩形」而不是「浮着的一层」。真正缺的是一套**抬升层级**：弹窗/浮层/队列面板都有 `--shadow-*`，唯独**常驻**的输入框是零抬升。四个信号里现有实现只有「发丝边」一个，且 `transition` 里写了 `box-shadow` 却从来没有值（写了不生效的空转）。
- **令牌（`packages/forge-ui/src/design-tokens.css`）**：投影段新增 `--shade`（投影色相：浅色 `22 24 29` 冷灰——纯黑投影在白底上发脏；深色 `0 0 0`）、`--elev-1`（常驻控件静息态，两层柔光 + `inset 0 1px 0` 上缘高光）、`--elev-2`（焦点面板，四段：接触 + 过渡 + 环境 + 上缘高光）。**深浅两套值必须分开写**：浅色靠底色差制造深度、深色底本身已有层次只能靠投影变黑；受光白线浅色 70%、深色压到 6%（70% 在深底上是一根发光条）。浮层继续沿用 `--shadow-*`，不合并。
- **组件（`InstructionInput.vue`）**：`.compose-box` 改 `background: var(--card)` + `box-shadow: var(--elev-1)`（深色下 `--card` 0.243 比 `--background` 0.215 **亮**一档，方向一致，跨主题都是「盒比页面亮」）。
  - **焦点边框变色按要求去掉**：`.compose-box:focus-within` 的 `border-color: var(--brand)` 删除，改 `box-shadow: var(--elev-2)`；文件末尾那段 `<style>` 全局覆盖（`[data-theme='dark']` 压到 40% brand 的补丁）整个删除——它专为压暗这条边框而写，边框不改色后失去意义。旧实现的问题不止「突兀」：`--brand` 浅色是深灰、深色是近白，**同一语义跨主题亮度方向相反**，边框一变就像闪了一下；而且它和 `.dragover`（边框品牌色 + 底色提示）**撞语义**——拖拽和聚焦用同一个信号。
  - `.streaming:focus-within` 同样去掉 `border-color: var(--brand)`，只保留 `stream-breathe` 呼吸动画（底边颜色由呼吸表达），原先与之配对的 `@keyframes stream-breathe-focus`（品牌色呼吸）随之删除，不再需要第二套关键帧。
  - `.dragover` 的底色基色从 `var(--background)` 改 `var(--card)`——否则拖拽态会把盒子的抬升底色抹掉，变成比页面还暗的一块，和静息态接不上。
- **同材质延伸件（`TodoPanel.vue` / `AskUserQuestionPanel.vue`）**：两个面板底边塞在输入框背后（-10px 负 margin）做「一体延伸」，若仍留 `--background` 就会**面板贴着、框浮着**，接缝处一道色差断层；同步改 `background: var(--card)` + `box-shadow: var(--elev-1)`（面板的抬升投影落在自己的上缘、被输入框盖住，延伸感不变）。
- **验证**：`vue-tsc` 0 错；`forge-ui` 单测 337/337 全绿。vite dev + mock 后端实测（脚本采 `getComputedStyle` + 像素采样）：浅色静息 `--elev-1` / 聚焦 `--elev-2` / 边框两态**恒为** `oklch(0.92 0.004 286.32)`（不再变色）；深色静息 `inset 0 1px 0 rgba(255,255,255,0.06)` + `rgba(0,0,0,0.28)` 系、聚焦升到四段；盒内/页底像素浅色 `#ffffff` vs `#f7f7f7`（会话区本就带渐变，底色差天然存在，悬浮感成立）、深色 `rgb(32,34,38)` vs `rgb(26,28,32)`；投影落点 `#f9f9f9`（框下 4px）/ `rgb(23,24,27)`（深色）。Todo 面板 + 输入框接缝截图确认同材质无断层。
  - **E2E（`todoPanel`/`queue`/`session`/`thinkingLevel`/`askUserQuestion`/`contentWidth` 六条 spec，43 例）**：41 过 2 红，两条红线**均已按文件粒度 `git stash` 回退本文改动后复跑确认为改动前既有**——① `todoPanel` `TSC-E2E-009b`（hero-mode 下面板头部与 textarea 重叠，回退后同样红）；② `session` `SESSION-E2E-001`（草稿态首条消息未创建会话，回退后同样红）。`queue QC-002` 在批量跑时曾闪过一次红，单独跑 + 全 spec 复跑均过（`6 passed`），判定为批量时序抖动、非本次回归。
  - **仓库并发编辑提示**：定位 `SESSION-E2E-001` 过程中发现 `packages/forge-ui/src/components/ProjectTree.vue` 在本轮工作期间（09:56）被**本次改动之外**的编辑改过（会话状态点改常驻 + `is-blank` 档 + 内部 `<i>` 元素，114 行），不属于本次改动；上面那条基线结论是在**保留该外部改动**的前提下取得的（= HEAD + 他人的 ProjectTree 改动），结论不受影响。
  - `todoPanel.spec.ts` 的「同材质」断言按新契约改写：旧断言是「聚焦时输入框边框加深、面板不动（两色必须不同）」，现改为「边框色两态**一致**（焦点不换边框色）+ 聚焦时输入框投影比面板更重」——沿用旧断言会与用户本次的明确要求直接冲突。
  - `.compose-input:focus` 补写 `border-color: transparent`：`global.css` 有一条 `textarea:focus { border: 1px solid var(--brand); box-shadow: 0 0 0 3px … }`，内圈原本靠 scoped 特异性隐式压住；把契约写成显式属性后，将来动全局规则不会穿透到输入框内圈。
- **文档/原型同步**：`prototypes/index.html`（令牌 + `.compose-box` 静息/聚焦 + `.dragover`）、`prototypes/ask-user-question-prototype.html`（同款，深色底用 `color-mix` 提亮而**不是**该原型的 `--card`——那里 `--card` 0.22 比 `--background` 0.26 暗，直接套会变成「凹坑」）、新增 `prototypes/compose-box-elevation-demo.html`（四档对比）与 `prototypes/compose-box-elevation-design.html`（设计规格稿）。
- **不做的**：① 不改几何——圆角 16px、`padding: 12px 14px 58px`、底部操作条绝对定位、上边沿拖拽带、斜杠/@ 浮窗位置全部不动（与「平不平」无关，一起动只扩大回归面）；② **不改会话区底色**（设计稿里的方案 E：浅色会话区 `#f6f6f7`）。实测会话区本就带 `App.vue` 的壳层渐变（左侧采样 `#f7f7f7`），底色差已经存在，无需再压一档；深色主题更是不能压（`--card` 已比 `--background` 亮，再压会抵掉方向）；③ 不把 `--elev-*` 合并进 `--shadow-*`（语义不同：前者是「常驻控件受光抬升」，后者是「浮层离地」）；④ 不引入 `--elev-band` 令牌（方案 E 未采纳，留一个没人用的令牌不如不留）。

## v6.3.1 (修复：侧栏「项目/任务」分段胶囊被拉长变形)

> 来源：2026-09-30 用户反馈截图——侧栏顶部「项目」胶囊右侧多出一截、成了被拉长的椭圆（对照图才是应有的贴合形态）。

- **根因（Playwright 实测复现，非推测）**：选中态胶囊几何是 JS 按 active 按钮 `offsetLeft/offsetWidth` 实测写进 `--pill-l/--pill-r` 的（CSS 的 `right: calc(50% + 1px)` 兜底只在两键等宽时正确），两处踩空：
  1. **侧栏折叠/展开时按被压扁的盒子实测**（用户截图这一处）：`.sidebar` 的折叠是 `transition: width`，展开那一 tick `.view-seg` 被 flex 压到 min-content（分段开关 94→70px、按钮 44→32px），`sidebarCollapsed` 的 watch 恰在此刻测出 `--pill-r = 70-2-32 = 36px`；过渡结束后盒子回到 94/44，胶囊宽度却成了 `94-2-36 = 56px`（应为 44px）——**永久多出 12px**，与用户截图里「项目」右侧那截完全对上（`git stash` 回退本文改动复跑：实测 `Received: 12`）。
  2. **首贴静默落空**（同源坑，中文恰好看不出来）：`.view-seg` 挂在 `v-if="formalUiReady"` 里，`onMounted` 的 `nextTick` 早于它挂载（`viewSegEl` 还是 null，函数第一步就 return）。中文两键等宽，CSS 兜底几何恰好正确；英文 `Projects`(62px)/`Tasks`(47px) 不等宽，首帧胶囊比按钮窄 **7.48px**，要等用户切一次视角才归位。
- **实现（`packages/forge-ui/src/App.vue`）**：几何改由 `ResizeObserver(viewSegEl)` 驱动——observe 时先补首贴、之后盒子每变一次就按**实际几何**重贴，两个洞同时收敛（第 1 个不再读到过渡中的中间态，第 2 个不再依赖 onMounted 时机）。RO 回调走 `moveViewPill(false)` 新增的 no-anim 分支（`.view-seg.no-anim::before { transition: none }`，与 `.is-task` 同特异性故必须排在它之后）：容器自身在改尺寸时胶囊逐帧贴着按钮走、不播水滴，也不会「自己乱滑」。`watch([treeView, activeLocale])` 保留显式重贴（切视角时两键宽度互换、开关整体盒子不变，RO 看不见），`sidebarCollapsed` 从依赖里去掉（盒子变化已由 RO 覆盖）；`onMounted` 里那句测不到元素的 `nextTick(moveViewPill)` 删除，`onUnmounted` 里 disconnect。
- **验证**：`session.spec.ts` 新增两条回归用例（先 RED 后 GREEN，回退 RO 后均必失败）——`SESSION-E2E-009`（E-SM-009：首贴 + 切视角 + 折叠展开，回退后 `Received: 12`）、`SESSION-E2E-010`（E-SM-010：en-US 英文首帧，回退后 `Received: 7.4844`）；断言口径 = 胶囊 `::before` 的 left/width 与 active 按钮 `offsetLeft/offsetWidth` 误差 ≤1px，用 `expect.poll` 等水滴/宽度过渡落位（避免在过渡途中的巧合几何上误判——首版用例就栽在这里，加上「等侧栏降到 0 / 开关回到原宽」两步才真正 RED）。forge-ui 单测 337/337、`vue-tsc` 0 错；全量 e2e 155 例：138 过 / 17 红，红线全部为改动前既有（`git stash` 回退本文改动后复跑抽样同样红：canvasCard 2、subagent 4、branchBadge 3、mw-restore 2、session E2E-001、conversationHistoryLocate 1、updater 1，以及 3 个临时 repro/probe spec），本改动零回归。
- **不做的**：不给 `.view-seg` 加 `flex: none` 挡收缩——那会改掉侧栏折叠动画里分段开关被收缩/裁剪的观感，本次只修几何、不动动画；不把水滴过渡从 `left/right` 改成 `width` 动画。
- **文档同步**：`prd/02_session_management.md`（SM-S06 交互与反馈：补「胶囊几何按 active 按钮实测、开关自身尺寸一变就必须重贴」口径）、`test/02_session/e2e.md`（新增 E-SM-009/E-SM-010 + 覆盖汇总两行）、`test/02_session/coverage-matrix.md`（两行）。

## v6.3 (修复：画布卡片流式期间一直闪、闪的时候看见源码——判决分「流式/终态」两档)

> 来源：2026-09-30 用户反馈「在画图的时候会一直闪，闪的时候会看到下面的代码，之前没有过」+ 截图（卡片停在骨架「正在绘制图示…」）。回归点是 `ee26b46`：它把流式骨架的口径从「围栏没闭合就一律骨架」改成「判出 prose/code 就提前出终态」（`showSkeleton = blocked && (undecided || html)`），但 `judgeCanvasSource` 那套判据是按**完整源码**设计的，半截源码上会抖。

- **成因（两个，都是「半截标签被当成正文内容」）**：判据里 `stripTagsToText` / `longestTextRun` 只吃完整的 `<...>`，没写完的 `<div style=...` 会整段留在文本里：① 属性里的 `=` 命中 `looksLikeCodeCanvas` 的赋值号 → 判 `code` → 骨架提前塌成**代码块**（用户看见满屏源码）；② 长内联样式的属性值被算成「最长文本片段」→ 命中 `PROSE_LONG_RUN` → 判 `prose` → 骨架塌成正文，标签一闭合片段消失又变回 `html`。150ms 一次（`STREAM_RENDER_INTERVAL_MS`）的重渲染下就是「骨架 ↔ 代码/正文」来回翻面。真机实测：622 字符的 edu 目录结构图在 22 个节流点里翻了 6 次面（`code@24 → skeleton@120 → prose@360 → skeleton@384 → prose@504 → skeleton@528 → iframe`）。
- **判据（`packages/forge-core/src/markdown/canvasSandbox.ts`）**：入口仍是一个 `judgeCanvasSource(source, options)`（唯一口径），但口径分两档，由 `options.streaming` 选，默认 false = 终态口径与历史逐字一致（老调用点零改动）。
  - 先剪掉**末尾未闭合的标签片段**（`TRAILING_PARTIAL_TAG_RE = /<[a-zA-Z!/][^>]*$/`）再算内容——这是两个成因的共同根；`if (a < b)` 这类比较运算符（`<` 后是空格/数字）不误伤，带标签内容上的比较运算符另有单测钉住。
  - 流式档只放行**单调**判据：无完整标签时才允许提前出终态（真源码/字符画 → `code`，够长的纯文字 → `prose`，其余 → `undecided`）；有完整标签时只认「长句铁证」（`≥ PROSE_LONG_RUN`，文本只增不减，撤了不会回翻），薄壳那条**占比**判据天生非单调（标签进来占比掉、文字进来占比升）留到闭合后判一次。
  - 空态归终态：流式中途空源码给 `undecided`（挂骨架），不再在开栏那一帧闪一次「画布没有内容」。
  - 终态档把 `looksLikeProseCanvas` 的前哨抽成 `proseShellText`（`<canvas` 否决 / `looksLikeHtmlCanvas` / svg-img 否决 / 最小可见文本），两档共用同一份——任何一边单独加否决条件都会变成「中途判 A、闭合判 B」的翻面。
- **调用点（`packages/forge-ui/src/components/HtmlCanvasBlock.vue`）**：`verdict` 改读 `judgeCanvasSource(source, { streaming: props.blocked === true })`；`showSkeleton` / 模板分支一律不动（`blocked` 仍由 MessageCard 的 `segments` 在「末围栏未闭合 + 流式中」时置位）。
- **验证**：forge-core 单测 461→469（新增 8 例流式口径：半截标签不落代码块 / 长内联样式全程待在骨架族 / 纯文字仍提前出正文且不回翻 / 无标签源码仍 `code` / 开栏空态只给 `undecided` / 半截 `<canvas` / 比较运算符不误伤 / 薄壳包长句提前出正文且不回翻，其中「长内联样式全程待在骨架族」按 1 字符粒度走完全部前缀）。E2E `canvasCard.spec.ts` 10/10：新增 `E-CA-010`（逐帧 rAF 采样，断言整段流式只出现 `skeleton`、收尾才 `iframe`，任何一帧出现 `PROSE/CODE/EMPTY` 即失败）。四包 typecheck 0 错；`forge-core` 469/469、`forge-ui` 337/337、`forge-extensions` 69/69 全绿。
- **顺带修掉一个一直红的 P0**：`E-CA-003`（「流式中途是骨架蒙版」）改前用 `seedHistory` 喂半截围栏，而 `blocked` 只在**真流式**期间成立（历史/取消的未闭合围栏按设计直接出半成品，否则骨架永远转圈，见 MessageCard 注释），所以它自 `ead000a` 起就没测到过骨架、长期红（`git stash` 回退本次改动后复跑确认：同样红）。现改为真流式驱动（`seedSendScript` + 补一条 delta 闭栏），零跳变断言保留。
- **不做的**：不改骨架/终态的高度与视觉（`CANVAS_DEFAULT_HEIGHT` 不动，闭合零跳变是本来的口径）；不把 `<canvas>` 元素改回 iframe（沙箱禁脚本，它必然是死的，`code` 降级是唯一不丢信息的落点）；不给流式档加「薄壳占比」判据——那是非单调的根源，宁可让带标签的文字壳在闭合那一刻出正文（一次翻面），也不要流式期间一直闪。

## v6.5 (修复：代码纸一个字符都选不中——只读不等于不能复制)

> 来源：2026-10 用户需求「编辑器希望能进行选择复制，参考我们对话框的那个选择复制功能」。对话区早就有 CV-S13 选区复制浮窗，但代码纸完全选不中。

- **根因不是没做，而是全站默认不可选**：`global.css` 的 `body` 是 `user-select: none`（拖标题栏/拖边框不要误选文字），全仓只有 `MessageCard` 用 `user-select: text` 开了**对话区那一个口**；代码查看器从来没开过，于是 `.cv-pre` 一个字符都选不中。修：`.cv-pre` 显式 `user-select: text`。
- **行号不进剪贴板**：`.cv-ln` 保持 `user-select: none`，浏览器会把不可选内容从选区里剔掉——实测选区 3 行得到 `"# forge\nEle"`，既无行号也无制表符拼接。副作用（写进 PRD）：**不能从行号栏起手拖选**，那正是「行号不可选」换来的干净复制。
- **浮窗触发区域改成清单**（`selectionPopover.ts` 的 `SELECTABLE_REGIONS = ['.msg', '.cv-pre']`）：原先锚点判定写死 `.msg`。刻意不是“页面里任何文本”——终端由 xterm 自管复制、画布 iframe 事件不回传，而签条/面包屑/按钮选中后弹「复制文本」只会让人意外。`E-CE-25` 钉住签条不弹。
- **一个看起来像 bug 但不是的**：剪贴板里是 `"# forge\r\nEle"` 而选区是 `"\n"`。Windows 剪贴板是 CRLF 文本格式，`navigator.clipboard.writeText` 会归一（对话区复制同款，VSCode 粘贴时按文件 EOL 再归一）。E2E 比对前先归一行尾，注释写明「别去修它」。
- **验证**：新增 `E-CE-24`（跨 3 行拖选 → 浮窗出现 → 文案为「复制文本」→ 选区带换行且首行就是代码不是行号 → 点它写入剪贴板且归一后相等 → 1.4s 后自动收起并清空选区）、`E-CE-25`（签条不弹）。`codeExplorer.spec.ts` 25/25；对话区 `selectionCopy.spec.ts` + `codeCopy.spec.ts` 5/5（其中 `E-SC-003`「非消息区不弹浮窗」是这次改动的既有守卫，绿）。typecheck 0 错；forge-ui 385/385。

## v6.4 (新增：代码树行右键菜单 + 「用外部编辑器打开」+ 签可重排；右键菜单四处合一)

> 来源：2026-10 用户需求「目录树的文件/文件夹要加个右键菜单，打开项目所在目录；HTML 打开浏览器，跟项目树/改动文件卡复用」+ 三个确认项（tab 能不能移动 / 能不能编辑 / 目录行开哪个）。决定：tab 拖拽与快捷键两套都做；**代码纸保持只读**，写代码入口改为「用外部编辑器打开」；目录行开**它自己**（同项目树口径）；不做「右键先选中」。

- **右键菜单抽成共享组件**（`packages/forge-ui/src/components/ContextMenu.vue`）：项目树（`project-action-menu*`）、改动文件卡（`cf-context-menu*`）原有两套实现除 `min-width`（180/160）与 `.danger` 三条外**逐行相同**，连 Teleport 壳、视口钳制公式、document 监听都各写一份。第三处（代码树）再拄一遍就是三份会各自漂移的真相。组件行为与原两处逐条对齐，并修掉两处原有隐患：视口钳制改成「先按 items 数量估算落位 → 下一帧用真实 `getBoundingClientRect()` 再钳」，原实现写死 `h=184/72/38` 魔法数字，中文长文案会被顶出视口；`items` 化后 danger/confirm 文案切换从模板三元搬进 computed。`changedFiles.spec.ts` / `tooltip.spec.ts` 的 class 定位改成 `.ctx-menu*`（**行为断言一字未改**，仅换 class）。
  - **两个新坑**：①`select` 必须**先于** `close` 发出——消费方 handler 靠 `menuOpenPath`/`contextMenuPath` 拿目标，先 close 等于在 handler 跑前把目标删了，表现为「点了菜单项但 shell 没被调用」（当时连坐 5 个用例红，含 `tooltip.spec.ts` 两条——它们用菜单点「重命名」做种子，种子静默失败后续全灭）。②「滚动即关闭」是 ProjectTree 特有语义，**不能**直接搬给改动文件卡：它在可滚消息流里，而右键前浏览器/自动化会先把目标行滚进视野、那个 scroll 事件是**下一帧**才派发的（晚于 `contextmenu`），菜单会在打开后 ~16ms 被自己刚触发的 scroll 关掉。改法是给 150ms 宽限期。
- **代码树右键菜单**：树 / 过滤结果 / 最近打开三类行全挂 `@contextmenu.prevent`。文件行 = 用外部编辑器打开 + 打开所在目录（父目录），`.html/.htm` 额外多项「用浏览器打开」；目录行 = 「打开此目录」（开**它自己**）。绝对路径拼接（`absoluteFilePath` / `dirOf`）从 `ChangedFilesCard` 私有函数提到 `utils/pathSegments.ts`；扩展名判定提到 `utils/browserOpen.ts`，与主进程 `BROWSER_OPENABLE_EXT` 同口径。i18n 新增 `tool.openThisFolder` / `tool.openInEditor`。
- **「用外部编辑器打开」= 新增第三条 shell 通道**（`forge:shell:openInEditor`）。代码纸**保持只读**（无输入框、无保存、全应用无 dirty 状态），写代码的入口就是这一个菜单项。口子是三条里最紧的（延续 CV-TRUST-02 的思路）：目标必须**已存在的普通文件**（`lstat` 不跟随软链）→ **基名不得以 `-` 开头**（编辑器 CLI 会把 `--user-data-dir=…` 之类当开关而不是文件名，不拼 `--` 也不赌各家 CLI 对 `--` 的支持差异，直接拒）→ 可执行文件**只从白名单里选**（`code` → `cursor`）且先在 PATH 上解析出**绝对路径** → `spawn` 数组参数 + `detached` + `unref`，**永不 `shell: true`**。渲染层只能传一个文件路径，不能指定命令、不能传参数串。没装到 PATH 时返回 false（与另两条通道同约定：失败一律 false、不外抛、不弹选择框）。单测 `test/shell/openEditorTarget.test.ts` 9 例（含「名字里含 - 但不以 - 开头必须放行」防止规则写太宽）。
- **签可重排（拖拽 + 快捷键/菜单，共用 `useCodeExplorer.moveFile`）**：拖拽仅接主键（与中键关闭互不干涉）、4px 阈值区分点击与拖动、目标下标按指针落在哪个签的左半/右半**逐帧重算**（用累计位移会在跨过半个签宽时抖）、拖到签条左右 48px 内按深入深度**自动横向滚动**（签条本来就溢出，不自动滚就拖不到后面的签）、**拖动不切激活签**且 `pointerup` 后紧跟的 `click` 必须吞掉。快捷键 `Ctrl+Shift+PageUp/PageDown`（与 VSCode 一致；不用裸 PageUp/PageDown 以免与将来的翻页冲突）。签右键菜单给左移/右移/关闭，到边界**置 disabled 而非隐藏**。
- **验证**：`test/shell/openEditorTarget.test.ts` 8 过 1 跳（软链同款需本机权限）；`openTarget.test.ts` 仍 7 例。E2E 新增 `E-CE-20`（目录行开自己/文件行开父目录/HTML 菜单项集合/外部编辑器拿文件本体路径）、`E-CE-21`（拖拽重排 + 拖动不切激活签 + 拖后仍能关闭）、`E-CE-22`（拖到边缘自动横向滚动）、`E-CE-23`（快捷键移动 + 签菜单左移/右移/关闭 + 边界 disabled），`codeExplorer.spec.ts` 23/23；`changedFiles.spec.ts` + `tooltip.spec.ts` 10/10。四包 typecheck 0 错；forge-core 515/515、forge-ui 376/376。forge-desktop 372/382（7 红与本改动零交集：`theme` 1（`--background` 漂移）、`createPiAgentSessionFactory` 1、`shellProbe` 4——`git stash` 逐文件回退后复跑结果完全相同）。全量 Playwright 181 passed / 16 failed，失败集 = 既有基线 15 + `canvasCard E-CA-006`（带改动单文件连跑 3 次 10/10，负载下 flaky）。

## v6.2 (新增：改动文件卡右键「用浏览器打开」——HTML 原型改完一键看效果)

> 来源：2026-09-29 用户反馈「写完 `prototypes/*.html` 还要自己去文件夹双击」+ 截图（文件行右键只有「打开所在目录」）。诉求是右键里直接开浏览器看效果。

- **前端（`packages/forge-ui`）**：`ChangedFilesCard.vue` 文件行右键菜单**仅在目标是 .html/.htm 时**多出「用浏览器打开」（地球图标，排在「打开所在目录」之前），点它走文件**本体**的绝对路径而不是目录（与「打开所在目录」两条动作互不串味）；菜单视口夹紧高度估算随之分档（单 38 / 双 72px，否则贴底时菜单下半截出屏）。扩展名判定 `/\.html?$/i` 与主进程白名单同口径——但**只管菜单项显不显示**，「能不能开」由主进程裁决。i18n `tool.openInBrowser` 中英双语；`bridge.ts` / `mock-bridge.ts` 增 `shell.openInBrowser`。
- **主进程（`packages/forge-desktop`）**：新增通道 `forge:shell:openInBrowser`（preload + main handler）。**刻意不复用 `IPC_SHELL_OPEN_PATH`**——那条是 CV-TRUST-02 定下的「只放行目录」通道（Windows 上「打开」指向 .exe/.bat/.lnk 即执行，渲染层任意字符串直传 = RCE 链）。放行文件必须另开一条并把口子收窄，判定抽成纯模块 `src/shell/openTarget.ts`（可单测、不 import electron）：
  - 白名单**只有 .html/.htm**（大小写不敏感）——`.js`/`.url` 这类协议关联与全部可执行扩展在 fs 访问之前就被拒；
  - 校验**普通文件**：目录、`.html` 后缀的目录一律拒；
  - **`lstat` 而非 `stat`**：不跟随软链，指向 .exe 的 `x.html` 软链因此 `isFile()` 为 false 被拒（硬链不构成绕过：系统按**我们给的路径的扩展名**派发 handler，硬链只会被浏览器当二进制渲染，不会执行）；
  - 词法归一 `.`/`..` 中间段后再校验（渲染层拼接的路径同款问题，ShellExecuteEx 不归一会弹「找不到文件」）；
  - 不存在 / 无权限 / 非法字符 → `false`，失败原因不透给渲染层。
- **验证**：`test/shell/openTarget.test.ts` 7 例（白名单矩阵 / 归一 / 非字符串 / 6 类非白名单扩展名真实存在仍拒 / 目录 / 软链（本机 Windows 无软链权限自动 skip，判定逻辑不依赖它）/ 不存在与非法字符），6 过 1 跳；E2E `E-CV-FILES-008`（html 行两项且顺序正确、点第一项 `openInBrowser` 收到文件本体路径且 `openPath` 零调用、html 行「打开所在目录」仍给目录、非 html 行仍只有一项）——`changedFiles.spec.ts` 8/8 全绿。四包 typecheck 0 错；forge-core 461/461、forge-ui 318/318、forge-extensions 69/69 全绿；forge-desktop 344/352（6 红 + 1 跳均为本次之前已存在：`ensurePiShellPath` 环境相关 4 + PiConversationAdapter 2，与本改动零交集）。浏览器 mock 页实测菜单：地球图标项 + 原有目录项同款排版，hover 底色一致。
- **不做的**：不做「在应用内预览」（画布卡片已有 iframe 沙箱，另开一套是另一件事）；菜单不加「复制路径 / 复制文件名」等无关项；主进程不校验路径是否在项目根内——技能目录（`AppData\Roaming\Electron\agent`）这类项目根外的合法编辑目标不能被这条规则误杀。

## v6.1 (视觉：暗色主题可读性——抬底 + 压字双向收敛)

> 来源：2026-09-29 用户反馈「暗色太黑、长时间看累，对话区看着脏」，并附 GPT 的 Soft Dark / Charcoal 建议求证。诊断后经 `prototypes/dialog-readability-demo.html` 出 A 现状 / B 只抬底（GPT 思路）/ C 只去脏 / D 全改 四档对比，实测指标由脚本从真实渲染结果 `getComputedStyle` 算出（Chromium 对 `oklch()` 原样返回函数串，需自行转 sRGB），用户定稿 **D**，并追加两条约束：**行高不动（保持 2）**、**文件类型徽章保留 Linguist 饱和色**。

- **诊断（先拆因果，再动色）**：反馈里其实是**两条独立因果**，GPT 的建议一条都没碰到。
  - 疲劳 ← 底色 Y=0.0047 贴黑 **且** 正文对比 12.15:1 过冲（AAA 只要 7:1；深色高对比是光晕与视疲劳来源）。GPT 方案把底色抬对了，文字却同时提到 0.928，对比升到 **14.19:1**，比现状更高——方向反了。
  - 脏 ← `App.vue .shell-sheen` 以 `z-index:210` 盖在**文字之上**，把阅读区底色从 `#0d0f13` 抬到 `#1f2228`，**亮度差 3.35 倍**，横向色斑直接洗在正文行上。
  - C 档（只去脏、底色不动）证明两者可分离：背景立刻干净，但对比仍是 12.15:1，疲劳一点没改善。
- **令牌（`packages/forge-ui/src/design-tokens.css`）**：暗色阶梯保 hue 265 不动、组件层继续 `color-mix` 同源派生（不引第二套灰阶）——`--background` 0.166→**0.215**（Y ×2.06）、`--card` 0.189→**0.243**、`--muted/--secondary/--accent` 0.207→**0.268**、`--foreground` 0.85→**0.82**（**压**字）、`--muted-foreground` 0.62→**0.66**（**提**小字，13px 工具行/时间戳才是真正吃力的字）、`--border` 半透明白 alpha 0.085→**0.115**。正文对比 12.15→**10.07:1**，次级 5.25→5.63:1。`--shadow-sm/md/lg` 各补一档（底色 Y 翻倍后同 alpha 投影观感减淡）。
- **光场（`App.vue` + `global.css`）**：峰值 0.096→**0.035**（衰减形状不变，整体等比 0.365），不均匀度 3.35×→**1.69×**。两处**必须同步**（`global.css` 是 body 兜底，不同步会在透出 body 的场景看到第二个剖面）。
- **用户气泡（`MessageCard.vue`）**：暗色下 `--bubble-bg` `#3a3a3d`→**`#2b2e34`**、hover `#4a4a4d`→`#3a3e45`、字 `#ffffff`→**`#d7dae0`**。旧值是纯中性灰（色相 0），亮度是底的 4.4 倍、配 19:1 纯白字，在带蓝调的炭灰里是一块刺眼大灰板；换同色相冷调后亮度比 2.8 倍、字 13.6:1。`--bubble-bg` 是 shell 上的局部变量，`.bubble-fade` 渐隐叠层全部从它派生，无需额外改动。亮色主题不动。
- **启动帧（`forge-ui/index.html`）**：boot splash 兜底 `--welcome-bg` `rgb(13 15 19)`→**`rgb(24 25 29)`**、`--welcome-muted` 0.62→0.66。这两个值是「模块链加载前」那一帧的底色，与 `theme.ts` 同属不可漂移的锁定项。
- **窗口底色（`forge-desktop/src/theme.ts`）**：`THEME_BACKGROUND.dark` `#0d0f13`→**`#18191d`**。与 `design-tokens.css` 的 `--background` 逐位锁定（`test/theme.test.ts` 解析 CSS 换算 sRGB 做断言），改令牌不改这里会立刻红。
- **不做的（用户定稿）**：① **行高保持 `line-height: 2` 不动**（原型初稿曾提议 1.75，未采纳）；② **文件类型徽章保留 GitHub Linguist 饱和色**（`ToolCallCard.vue` 去饱和方案已撤回——颜色承载语言信息，一眼看出改的是 TS 还是 Vue，不是装饰噪点）；③ 不引 GPT 建议的 Accent `#7C8CFF` 靛蓝（与 `design-tokens.css`「中性深灰，非紫色」冲突，且已有琥珀/青瓷绿/金三个色相在跑）；④ 不做「侧栏比主区亮」（与 `App.vue` 一体化壳层「不靠色块台阶」冲突）。
- **验证**：typecheck 四包 0 错；forge-core 461/461、forge-ui 318/318 全绿；forge-desktop 338/345（6 红经 `git stash` 对比确认全部为改动前已存在的 `ensurePiShellPath` 环境相关 4 + PiConversationAdapter 2，零回归）。vite dev 页实测令牌全部落位（`--background` 解析为 `oklch(0.215 0.008 265)`、`--border` 为 `rgba(255,255,255,0.115)`、暗色 `.shell-sheen` 规则峰值 0.035 已进样式表）。
- **口径提醒**：`oklch()` 首值是**感知亮度 L**（改色用），`12.15:1` 是 **WCAG 对比度**（验收用，中间量是 sRGB 相对亮度 Y），两者不是同一口径，勿混说。压字 0.85→0.82 只让正文 Y 降 10.3%（配平动作），抬底 0.166→0.215 才是 Y ×2.06 的主调。

## v3.88.0 (新增：CV-S13 选区复制浮窗——消息内拖选文字松开鼠标即弹「复制文本」)

> 来源：2026-09-29 用户需求「参考图例，选中文本释放鼠标弹浮窗，只要复制文本」。参考图里的三动作（复制文本/添加到任务/在侧边任务中提问）被用户砍到只剩复制。形态先经 `prototypes/selection-copy-demo.html` 出 A（深色卡片浮层）/ B（tooltip 反色）两变体，用户拍板 **B**。

- **前端（`packages/forge-ui`）**：新增 `src/selectionPopover.ts` 全局单例（`main.ts` 引入即生效，与 `tooltip.ts` 同款模式：document 级 `mouseup` + fixed/transform 视口定位，免疫滚动容器偏移）。行为口径：① 仅选区锚点落在 `.msg`（消息卡片根）内才弹——侧栏/设置/终端（xterm 自带选区复制）/画布 iframe（事件不回传）天然不触发；② 浮窗出现在选区上方 8px，贴顶翻下方，水平夹紧视口（GAP/EDGE 与 tooltip 同款）；③ 点按钮 → `navigator.clipboard.writeText`（失败回退 `execCommand`，与设置页复制日志同款兜底）→ 「已复制」打勾 1.4s → 收起并清空选区；④ 任意滚动（capture）/ 浮窗外 mousedown / Escape（连选区一起清）即隐。样式进 `global.css`（`.selection-pop`）：反色底抄全局 tooltip（`--foreground` 底 / `--background` 字）+ `--shadow-md` + `--radius-lg`，图标复用 footer 复制按钮 SVG；z-index 9998 压在 tooltip 之下。i18n 新增 `chat.copySelection`（复制文本/Copy text），「已复制」复用 `chat.copied`；浮窗常驻期间切语言由 `watch(i18n.activeLocale)` 即时跟随。
- **不做的**：「添加到任务」「在侧边任务中提问」（用户裁定）；键盘划选（shift+方向键）不触发（需求口径=鼠标释放）；不动 footer 既有整条复制按钮。
- **验证**：forge-ui 单测 318/318、vue-tsc 0 错；vite dev 页（51731）浏览器实测全链路——消息区选中文本弹出（反色逐值 `oklch(0.85…)` 底/`oklch(0.166…)` 字核对）、点复制翻「已复制」→ 1.4s 收起清选区、非消息区选区不弹、Escape 收起。⚠️ 隐藏页环境 `Selection.toString()` 恒空（不重绘副作用），测试驱动用临时 `getSelection` 补丁验证模块逻辑，产品代码未加任何兜底。
- **文档**：PRD `docs/prd/03_conversation.md` 新增 CV-S13 节 + AC-CV-052/053/054 + 自检报告一行。

## v3.87.0 (新增：CV-S09 队列编辑——每条待发消息可删除 / ⚡立即发送（打断当前轮并直发）)

> 来源：2026-09-29 用户需求「排队消息不能只是干等，要能删、能插队」。交互先经 `docs/demos/queue-demo.html` 定稿；初版 ⚡ 采用 pi 原生 `steer`（等当前轮结束在边界插入），用户复核后明确要**真打断**（「AI 分析好长时间我不还是要等很久」），终版改为摘出条目 → abort 当前轮 → 立即直发。pi 原生无按条操作 API，按条编辑用 `clearQueue + 重建` 实现（`clearQueue/followUp` 内部均为同步 push，clear 与回灌之间无事件循环空窗，agent 循环观察不到中间空队列态）。

- **adapter（`packages/forge-desktop/src/pi/piConversationAdapter.ts`）**：`MinimalPiSession` 增可选 `steer()/followUp()`（真实 AgentSession 均有；fake 缺失时经 `prompt+streamingBehavior` 降级）；新增 `removeQueuedMessage(index)`（clearQueue + 原序回灌；index 越界原样恢复后抛错）与 `sendQueuedMessageNow(index)`（**打断语义**，用户定稿「= 按停止 + 发一条新消息，队列其他保持不动，跑完接着跑队列」：先 clear 再 abort（队列已空 pi 不会自动续跑）→ **剩余队列先回灌** → sendMessage 直发摘出条目起全新轮次，pi 循环在轮次边界按 FIFO 自动续跑剩余——回灌必须在起轮**之前**（sendMessage await 整轮，之后再入队就是无人消费的死队列，首版真机 bug 2 根因）；会话已空闲则跳过 abort；越界不打断当前轮）；**打断抑制窗** `abortingTurns`（对停止按钮同样生效）：① abort 期间 pi 发的 "This operation was aborted" 错误事件是正常收尾，不上报（真机 bug 1 根因——错误横幅 +「立即重试」）；② 被 abort 轮的最终 assistant 消息（`message_end(stopReason=aborted)`）不转发 UI 但记账照做——它到达时打断新轮次的 user 气泡已本地入列，转发会落在气泡之后，观感即「上一轮的文本接到新消息上」（真机 bug 3 根因：⚡发 5 后「收到 2。……」整段落在 5 下面）；③ 被 abort 轮次不发 mainTurnEnd（done 门控会把状态压成 done，而新轮次在 adapter 内直发、不走 service.setStatus(streaming)，状态会被压 done 直到新轮次结束）；私有 `mutateFollowUpQueue` 统一「clear → mutate（软失败原样恢复再抛错）→ 回灌（单条失败不中断其余）」。
- **forge-core**：`PiConversationAdapter` port 增两个可选方法；`ConversationService.removeQueuedMessage`（校验 1001/1002，适配器不支持/越界 5000）；`sendQueuedMessageNow` 带状态驱动（非 streaming 先置 streaming，结束后兜底置 done——adapter 内直发不经 service.sendMessage，状态必须此层负责）；`ConversationApi` 注册 `conversation/queueRemove|queueSendNow`，返回 `{ followUp }` 新队列。
- **前端（`packages/forge-ui`）**：队列浮窗条目悬停浮现两动作（⚡立即发送 / ✕删除，样式对齐定稿 demo：`--primary`/`--destructive` token）；**⚡ 的 user 气泡必须本地补**（真机 bug：直发路径后端不转发 user 气泡——`pendingDelivery` 只服务队列派发确认、直发起点即清空，导致「回复凭空提到没发过的 6 和 5」）：`useSessionConversation.sendQueuedNow(index)` 本地 push 气泡（文本取自队列镜像）+ 调 RPC，`InstructionInput` ⚡ 改 emit `queue-send-now` 由 ConversationView 接线；流式读秒/阶段由 statusChanged(streaming) 事件自动重启，无需额外处理；mock-bridge sendNow 去掉 user 气泡 emit（与真实后端对齐，避免 mock 下双气泡），HISTORY 照写（切会话回显）；`bridge.ts` ForgeMethod 增两方法；i18n `input.queue.*` 中英双语（⚡ tooltip 明示「打断当前回答，马上开始这条」）。
- **不做的**：用户复核后砍掉「在此前插入」（初版做过，语义与立即发送混淆）；停止语义不变——全停 + 队列回填输入框。
- **验证**：adapter 新增 7 用例（删中间/越界恢复/打断直发+剩余先回灌/越界不 abort/空闲跳过 abort/打断抑制窗×2——错误事件与被打断轮收尾消息均不外发、窗外照常）全过；demo 浏览器实测完整时序 `当前轮(被打断) → 立即直发条 → 队列逐条续跑 → 空闲`（用户定稿语义）；forge-core 服务层新增 4 用例全过；forge-core 450/450、forge-ui 318/318、三包 typecheck 0 错；desktop 全量 337/344——6 红全部为改动前已存在（`shellProbe` 环境相关 5 + 错误文案遗留 1，stash 对比确认）。
- **真机待确认**：①打断后瞬态状态——abort 使在途轮以 `stopReason=aborted` 收尾（partial 保留），新轮次全程保持 streaming（旧轮 done 已抑制），观察状态灯/停止按钮是否无缝；②被打断轮的流式占位文本保留在原位（不再被收尾消息重排），确认观感。
- **真机待确认**：打断后瞬态状态——abort 使在途轮以 `stopReason=aborted` 收尾（与停止按钮同款，partial 保留），随后新轮次立起 streaming；`streaming→canceled/done→streaming` 之间可能有毫秒级状态灯闪烁，待真机观察是否可感。

## v3.86.0 (新增：模块 10 内嵌终端——pty 服务 + term/* IPC + xterm 连体 tab 面板)

> 来源：PRD `docs/prd/10_embedded_terminal.md`（已确认），视觉按 `prototypes/terminal-git-prototype.html` 定稿 demo 对齐（2026-09-23 用户验收「按照这个demo对齐」）。模块 11（Git 提交推送）已先行交付，本次补终端。

- **后端（`packages/forge-desktop`）**：
  - 新增 `src/term/ptyService.ts`：node-pty（`@lydell/node-pty`，N-API 预编译，免 rebuild）封装为四个 RPC——`term/create`（cwd 必须 realpath 归一后命中已注册项目根，否则 1002；spawn 固定系统 shell `COMSPEC`/`SHELL`，不接受渲染层传任意可执行路径）、`term/write`/`term/resize`/`term/kill`（死/未知 ptyId 静默返回 0，PRD F04）。node-pty **懒加载**（首次 spawn 才 dynamic import，不拖累启动链）；`spawnPty/resolveShell/logger` 全部可注入，纯 TS 可测。
  - `ipc-contract.ts`：`ForgeMethod` 增 4 方法、`ForgeEvent`/`FORGE_EVENTS` 增 `term:data`/`term:exit`（漏登记 = 主进程静默不转发，`ipcEventContract.test.ts` 的同款防线）；`createForgeCore.ts` 把 termService 方法表并入 methodTable、事件走 core eventBus，并导出 `killAllPtys`。
  - `main.ts`：`before-quit`、窗口 `closed`、`did-navigate`（HMR/reload 孤儿对账）三处全量回收 pty（AC-10-07）。
- **前端（`packages/forge-ui`）**：
  - 新增 `components/TerminalPanel.vue`：xterm（`@xterm/xterm` + fit 插件）连体 tab 面板，主题/字体从 design tokens 取（深浅切换即时应用）；每 tab 存活独立 Terminal，后台 tab 不断流；tab ✕ 或**鼠标中键**关闭；面板高默认 240px、拖拽 clamp 120–520px、`forge:terminal-height`/`forge:terminal-open` 持久化；tab 软上限 20（超出一次性 toast）；pty 退出 tab 内保留 `[进程已退出 code=N]`；≥300ms 的 create 往返显示「连接中…」防御态；**有选区时 Ctrl/Cmd+C = 复制**（无选区仍是 SIGINT 中断），右键亦复制选区。
  - 面板右端两个动作键（用户 2026-09-29 追加）：**配色档切换**（暗/亮，未手选前跟随应用主题，手选后不再跟随，落 `forge:terminal-tint`；活动 tab 与面板底同步换色）+ **收起面板**（等价顶栏终端按钮的「关」）。行高 `lineHeight` 1.8→**1.4**（12px 字下单元格高 29px→22px，demo 静态文本的 1.8 放进真实终端明显偏松）。
  - **拖高上限改为随窗口高度走**（用户 2026-09-29：固定 520 拉不够高）：区间 120px ~ (窗口高度 − 280px)、绝对上限 1200px，`clampTerminalHeight`/`termHeightMax` 为唯一口径（拖拽、恢复、窗口 resize 三条路径共用）；窗口变矮只做内存内 clamp、**不写 localStorage**，窗口拉回去时用户记着的那个数还在。PRD F01 业务规则同步修订。
  - **配色取值缺陷修正（同一轮）**：原先把 design tokens 的 `--muted`/`--foreground` 原样喂给 xterm，而令牌是 `oklch()`/`color-mix()` 串——xterm 颜色解析只认 `#hex`/`rgb()`，判非法后**静默回退默认色**（浅色档 `--foreground: #333333` 恰是 hex 才让亮色主题看着正常，暗色主题实际一直在用 xterm 默认字色）。改为面板内置两档 hex 常量（`#15171d/#ccced0` 与 `#f4f4f5/#333333`，即两档令牌的 sRGB 换算值），同一份常量同时供 xterm 与 CSS 变量 `--term-surface`/`--term-ink` 使用，两侧不可能再错位。
  - App.vue：工具栏纯图标入口 + `Ctrl+\`` 全局开关；面板 `v-show` 常驻（切设置页不断流、pty 不回收）。i18n 新增 `terminal` 域中英双语。
  - mock-bridge：假 pty 行缓冲 mini-shell（echo/ls/pwd/exit/^C/退格），300ms 延迟应答复刻真实时序，浏览器 dev 可全流程演示。
  - **四处时序修正**（真机/浏览器实测发现）：① `tabs` 是 shallowRef，直接改 `tab.creating` 不触发重渲染——「连接中」永挂，改经 `patchTab()` 重排数组强制求值；② 主进程 spawn 后立即推数据、而 ptyId 要等 create 应答回传，首块输出（shell prompt）可能先于归属到位——新增未能认领事件的按 ptyId 暂存队列，应答确认后回放；③ **尺寸握手**：面板高度带 0↔240 过渡，途中 fit 出的是中间态行列，拿它 spawn 再连发 resize，ConPTY 每次重排都把 banner 顶出可视区（真机表现＝「上面空一块、往上滚才有字」）——改为开关/尺寸变化统一等落定（260ms）后量一次、**仅在行列真变化时才发 resize**、拖高松手立刻重测（fit 与 resize 必须成对，只 sync 不 fit 会让 xterm 停在旧行列）；④ ③ 的防抖把「开面板要自动建 tab」的意图冲掉了——过渡期间 ResizeObserver 连着回调、各自重排那个 260ms 定时器，默认不建 tab 的几次会顶掉带建 tab 的那一次，于是**点顶栏按钮只开了个空面板**；意图改由独立位 `wantAutoCreate` 记账（开面板/冷启动恢复时置位），谁最后落定都算数。
- **附带修正（`packages/forge-ui/src/App.vue`）**：`onSelectSession` 此前只改 `currentSessionId`、不对齐 `currentProjectPath`，导致**从会话树点入后新建终端 tab 的 cwd 停在旧项目**（从项目树点入才正确）；现按会话的 `projectPath` 同步，tab 标题一并跟手。
- **验证**：`term/ptyService.test.ts` 9/9（含 AC-10-06 伪造 cwd 三例、AC-10-07 killAll、shell 解析矩阵）；forge-ui 单测 318/318、vue-tsc 0 错；desktop typecheck 0 错；桌面全量 330/337——6 个红全部为**先前已存在**的 `test/pi/shellProbe`（环境相关）与 `test/pi/piConversationAdapter`（2d5de25 错误文案改动遗留），与本模块无关。浏览器（mock）实测：面板 240px/连体 tab 压边框 1px/拖拽 340→520→120 clamp+持久化/Ctrl+` 开关/ls-exit 回环/退出行/中英空态/深浅主题前景色联动；④ 修复后冷刷新复测——收起且零 tab 时点顶栏按钮 → 面板展开并自动出现当前项目 tab（名称与 cwd 均对），期间只有一条 `term/create`、无多余 resize；动作键复测（`getComputedStyle` 逐值）：tint=auto+暗主题 → 面板底 `rgb(21,23,29)`，第一击 → `rgb(244,244,245)` 且 `forge:terminal-tint=light`，第二击 → 回到 `rgb(21,23,29)`/`dark`，收起键点击后面板 `open` 类移除且 `forge:terminal-open=0`；行高改后单元格实测 22px（改前 29px）；拖高区间实测（视口 1625 高 → 上限 1200）：上抛 4000px → `--h`/localStorage 同为 1200px，下压 4000px → 120px。
- **文档**：新增 `docs/api/10_terminal.md`（§0 安全口径 + 四方法参数/错误表 + 事件 + 渲染层约定）。
- **真机待办**：主进程部分需重启 Electron dev app 生效——vim/top 全屏应用（AC-10-05）、任务管理器确认无残留进程（AC-10-07）、真实 COMSPEC/SHELL。

## v3.85.6 (修复：系统通知小窗 LOGO 过期且模糊)

> 来源：2026-09-29 用户反馈（截图）——回复完成通知左上角的 LOGO 是旧版带锤铁砧图且分辨率很低，与当前品牌 LOGO 不符。

- **根因**：`main.ts` 的 `resolveToastLogoSrc()` 只读 `forge-ui/dist/logo-main.png`（vite build 时从 `public/` 拷入）。该文件是 gitignore 的构建产物，本机 dist 停留在换 LOGO 之前的构建，通知就一直弹旧图；且旧图本身只有 64px 级，16px 显示下发糊。
- **改动（`packages/forge-desktop/src/main.ts`）**：`resolveToastLogoSrc()` 改为按序尝试两个候选——先 `forge-ui/src/assets/logo-main.png`（品牌 LOGO 唯一事实来源，1024px 高清，dev 下 dist 过期也不再错），读不到（生产包不含 src）回退 `dist` 产物；全部失败仍返回 null 走字母方块兜底。
- **构建产物刷新**：重新执行 forge-ui `vite build`，`dist/logo-main.png` 已与 `public/` 最新 LOGO 逐位一致（md5 校验）；生产包经 extraResources 打入的也是新图。

## v3.85.5 (调整：思考级别 max 去金环、停脉冲，浅色主题高亮块改白底)

> 来源：2026-09-29 用户反馈（看截图逐条）——①切到 max 时高亮块金环脉冲闪烁先停掉；②max 高亮块外层的金色描边去掉；③浅色主题下高亮块的中灰底难看。

- **改动（`packages/forge-ui/src/components/InstructionInput.vue`）**：
  - 删除 `.level-wrap.is-max .level-pill` 的金色描边环（`0 0 0 1px color-mix(--gold-deep 42%)`）与 `.level-pill.max-sweep` 的金环脉冲动画（`level-pill-pulse` keyframes 一并删除）——金环没了，脉冲（脉冲的对象就是金环）随之整个下线；max 反馈只剩文字金色扫光 + 格子轻弹。
  - 浅色主题新增覆盖 `:root[data-theme='light'] .level-pill { background: var(--background) }`：原 `--surface-active` 中灰（L≈90%）贴在白色浮窗上是一块灰斑，改白底后与 App.vue 项目/任务切换器同款 iOS 分段控件观感（白胶囊 + 浅灰轨道 + `--shadow-sm`）；深色主题维持微亮灰块不变。
  - 浅色主题金字渐变随之改暗色扫（同批用户反馈「白光扫看不清」）：`--gold-fade` 浅色值 `oklch(0.92 …)` 浅灰尾在白底上不可见 → 改深铜 `oklch(0.40 0.07 85)`；新增 `--gold-hi` 扫光高亮带令牌（深色混白提亮 / 浅色混黑变暗），`.lv-max` 常驻五段渐变的中间带从写死 `color-mix(--gold 55%, white)` 换用该令牌。深色主题所有取值不变。
  - max 金色文字（常驻渐变 + 扫光停驻渐变）保留，浅底金字（`--gold: oklch(0.68 0.14 85)`）在白胶囊上可读。
- **e2e（`e2e/thinkingLevel.spec.ts` TLEVEL-E2E-004）**：断言 ③ `level-pill-pulse` 改为高亮块 `animation-name === 'none'`（脉冲下线的回归防线）；文字 `level-max-flow` / 格子 `level-cell-pop` 断言不变。该 spec 5/5 通过。
- **视觉核对**：mock-backend + Playwright 实截深/浅两主题浮窗——深色：max 金字、高亮块无金环；浅色：白胶囊凸起、无灰块、金字可读（临时 spec 与截图已清理）。

## v3.85.4 (改进：max 反馈动画改为「就地金色扫光」，下线悬浮 M A X 文字)

> 来源：2026-09-28 用户反馈——思考级别改成分段滑条浮窗后，「切 max 的金色动画」浮在浮窗上方、飘进输入框正文区压住文字，很不好看。方案对比原型在 `prototypes/thinking-level-max-shimmer-demo.html`（0 现状 / A 就地扫光 / B 浮窗内文字 / C 收起后播 / D 光柱 五方案可切换对比），**A 方案定稿**。

- **根因**：`M A X` 文字是锚在级别胶囊正上方的**外挂层**（`.max-shimmer { bottom: 100% }`）。原选择器点选即收起，胶囊上方就是输入正文区的空白；改成浮窗且选完保持展开后，为不被浮窗盖住而加的 `.is-open { bottom: calc(100% + 12px + var(--level-pop-h)) }` 把它顶到浮窗上方——于是它飘进正文区压住占位符/输入内容，还和触发源断开。控件形态一变，这个外挂层就得重测一次（还要挂 `ResizeObserver` 测浮窗高）。
- **改动（`packages/forge-ui/src/components/InstructionInput.vue`）**：
  - 删除：`.max-shimmer` 元素与样式、`max-text-flow` / `max-in` / `max-out` 三个 keyframes、`--level-pop-h` 及其展开时的实测写入、`levelPopEl` / `levelWrapEl` 两个 ref、`shimmerOn` + `triggerShimmer()`。反馈不再产生任何浮层，也不依赖浮窗高度测量。
  - 新增 `flashMaxCell()`：选到 max 时给 max 档位挂 `.sweep`、给高亮块挂 `.pulse`，950ms 后摘除（重入先摘再挂，确保动画重启）。
  - 新增样式：档位文字包一层 `.level-t`，**扫光渐变挂在文字紧包围盒上而不是整个按钮**——按钮比「max」三个字母宽 2 倍多，渐变铺在按钮上会变成一条比字形宽得多的宽带，看着不像「这几个字被点亮」（原型与实现的第一版差异即出在这里）。`.level-item.on.sweep` 走格子 `scale` 轻弹 0.32s（`level-cell-pop`），`.level-t` 走 LOGO 同款金色渐变 `background-clip: text` 流过 0.9s（`level-max-flow`），`.level-pill.pulse` 走高亮块金环脉冲 ×2（`level-pill-pulse`）。扫光结束后 active 的 max 文字停在金色渐变上（`.level-wrap.is-max .level-item.on .level-t`），与旧 M A X 动画同色系，不突然变回素色。
  - 业务规则不变：`selectLevel` 仍是唯一的动画触发点（加载/重载落出 max 不触发）、乐观更新 + 静默降级、浮窗保持展开。
- **e2e（`e2e/thinkingLevel.spec.ts` TLEVEL-E2E-004）**：断言从 `.max-shimmer` 换成 `.level-item.sweep`，时长窗口 `[2200,3400]ms` → `[850,1300]ms`；新增三条回归——① `.max-shimmer` 恒为 0 且扫光元素**完全落在 `.level-pop` 内**（越出即失败，正是这次的 bug）；② 三个动画名分别为 `level-max-flow`（文字）/ `level-cell-pop`（格子）/ `level-pill-pulse`（高亮块）；③ **扫光渐变的实际宽度必须小于按钮宽度**（即渐变挂在 `.level-t` 文字盒上，而非铺满按钮——这条正是「实现与原型不一致」的回归防线）。帧率 ≥30fps 断言保留。
- **视觉核对**：Playwright 抓真机与原型页面同一时刻（150/400/750/1400ms）帧逐一比对，扫光落点、金色带宽度、格子弹动、高亮块脉冲一致（临时 spec 与对比帧已清理）。
- **文档同步**：`prd/05_model_provider.md`（§3.5 反馈措辞 + AC-MP-014 + 交互描述改为分段滑条浮窗）、`test/05_model/coverage-matrix.md`（U-MP-008 / E-MP-008）「约 2-3s 金色流光」→「约 1s 金色扫光（档位内就地播放，不侵入输入正文区）」。

## v3.85.3 (改进：思考级别切换器改为「分段滑条浮窗 + 水滴高亮」)

> 来源：2026-09-28 用户反馈——文字下拉换挡太慢、要打开才能看全部档位，期望参考 Codex 的分段滑条。原型在 `prototypes/thinking-level-slider-demo.html`（A~E 五方案横向对比，D 方案定稿）。

- **改动（均在 `packages/forge-ui`）**：
  - `InstructionInput.vue`：`.level-menu`（文字下拉列表）→ `.level-pop` 浮窗 + `.level-seg` 横向分段滑条。触发器保持现状纯文字（`.meta-link` + chevron，无胶囊边框），只在末尾加展开指示三角（随浮窗开合旋转）。选完档位浮窗**保持展开**（方便连续换挡），Esc / 点外部收起。
  - 高亮块 `.level-pill` 复刻 `App.vue` 项目/任务切换的水滴果冻机制：不整体平移，而是左右两条边分别动画（`--pill-l` / `--pill-r` 为 JS 实测 active 按钮 `offsetLeft/offsetWidth` 写入的几何），先行边 `240ms cubic-bezier(0.34,1.45,0.64,1)` 带回弹、另一条边 `260ms … 70ms` 追上去，途中被拉成水滴，落位时两头先后回弹；向右滑加 `.fwd` 让右边先行，向左回基态。
  - 几何不猜：展开时下一帧实测贴位（`.no-anim` 免叠一次动画），改挡位带水滴，`ResizeObserver` 监听分段条尺寸（等宽字体异步加载 / 窗口缩放会改档位宽窄）重贴无动画。切模型导致挡位集重建同样走无动画重贴。
  - 键盘：`←/→`（含 `↑/↓`）换挡、`Home/End` 首末档、`Esc` 收起并把焦点归还触发器；`role="radiogroup"` / `role="radio"` / `aria-checked` / `aria-label`（新增 i18n 键 `input.level.aria`）。档位按钮自身不画焦点环（当前位置已由高亮块表达）。
  - `max` 金色联动：`.level-wrap.is-max` 令高亮块加金环、当前档位文字转金（`--logo-gradient-accent`）。`M A X` 流光动画在浮窗展开时上移到浮窗上方（`--level-pop-h` 为实测浮窗高，不靠魔法数字），保持「切 max 有庆祝动画」。
  - 业务规则不变：`availableLevels` 仅 `off` 时隐藏入口、推理模型只剩 `max` 仍显示、会话级乐观更新 + 草稿态回显全局默认、切 max 播放流光（E-MP-008 行为未回退）。
- **验证**：`e2e/thinkingLevel.spec.ts` 选择器随 DOM 迁移（`.level-menu .menu-item` → `.level-seg .level-item`），新增 TLEVEL-E2E-005 覆盖：高亮块几何与 active 档位误差 ≤1px、向右滑行中实测拉伸比 >1.15（真水滴）、`←/→`/`Home`/`End` 换挡、`Esc` 收起并归还焦点、`is-max` 金色态。回归：该 spec **5/5**、forge-ui 单测 **294/294**、`vue-tsc` 0 错；真机（mock bridge，1280×820）暗/亮双主题目检：暗色高亮块改用 `--surface-active`（与 `.view-seg::before` 同令牌）后与项目/任务切换器观感一致。
- **踩坑**：① 浮窗不再随选档关闭 → `M A X` 动画文字被浮窗盖住（若直接跳过动画则 `E-MP-008` 行为回退），改为按实测浮窗高上移；② 等宽字体异步 swap 后档位宽窄变化，`--pill-*` 变陈旧（实测偏 1.3px），加 `ResizeObserver` 重贴；③ `.level-seg` 不能挂 Vue `:class` 绑定（`patchClass` 会整串覆写 `className`，冲掉 JS 侧加的 `.fwd/.no-anim`），故这两个类一律命令式切换。

## v3.85.2 (修复：启动 FORGE 字样「闪一下」+ 接管新会话时「跳一下」)

> 来源：2026-09-27 用户反馈两条——①「app 加载页的 FORGE 字样会闪一下」；②「加载完成跳到新会话时，forge 字样会调整一下高度，这个调整过程用户能明显感知，就是跳了一下」。

- **根因（四处，全部在启动三段接管 splash → BootWelcome → 正式 UI 的接缝上）**：
  1. **入场动画重放**：`BootWelcome.vue` 的 `.boot-logo` 带 `boot-fade-in 0.4s`（opacity 0→1 + 下移 6px），而 splash 上的字标是**静态在场**的——Vue 挂载替换 `#app` 的瞬间，屏上已有的 FORGE 消失并从零淡入 = 「闪一下」。违反 index.html 写死的不变量「视觉必须与 BootWelcome 完全一致，接管无缝」。
  2. **两份不同的字标 URL**：splash 引用 `public/logo-wordmark-on-*.png`（且为绝对路径 `/logo-…`），BootWelcome/LandingHero/ConversationView `import` 的是 `src/assets/` 下**另一份同名文件**——交接时新 URL 重新拉取解码，`height:auto` 下解码前盒子塌 0。附带：prod 是 `base:'./'` + `loadFile`（file://），绝对路径在打包版 splash 直接裂图只剩 alt。
  3. **boot 期假 LandingHero 闪现**：门闩放行时 `projects` 恒为空数组（`loadProjects` 是放行后才发的异步 IPC），**有项目的用户每次启动都会先挂载零项目落地页**（字标几何 A），project 落地后换成会话空态 hero（几何 B）——同一枚字标 ~300ms 内被摆到两个位置，即「调整了一下高度，跳了一下」。
  4. **字标尺寸三处不一致**：splash/BootWelcome `300px` vs LandingHero/conv-hero `min(40cqw,320px)`（常规窗口恒 320），交接时尺寸还会变一次。
- **修复（均在 `packages/forge-ui`）**：
  - `index.html`：字标改相对路径 `./logo-wordmark-on-*.png`（修 prod 裂图）+ 显式 `width=320 height=42`（PNG 357×47 等比，杜绝解码塌高）；`splashReady` 回执前必须等两张字标 `img.decode()`（300ms 兜底超时，与主进程 2500ms show 超时两层互不替代）——主进程 show 出的第一帧必带 FORGE。回执时落 `window.__forgeSplashNotified` 观测位。
  - `BootWelcome.vue`：删 `boot-fade-in` 动画与 keyframes；字标改 `BASE_URL + 'logo-wordmark-on-*.png'`（dev '/'、prod './' 与 splash 解析到同一资源）；宽度统一 320。
  - `App.vue`：新增 `projectsLoaded`（`loadProjects` **finally** 置位，报错/零项目同样放行，不成死门）；正式 UI 挂载条件收紧为 `formalUiReady = bootReady ∧ projectsLoaded`（首拉含 openProject 落地，ConversationView 首帧即终态，boot 期不再闪现落地页）；放行后 BootWelcome 改 fixed veil **淡出 200ms** 再卸载（400ms 超时兜底卸载，reduced-motion 直落），把切页硬切变成连续过渡。
  - `ConversationView.vue` / `LandingHero.vue`：字标切同一 public URL + 显式宽高；hero lift 的 ResizeObserver 增观测 `inputWrapRef`（models 异步回填等推动输入框长高时字标随重测，不再漂移）。
  - `src/assets/logo-wordmark-on-*.png` 副本**保留**（6 个原型页直接引用该路径，删则破坏原型同步）。
- **验证（红→绿，非推断）**：RED 基线先在旧代码实测复现——HANDOFF-001 抓到 boot 期 `.landing-hero` 闪现、HANDOFF-002 抓到 `boot-fade-in` 在场、SPLASH-005 抓到无 decode 门。新增 `e2e/bootHandoff.spec.ts` 4 条（假落地页不复活 / BootWelcome 无动画且字标 320 = hero 档 / 接管后 veil 必卸载且屏上只剩一份字标）+ `bootSplash.spec.ts` 扩 BOOT-SPLASH-005（回执在解码后 + 相对路径 + 显式占位）。回归：boot 相关 5 个 spec **16/16**、forge-ui 单测 **294/294**、`vue-tsc` 0 错；`vite build` 产物复核 `dist/index.html` 字标为相对路径 + 显式宽高、bundle 内三处 `BASE_URL` 字标引用在场。全量 e2e **122 passed / 13 failed**：boot 相关 16 条全绿；13 条失败逐条归属核对，全部落在本期未触碰的面——branchBadge ×2 / mw-restore ×2 / queue（QC-001 队列项渲染、QC-003 停止回填）/ session 树排序 / todoPanel 009b 遮挡 / conversationHistoryLocate / subagent 结果用量 ×2，即 v3.84.x 条目记录的**存量挂清单**（HEAD 干净基线对照验证过）叠加当前在途改动（InstructionInput 队列态、压缩横幅删除、msg-brand 字标接管、D 档底色）；`__repro-dark-d`、`__repro-subagent-bar` 为在途采样的 repro 草稿。剥离复跑（仅这 7 个 spec 单独跑）失败集合逐条一致，非负载抖动。真机 dev/打包各启动一次由用户目检。

## v3.85.1 (修复：压缩完成后底部横幅残留)

> 来源：2026-09-27 用户反馈两条——①自动压缩后「上下文已压缩（减少 81%）」横幅在输出期间一直残留在消息流底部；②「压缩了多少不需要显示，因为上面还有一个上下文已压缩的横幅（内联分隔条）」。

- **结论**：底部常驻完成横幅与两处反馈重复——压缩点位置已有内联「上下文已压缩」分隔条（v3.84.0 CV-S07 口径），减少百分比与 token 变化已在瞬时 toast 里（PRD 交互口径本就是 4~5s 瞬时提示）。故**删除完成态常驻横幅**，仅保留压缩中的「正在压缩上下文…」进度条。
- **改动（均在 `packages/forge-ui`）**：
  - `composables/useCompactBanner.ts`：状态收敛为「压缩中」布尔 Map（`sessionId → true`），删 `markDone`/`getBanner`/`CompactBannerState`，新增 `isCompacting`；`compactReductionPct` 保留（toast 文案仍在用）。
  - `components/ConversationView.vue`：横幅只在压缩中渲染（`compactingNow`），完成即卸载；样式选择器同步收敛。
  - `components/InstructionInput.vue`：手动压缩成功路径与 `conversation.compacted` 事件改为 `clearCompactBanner` 收尾（原 `markDone`）。
  - `i18n/domains/chat.ts`：删无引用的 `chat.contextCompactedReduction`（zh+en）。
  - `e2e/contextCompact.spec.ts`：手动/自动压缩两例改断言「完成后 `.compact-banner` 计数为 0」，头部注释同步口径。
- **验证**：`@forge/ui` typecheck 0 错、单测 294 过 / 0 挂。e2e 需 Playwright 浏览器补跑（同 v3.84.0 待办）。

## v3.85.0 (修复：流式收尾帧底部跳一下)

> 来源：2026-09-26 用户反馈「AI 输出完了之后对话框底部会跳一下」。e2e 探针实测定位根因后按方案 A（高度过渡）修复。

- **根因（实测，非推理）**：不是钉底失败——`onConvResize` 的补钉底在 ResizeObserver 回调里逐帧同步（`dScrollH == dScrollTop` 恒成立）。真凶是**收尾帧底部区块构成的一次性变化**：`.conv-thinking` 思考指示行随 `v-if` 卸载（实测 39px + flex gap 16px）、`.msg-footer` 消息底栏同帧挂载（实测 17px + margin-top 8px），净 **−30px 一帧完成**，滚动虽同帧跟随，视觉上就是整段对话内容「跳一下」。输入区全程不动；`scrollbar-gutter`、终态补落位稳定期两个方案经改前改后各 6 次实测均无对应缺陷（已回退，见知识库）。
- **改动（方案 A：~160ms 高度过渡）**：
  - `packages/forge-ui/src/components/ConversationView.vue`：`.conv-thinking` 包 `Transition :css="false" @leave`，**rAF 逐帧显式赋值**收拢 height/padding/opacity，按有无相邻兄弟用负外边距等量抵消将消失的 flex gap，末帧零尺寸后才 `done()` 卸载。
  - `packages/forge-ui/src/components/MessageCard.vue`：`.msg-footer` 包 `Transition :css="false" @enter`，从 0 高/0 透明/0 外边距展开到自然尺寸，结束后清内联样式交还 CSS（基础 opacity 0.6）。两处 `SETTLE_MS=160` 保持同帧启动、同步完成。
  - `prefers-reduced-motion` 与无 `matchMedia` 环境（单测）直接完成不动画。
- **关键坑（探针两次实测才发现）**：`.conv-thinking` 有上下 padding 各 10px，**box-sizing:border-box 下渲染高度不能低于 padding 之和**（内容盒钳到 0 为下限）——只动 `height` 必卡死在 20px，残余 19px 在卸载帧一次性跳出；CSS transition 版与 rAF 版冻在同一 20px，证明是布局钳制而非动画引擎问题。修法：padding 与 height 同比例收拢。
- **验证**：探针 `e2e/__repro-stream-end-jump.spec.ts --grep "repro L"` 实跑 2 次：`think` 39px→0 连续收拢、footer 0→17px 同步展开、卸载帧位移 ≈0、单帧最大 ≈11px（easeOutCubic 起步，修复前单帧 −30px）；`@forge/ui` typecheck 0 错、单测 **294 过 / 0 挂**。
- **文档**：PRD 03 CV-S02 业务规则补「收尾帧过渡」+ 新增 **AC-CV-054**；测试文档同步 **E-CV-030**（`docs/test/03_conversation/{coverage-matrix,e2e}.md`）；知识库 `docs/knowledge/stream-end-bottom-jump.md` 追加修复记录与两个布局坑；本条目。
- **待办**：真实 pi 会话复测（合成场景未覆盖 SuggestionChips / 压缩横幅 / 工具卡收起等同帧挂载的叠加来源）；截图证据补录。

## v3.84.0 (修复：下一步建议抢占一轮 + 压缩后历史丢失)

> 来源：2026-09-26 用户反馈两条——①「AI 输出完了之后会拼命的选择第一个继续下探，而不是让我看」；
> ②「压缩完了之后之前的历史消息没了」（附压缩后的会话截图）。两条都是 forge 侧口径问题，pi 不动。

- **修复 1 · 下一步建议不再抢占一轮（suggest_next_steps）**：
  - 根因：`suggestNextSteps()` 只返回 `content/details`，缺 pi 的**轮次收束信号**。pi 在**每个工具批次后默认补跑一次 LLM 调用**，模型手里只剩自己刚列出的建议、又没有新用户输入，于是顺势开工第 1 条——观感就是「不等人，闷头往下钻」，还多花一轮 token。
  - 改动（`packages/forge-extensions/src/suggestNextSteps/extension.ts`）：成功路径返回 `terminate: true`（pi 见此跳过补跑，本轮结束改由用户点选驱动）；**拒参路径不带**，保留模型改参重试的空间。guidelines 4→5 条（新增末条「NEVER start any of these steps yourself」），tool description 补「This call ENDS your turn」。
  - 易错点：`terminate` 只在**同批次全部 finalize 结果都 terminating** 时生效，所以「作为最后一个动作**单独**调用、不与其他工具并批」必须保留（一并写入第 4 条 guideline），否则信号被同批非终止结果吃掉。
  - 验证：`@forge/extensions` **65 过 / 0 挂**（新增 3 例：合法→terminate / 非法→不带 / execute 透传口径一致，guidelines 计数锁 5）。
- **修复 2 · 压缩不再抹掉界面历史（CV-S07 口径修正）**：
  - 根因：`loadPiSessionHistory` 用 `manager.buildContextEntries()`——那是**已应用压缩的模型上下文视图**，压缩点之前的条目被换成摘要；再加上主循环 `entry.type !== 'message'` 又把 `compaction` 条目本身跳过，结果**旧消息和摘要同时消失**（"历史没了"是用户侧的实感）。磁盘 JSONL 里条目一条没删（压缩只是 append 一条 compaction），丢的是读法。
  - 口径（写进 PRD）：**压缩只替换喂给模型的上下文，用户看到的 transcript 必须完整**，压缩点用一条分隔条标记。
  - 改动：
    - `packages/forge-desktop/src/pi/loadPiSessionHistory.ts`：改走 `getBranch()`（叶子→根全量分支）；`compaction` 条目落成 `{ role:'system', content:摘要, ts, compacted:true }` 插入原位。探针实测两 API 差异：`getBranch = m1|m2|compaction|m3|m4`，`buildContextEntries = compaction|m2|m3|m4`（m1 被抹）。
    - `packages/forge-ui`：`types.ts` 加 `compacted?`；`useSessionConversation` 展示项新增 `compaction-divider`（位于压缩前后之间）；`MessageListItem` 渲染 line+文案分界条与**可展开摘要**（两行钳制，点击展开）；i18n 新增 `chat.compactionSummaryExpand/Collapse`（zh+en）。
  - 验证：`@forge/desktop` **314 过 / 0 挂**（新增 3 例：压缩前消息仍在 / 标记恰好 1 条且带摘要与位置 / 未压缩会话无标记）；`@forge/ui` **294 过 / 0 挂**；desktop+extensions+ui 三包 typecheck **0 错**。
  - 文档：`docs/prd/03_conversation.md` CV-S07 新增「历史口径」业务规则 + 改写自动压缩的反馈条 + 新增 **AC-CV-052/053**；`docs/api/03_conversation.md` queryHistory 补「压缩分隔标记」字段说明、重写 `conversation.compacted` 的 UI 契约；测试文档同步 **U-CV-026 / E-CV-029**（`docs/test/03_conversation/{coverage-matrix,e2e}.md`）；本条目。
  - **待办**：新增 e2e `E-CV-029`（`e2e/contextCompact.spec.ts`）本机未安装 Playwright 浏览器（无 `~/.cache/ms-playwright`）**未实跑**；改动涉及主进程读取路径，`Electron 真机验收`压缩后的历史完整性与分隔条观感后再收口。

## v3.83.0 (功能：Git Bash 自动识别与 shellPath 自愈)

> 来源：2026-09-26 用户反馈——shell 横幅直接报「Shell 不可用」并要求用户自己去 `settings.json` 填 `shellPath`，问「自动识别 Git Bash 可以做到吗，然后填到配置中，而不是要用户自己做配置这件事」。承接 v3.78.x shell 健康探测（从"告诉用户哪里坏了"到"主进程自己修好"）。

- **主进程（forge-desktop）**：
  - 新增 `src/pi/gitBashResolver.ts`：零 pi 依赖的 Git Bash 候选链（纯 fs + child_process，单测可直接跑）。按 ① `where git.exe` **反推安装根**（对每个 git.exe 逐级上溯试 `<dir>\bin\bash.exe`、`<dir>\usr\bin\bash.exe`，三级覆盖 `cmd\git.exe` 与 `mingw64\bin\git.exe` 两种形态，不依赖目录名约定）→ ② 注册表 `HKLM|HKCU\SOFTWARE\GitForWindows` 的 `InstallPath` → ③ 常见位置（`ProgramFiles` / `x86` / `LOCALAPPDATA\Programs` / scoop）→ ④ `where bash.exe` 的顺序解析；每级都过 `usable()` = 文件真实存在 **且** 非 WSL 占位（`isWslStubBash` 判定扩到 SysWOW64），PATH 上「占位在前、真 bash 在后」时逐个过滤取真 bash。全部候选来源可注入（`platform/env/exists/findOnPath/registryInstallPath`）。
  - `src/pi/shellProbe.ts` 新增 `ensurePiShellPath()`：探测失败 → 解析 Git Bash → 经 pi `SettingsManager.setShellPath()` + `await flush()` 写进 `<agentDir>/settings.json`（合并写，`packages`/`models` 等既有字段不丢）→ **复探确认**后才回 `ok=true + autoFixed=true`；解析不到或写失败一律返回原异常（不谎报修复成功）。`probePiShell` 保持纯探测不变。
  - `main.ts` 启动链：`splash 上屏之后、createForgeCore 之前` await 一次自愈——修好的 shellPath 在首个 pi 会话创建前就落盘，用户全程无感（横幅根本不出现）；失败不拦启动。成本可控：`probePiShell` 先读 settings.json，正常机器直接返回，只有真不可用才 spawn。`IPC_SHELL_PROBE` 改走 `ensurePiShellPath`（运行期兜底：装完 Git 点「重新检测」即可自愈）。
  - `ipc-contract.ts`：`ShellProbeResult` 的 ok 分支加 `autoFixed?: boolean`（＝本次是自动写配置后复探恢复的，配置刚落盘、已存在会话仍持旧解析结果）。
- **前端（forge-ui）**：`useShellHealth` 增加 `autoFixed` / `busy` / `reprobe()`（重测绕过首挂载幂等闸门，探测中禁按钮）；对话区横幅三态——**自动修复成功**（`autoFixed`，muted 色提示「已自动识别 Git Bash（路径）并写入配置，重启应用后新会话生效」）、**仍不可用**（原错误色 + 「重新检测」+「打开配置文件所在目录」双入口）、正常（无横幅）；i18n 新增 `chat.shellReprobe/Reprobing/AutoFixed` 并改写 `chat.shellFixHint`（中英全键，`sb-actions`/`sb-ok`/`.sb-fix:disabled` 样式同源）。
- **文档**：新增 `docs/knowledge/git-bash-autofix.md`（+ index.json 登记）记录候选链、时机纪律与五个易错点；本条目。
- **真机验证（本机 Windows + Git 装 `<Git 安装目录>`，PATH 只有 `<root>\cmd`）**：确认旧链路三级全落空的根因（PATH 里没有 `bin\bash.exe`），新链路由 `where git.exe` 反推出 `<Git 安装目录>\bin\bash.exe` 并成功合并写进 `<userData>/agent/settings.json`（`packages` 7 项原样保留），复探 `ok=true`。
  - 过程中踩到并加固：**落盘前 `path.normalize`**。候选若带重复分隔符（如 `D:////work////Git////bin////bash.exe`），Windows 视作合法路径（`existsSync` 通过、连复探也通过），但 spawn 行为不稳——属于「看起来修好了、实际还是坏的」一类最难查的配置；补单测锁住。
- **验证**：新增 `test/pi/gitBashResolver.test.ts` 10 例（候选链全部依赖注入驱动，不依赖测试机装没装 Git）+ `shellProbe.test.ts` 追加 5 例（已可用零副作用 / 解析不到不动配置 / 修复成功且 packages 不丢 / 候选路径形态不规范须规范化 / 候选不可用不谎报）；`@forge/desktop` 311 过·0 挂·1 skip，`@forge/ui` 294 过·0 挂，两包 typecheck 0 错。

## v3.82.0 (功能：模块 11 Git 提交与推送)

> PRD：docs/prd/11_git_commit_push.md（2026-09-23「开工」，视觉/交互严格对齐 prototypes/terminal-git-prototype.html 定稿 demo）。

- **后端 4 RPC（forge-core/forge-desktop）**：
  - `git/getStatus|commit|push` 落 `forge-core/src/git/gitService.ts`（execFile git CLI，写操作 30s 超时）：getStatus 聚合 porcelain v1 + numstat（含未跟踪、二进制安全、unborn 走 `--cached` 基线）；commit 支持 `includeUnstaged`（勾=`add -A`），服务端双保险拒绝空暂存（AC-11-07）；push 自动 `-u origin <branch>`（无 upstream 时）。错误码 **6006 提交 / 6007 推送**，失败信封带 git 原始 `data.stderr`。
  - `git/generateCommitMessage` 落 `forge-desktop/src/git/commitMessageService.ts`（**单次 OpenAI 兼容 chat/completions，非 agent**，TD-GC 口径）：provider 解析链 = 会话模型→全局默认→models.json（keychain 解密，apiKey 不落日志）；diff 上下文 = 全量文件清单 + 每文件前 40 行 + 30k 字符预算（TD-GC-03）；语言随渲染层 `lang`；错误码 **6008**。
  - 校验：forge-core 400/400（git 真实仓库临时目录 24 例）、forge-desktop typecheck+单测过；`ipc-contract.ts`/`bridge.ts` 双白名单 +4。
- **前端（forge-ui）**：`GitCommitDialog.vue`（App 根常驻，`useGitCommitDialog` 模块级单例开合，同 useToast 套路）——ExitConfirmDialog 视觉骨架 + demo `.dlg-*` 控件（分支条 secondary 底、绿实心勾选框、无边框 AI 胶囊按钮、黑色主按钮暗色主题走 primary）；双入口=状态行「⊙ 提交或推送」meta-link + BranchBadge 浮窗分隔线下「提交或推送…」（后者经 BranchBadge `git-repo` 事件与非 git 项目对齐不渲染）；busy 禁用沿用 AC-PM-016；`stagedEmpty && !includeUnstaged` 或无变更 → 提交/提交并推送禁用 + 单行提示（推送独立可用）；提交中三按钮+关闭全禁用；失败（6006/6007/6008）弹窗内展示原始 stderr **不关窗**（BranchBadge 6001 模式）；提交并推送成功只出一条合并 toast；AI 生成 disabled+spinner、结果覆盖输入框。i18n 新域 `domains/git.ts`（zh+en 全键）；`mock-bridge.ts` 内存实现 4 方法（stagedEmpty 演示态 + `__fail__` 提交钩子失败模拟）。
  - 验证：forge-ui typecheck 0 错、289/289（④ 删 4 条 isProjectBusy 单测后）、浏览器 mock 双入口/中英双查/成功·失败·禁用·推送·Esc 全链路通过。**待办**：Electron 真机验收（主进程有改动需重启 dev app）。
  - 真机反馈修复（2026-09-23 截图，edu-community 实链路）：① 去掉「没有待提交的变更」提示（键删除，仅保留暂存区为空勾选提示）；② footer 三按钮与勾选 label 锁单行（nowrap+shrink-0，en 放不下时整组换行右对齐），460px 实测单行不再挤成竖排；③ AI 生成按钮图标由放射状「加载感」星形换成 sparkles 四角星；④ **busy 粒度修正（用户拍板）**：分支徽标/提交入口禁用只看**当前会话自身** streaming，同项目其他会话执行中不再锁本会话（不同会话可以提交不同的代码）——`gitBusy` prop 链（App projectBusy/Canvas isProjectBusy）整体拆除，InstructionInput 由既有 `sessionStatus` 派生；`isProjectBusy` 纯函数与其 4 条单测删除；AC-PM-016/AC-11-13/GC-S06 文档口径同步；⑤ 提交/推送执行中可见反馈（用户：「卡住不知道什么情况」）：进行中的那个 footer 按钮换成 spinner+「提交中…/推送中…」（commit-push 走两阶段文案 提交中…→推送中…，`phase` ref 驱动），其余按钮照常禁用；i18n +`git.doingCommit/doingPush`（zh+en）；`mock-bridge` git/commit·git/push 加 1.2s/1.8s 人工延迟，浏览器 dev 可观察进行中态；⑥ **AI 生成空内容加固（forge-desktop，需重启 dev app）**：真机 MiniMax-M3 点「AI 生成」报「模型返回空内容」——`max_tokens` 300→1024（思考型模型 reasoning 吃预算）、HTTP 200 + `base_resp.status_code≠0`（MiniMax 网关形态）识别为 provider 业务错误透传码与消息、正文空但有 `reasoning_content` 单独文案「只输出了思考内容没有正文」、空内容分支打形状诊断日志（model/finish_reason/content 类型/reasoning 字符数，不记内容）；`docs/api/11_git_commit_push.md` §4 同步；单测 +2（base_resp/reasoning 形态）+成功用例锁 max_tokens=1024，forge-desktop 284 过/0 挂/1 skip；⑦ 弹窗副标题加**待提交/待推送计数**（用户指定，随「包含未暂存」勾选变化）：`git/getStatus` 响应 +`stagedCount`（porcelain X 列判据同 stagedEmpty，不勾时的待提交数）+`unpushedCount`（`diff --name-only upstream...HEAD` 行数，无 upstream/detached/无 HEAD 为 null 即 UI 不显示）；`GitStatusInfo` 双端类型同步；弹窗 `.dlg-counts` 纯前端派生（勾=fileCount，不勾=stagedCount，零重查）；i18n +`git.statCommit/statPush`；forge-core 真仓库测试 +1（unpushed 全周期：null→0→2→push→0）+stagedCount 断言 2 条，401/401；mock/浏览器实测勾选切换「待提交 8 ↔ 0」联动通过；`docs/api/11` §1 字段表同步。**口径修正（2026-09-24 真机反馈：本地新分支提交 4 文件未推送却不显示待推送）**：原实现「无 upstream → null」把最该提示的场景漏掉了；改为三级判据——有 upstream 比 upstream、无则比 `origin/<分支>`、分支从未推送则数 `HEAD --not --remotes`（本地独有提交涉及文件，去重）；踩坑：零远端跟踪引用时 `--not --remotes` 会吞掉隐式 HEAD 输出为空，须显式给 HEAD；仅无远端/detached/无 HEAD 才 null。真仓库（forge dev-v0.2.0，upstream 在）实测 10 与裸 git 对拍一致；core 测试改写为三级判据全周期（1→0→2→0→新分支 1），401/401。
- **文档**：新增 `docs/api/11_git_commit_push.md`；`docs/api/index.md`（6006/6007/6008 + 模块行）、`docs/overview.md`、PRD 11 状态同步。

## v3.81.0 (文档：模块 10 内嵌终端 / 模块 11 Git 提交与推送 PRD 定稿)

> 口径来源：2026-09-23 对齐讨论 + `prototypes/terminal-git-prototype.html` demo 三轮验收（终端面板形态、弹窗入口收敛、AI 生成按钮样式、连体 tab）。两模块均**待开工**，无代码变更。

- 新增 `docs/prd/10_embedded_terminal.md`：底部面板（非覆盖层）+ 多 tab；新 tab cwd 自动取当前会话项目根、已开 tab 不随项目切换（D2 混合口径）；完整交互终端 xterm.js+node-pty（TD-TM-01 推荐 @lydell/node-pty 预编译回退，**spike 为开发第一步**）；用户终端与 agent bash 两套独立；数据流走事件下行+invoke 上行复用现有 IPC 治理。
- 新增 `docs/prd/11_git_commit_push.md`：全量提交语义（用户拍板砍掉"仅本会话"，不建变更账本）；弹窗=ExitConfirmDialog 视觉模式，双入口（状态行「提交或推送」+分支浮窗），无文件清单无 diff 统计（D5）；「包含未暂存变更」勾选（勾=add -A+commit，不勾仅暂存区且空时禁用+服务端拒绝）；AI 生成=主进程单次 OpenAI 兼容 chat/completions（复用 models.json provider 与 keychain 解密，diff 截断 30k，语言跟随 app locale）；push 失败弹窗内 stderr 回显（BranchBadge 6001 模式）；busy 禁用沿用 AC-PM-016 语义；新增 git/getStatus·commit·push·generateCommitMessage 四 RPC。
- `docs/prd/index.md`、`docs/overview.md` 模块表同步 10/11 两行。

## v3.80.0 (功能：UI 国际化（模块 08）+ Skill 管理（模块 09）)

> PRD：docs/prd/08_ui_i18n.md、docs/prd/09_skill_management.md（2026-09-22 用户「开工」批准后按 08→09 顺序交付）。

- **模块 08 · UI 国际化（已完成）**：自研轻量 composable（零新依赖，不引 vue-i18n），仅覆盖 App UI 静态文案（AI 回复内容不翻译）。
  - 基础设施：`forge-ui/src/i18n/`（`index.ts` 提供 `useI18n().t(key, vars)` + `{name}` 插值 + zh 缺键回退；`zh-CN.ts` 为键集事实来源 `MessageKey`；字典按域拆 `domains/*.ts`，键名前缀即域名禁止跨域重名）。
  - 全量迁移：28 组件 + utils 硬编码中文 → `t()` 调用；`en.ts` 合并字典允许缺键（回退 zh，逐批补齐纪律）。
  - 三态偏好：zh-CN / en / system（跟随 `navigator.language`），localStorage `forge.locale` 持久化；设置页「通用」Tab 语言切换器即时生效。主进程零改动。
  - 验证：forge-ui `vue-tsc` 0 错、单测 293/293（含 `i18n.test.ts` 键集/插值/回退断言）、浏览器三态切换验收通过。
- **模块 09 · Skill 管理（代码交付，真机验收待确认）**：设置页「关于」Tab 版本更新分区下方新增「Skills」分区——查看（全局/项目两组 + 真实根路径徽标 + 异常与冲突折叠区）、导入本地文件夹、模板新建、删除。
  - 后端 `forge-desktop/src/pi/skillService.ts`（纯 TS，Electron 经端口注入）：`skill/listSkills|importSkill|createSkill|deleteSkill` 四方法并入 forge-core methodTable；枚举复用 pi `DefaultResourceLoader`（口径 == agent 实际加载，TD-SK-01），pi 静默跳过的非法目录补**影子扫描**以 warning 如实上报（AC-09-02）；同名冲突走 **4090 确认协议**（`data.conflictPath` → UI 弹确认 → `overwrite:true` 重调，旧目录先入回收站，TD-SK-03）；删除/覆盖统一 `shell.trashItem` 优先、失败回退永久删除并回报 `trashed:false`（TD-SK-04）；写目标固定 `<agentDir>/skills` 与 `<project>/.agents/skills`（TD-SK-05）；containment：直接子目录 + realpath 复核父目录 + 符号链接指向复验，越界 1001（AC-09-11）；导入临时目录 + rename 原子落位、失败清理不留半个 skill。零重载/零通知（TD-SK-06），新会话与下次查询自然生效。
  - IPC 契约：`ipc-contract.ts` ForgeMethod +4；类型经 **type-only re-export** 暴露（不把 pi SDK 拉进 preload 打包）。preload 无运行期方法白名单，零改动；目录选择/打开目录复用既有 `dialog.selectDirectory` / `shell.openPath`。
  - 前端 `SkillsSection.vue`：4090 为正常分支不适用 `call()` 抛错语义 → bridge 新增 `invokeRaw<T>()` 原样返回信封；确认/删除/新建弹窗 Teleport 到 body（规避设置页祖先 transform 裁剪 fixed 遮罩）；文案全走 i18n（`domains/skills.ts` zh+en）。`mock-bridge.ts` 内存实现四方法（含 4090/overwrite/trashed 协议）供浏览器 dev 预览。
  - 验证：forge-desktop 单测全套 **272 过/0 挂/1 skip**（新增 `test/pi/skillService.test.ts` 15 例，覆盖 AC-09-01/02/05/06/07/08/09/11/12）、tsc 0 错；forge-ui typecheck 0 错、293/293；浏览器 mock 链路交互验收通过（列表分组/新建/同名冲突覆盖/删除 toast/导入/导入冲突取消/项目级落 `.agents/skills`/非法名保留输入报错）。**待办**：Electron 实应用真实链路 + Windows 回收站实测（AC-09-10）后翻 09 状态为已完成。
  - e2e 回归修复（i18n 交付的连带账）：Playwright 默认 `navigator.language=en-US` + 语言偏好 `system` → 整页英文渲染，打爆全部中文文本选择器（settings 8 条、subagent/tooltip/todoPanel 等约 30 条）。修法：`playwright.config.ts` `use.locale='zh-CN'`（测试环境钉死中文，语言切换本身仍由设置页用例覆盖）。另修复 2 条**存量挂**（非本期引入）：`smoke` 断言的 `.workspace-brand` 文字品牌位已在 757f328 换成 logo 图（改断言 `.tb-logo` 可见）；`updater` E-IN-001/002 期望 `0.2.0` 而版本行 551e6d7 起按设计渲染 `v0.2.0`（期望补 `v` 前缀）。修复后 settings+updater+smoke 全绿。全量套件 **106/117**：剩余 11 条挂经 HEAD 干净基线 worktree 对照跑验证为**逐条一致的存量挂**（repro 草稿用例、bootSplash-004 splash svg、landingHero `.landing-wordmark`、branchBadge ×2、mw-restore 几何 ×2、queue QC-003 停止回填、session E-SM-001 树排序、todoPanel 009b hero 遮挡、conversationHistoryLocate），归属近几笔已提交的 UI 重构（logo/TitleBar/hero），与本期 08/09 无关，留待对应改动方修期望值。
  - 文档：新增 `docs/api/09_skill.md`；`docs/api/index.md`（4090 码 + 08/09 模块行）、`docs/prd/index.md`、`docs/overview.md` 状态同步。

## v3.79.0 (需求：首装可选安装目录（NSIS 向导）、默认暗色主题、模型编辑弹窗化)

- **需求 1 · 首装选安装位置（三轮迭代）**：
  - 第一版（被否定）：保留 `oneClick:true`，`build/installer.nsh` 的 customInit 在「非静默 + 无 --updated + 注册表无历史目录」时 `nsDialogs::SelectFolderDialog` 弹目录框。用户反馈：「正常都是安装什么，默认在什么目录下安装，可以自定义安装，而不是打开直接就是个选择窗」——裸弹选目录框不是标准安装体验。
  - 最终版：改用官方**向导模式** `oneClick:false` + `allowToChangeInstallationDirectory:true`（首装/重装显示「选择安装位置」页，默认目录预填、可「更改」）。更新零点击靠三处配合补齐：目录页由模板 `skipPageIfUpdated` 跳过（electron-updater 恒传 --updated）；「安装模式」页由 `customInstallMode`（`$isForceCurrentInstall="1"` → PRE Abort，forge 恒 per-user 该页纯噪音）跳过；结束页由 `customInstall` 在 `--updated + --force-run` 时复刻 oneClick 收尾（HideWindow + 拉起应用 + quitSuccess，不进结束页）。
  - 编译期实测修正两处：① `!insertmacro StartApp` 与模板静默收尾分支的 `Var startAppArgs` 撞名（variable already declared）→ 内联 `${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "--updated"`；② 模板 `!ifmacrodef customInstallmode` 与 `customInstallMode` 大小写不一致——makensis 3.0.4.1 实测宏名大小写不敏感，钩子有效。installer.nsh 保持 UTF-8 BOM（NSIS 3 无 BOM 按 ANSI 读，中文注释乱码）。
  - **第三轮反馈（2026-09-19）· 目录页文案补「自动补 forge 子目录」说明**：真机确证官方 `instFilesPre` 在点击「安装」瞬间把不以 forge 结尾的路径自动补 `\forge`（选 `D:\软件\` → 实装 `D:\软件\forge`），但目录页输入框预览看不到，用户误以为装进所选路径本身。用户选定方案：只加静态提示文案、不改行为。做法用 MUI2 官方扩展点 `!define MUI_DIRECTORYPAGE_TEXT_TOP`（installer.nsh 内、BUILD_UNINSTALLER 守卫下），文案 = SimpChinese 默认文案 + 一行提示；代价是该 DirText 原文不走 LangString，全语言统一显示中文（面向中文用户，有意接受）。**踩坑证伪**：先前尝试 `MUI_PAGE_CUSTOMFUNCTION_SHOW` 挂 SHOW 钩子运行时读 static 追加——编译期确认目录页消费了该 define（Pages.nsh 首次消费即 !undef + warning-as-error 证明 Call 已生成），但真机弹窗/日志双探针均无触发：**NSIS 3.0.4.1 内建 directory 页运行时不派发 SHOW 回调**，此路死，勿再尝试。验证：真机 dump 目录页 static 已含提示行；`installerConfig.test.ts` 增至 4 条（新增文案断言 + 反向守卫：禁 SHOW 回退、禁诊断代码残留）。
  - **验证**：`npm run dist` 出包成功（building target=nsis oneClick=false perMachine=false）；零点击更新真机模拟——`forge-0.1.9-x64-setup.exe --updated --force-run`（electron-updater 的确切参数组合）exit 0、全程无页面停留、装完 forge.exe 自动拉起（`%LOCALAPPDATA%\Programs\forge`）。契约测试 `test/pi/installerConfig.test.ts` 重写为 4 条：向导配置断言（oneClick=false / allowToChangeInstallationDirectory=true / perMachine=false / runAfterFinish=true）、installer.nsh 更新守卫断言（isUpdated+isForceRun 收尾、BUILD_UNINSTALLER 包裹）、目录页文案断言（TEXT_TOP + 提示行 + 禁 SHOW/诊断残留）、isSilent=false 不可回退（2026-09-14 反馈）。
- **需求 2 · 首次安装默认暗色主题**：三层同步改默认值——`useTheme.ts` 初始 `ref('dark')`、`index.html` 同步引导脚本（无存储/异常时 `data-theme='dark'`，splash 期即暗色不闪白）、`theme.ts` `DEFAULT_THEME='dark'`（主进程建窗底色）。真机日志 `[boot] 建窗底色 theme=dark bg=#242427`。`theme.test.ts` 缺省断言与 `bootSplash.spec.ts` BOOT-SPLASH-001 默认档（亮→暗）同步翻转。
- **需求 3 · 模型添加/编辑弹窗化**：`SettingsPanel.vue` 表单从列表区移入 `<Teleport to="body">` 的居中模态（遮罩 + blur、点遮罩/关闭按钮退出、Esc），模型列表不再被挤压；`.level-menu` 改朝上展开防被弹窗底边裁切；保留全部既有 e2e 选择器。踩坑：fixed 遮罩最初被带 transform 的祖先裁剪只盖住内容区 → Teleport 到 body 解决。真机验证：overlay 盒子 = 视口（1280×820），侧边栏/顶栏/四角 `elementFromPoint` 均命中遮罩，`.provider-list` 位置不变；`settings + bootSplash` e2e 12/12。
- **需求 4 · 环境**：`npm install --registry=https://registry.npmmirror.com` 全量装齐并启动 dev（vite 51731 + Electron）。打包侧两个环境坑：winCodeSign 解压需符号链接权限（非管理员失败）→ 手工把已解压目录改名为正式缓存名 `winCodeSign-2.6.0`；NSIS warning-as-error（6010 未引用函数）→ installer.nsh 全量 `!ifndef BUILD_UNINSTALLER` 包裹。
- **文档同步**：PRD 07（TD-IN-07 修订为「向导 + installer.nsh 零点击收尾」、IN-F01/IN-F03 业务规则、AC-IN-001、反馈/决策追溯表）、coverage-matrix（AC-IN-001、反馈表两条）、packaging.md（安装包形态）。
- **验证汇总**：forge-desktop 单测 **256/256**、tsc 0 错；forge-ui e2e（settings/bootSplash）12/12；安装包真机三路径（首装向导页在场 + 目录页提示文案可见 + --updated 零点击）验证通过。

## v3.79.1 (样式：子 Agent 运行中指示对齐主会话 — 银色流光 + 读秒，去除三点)

- **用户反馈**：子 Agent 结果视图运行中底部「··· 正在思考…」与主会话流式思考指示器（银色流光 + 读秒）观感不一致；期望同一种「Codex 式」流光表达。
- **根因（`SubagentResultView.vue`）**：v3.15 引入无边框指示时，为了「简单先于抽象」只用了三圆点 + 静态文字（`.srv-indicator > .thinking-dot ×3 + <span>`），没有复用主会话 `ConversationView.vue` 里 `conv-thinking` 的银色流光结构。运行时两者并排（多窗口/分块）观感分裂。
- **修复**：
  - 模板同步主会话结构：`<div class="srv-indicator"><span class="thinking-text thinking-shimmer">{{ text }}</span><span class="thinking-sec">{{ formatElapsed(sec) }}</span></div>`，删除三点 + 静态文案。
  - 样式对齐：`padding: 10px 14px; font-size: 14px;` 与 `.conv-thinking` 一致；`.thinking-shimmer` 复用主会话同套银色渐变 + 2.4s 流光；`.thinking-sec` 复用主会话同套 `font-size: 11px; font-variant-numeric: tabular-nums; opacity: 0.55;`。
  - 读秒改用既有 `utils/formatElapsed.ts`（`<60s → 42s`、`<60m → 5m30s`、≥1h 进位），与主会话完全同源。
- **验证**：`packages/forge-ui` 单测 **286/286** 全过、`vue-tsc` 0 错。E-SA-010 断言文字不变（「底部无边框'正在输出…'指示」仍通过），子 Agent e2e 11/11。

## v3.78.9 (修复：AI 回复中同一句话在工具卡片之间重复出现——切会话再切回才恢复)

- **用户反馈**：AI 回复时同一段文本（如"明白了，回退上次的改动…"）在工具卡片之间反复出现（同一轮内 2~3 次），切换会话再切回后显示恢复正常。此前已改过一次（前端 `onMessage` 以"覆盖最后一条 assistant"避免 delta 累积 + 完整消息成双），未盖住本场景。
- **取证（真机会话 JSONL 直接解析，非推断）**：edu-community 会话（`forge-91e2fc68…jsonl`）磁盘上目标正文**只有一条**（一条 assistant 的 text 为 `<think>…</think>明白了…`，其余多条 assistant 清洗后为空）——磁盘历史正确 ⇒ 重复只发生在实时链路，切回后 `loadHistory` 重载即恢复。
- **根因（`piConversationAdapter.handleEvent` 的流式差分状态是轮次级，语义上应为消息级）**：MiniMax-M3 一轮内每步工具调用都是**独立一条** assistant 消息、正文混流 `<think>` 包裹。事件链为：带正文的消息 `message_end` 后**正文残留在 `partialContent`**；后续**纯思考**消息（清洗后 content 为空）的 `message_end` 把 `forwardedClean` 无条件置空但**不动 `partialContent`**；再下一条纯思考消息流式时 `stripThinkingContent(partialContent 残留 + 思考 delta) = 旧正文 ≠ prev('')` → 整段旧正文被当成新增量重发 → 前端此时 last 是工具消息 → push 出重复文本卡。"正文→纯思考→纯思考"序列恰好复现"文本 → edit×2 → 文本 → read → 文本 → read"的截屏模式。
- **修复（`piConversationAdapter.ts` message_end 分支，一行核心改动）**：`partialContent` 与 `forwardedClean` 一样，在每条 assistant 消息 `message_end` 时**无条件**以本条清洗结果整体覆盖（原代码只在 content 非空时覆盖）。流式差分基线从轮次级收敛为消息级，上一条正文不再漏进下一条消息的增量求差。错误路径（`message_end(stopReason=error)` 保留现场）不变。
- **回归测试（`test/pi/piConversationAdapter.test.ts` 新增 2 例，先 RED 后 GREEN）**：
  - 「一轮多条 assistant 消息时上一条正文不重发」：正文消息 + 两条纯思考消息的完整事件序列，断言增量恰为一次正文——回退修复确认 #50 fail（bug 复现），恢复后 pass；
  - 「正文消息后跟正文消息」：第二条只转发自己的增量（消息级收敛不误伤正常多段正文）。
- **验证**：forge-desktop 单测 **254/254** 全过（含新增 2 例）、tsc 0 错。前端 `useSessionConversation` 无需改动（重发源头消除后，"last 非 assistant 则 push"恢复其正常语义：轮次内第二段正文本来就该开新卡片）。

## v3.78.8 (修复：欢迎页被白板阻塞 —— 显示后必须等到「splash 那一帧真的呈到屏幕上」才做重活)

- **用户反馈**：「你这次改完出现了新的问题，欢迎页被阻塞了，一开始没有字，只有白板」——即 v3.78.7 修出的新症状，比它要修的问题更重。
- **根因（v3.78.7 的顺序错误）**：v3.78.7 把「让合成落地」的手段放在 **`show()` 之前**（等 300ms 再 `show()`），而那段宽限给的是**一个还没显示的窗口**。`show()` 只让窗口「可见」，屏幕上真正出现内容由 **`show()` 之后的下一次合成**决定；v3.78.7 在 `show()` 后立刻开始同步重活（pi SDK 求值 + jiti 预热，与 Chromium 合成同一个线程），那次合成就地卡住 ⇒ 窗口停在自己缓冲区里那一帧上。
  - 缓冲区里那一帧是什么？是 **Chromium 的「尚未解析出 HTML 的空文档」= 纯白**（与主题取值无关，v3.78.7 已证过这一点）。暗色主题下唯一的白只能来自这里，而用户报的正是白板 ⇒ **隐藏窗口期间合成的帧并没有进入窗口自己的缓冲区**：「隐藏期已经画好了」不等于「show 出来就有」。
  - 这也解释了为什么这次比 v3.78.6 更糟：v3.78.6 的白只有 `ready-to-show` 前的 ~1s（那段窗口主进程还空闲，合成做得完），而 v3.78.7 的白 = **整个重活时长**（一次合成都没做完）。
- **修复（顺序 + 信号 + 判据三处）**：
  1. **`bootFrame.ts`（新增，纯函数、零 Electron 依赖）**：把 `NativeImage.toBitmap()` 的位图统计成「内容占比 / 标志块占比 / 底色」—— 白屏这类问题「我这边不白」无法自证，本模块把「窗口上有没有内容」变成可量化事实，且可直接单测。
  2. **信号升级为 presentation 事件**：`webContents.beginFrameSubscription` 的回调即浏览器进程侧「这一帧已从合成器呈出」。信号强度阶梯现为 `did-navigate < ready-to-show < 渲染进程 rAF 回执 < presentation 事件`——只有最后一个是「屏幕上有了」。
  3. **顺序改对**：`waitForSplashPainted` 现在是「等 rAF 回执 → **隐藏期取一帧合成帧（证明表面已是 splash，而不是空文档）** → `show()` → **等显示后的一帧合成帧** → 300ms 落屏余量 → 才放开主进程做重活」。只认**有内容**的帧（纯底色帧不算数，继续等下一帧）。
  4. **新增一行可 grep 诊断**：`[boot] 显示前/显示后合成帧 at …ms WxH 内容占比=…% 标志块=…% 底色=#…`，纯底色帧会带 `⚠ 纯底色帧（白板）` 标注——下次再白，日志直接给出「哪一帧白的」。
  5. **新增 opt-in 现场转储 `FORGE_BOOT_FRAME_DUMP=<目录>`**：把启动首帧写成 PNG，用于事后核对画面本身（像素统计只能给「有没有内容」，给不出「内容对不对」）。默认不生效，普通启动零开销。
- **验证（真机三次启动 + 读图，非推断）**：
  - 复用用户正在跑的 vite（51731），`FORGE_BOOT_FRAME_DUMP` 打开，逐次核对：
    - `[boot] 建窗底色 theme=dark bg=#242427`
    - `[boot] 显示前合成帧 at 389ms 2240x1437 内容占比=0.35% 标志块=0.19% 底色=#242427`
    - `[boot] 显示后合成帧 at 54ms 2240x1437 内容占比=0.33% 底色=#242427` ← show 后 54ms 就有一帧带内容的合成帧被呈出，**此时重活尚未开始**
    - `[boot] 窗口已显示（splash 就绪 1486ms）` → `[boot] forge-core 就绪`
  - **转储 PNG 逐张读过**：2240×1437 全幅、暗底 `#242427`、蓝色 F 标志块 + `Forge` + spinner + 「正在准备运行环境…」字样齐全 —— 显示前/显示后两帧都是完整 splash，不是白板。
  - **BGRA 通道序被实测确认**：`标志块=0.19%`（若按 RGBA 解读，该比例会恒为 0）。
  - 新增 `test/bootFrame.test.ts` **6 条**：纯底色判「无内容」（= 白板判据）、splash 几何量级判「有内容」、透明像素算底色、异常输入（null/空/尺寸 0/长度不足）不抛错、`step` 非法回退、左上角取底色语义。→ forge-desktop 单测 **246 → 252，252/252 通过**。
  - e2e 新增 **BOOT-SPLASH-004 @P0**（冻结模块链后 `Forge` 字标 / 阶段文案 / 标志块必须可见、非零尺寸、完整落在视口内——把「只有白板没有字」从 DOM 侧锁住）；`bootSplash` + `bootGate` + `landingHero` **10/10 通过**。`tsc` 0 错。
- **遗留**：真机视觉的最终确认仍需看屏幕（本机屏幕采样不可用，见 MEMORY.md 记录）；像素证据只能证明「帧上有 splash 内容」，不能替代人眼。若仍白，按 `FORGE_BOOT_FRAME_DUMP` 导出现场即可定位是「没等到帧」还是「帧本身不对」。
- **未改**：用户手改在途的 `App.vue` / `BootWelcome.vue` / `TitleBar.vue` / `DiffView.vue` / `ExitConfirmDialog.vue` / `global.css` 一律未触碰；本轮只改 `main.ts` / 新增 `bootFrame.ts` / 新增单测 / 新增 e2e 用例。

## v3.78.7 (修复：暗色主题下启动仍白一瞬 —— 窗口延迟到 splash 真正上屏后才显示)

- **用户反馈**：「黑色外观的时候还有启动的时候有一秒是白色 没解决」——v3.78.6 修掉「建窗底色」后，启动链上仍有一段白。
- **排查（真机实测逐项证伪）**：
  - 先复现：把主题镜像 `forge-theme.json` 改成 `light`、localStorage 仍是 `dark`，启动后日志 `[boot] 建窗底色 theme=light bg=#FFFFFF` —— 证实「镜像缺失/不一致时建窗底色必为白」，但这只是其中一种情况。
  - 再读渲染进程计时（CDP 取 `performance.getEntriesByType('paint')`）：`first-contentful-paint` **5024～6872ms**；而主进程 `[boot] 窗口已显示` 在 **277～1507ms**。两者差约 5s，且与 `forge-core 就绪` 的耗时重合 —— 窗口已可见、页面却还没画出任何东西。
- **根因（三层，逐层剥掉）**：
  1. `backgroundColor` 只能盖住「窗口创建 → 渲染进程首次合成」这一小段；之后 Chromium 改用**尚未解析出 HTML 的空文档**绘制，而空文档的默认底色是**纯白**——**这与主题取值是否正确无关**。所以 v3.78.6 的「底色跟随主题」只能修镜像不一致那一种，修不掉这一层。
  2. Electron 的 `ready-to-show` **不等于「已提交到窗口表面」**：实测 1206ms 触发，而首帧提交要到 6872ms。原因是主进程紧接着的同步重活（pi SDK 同步求值 ~1.2s + jiti 预热 ~2.4s）与 Chromium 的合成**是同一个线程**，把「已渲染」到「已提交」拖出 5.6s。拿它（或 `did-navigate`，仅 ~77ms）当「已上屏」信号，都会放出一个内容空白的可见窗口。
  3. 单纯在 show 前加延时也不行（试过 300ms 宽限，仍差 5.3s）——阻塞随后就到。
- **修复（四处，缺一不可）**：
  1. `createWindow` 改 `show: false`（`main.ts`）：窗口建立后**先不显示**，`show` 由启动链决定时机。
  2. **新增 splash 上屏回执通道** `IPC_BOOT_SPLASH_READY`（`ipc-contract.ts` + `preload.ts` 暴露 `window.forge.splashReady()` + `main.ts` 注册 `ipcMain.on`）：由**渲染进程自己**在 `index.html` 内联脚本里走**双 rAF** 后回执——第一次 rAF 表示本帧样式/布局就绪，第二次表示已被提交，只有走满两帧才代表「真的画到窗口表面」。这是唯一不受主进程阻塞扭曲的信号。
  3. `waitForSplashPainted` 改为等该回执（`ready-to-show` 仅作退路），再留 300ms **不阻塞**宽限后 `win.show()`；超时（2500ms）照常 show，绝不让窗口永不出现。
  4. `webPreferences.backgroundThrottling: false`：隐藏窗口默认会节流定时器与 rAF，而回执正是在 rAF 里发出，不关掉会让回执迟迟不来。
- **验证（真机逐版对照，非推断）**：

  | 版本 | 窗口显示时刻 | 结果 |
  | --- | --- | --- |
  | v3.78.6（仅底色跟随主题） | ~800ms（默认 show） | 空文档白帧可见 |
  | 初版：`show:false` + `did-navigate` + 200ms | 277ms | 提交 ≠ 绘制，仍白 |
  | 二版：只等 `ready-to-show` | 1206ms | 实测仍早于首帧提交 |
  | 三版：额外 300ms 宽限 | 1507ms | 与首帧仍差 5.3s |
  | **终版：渲染进程双 rAF 回执** | **回执 474ms → show 774ms** | **渲染进程自证已绘制两帧并提交** |

  终版 `forge-core 就绪 5956ms` —— 窗口在重活开始前就已带着 splash 显示出来。回执时刻由渲染进程自己数帧得出，不受主进程阻塞对 `performance` 计时的影响，这也是终版**不再**拿 `first-contentful-paint` 当判据的原因。
- **排查中确立的两条可复用事实**（已写入 `MEMORY.md`）：
  1. **`npm run dev`（`scripts/dev.js`）的 userData 是 `%APPDATA%/Electron`，而直接 `electron.exe <目录>` 的是 `%APPDATA%/@forge/desktop`**——两者 localStorage 与镜像都不共享。启动链真机实验必须用 `--user-data-dir` 明确指定，否则测的不是用户场景。
  2. **屏幕像素采样在本机不可靠**：`Add-Type` 被安全策略拦截、PowerShell 进程未声明 DPI aware（本机 DPR 1.75，`Screen.Bounds` 报 1463×915 而 `CopyFromScreen` 走物理像素），且 WorkBuddy 自身窗口会遮住采样点。改用「主进程日志 + CDP 读渲染进程计时」这条纯数据路径。
- **回归**：forge-desktop 单测 **246/246**、`tsc` 0 错、forge-ui `vue-tsc` 0 错；e2e `bootSplash` + `bootGate` + `landingHero` **9/9**（新增回执脚本在纯浏览器环境走 `mock-bridge` 空实现，不产生 console error）。
- **未改**：`BootWelcome.vue` 顶部那行过期注释（该文件是用户手改在途）。

## v3.78.6 (修复：暗色主题下冷启动第一帧仍是白 —— 主进程建窗底色跟随主题 + 去掉 .content 左分隔线)

- **用户反馈**：「第二点需要，不然一开始还是白色」——即 v3.78.5 列出的遗留项（`createWindow` 的 `backgroundColor` 固定亮色）纳入本次；另「`.content` 得左 border 去掉」。
- **根因（与 v3.78.4 / v3.78.5 同源，第三次发作）**：`BrowserWindow.backgroundColor` 只能在**建窗时刻**给，而那一刻渲染进程一行代码都还没执行（v3.76「窗口先行」之后，这段底色就是用户看到的第一帧）。主题的唯一事实来源却是渲染进程的 `localStorage['forge:theme']` —— 主进程在 `app.whenReady()` 里读不到，于是暗色主题下第一帧恒为亮色。
- **修复（主进程侧主题链路，新增 4 处）**：
  1. **`packages/forge-desktop/src/theme.ts`（新增）**：userData 下的镜像文件 `forge-theme.json`（`{ "mode": "light"|"dark" }`），`readThemeSync` / `writeTheme`（**tmp + rename 原子写**，同 forge-store / piModelsFileAdapter）/ `isThemeMode` 取值守卫 / `THEME_BACKGROUND` 底色表。模块刻意**不 import electron**（纯 fs/path），可在 `node --test` 下直测。命名空间独立于 `forge-store.json`：主题是壳层窗口属性，不该被 store 的 schema 与迁移牵连（同 `updater-debug.json` 口径）。
  2. **新 IPC `forge:theme:set`**（`ipc-contract.ts` + `preload.ts` 的 `window.forge.theme.set`）：单向 fire-and-forget。主进程收到后落盘（供下次冷启动建窗取用）**并就地 `setBackgroundColor` 刷新当前窗口**，使「窗口底色 == 当前主题」在运行期也恒成立（改完不重启不留旧底色）。载荷经 `isThemeMode` 校验，非 light/dark 一律忽略。
  3. **`main.ts`**：`whenReady` 里 `readThemeSync(app.getPath('userData'))` → `createWindow(isDev, theme)` → `backgroundColor: backgroundFor(theme)`；新增一行可 grep 的启动诊断 `[boot] 建窗底色 theme=… bg=…`，`bg` 取 `win.getBackgroundColor()` **回读**值（避免「传了但没生效」无人察觉）。
  4. **`useTheme.ts` 的 `apply()`** 追加回写主进程。**localStorage 仍是唯一事实来源**，主进程那份只是缓存 —— 所以 `load()` 也会回写一次，镜像被清/损坏时下一次启动即自愈。浏览器 dev/e2e 走 mock-bridge 空实现，通路全部静默容错。
- **底色取值与设计令牌同源**：`--background` 由 `oklch` 换算为 sRGB —— light `oklch(1 0 0)` = `#ffffff`、dark `oklch(0.26 0.006 286.2)` = `#242427`。**顺带改掉原 `#f6f8fa`**：v3.78.5 起 splash / BootWelcome 走 `var(--background)`，浅色档已是纯白，主进程若仍用 `#f6f8fa`，「窗口底色 → splash」交接口会有一道色阶；三处同源后这一帧序列完全无色变。
- **`.content` 去掉 `border-left: 1px solid var(--border)`**（`App.vue`）：侧栏与内容区之间不再有分隔线。
- **验证（真机，非推断）**：
  - **真机 Electron 两次启动实测**（`--user-data-dir` 指向临时目录，prod 链路加载 `dist/index.html`）：首启无镜像 → `[boot] 建窗底色 theme=light bg=#FFFFFF`；随后**经 CDP 在真实渲染进程调用 `window.forge.theme.set('dark')`** → 镜像文件落盘 `{ "mode": "dark" }` → 再启动 → `[boot] 建窗底色 theme=dark bg=#242427`。即「渲染进程 → IPC → 落盘 → 下次建窗底色」整条链路在真机上闭环。
  - **新增 `test/theme.test.ts`（5 条，forge-desktop 单测 241 → 246）**：读写往返 / 缺文件 / 半截 JSON / 取值非法 / mode 类型错一律回 light；写入不留 `.tmp`；`isThemeMode` 守卫；IPC 通道名唯一。
  - **反漂移断言**：直接从 `forge-ui/src/design-tokens.css` 解析 light/dark 两档 `--background` 的 `oklch` 值、自行换算 sRGB 与 `THEME_BACKGROUND` 逐通道比对 —— 改令牌不改 hex（或反之）立刻红。**反证实测**：故意把 dark 改成 `#24242a` → 用例红并打印 `theme.ts=#24242a vs design-tokens.css→sRGB=#242427`，随后已还原。
  - 回归：forge-desktop **246/246**、forge-ui 单测 **264/264**、forge-desktop `tsc` 0 错、forge-ui `vue-tsc` 0 错；`vite build` 后复核产物（镜像调用已在 `dist/assets/index-*.js` 中，`.content` 规则已无 `border-left`，全仓 CSS `border-left` 计数 0）。
  - **e2e 全量：103 passed / 13 failed，13 条全部与本改动无关（已用 A/B 对照排除）**。13 条 = 既有基线 4 条（branchBadge PM-E2E-006 / PM-E2E-008b、session SESSION-E2E-001、smoke）+ 树上已在的 9 条：`__repro-subagent-bar`（读 `__forgeMock.setSessions` 为 undefined）、`conversationHistoryLocate` E-CV-009、`mw-restore` ×2（贴边矩形 `{0,0,475,570}` vs 期望 `{4,4,471,562}`）、`queue` QC-001/QC-003、`todoPanel` TSC-E2E-009b（头部与输入框重叠）、`updater` E-IN-001/002（期望 `0.2.0` 实得 `v0.2.0` —— 版本号前缀的显示变更）。**排除手法**：把 `.content` 的 `border-left` 临时加回去、只跑这 6 个 spec，**9 条照旧全红** ⇒ 与本改动无关（重新加回前后均红，随后已还原为无边框）。这些多与工作区在途改动（`TitleBar.vue` / `global.css` / `App.vue` / 设置页版本号格式）相关，留给对应改动收口。
- **关闭** v3.78.5 的遗留项（主进程底色不再固定亮色）。**未改**：`BootWelcome.vue` 顶部注释仍写「样式与 App 底色 #f6f8fa 对齐」（该注释已过期，但文件是用户手改在途，未触碰）。

## v3.78.5 (修复：深色主题下欢迎页仍是亮色 —— index.html 同步引导 data-theme + 欢迎页调色板走令牌)

- **用户反馈**：「主题是黑色的时候欢迎页也要是暗色」。
- **根因**：与 v3.78.4 同一个根——splash 抢在模块链之前上屏，而**全站唯一设置 `data-theme` 的 `useTheme.ts` 要等 `main.ts` 的模块链才执行**（grep 复核：全仓 `setAttribute('data-theme')` 仅此一处）。于是 splash 的整个展示窗口期 `data-theme` 为空 → 暗色主题下欢迎页跑亮色档，`useTheme.ts` 一执行立刻变暗（先亮一下再变暗）。`BootWelcome.vue` 上一轮已改为消费令牌（`--background` / `--foreground` / `--border` / `--muted-foreground`），只有 splash 还硬编码亮色。
- **修复（两处）**：
  1. `index.html` `<head>` 增加**同步**引导脚本（特意不写 `type="module"`：module 是 deferred，赶不到 splash 之前；且它排在 head 的 `<link rel="stylesheet">` 之前，不会被待加载样式表阻塞），读 `localStorage['forge:theme']` 落到 `<html data-theme>`；取值与默认值与 `useTheme.ts` 严格一致，无存储则**不设属性** = light（不跟随系统）。注意这是 `<head>` 内联脚本，非 CSP 受限场景（全仓无 CSP 配置）。
  2. splash 配色改为镜像 `BootWelcome.vue` 消费的那四个令牌，写「**令牌 + 字面兜底**」：`--welcome-bg: var(--background, oklch(1 0 0))`，暗色档在 `:root[data-theme='dark']` 给对应字面兜底。兜底值与令牌值逐位相同 → **CSS 到位前后无任何色变**，且与 BootWelcome 由构造一致、不会漂移。
- **顺带消除的亮色不一致**：`BootWelcome.vue` 走 `--background` 后浅色档是纯白，而 splash 仍是 `#f6f8fa` → 接管瞬间有一道色阶。现两处同为 `var(--background)`，浅色档 splash 由 `#f6f8fa` 变纯白（这是设计令牌的定义，非另行选色）。
- **验证（红→绿，非推断）**：`e2e/bootSplash.spec.ts` 扩到 3 条。
  - BOOT-SPLASH-002：模块链冻结时断言 `data-theme === 'dark'`（证明是同步脚本生效、不是模块链补的）且暗底亮字；**反证实测**：把同一份 index.html 的引导脚本剥掉后由 route 顶替（localStorage 仍为 dark）→ `data-theme=null`、底色 luma 0.9999（纯白），与用户报的现象一致。
  - BOOT-SPLASH-003：冻结门闩把 `BootWelcome` 留在屏上，断言同为暗色（splash → BootWelcome 不闪亮）。
  - BOOT-SPLASH-001：补亮色档断言（luma>0.85 + 深字）+ 原 v3.78.4 几何断言。
  - **测试自身抓出的空转**（首轮红）：原先读容器元素的 `color` 断言前景色——容器没声明 `color`，读到的是继承值（恒 `rgb(0,0,0)`），亮色档因此假绿。改为读标题元素（`.splash-name` / `.boot-name`）。另：颜色一律经 canvas 归一化为 sRGB（`getComputedStyle` 对 `oklch()` 的序列化形式不稳定），且必须查 alpha 不透明（变量解析失败是透明，只看亮度会把「无色」误判成「暗色」）。
  - 回归：bootSplash **3/3**、bootGate **3/3**、landingHero **3/3**、tooltip **2/2**、单测 **264/264**、vue-tsc 0 错；`vite build` 后 grep 复核 `dist/index.html` 保留引导脚本与两组令牌变量。
- **遗留（未改，需确认）**：主进程 `createWindow` 的 `backgroundColor: '#f6f8fa'` 是固定的亮色——它在「窗口存在 → 文档提交」这不到 1s 的窗口里显示，暗色主题下仍是一瞬亮闪。要彻底消除得让主进程也拿到主题（`useTheme` 落盘到 `userData/forge-store.json`，按 `readLastProjectPathSync` / `readUpdateDebugEnabled` 的既有模式同步读取），涉及新 IPC 与存储字段，未纳入本次改动。

## v3.78.4 (修复：欢迎页右侧滚动条 + 四周 8px 白边 —— splash 自带最小 reset)

- **用户反馈**：「欢迎页右侧有滚动条」（截图：灰色 splash 外圈 8px 白边 + 右侧滚动条）。
- **根因**：这是 v3.78.1「splash 内联进 `index.html`」的代价——**它上屏的那一刻全站样式还不存在**。用户跑的是 `npm run dev`（实测：51731 端口 vite 被 `electron.exe` 的 NetworkService 子进程连接，主进程走 `loadURL(FORGE_DEV_SERVER_URL)`），Dev 下 `global.css` 由 `main.ts` 的 import 在**模块执行期**注入，而 splash 的整个展示窗口期（冷编译数秒）跑的是浏览器默认样式：`body` 默认 `margin: 8px` → `height: 100vh` 的 splash 把文档撑高 16px → 垂直滚动条 + 四周白边。（Prod 链路无此窗口：`dist/index.html` 的 CSS 是 head 里的 render-blocking `<link>`。故此为 Dev 现象，但修复对两条链路都成立。）
- **修复**：`index.html` 的 splash `<style>` 块前置最小 reset（`html, body { margin:0; padding:0; height:100%; overflow:hidden }` + `#app { height:100% }`），与 `global.css` 的 reset 同值——全局样式接管后零行为差异，splash 不再依赖它。
- **验证（红→绿，非推断）**：新增 `e2e/bootSplash.spec.ts` BOOT-SPLASH-001，用 `page.route` 把 `/src/main.ts` 换成等价空模块（200 正常响应、不产生 console error）**冻结在「splash 已上屏、全站 CSS 未注入」状态**——即 Dev 冷编译窗口期的真实状态。修复前实测失败于 `body margin-top=8px`；修复后通过（body margin / 文档溢出 / splash 矩形在一次 evaluate 内原子取）。回归：bootGate **3/3**、landingHero **3/3**、forge-ui 单测 **264/264**、vue-tsc 0 错；`vite build` 后产物 `dist/index.html` grep 复核内联 reset 完整保留（未被构建流程吞掉）。

## v3.78.3 (样式：用户气泡整组改 command chip —— 纯黑底 + 白字技能名 + 白底深字「技能」胶囊)

- **用户反馈**（两轮）：
  1. 「改成黑底，技能就有点丑，要不也改成白字吧」——`MessageCard.vue` 用户气泡恒为 `#3a3a3d` 暗底（light/dark 双主题均不切换），技能名/标签走青瓷绿 `--brand-accent` 配暗底对比度不足。
  2. 「整个都改，不是只改技能两个字，技能的名字 + 技能2个字 + 技能的背景标签都要改」——不只是补丁 技能 两字，整组（气泡 + 技能名 + 技能胶囊 + 胶囊背景）需要一致重构。
- **改动**（`MessageCard.vue`，三项一起动，整组定调为 command chip）：
  1. `.msg-user .msg-bubble` `background: #3a3a3d` → `#0f0f10`：气泡更深更纯，去掉偏暖的灰调。
  2. `.msg-cmd-name.is-skill` `color: var(--brand-accent)` → `#ffffff`：技能名「Git Push All」加粗白字，不再走青瓷绿。
  3. `.msg-cmd-tag.tag-skill` `color: #ffffff` + `background: color-mix(... 22%, transparent)` → `color: #0f0f10` + `background: #ffffff`：「技能」胶囊改为白底深字实色 pill，与气泡「深色反白」形成 chip 质感。
- **影响范围**：仅用户消息气泡内「命令名 + 来源标签」美化段（`/skill:xxx` 发送后渲染态，pi 展开持久化形态同理）；技能名去青瓷绿仅限气泡内，与斜杠浮窗 `.slash-tag.tag-skill`（中性 `--brand`，浅底场景本来就清晰）解耦。
- **后续微调**（用户反馈「比参考图还黑」）：气泡背景 `#0f0f10` → `#3a3a3d`（与参考气泡同色），技能名/胶囊的 chip 改版不变。
- **验证**：forge-ui **264/264**、vue-tsc 0 错；tsc 后 dist 符号 grep 复核（`.msg-cmd-tag.tag-skill` / `.msg-cmd-name.is-skill` / `.msg-user .msg-bubble`）。

## v3.78.2 (修复：白屏真正根因 —— 主进程同步占死导致 splash 文档 4s 未提交)

- **用户反馈（真机 v3.78.1 后）**：「没解决，我看到还是白屏」。逐帧实测真机（CDP `Page.startScreencast` 录制 + 主进程时间戳对齐）拿到铁证：**窗口 0.6s 就存在，index.html 的文档直到 4.7s 才提交，中间 4s 画面只有 BrowserWindow 底色**；splash 一旦提交就正常显现并一路盖到 Vue mount。
- **根因**：Electron 的 **Node 事件循环与 Chromium UI 线程是同一个线程**。`loadURL` 之后紧接着的 core 组装（pi SDK 同步求值 ~1.2s）+ 预热（jiti 同步编译 ~2.4s）把渲染进程的创建与导航提交一起卡住——splash 虽然内联在 index.html 里，但**文档提交前它根本不存在**，v3.78.1「只要写进 HTML 就能盖住」的假设在这段失效。
- **修复**：新增 `waitForSplashPainted(win, SPLASH_PAINT_MAX_WAIT_MS=2500)`，`registerShellIpc` 之后、core 组装之前先等 splash 提交并留出绘制窗口，之后主进程才放开手做同步重活（冻结全程被已上屏的 splash 盖住，动画在合成线程不受影响），实测门闸耗时 **837ms**。
- **信号选型（重要教训）**：必须用**浏览器进程侧**的 `did-navigate`（导航提交），不能用任何渲染进程侧信号——此时渲染进程正忙于执行 Vite dev 的整条模块链：`dom-ready` 被 DOMContentLoaded（`<script type="module">` 是 deferred）拖到 **10.5s**，`executeJavaScript` 单次 evaluate 被拖到 **5.9s**，两者都会让门闸退化成超时等待。
- **验证**：真机复测文档提交从 **4355ms → 941ms**、splash 上屏从 **4706ms → 1861ms**，首屏录制帧连续可见 splash（非纯底色）；forge-desktop **241/241**、forge-ui **264/264**、vue-tsc 0 错；tsc 后 dist 符号 grep 复核（`waitForSplashPainted` / `SPLASH_PAINT_GRACE_MS` / `did-navigate`）。

## v3.78.1 (修复：欢迎页白屏空窗 —— index.html 内联静态 splash，毫秒级可见)

- **用户反馈（真机 v3.78 后）**：「欢迎页没有文字白屏很久，然后突然一下闪出一个字，就进去了」。归因：`index.html` 的 `#app` 是空的——HTML 加载完（毫秒级）到 Vue mount 之间（dev 冷编译模块链 2~4s+）窗口里只有 BrowserWindow 底色（截图即纯灰白）；而主进程 boot.ready（core ~2.4s + 预热 ~5s ≈ 7.4s）比 Vue mount **更早**就绪，欢迎页一挂载拉 `bootState` 即 ready:true 立即放行 → 欢迎页仅闪现一瞬。两个问题同根：欢迎页（BootWelcome.vue）是 Vue 组件，**自己也要等模块链加载完才能显示**——反馈 UI 依赖被反馈的加载本身，鸡生蛋。
- **修复**：`index.html` 的 `#app` 内内联静态 splash（logo SVG + Forge 字标 + spinner + 固定文案「正在准备运行环境…」，纯 HTML/CSS 零 JS，HTML 一加载即渲染）；视觉参数逐一照抄 `BootWelcome.vue`（底色 #f6f8fa / gap 14px / 22px 700 字标 / 22px 0.9s spinner / 13px 文案）。Vue `createApp(App).mount('#app')` 用渲染结果整体替换 `#app` innerHTML（App.vue 为 SFC 自带 render，容器内容不会被当模板），splash 自然消失、BootWelcome 无缝接管。改后时间线：t≈0.1s splash 可见 → Vue mount 接管轮换文案 → boot.ready 放行进正式界面，白屏空窗归零。
- **验证**：bootGate e2e **3/3**（attachHealthGuards 无 pageerror，真实浏览器加载新 index.html 无错）。

## v3.78 (性能：预热挪进欢迎页窗口期 —— 消除「首次点会话后切换卡 4s」的冻结暴露)

- **用户反馈（真机 v3.76 后）**：「第一次点击会话就出现了 `[warmup] 开始预热 pi 扩展加载（触发：首个会话历史已下发）`，然后切换其他会话的时候就会卡」。归因：v3.75 把预热触发点挂在「首个 queryHistory 返回后」，注释假设「渲染忙渲染、主进程承接冻结，两成本重叠」——但该假设建立在窗口化**之前**（渲染 4.3s ≈ 预热 5s）；v3.75 窗口化落地后首帧只渲染 24 项仅 **0.5s**，重叠只盖住 0.5 秒，剩余 **~4.5s 冻结完全暴露**，用户看完第一眼切换会话的 `queryHistory` IPC 在主进程排队到预热结束才被处理。卡的不是渲染（缓存/窗口化都在生效），是 IPC 排队。
- **修复（方案 A，用户拍板）**：预热挪进欢迎页窗口期——core 组装完成后立即用 **store 里最近打开的项目路径**（`readLastProjectPathSync`，轻量 JSON.parse，失败/无项目返回 null）预热，`boot.ready` 等 `Promise.race([预热, PI_WARMUP_MAX_WAIT_MS=9s])` 后发送。冻结全程被欢迎页盖住（欢迎页动画纯 CSS 不受主进程冻结影响），渲染端进入正式界面时扩展加载已暖，点会话/切会话不再撞冻结。9s 上限保证正常路径先于渲染端 10s 逃生放行（`App.vue BOOT_GATE_TIMEOUT_MS`）；`warmPiResourceLoader` 内部 catch 全部异常（正常 resolve），race 不会悬挂。
- **fallback 保留**（幂等，`startWarmupOnce` 一次性闸门：无 cwd 时不置位）：`project.opened` 更新 warmCwd + 15s 兜底 + queryHistory 包装，覆盖「store 无项目的首次启动」场景。
- **BootWelcome.vue 适配**：预热使欢迎页常态时长从 ~2.7s 变 4~7s——轮换文案四档、节奏 900ms→1600ms（「正在准备运行环境 → 正在加载 AI 引擎 → 正在准备会话引擎 → 马上就好，可能还需几秒」）。
- **验证**：forge-desktop **241/241**、forge-ui **264/264**、vue-tsc 0 错；tsc 编译后 dist 符号逐个 grep 复核同步（`readLastProjectPathSync`/`PI_WARMUP_MAX_WAIT_MS`/`bootState`）；bootGate + 问卷 e2e 回归通过。

## v3.77 (UI：零项目落地页改版 —— 旧「选择项目」卡片替换为与会话空态同款的「水印 + 居中输入框」hero)

- 用户反馈（真机 v3.76 后）：「怎么还会有右侧对话框的这个页面，不是已经都改成水印+输入框居中的那种形式了嘛」——截图为零项目启动落地页（`App.vue` 旧 `no-session` 卡片：水印 + "选择项目或创建新项目开始" + "打开项目"按钮）。定位结论：**不是回归**——v3.6x 的 hero 改版只覆盖「项目已打开」的会话空态（ConversationView conv-hero）与多窗口空窗欢迎页，「零项目」走的是 App 顶层另一条 `v-else` 分支，从未纳入改版范围。触发条件唯一：项目列表为空（`loadProjects` 启动时自动打开第一个项目，有项目就看不到这页）。
- **改版方案（用户选定：完整 hero 形式）**：
  - 新增 `components/LandingHero.vue`：forge 字标（参数照抄 `.conv-wordmark`：mono 600 / -0.05em / opacity .14 / `min(26cqw,180px)` + 下缘蒙版渐隐）+ 居中 InstructionInput（`session-status="idle"`、无 sessionId 的标准草稿态，宽度同 hero-mode `min(640px,100%)`）。挂载即聚焦。
  - **零项目项目区**：`App.projectPicker` computed 在 `projects.length===0` 时返回 `{ mode:'draft', currentPath:null, currentName:'打开项目', items:[] }`（`currentPath:null` 本就是类型既有的「未选归属」草稿语义）——输入框项目区只有「打开项目…」入口；该分支只在落地态被 LandingHero 消费，会话分支不渲染，不影响其他使用点。
  - **草稿直通（send→先选目录）**：落地态发送 = 打开目录选择器；文本在 LandingHero 内三重保全——发送时 `sentCarry` 暂存 + `restoreQueuedText` 视觉回填（取消选目录不丢字）+ 卸载（onBeforeUnmount）时 `getText()||sentCarry` 经 `carry-text` 上抛。App 侧 `landingDraft` 暂存，`watch(currentProjectPath, {flush:'post'})` 在分支切换完成后经 **`ConversationView.restoreDraft`**（新增 defineExpose，仅草稿态接受）回填项目视图草稿输入框，随后立即清空——只对「落地→第一个项目」这一次挂载生效，设置页往返不复活旧文本。时序要点：carry 在 patch 中的卸载钩子里落账，post-flush watcher 晚于组件更新执行，故 `await nextTick()` 后 convRef 必已就位。
  - `InstructionInput` 仅加一个只读 `getText` 暴露（3 行，零行为变化）；旧 `no-session*` 模板与样式整体删除。
  - mock-bridge 新增 `setProjects`（localStorage 持久化，空数组=零项目场景，reload 保留）+ e2e 助手 `seedProjects`。
- **验证**：forge-ui 单测 **264/264**、vue-tsc 0 错；新增 `e2e/landingHero.spec.ts` **3/3**（E-PM-LANDING-001 渲染/打开项目入口/旧卡片不复活；002 落地发送→选目录→开项目→文本直通草稿输入框；003 取消选目录文本保留）；相邻回归 heroWatermark/branchBadge/session/settings/inputHistory **26 过 3 失败**——3 条失败（PM-E2E-006 `.git-item` 3 vs 4、PM-E2E-008b `__conflict__` 分支缺失、SESSION-E2E-001 会话顺序）与 v3.72 记录的既有漂移逐字吻合，且全部处于「有项目」代码路径（本改动只在零项目分支生效），判定为既有问题非本次引入（真因排查仍挂账）。
- 待办：PRD 01 尚无落地页形态的正式 AC，后续如走 dev-flow 再补（AC 建议挂 PM-S02 前置空态）。

## v3.76 (性能+感知：欢迎页启动链 —— pi SDK 动态加载，窗口与欢迎页先行，core 就绪后自动进入正式界面)

- 用户提议（真机 v3.75 后）：「首次打开先跳一个欢迎页面，等不卡了再跳入正式页面」——采纳，且必须配套 **pi SDK 动态加载**（欢迎页渲染在窗口里，窗口若仍等 SDK 加载完才创建，欢迎页无从显示）。
- **主进程启动链重排**（`main.ts`）：
  - 实测占启动卡顿大头的 `createForgeCore` 静态 import（连带 pi SDK，~2.4s）与 `warmPiResourceLoader`（`./pi/createPiAgentSessionFactory.ts` 同样拖 SDK）全部改为**动态 import**，顶层仅留 `type MethodTable` 纯类型 import（零运行时代价）。其余 `pi/*`（appUpdater/startupUpdate/piRuntime/updaterState/keychainAdapter）经核实为轻模块，保留静态。
  - `app.whenReady` 流程改为：**createWindow + loadURL 先行**（窗口立即可见，渲染进程显示欢迎页）→ `registerShellIpc`（窗口控制/对话框/附件/文件等与 core 无关的 IPC + 新增 `forge:boot-state` 查询，立即注册）→ 动态 import 组装 core → `registerCoreIpc`（invoke 路由 + 事件转发）→ 改写 `bootState` 并向渲染进程推 `boot.ready` 事件。原 `registerIpc` 拆为这两个函数。
  - BrowserWindow 增加 `backgroundColor: '#f6f8fa'`（与欢迎页底色一致），消除 loadURL 渲染前的白屏闪烁。
  - 预热的 `startWarmupOnce` 改动态 import 触达 `warmPiResourceLoader`——到达时 SDK 已被 core 组装载入模块缓存，二次 import 零成本。
- **boot 门闩协议**（`ipc-contract.ts` + `preload.ts` + 渲染端）：
  - 新增 `IPC_BOOT_STATE`（`forge:boot-state`）与 `BootState { ready, startedAt, durationMs }`；`ForgeEvent` 联合新增 `'boot.ready'`——**不进 `FORGE_EVENTS` 数组**（那是 eventBus 转发注册表，core 未就绪时 eventBus 不存在），由 main 手动 send 一次。
  - **推拉双通道**防错过：渲染进程 mount 时先拉 `bootState()`（热重载/事件早于订阅场景），未就绪再订阅 `boot.ready` 事件；放行动作 `startPostBootInit()` 幂等。
- **渲染端门闩**（`App.vue` + 新增 `components/BootWelcome.vue`）：
  - `bootReady=false` 时整个正式 UI 不挂载（template 顶层 `v-if`），只渲染欢迎页（logo + spinner + 轮换文案，纯 CSS，零重依赖）；**同时挡住了启动期全部 `forge:invoke` 请求**（loadSessions/loadProjects/loadModels 包进 `startPostBootInit`）——此时 invoke handler 尚未注册，请求会报 "No handler registered"。子组件的 onMounted 请求也因不挂载而被天然挡住。
  - 事件订阅（session.removed 等）先于门闩挂载：订阅本身不发请求，早挂无副作用。
  - `mock-bridge.ts` 实现 `bootState()` 恒 `ready:true`——mock/e2e 场景欢迎页一帧即过，现有 e2e 全部不受影响。
- **验证**：forge-desktop **241/241**、tsc 0 错；forge-ui **264/264**、vue-tsc 0 错；e2e 与既有基线一致。
- **真机事故与修复（v3.76.1）**：真机首测卡死欢迎页——根因是 `preload.ts` 的 `bootState()` 方法编辑丢失未落盘（import 在方法不在），旧 dist/preload.js 无该方法 → 渲染端 `getBootState()` 抛 TypeError → 推/拉双通道全断 → 门闩永不放行。两笔修复：
  - **补回 `bootState()` 方法**并重编（dist 三处符号 `bootState`/`boot.ready`/`forge:boot-state` 全部核对同步）；
  - **渲染端逃生通道**（门闩绝不能是死门）：`getBootState()` 异常 catch 直接放行（旧主进程本就 core 就绪后才开窗口，放行正确）+ **10s 超时强制放行**（`BOOT_GATE_TIMEOUT_MS`，`startPostBootInit` 幂等 + 放行时清计时器）。
  - **新增回归锁 `e2e/bootGate.spec.ts`** 3 条：001 正常路径放行；002 逃生 1（init script 用 `Object.defineProperty` set 钩子拦截 `window.forge` **赋值瞬间**覆写 bootState 为抛错——`setTimeout(0)` 轮询会因 mock 注入在入口同步流而**假绿**，首版已踩）；003 逃生 2（恒 ready:false 无推送 → 5s 时反向断言门闩仍挡着 + 10s 超时放行，断言窗口 30s 防 vite 冷编译把计时器起点推后）。3/3 通过。
- **预期效果**：双击图标 → **<1s 见欢迎页**（原为白屏死等 ~2.7s）→ core 就绪（约 2.4s 处）自动切正式界面。总时长不变，但等待有反馈、窗口提前出现。

## v3.75 (性能：历史消息尾部优先窗口化 + 预热时机与渲染重叠 —— 首帧 4.3s → ~0.5s，启动冻结窗口消除)

- 用户反馈（真机 v3.73 后）：「感觉还是卡，首次加载大概有个 3 秒钟卡」——对应 v3.73 遗留的两段：**点会话冷渲染 ~4.3s**（LRU 只救二次点击，首帧 221 项仍全量同步挂载）与**启动后 1.5s 起的预热冻结窗口**（6s 内 IPC 全停）。
- **历史消息尾部优先窗口化**（`useSessionConversation.ts` + `ConversationView.vue`）：
  - 点击会话后用户第一眼在**底部**：首帧只挂载尾部 **24** 个展示项（`HISTORY_INITIAL_ITEMS`），向上滚动接近顶部（<240px）每批补 **16** 个（`HISTORY_STEP_ITEMS`），直至全量。首帧 4.3s → **~0.5s**。
  - 聚合结构（工具组 / 轮次 footer / 改动文件汇总）都在 `displayItems` 内基于**完整** msgs 计算完成，窗口只在展示层 `slice`，不会拆散任何组；流式新消息天然落在窗口尾。
  - **滚动锚定**：新批次插在内容区上方，浏览器默认保持 scrollTop 数值不变会视觉跳动——记扩窗前 `scrollHeight`，patch 后把差值补回。
  - **时间轴定位配套**：`locateMessage` 的 `.msg-user` DOM 序只覆盖窗口内消息，目标被截断时会 ordinal 错位——`expandHistoryWindowTo(index)` 先扩窗到「该消息起往后全挂载」再等 patch 定位。
  - 被窗口滑出再滚回的消息重挂载时，v3.73 的渲染 LRU **命中（≈0ms）**——窗口化与缓存互补：缓存治「重复渲染」，窗口化治「首帧全量」。
- **预热时机改造**（`main.ts`）：废弃「project.opened + 1.5s」固定延时（用户此时正在点会话/看历史，正好撞上 6s 冻结），改为**首个 `conversation/queryHistory` 响应完成后立即触发**——此刻渲染进程正忙渲染历史、主进程空闲，预热的同步阻塞与渲染**重叠而非叠加**；用户不点会话（草稿直发）由 **15s 兜底**（`PI_WARMUP_FALLBACK_MS`）保证首条发送路径总是暖的。包装方式与 createForgeCore 既有 `wrappedSendMessage` 同款（invoke 动态查表，包装生效）。
- **验证**：forge-ui **264/264**、vue-tsc 0 错；forge-desktop **241/241**、tsc 0 错；e2e `askUserQuestion/session/queue/todoPanel` 与既有基线一致（无新增失败）。
- **遗留**：窗口全量展开后 DOM 仍全量（未做真虚拟滚动）；pi SDK 主进程顶层静态 import ~2.4s 可改 dynamic import；预热本身 4.4~6s 的成本仍在，只是挪到了无感时刻。

## v3.74 (修复：删除会话改为真删磁盘残留 —— 此前 159 个转录文件永久留存 54.8MB)

- 用户反馈：「删除会话的时候我希望把会话真实删除，因为我觉得留着占空间之外没啥用」。
- **实测取证（本机）**：`~/.pi/agent/sessions/` 下 `forge-*.jsonl` 共 **159 个 / 54.8MB**，
  而 `forge-store.json` 只有 54 条会话记录 → **约 105 个会话删除后转录文件成为永久孤儿**；
  另 `%TEMP%/pi-subagents-0/` 亦积累 27MB。pi CLI 原生会话（`<ts>_<uuid>.jsonl`，65MB）不归 forge 管，未计入。
- **根因**：`forge-desktop/src/pi/piSessionAdapter.ts` 是占位桩 —— `deleteSession()` 直接
  `return Promise.resolve()`。删除链路（SessionService：stop → adapter.delete → store.removeSession）
  前两步都做了，**唯独磁盘文件从建项目起就没删过**；`piConversationAdapter.removeSession` 注释
  还写着「磁盘文件删除由 PiSessionAdapter 负责」，属于有约定无实现。API 契约
  （docs/api/02_session.md §3）本就写明「硬删 pi session（不可逆）」，此为实现缺口而非新需求。
- **修复**：
  - **新建 `piSessionPaths.ts`（路径单一定义源）**：`{agentDir}/sessions/{encodeURIComponent(cwd)}/forge-<id>.jsonl`
    的拼装此前在 `createPiAgentSessionFactory` 与 `createForgeCore.resolveSessionFile` 各写一份，
    删除要求「建/读/删」逐字节一致，收敛后三处共用；`tryResolveForgeSessionFile` 对非法 ID
    （历史脏数据）返回 null 跳过清理而非抛错（保证脏会话仍可删），同时充当路径越界防线（字符集校验后才拼路径）。
  - **`PiSessionAdapter.deleteSession(sessionId, projectPath)` 落地**：删转录 JSONL +
    整删该会话子 agent 输出目录（`resolveSubagentOutputDir`），父目录空则顺带清理；
    `fs.promises.rm` 带 `maxRetries/retryDelay` 兜 Windows 句柄延迟释放（force 忽略 ENOENT → 重复删除幂等）。
  - **接口加 `projectPath` 参数**（forge-core `PiSessionAdapter`）：仅凭 sessionId 推不出磁盘路径，
    由服务层从 store 记录取出透传；调用顺序保证**先清盘、后删记录** —— 适配器抛错（文件被占用等）
    时错误上抛 → RPC 5000 → 会话保留可重试。语义上「删除成功」从此严格等价于「磁盘已清」，
    杜绝「列表里没了、文件还在」的隐形残留。
  - **安全护栏**：只删 `forge-` 前缀文件（同目录共存的 pi CLI 会话绝不触碰）；
    删除运行中会话前先 stop 的既有校验不变；UI 双击二次确认不变。
- **验证**：forge-core **376/376**、forge-desktop **241/241** 单测通过（新增 7 条：真删 JSONL +
  子 agent 目录、兄弟 forge 会话/pi CLI 会话不误伤、空目录清理、幂等、非法 ID 跳过、
  失败上抛传播、projectPath 透传），`tsc --noEmit` 0 错。踩坑记录：本机 `fs.promises.rm`
  **会无视只读属性删除文件**，OS 级失败模拟不可靠 → 适配器加可注入 `remove` 端口做失败注入。
- 文档：`docs/api/02_session.md` §3 补「删除范围与失败语义」说明。
- **遗留（未做，待定）**：既有 ~105 个孤儿转录文件的清理未实现 —— 涉及用户家目录数据，
  需先确认哪些 store（Roaming/@forge/desktop、Roaming/Electron、Roaming/forge 三份并存）
  仍引用这些文件，建议做「按全部 store 记录求差集 + 二次确认」的一次性清理入口。

## v3.73 (性能：markdown 渲染 LRU 缓存 + highlight.js 按需注册 —— 点会话 5.1s → 二次 11ms)

- 用户反馈（真机）：TDZ 修复后会话树立即出现，但**首次进入 App 仍卡、点大会话要等一会才显示**。
- **先量化归因（临时脚本实测，跑完即删）**，两个独立根因：
  - **点会话卡 ≈ 5.1s（渲染进程主线程）**：`MessageCard.vue` 的 `watch(…, { immediate: true })` 使每个卡片 setup 同步跑一次 `renderMarkdown`（marked + **全量** highlight.js + sanitize-html，实测 23.3ms/条）；`ConversationView` 的 `v-for="item in displayItems"` 全量渲染、无虚拟滚动，221 条（5.86MB JSONL / 正文 2.7MB）一次性占满主线程。`resetForSession()` 清空 messages 且组件缓存随销毁丢失 → **每次点大会话都重付 5.1s**。IPC 链路无辜：主进程 `loadPiSessionHistory` 读 5.86MB 只要 51ms。
  - **首次进 App 卡 ≈ 2.4s + 6s 冻结窗口（主进程）**：`main.ts` 顶层静态 import pi SDK 整链 2.4s；`project.opened` 后延后 1.5s 触发的扩展预热（jiti）同步占满事件循环 —— 实测预热 4959ms 期间 10ms/1ms 定时器**一次都不触发**（理想 496/4959 次），即**事件循环 100% 停摆**，窗口内所有 IPC（点会话/切项目/发消息）排队。二次实测预热仍 4.4s：jiti 磁盘缓存（`%TEMP%/jiti`，342 文件）虽在，但大头是模块加载+执行+stat 而非编译，**每次启动都要付**。
- **本次修复（方案 1+4，用户拍板先做）**：
  - **渲染结果 LRU 缓存**（`forge-core/src/markdown/renderMarkdown.ts`）：`renderMarkdown(source, cacheable=true)` 增加内容寻址缓存（键 = 长度 + FNV-1a 32 位哈希 + 首/尾 48 字符采样，容量 400，Map 迭代序即 LRU 序）。不用完整原文做键，避免缓存间接持有几百份 12KB 级文本。**cacheable=false（流式中间态）只读不写**——否则一次长回复数百个中间态会把稳定态历史挤出缓存（`MessageCard.vue` 流式传 false，终态渲染正常入缓存）。即使键碰撞也不构成安全边界（XSS 由 sanitize 白名单保证）。新增 `renderCacheSize()` / `clearRenderCache()` 测试辅助。
  - **highlight.js 按需注册**：新增 `forge-core/src/markdown/hljsCore.ts`，从 `highlight.js/lib/core` 引入并只注册白名单 19 种语言；`renderMarkdown.ts` 与 `sideBySideDiff.ts`（diff 单行高亮）共享同一实例。语言别名（sh/shell→bash、yml→yaml、html→xml）在 `LANG_ALIASES` 归一，白名单外自动降级转义展示（与全量版行为一致，白名单本就刻意收窄）。
  - **实测收益**：import 278→**117ms**（-58%）；冷渲染 221 条 5146→**4255ms**（-17%）；**二次渲染（缓存全命中）5146→11ms（约 468 倍）** —— 切走再切回同一会话、同内容重复渲染（含 `AskUserQuestionPanel` preview 模板内直接调用）均命中。
- **遗留（已量化、未做，待排期）**：① 冷渲染首帧仍 ~4.3s，需虚拟滚动/懒渲染（只解析视口内）或 Web Worker 才能消除；② 主进程启动期 pi SDK 静态 import 2.4s 可改 dynamic import；③ 扩展预热的 6s 事件循环冻结，可考虑 utilityProcess 隔离（**前提是确认编译缓存跨进程复用，否则主进程首条消息仍要重付一次**）或推迟预热时机与渲染期重叠。
- **验证**：forge-core **376/376** 单测（新增缓存 3 例：命中一致 / 流式不写入 / LRU 上限+淘汰后冷渲染正确）、tsc 0 错；forge-ui **264/264**、vue-tsc 0 错；e2e `askUserQuestion.spec.ts` 回归通过（AskUserQuestionPanel preview 走同一条渲染链路）。

## v3.72 (修复：问卷面板 setup 崩溃打空整块对话区 + 补齐 CV-S12 浏览器级回归锁)

- 用户反馈（两条，真机试用 v3.71）：①「右侧对话框不显示了」；②「后台也报错」。
- **修复（真 bug：`showAnswered` 撞 TDZ，面板 setup 抛错连累整个对话区）**：
  - **现象**：左侧项目/会话树正常，**右侧对话区整块空白**（消息流、输入框、Todo 面板全无）。
  - **根因链**：v3.71 的「答完即收」watch 写在 `const showAnswered` 声明**之前**。Vue 的 `doWatch` 建 effect 时会**同步求值一次** getter 以收集依赖（**不需要** `immediate: true`），这次求值撞上 `const` 的 TDZ →
    `ReferenceError: Cannot access 'showAnswered' before initialization` → 组件 setup 抛错 → 渲染中断 → **整个 `ConversationView` 的更新失败**。
  - **为什么真机只看到无关报错**：终端里那两条 `ERROR:net\base\network_change_notifier_win.cc ... WSALookupServiceBegin failed with: 10108` 是 Chromium 在 Windows 上探测网络变化失败的无害告警（Electron 常见噪声），`[appupdater] 更新源未配置` / `[startup-update] [静默] 预设失败: pi-compact-display 内置引擎 CLI 不存在` 是 dev 环境的正常降级（内置引擎 CLI 只在打包产物里，dev 走不到 `pi install`，该路径设计上就是「静默保留旧标志」）。**三者都与本次空白无关**，真正的错误只在 Electron 渲染进程的 console 里。
  - **修复**：把「已答折叠态」的四个 computed（`answeredSummary`/`answeredTotal`/`answeredCountFinal`/`answeredHeading`）与三个开关（`showInteractive`/`showAnswered`/`visible`）及 `headingText` **整体上移到自动收起 watch 之前**，并在原处留下「顺序敏感、不要下移」的注释。
- **补齐 CV-S12 的浏览器级回归锁（本次真正堵住缺口的动作）**：E-CV-026/027 在 v3.69~v3.71 期间**只写在 `docs/test/03_conversation/e2e.md`，没有对应 spec 文件**（`forge-ui/e2e/` 下 grep 不到任何 ask 用例），于是 v3.69/v3.71 变更日志里那句「组件层无回归锁，E-CV-026/027 是唯一验证路径」实际上等于**没有验证路径** —— 这个 TDZ 崩溃就是这样漏到真机的。
  - 新增 `packages/forge-ui/e2e/askUserQuestion.spec.ts`（6 条，覆盖原设计的 E-CV-026/027 并新增 E-CV-028）：`ASK-E2E-001` 渲染/标题行操作条/末步才可提交/preview 固定 240px 与 1.4:1 分栏；`ASK-E2E-002`「自己答」单选互斥 + 多选并列 + 预览列表黑点在框内；`ASK-E2E-003` 0 答禁用提交 + 回填原始 label（多选自定义并入 `selected` 末位）+ 答完即收且迟到 `tool.completed` 不复活；`ASK-E2E-004` 读秒 >0 且递减 + 归零回填已答部分；`ASK-E2E-005` 非本会话问卷不认领；`ASK-E2E-006`（**新增 E-CV-028**）首屏对话区三件套渲染 + 输入框可用 + 无 pageerror。
  - 踩到的测试自身坑（已写进用例注释）：两次独立 `boundingBox()` 之间消息区会自适应滚动 → 绝对坐标漂移；改为**一次 `evaluate` 内原子取几何**，并只比「面板自身高度 / 预览相对面板的偏移」，不比绝对 y。
- **验证**：`forge-ui` **264/264** 单测、`vue-tsc` 0 错、新增 e2e `askUserQuestion.spec.ts` **6/6 通过**。**反向验证**：把 `showAnswered` 挪回 watch 之后（还原 v3.71 缺陷态）→ 6 条**全部变红**（`ask-panel` 与 `compose-box` 都找不到，正是真机「整块对话区空白」），挪回前面即 6/6 全绿。
- **另发现的既有问题（本次未修，与问卷无关，建议单独排期）**：全量 e2e 95 passed / **10 failed**，经核对均为既有漂移而非本次改动引入 —— `smoke.spec.ts` 断言的 `.workspace-brand` 在 `src/` 中**已不存在**（选器过期）；`updater.spec.ts` E-IN-001/002 断言 `0.2.0` 而 UI 现渲染 `v0.2.0`（`SettingsPanel.vue:807` 为 `v{{ upFoundVersion }}`）；`branchBadge`（`.git-item` 3 vs 4、`__conflict__` 分支缺失）、`mw-restore`（画布几何 4px vs 0px）、`queue`/`session`/`todoPanel` 各 1 条（hero-mode 几何、首条消息建会话、队列徽标）为环境/数据/顺序相关。这些用例与 ask_user_question 链路无任何代码交集，但**其中 `SESSION-E2E-001`、`QC-001`、`TSC-E2E-009b` 是否隐藏真实功能回归需单独确认**。
- 文档：`docs/test/03_conversation/e2e.md`（CV-S12 标题扩为 E-CV-026~028、新增 E-CV-028 设计段、标注落地 spec 与用例名、覆盖表加行）、`coverage-matrix.md`（新增 E-CV-028 行；AC-CV-043 的 E2E 列补 E-CV-028）、本变更日志。


## v3.71 (改进：问卷答完即收（自动折叠关闭）+ 空 payload 禁用提交)

- 用户反馈：「回答完了之后自动关闭这个窗口，回答完成就不需要了，AI 已经拿到答案了，关闭方式可以参考 todo，折叠关闭」。
- **答完即收**：提交后摘要（`已答 n/N · 答案摘要 [· 备注]`）只亮 `ASK_ANSWERED_AUTO_CLOSE_MS = 1500ms`，随后面板 `emit('dismiss')` → 父级清状态 → 复用既有 `ask-panel-hide` 过渡（淡出 + 下沉 + 折叠，240ms）整体卸载。对齐 TodoPanel 的「先收起、后隐藏」节奏。收起动作**由父级执行**（摘要的存续属于 composable 状态仓，组件自己藏起来的话切走再切回会复活）。
- **必须一起处理的 race（否则收起后会重新弹出）**：收尾是**乐观**的 —— `settle` 先落摘要，权威的 `tool.completed`（`applyCompletion`）随后才到；若只删表，迟到的权威摘要会把它写回去，面板就在用户眼前**重新弹出**。故状态仓新增 `suppressed` 集合：`dismissAnswered`（自动收起）与 `clearAnswered`（用户发下一条消息）都打标记，`answered` computed 统一兜住；新问卷 `accept` 时解除。
  - 顺带修掉一个既存缺陷：`clearAnswered` 原本只删表不打标记，同样会被迟到的 `tool.completed` 顶回来。
- **提交按钮在 payload 为空时禁用**（新增纯函数 `canSubmitAnswers`）：空 payload 落到扩展侧是 `DECLINE_MESSAGE` + `details.cancelled = true`，与用户点「取消」**完全同一条信号**。此前「0 答时点提交」与「点取消」无法区分，那条著名的 *"User declined to answer questions"* 就是这么来的。禁用后这条信号只能由显式取消产出（含「只填备注、一题未选」—— 契约 §2.1 里它同样走取消分支）。
- **唯一保留面板的情形**：`deliveryFailed`（用户点了提交、答案没送达扩展侧）→ **不自动收**，摘要留在界面上。否则答案静默消失、用户以为已答完，模型却只能等到超时拿 `DECLINE`，答案直接丢了。
  - 该标记必须**显式传递**而不是从 `cancelled && answers 非空` 推断：**超时归零**同样满足这个形状（已答部分会被主动回填、`cancelled` 为真），但那条路径答案是**送达成功**的 —— 误判会让「答了几题后挂机超时」留下永不收起的过期卡片，正是本次要消除的现象。故 `AskUserAnsweredState` 增加 `deliveryFailed?`，由 composable 按 `!payload.cancelled && !delivered` 置位。
  - `applyCompletion` 还必须**保留**该标记：权威 `details` 里没有这个本地判定，直接覆盖会把「答案没送出去」抹成一次普通取消。
- 实现位置：`utils/askUserQuestion.ts`（`ASK_ANSWERED_AUTO_CLOSE_MS` / `canSubmitAnswers` / `shouldAutoCloseAnswered` / `deliveryFailed` 字段）、`composables/askQuestionStore.ts`（`suppressed` + `dismissAnswered` + 权威覆盖时保留 `deliveryFailed`）、`AskUserQuestionPanel.vue`（`dismiss` emit + 收起定时器 + 按钮禁用 + `draftAnswers` 复用）、`useSessionConversation.ts` / `ConversationView.vue`（`dismissAskAnswered` 接线）。
  - 收起定时器监听 `showAnswered`（布尔）而非 `props.answered`（对象）：权威 `details` 会整体替换摘要对象，监听对象会让计时器被重新触发、消失时机随「权威结果何时到达」飘。
- **验证**：`forge-ui` **264/264**（252 → +12：纯逻辑 7 + 状态仓 5）、`vue-tsc` 0 错。**反向验证**：注释掉 `answered` 里的抑制判断 → 恰好「dismissAnswered 后迟到 completed 不得重新弹出」与「clearAnswered 同样抑制」两条**变红**、其余 11 条保持绿，证明锁定在与 bug 同一位置。
- 文档：PRD CV-S12 交互条目重写、新增 **AC-CV-050**（答完即收 + 空 payload 禁用提交）、AC-CV-043 措辞更新；`coverage-matrix.md` U-CV-022（函数清单与断言）、U-CV-025（抑制集与反向验证）、新增 AC-CV-050 行；`e2e.md` E-CV-026 新增「答完即收」与「提交按钮禁用」两组断言；`artifacts.json`、`test/index.md` AC 范围同步。

## v3.70 (修复：问卷预览内列表黑点落到框外 + 预览列收窄)

- 用户反馈（两条，真机试用 v3.69）：
  1. 「右侧预览的 ul、ol 的黑点在框外，让他显示在框内」；
  2. 「我觉得预览的这种是不是框可以窄一点」。
- 修复 1（**黑点在框外 —— 全局 reset 吃掉列表内边距**）：
  - **根因链**：`global.css` 有 `* { margin: 0; padding: 0 }` 通用重置，作者样式压过浏览器对 `ul/ol` 默认的 `padding-inline-start: 40px` → `padding-left` 变 0；而 `list-style-position` 仍是默认的 `outside`，黑点画在内容盒**左侧**，`.ask-preview-body` 只有 10px 内边距托不住 → 黑点落在 x ≈ 10 − 11.5 ≈ **−1.5px**，露在圆角框外（列表序号 `1.` 同样被切）。`MessageCard.vue:547` 当初正是靠显式 `padding-left: 0 + list-style-position: inside` 绕开同一个坑。
  - **修复**：`.ask-preview-body` 显式补回列表样式 —— `padding-left: 1.3em` + `list-style-position: outside`（保留悬挂缩进，换行文字与首行对齐）+ 嵌套列表不叠加外边距 + 末块不拖底部空隙。
  - **顺带修掉一个同源缺陷**：容器上的 `white-space: pre-wrap`（给纯文本预览用）会把 marked 输出中标记之间的换行空白节点渲染成换行 → 每两个列表项之间多出一整行空隙。列表容器恢复 `white-space: normal`，`li` 内部仍保留 `pre-wrap`。
- 修复 2（预览列收窄）：分栏比例 `1fr : 1fr` → **`1.4fr : 1fr`**（820px 面板下预览 390 → 325px，选项列 455px）。依据：分栏态下选项描述已被 `.ask-split .ask-option-desc` 隐藏，左列只剩选项名，不需要一半宽度。
- **验证**：`forge-ui` 252/252、`vue-tsc` 0 错；另用 Playwright 起探针页（抽真实 `.vue` scoped 样式 + 真实 `renderMarkdown`）在 Chromium 里实测：旧态 `ul` 内容盒距框内沿仅 10px、黑点 x ≈ −1.5px（框外），新态内容盒 24.9px（框内）；`ul` 高度 86px → 35px 证实空行消失；窄至 200px 预览仍不越界。

## v3.69 (修复：问卷面板倒计时恒显示 0（响应式缓存）+ 多选下「自己答」与选项并列)

- 用户反馈（两条，真机试用 v3.68）：
  1. 「多选的情况下，自己答可以作为其中一个答案，而无需把其他选项取消勾选」；
  2. 「右上角的读秒倒计时，现在一直是 0」。
- 修复 1（**倒计时恒为 0 —— 真 bug，computed 缓存了首屏空值**）：
  - **根因链**：面板挂在 `v-if="!showResultView"` 下，**常驻挂载**（首屏没有问卷也渲染）→ 此时 `askDeadline` computed 就求值一次，把 `undefined → null` **缓存**；而它依赖的 `askDeadlines` 是**普通 `Map`**（旁边三个表都是 `reactive`，唯独这个漏了）→ 后续 `set` 不产生依赖变更 → computed 永不重算 → 面板拿到的 `deadline` 恒为 `null` → `tick()` 里 `if (at === null) return` 每次直接返回 → `remaining` 停在初值 **0**。
  - **修复 a**：把四个会话级表 + 三个 computed 抽成 `forge-ui/src/composables/askQuestionStore.ts` 的 `createAskQuestionStore`（只依赖 vue 响应式原语，`bridge` 仅作类型引用），四张表统一 `reactive`。抽出来的目的是**可测** —— 组件层没有组件测试设施，这组状态原本零回归锁。
  - **修复 b**：`AskUserQuestionPanel` 增加 `watch(() => props.deadline)` 自愈兜底：只要拿到有效截止时刻就保证秒表在跑（`props.request !== null` 时），释放（提交 / `tool.completed`）时停表归零。防「某条路径只更新了 deadline」再次静默卡 0。
  - **回归锁 + 反向验证**：新增 `forge-ui/test/askQuestionStore.test.ts`（9 例），前两条专钉这个时序（先读一次 computed 缓存空值 → 再 `accept` → 再读）。**反向验证**：把 `deadlines` 改回普通 `Map`，恰好这 2 条变红、其余 7 条保持绿 —— 证明锁在了正确的位置。
- 修复 2（**多选下「自己答」与选项并列**）：原先三个地方把「自己答」写死成与选项互斥（`selectOption` 多选分支清 `custom`、`selectCustom` 无条件清 `selected`、`onCustomInput` 无条件清 `selected`），多选时只能二选一。现按题型分治：
  - **单选**：保持严格互斥（选选项即清文本，反之亦然）—— 契约 §2.1 的 `kind` 三态下 `custom` 优先于 `option`，残留文本会静默覆盖刚勾的选项。
  - **多选**：两者**并列**，勾普通选项不动「自己答」的文本，反之亦然；点「自己答」变成**开关**（收起只折输入框、**不丢文本**）。
  - **提交形态**：多选的 `custom` **并入 `selected` 末位**（与「自己答」行排末尾的视觉顺序一致），**不**另起 `kind='custom'` 条目 —— 对模型而言这仍是「一个多选答案」，多产一条会改变 `content.text` 的段数与 `<serial>` 语义。契约 §2.1 已补这一条（`selected` 本就是 `string[]`，未限定只能是选项 label）。
  - **选中态**：新增 `customRowSelected` —— 多选下收起输入框后文本仍在答案里，该行必须**保持高亮**，否则界面谎称「没选这一项」而提交的答案里却带着它。选项行文案随之区分（多选显示「可与其他选项同时选」）。
- 代码：新增 `forge-ui/src/composables/askQuestionStore.ts`、`forge-ui/test/askQuestionStore.test.ts`；`forge-ui/src/composables/useSessionConversation.ts`（四个表 + 三个 computed 改为调用状态仓，`onAskUserQuestionRequested` / `submitAskUserAnswers` / `onToolCompleted` 收敛为 `accept` / `settle` / `applyCompletion`）、`forge-ui/src/components/AskUserQuestionPanel.vue`（deadline watch + 多选并列 + `customRowSelected` + 选项行文案）、`forge-ui/src/utils/askUserQuestion.ts`（多选合并 custom 进 `selected`；`AskDraft.custom` 注释区分题型）、`forge-ui/test/askUserQuestion.test.ts`（+3）。
- 文档：契约 §2.1 新增「多选里的自定义答案」；PRD `03_conversation.md` CV-S12（业务数据指明状态仓与「必须 reactive」的告诫、交互条目区分单选互斥/多选并列、AC-CV-044 补多选自定义并入 `selected`、AC-CV-047 边界补「常驻挂载下仍须正常读秒」）；`test/03_conversation/coverage-matrix.md`（U-CV-022 补多选并存断言、新增 U-CV-025 状态仓回归锁、E-CV-026）；`test/03_conversation/e2e.md`（E-CV-026 多选并列、E-CV-027 读数必须 > 0）。静态示意稿 `prototypes/ask-user-question-panel-v2.html` 增用例 D（多选并列）。
- 验证：`forge-ui` 252/252 单测全绿（240 → +3 纯逻辑 + 9 状态仓）、`vue-tsc` 0 错；反向验证见「修复 1」。
- 已知缺口：组件层交互（选项行高亮、输入框展开/收起、按钮出现消失）仍无组件级自动化回归锁，E-CV-026 / E-CV-027 是唯一验证路径。
- 剩余风险：末步在 `已答 0/N` 时仍可提交，依旧落 `DECLINE`（等价取消）；要堵需「0 答禁用提交」或二次确认，尚未做。

## v3.68 (改进：问卷面板操作条上移标题行 + 单选自动前进 + 「自己答」折叠为选项 + preview 尺寸稳定)

- 用户反馈（四条，均来自真机试用 v3.67）：
  1. 右侧 preview 「样式会动会变形，要固定住，不应该跳来跳去」；
  2. 「选完一个 tab 页，自动切到下一个」，上一题 / 下一题 留给用户手动点；
  3. 按钮放顶部、「放到待回答左侧」（在「等待回答 · Ns」徽标左边），「已答」也上顶部，取消按钮同样上移；
  4. 「自己答太宽了，就作为一种选项」—— 不是什么时候都能选/常驻，选其他选项就不填、选了自己答才给填，整体压缩成一个选项。
- 修复 1（**preview 尺寸稳定**）：`.ask-preview` 由 `height:auto + max-height:260px` 改为**固定 `height:240px` + flex 纵向布局 + body 内滚动**，caption 也 `flex-shrink:0` + 单行省略。原因：preview 是各选项长短差很大的 markdown，高度随内容浮动时，hover 到不同选项会让整个分栏区、面板底部与下方输入框整体上下跳。**这是个易复发点，样式里已写明「不要改回 height:auto / max-height」。**
- 修复 2（**单选自动前进**）：新增纯函数 `shouldAutoAdvance(multiSelect, index, questionCount)`，`selectOption` 命中单选后调用。三条不前进：多选（前进等于打断继续勾选）、点「自己答」（要留输入时间，`selectCustom` 根本不调）、末步（无路可走）。抽成纯函数是为可单测 —— 组件层没有组件测试设施，规则写在 `selectOption` 里就只能靠 E2E 兜。
- 修复 3（**操作条上移标题行**）：底部 `.ask-actions` 整块删除，`已答 n/N` / 上一题 / 下一题 / 取消 / 提交答案 全部移入 `.ask-heading`（标题与状态徽标之间）。**结构坑**：原来整个头部是一个 `<button>`（点任意处折叠），里面再塞按钮就是非法 HTML 嵌套 → 头部改为 `div[role=button][tabindex=0]`（保留整行点击 + Enter/Space 折叠），操作条容器加 `@click.stop`，否则点「提交答案」会顺带把面板折叠掉。视觉层级：新增 `.ask-btn-mini`，并让「上一题 / 下一题」透明底降级，形成 导航 < 取消 < 提交 的权重。折叠时操作条随之隐藏。
- 修复 4（**「自己答」折叠为选项**）：删除原常驻虚线大卡片（`.ask-custom` / `.ask-custom-label`），改为选项列表**末位的一行**（复用 `.ask-option` 全套形态与 radio/checkbox 标记），选中才在分栏区**下方整宽**展开输入框（照抄 rpiv guideline：分栏时不挤进窄选项列）。展开态存组件内 `customOpenByTab`（按 tab 记忆），**不进 `AskDraft`** —— 它是纯 UI 展开态，「选中自己答但还没输入」不应计入「已答 n/N」，所以 `isDraftAnswered` / `buildAskUserAnswers` 等纯逻辑零改动。互斥收紧：**多选分支此前不清 `custom`**（`selectOption` 只在单选分支清），先输入自定义文本再勾多选会让 `buildAskUserAnswers` 的 custom 优先分支静默吃掉刚勾的选项 —— 本次一并修掉，两条分支都清空并撤销展开态。
- 代码：`forge-ui/src/components/AskUserQuestionPanel.vue`（头部重构 + 选项区重构 + CSS 三处；净增 `.ask-head-actions` / `.ask-btn-mini` / `.ask-option-custom`，删除 `.ask-custom*` / `.ask-actions*` / `.ask-nav` / `.ask-heading-toggle`）；`forge-ui/src/utils/askUserQuestion.ts`（+`shouldAutoAdvance`）；`forge-ui/test/askUserQuestion.test.ts`（+3）。
- 验证：`forge-ui` 240 单测全绿（237 → +3）；该包 typecheck 0 错。
- 文档：`prd/03_conversation.md` CV-S12 交互与反馈条目重写（操作条位置 / 自动前进 /「自己答」形态 / preview 固定高度）；`test/03_conversation/coverage-matrix.md` U-CV-022 补 `shouldAutoAdvance` 与断言、E-CV-026 重写；`test/03_conversation/e2e.md` E-CV-026 操作 / 断言 / 负向 / 汇总行同步（新增「点操作条按钮不得顺带折叠」负向断言）。
- **已知缺口（沿用 v3.67）**：组件层渲染与交互（按钮位置、自动前进、展开/收起）**无自动化回归锁** —— forge-ui 测试均为纯函数 `node:test`，无组件测试设施；E-CV-026 是唯一验证路径，真机观察与 E2E 才能覆盖。
- 剩余风险（仍未做）：末步仍可在 `已答 0/N` 时提交 → 依旧落 `DECLINE`（等价于取消）；自动前进使「选完即离开该屏」，想反复比对 preview 的用户需靠 hover 或点「上一题」回看（hover 仍会更新预览，未受影响）。

## v3.67 (改进：问卷面板改向导式步骤导航，「提交答案」只在末步出现)

- 用户反馈：多题问卷底部只有「提交答案」没有「下一步」，且提交后面板直接收起，希望是向导式流转。
- 澄清（不改的部分）：tab 本就是**并列表单分页**而非步骤条 —— 契约允许部分作答（未答题不产出 `answers` 条目），每屏可跳过/可回填/可乱序点，因此终点只需一个动作。原型也只有单个「提交答案」（`prototype.js:174`）；原型 HTML 里 `/* Submit tab */ .review-*` 那套审阅样式是**从未接线的悬空 CSS**（`prototype.js` 内搜不到「审阅」）。「提交后收起」也是既定生命周期：点提交 → 乐观折成已答摘要 → `tool.completed` 用权威 `details` 覆盖 → **下一条用户消息**才真正清掉，不是立即消失。
- **查出的真问题（本次改动动机）**：`已答 0/N` 时点「提交答案」与点「取消」对模型**完全等价** —— 零段 envelope 直接落到 `DECLINE_MESSAGE = "User declined to answer questions"`，且 `details.cancelled` 被置真（`extensions/src/askUserQuestion/envelope.ts:76-78`）。模型分不清「我点了提交」与「我点了取消」，而 `已答 0/N` 下按钮既不禁用也不改文案。这正是「提交了就关闭了、模型却说 declined」的来源。
- 修复：向导式步骤导航。
  - 步骤序列 = 题目 `0..N-1` + 末位「备注」tab，共 `N+1` 步；底部左侧新增「上一题 / 下一题」沿序列逐屏走，与点 tab 同路径（同样重置 hover 预览，避免上一题 preview 残留）。
  - **「提交答案」改为只在末步渲染** —— 中间步该按钮根本不存在，上述歧义路径被结构性消除。代价：部分作答者需走到末步才能提交（2 题问卷 = 2 次「下一题」）。
  - tab 仍可自由点击，顺序不强制；两种导航不冲突。
  - 单题场景无 tab 栏 → `stepCount=1` → 不出导航、提交按钮常驻（**行为与改造前一致**，零回归面）。
- 代码：`forge-ui/src/utils/askUserQuestion.ts` 新增纯逻辑 `stepCount / isLastStep / canStepPrev / canStepNext`；`AskUserQuestionPanel.vue` 新增 `stepPrev / stepNext` + `.ask-actions-left` / `.ask-nav` 布局（导航按钮刻意弱化配色与尺寸，不与「取消 / 提交答案」抢注意力）+ 组件头注释补向导语义说明。
- 验证：`forge-ui` 237 单测全绿（+5：步骤计数 / 末步判定 / 前后可用性 / 单题退化 / 末步互斥）；该包 typecheck 0 错。
- 文档：`test/03_conversation/coverage-matrix.md` U-CV-022 补入 4 个纯函数与导航断言、E-CV-026 补导航与「中间步无提交按钮」断言；`test/03_conversation/e2e.md` E-CV-026 的操作 / UI 断言 / 负向 / 汇总行同步。
- **已知缺口（如实记录）**：组件层渲染（按钮出现/消失）无自动化回归锁 —— forge-ui 测试均为纯函数 `node:test`，无组件测试设施（与 v3.66 同类缺口）；E-CV-026 是该行为的唯一验证路径，跑 E2E 前勿信单测。
- 剩余风险（本次未做）：末步仍可在 `已答 0/N` 时点提交 → 依旧落 `DECLINE`（等价于取消）。要彻底堵住需再补「0 答时禁用提交」或「未答满二次确认」，用户本轮只选了导航方案。

## v3.66 (修复：冷启动会话树延迟出现——pi 扩展预热不得在 openProject handler 内同步触发)

- 用户反馈：首次 app 启动后项目树已显示，但会话树一直空白，隔几秒才出内容。
- 根因（v3.46 首条消息卡顿修复的副作用）：`main.ts` 在 `project.opened` 上挂 `void warmPiResourceLoader(opened)` —— **`void` 只保证不 await，不保证不阻塞**。`resourceLoader.reload()` 的同步前缀（`SettingsManager.create` + `new DefaultResourceLoader` + jiti 首段模块解析，本机 10 个包实测 3~9s）是**在 `project/openProject` 的 RPC handler 内联执行**的（`rpc/projectMethods.ts` 在 handler 内同步 `emit('project.opened')` 之后才 `return`），于是把该请求**自身的 IPC 响应**也堵住：渲染进程卡在 `await call(...)` → `selectProject` 后面的 `loadSessions()` 根本没机会发出 → 会话树空白到编译结束。而项目已渲染是因为 `queryProjectList` 是纯 store 内存读、在 openProject 之前就返回了。
  - **放大器（结构原因）**：前端把 `loadSessions()` 串在 `openProject()` 之后，但 `session/querySessionList` 传 `{}` 返回**全部**会话、与打开项目零依赖 —— 两个本可并行的请求被写成严格串行。
  - **首启叠加**：`createStartupUpdate` 在 `preinstallDone=false` 时逐项 `pi install` 推荐组件（子进程 + 网络 + 磁盘），与冷编译抢 I/O，首次启动更明显。
  - 附注：pi 扩展模块缓存是 loader.js 的**进程内 Map**（按 cwd 记忆），跨进程全冷 → **每次冷启动都要重编译一遍**，不是"只慢第一次"。
- 修复（两处，均不触碰 pi 的缓存语义）：
  1. `forge-desktop/src/main.ts`：新增常量 `PI_WARMUP_DEFER_MS = 1500`，`project.opened` 改为 `setTimeout(() => void warmPiResourceLoader(path), PI_WARMUP_DEFER_MS)`，让启动关键路径（项目/会话列表 IPC，毫秒级）先跑完再预热。代价：预热完成时刻推迟同样时长，对首条发送无实质影响。
  2. `forge-ui/src/App.vue` `onMounted`：`void loadSessions()` 与 `void loadProjects()` **并行**发出，会话请求排到 openProject/预热之前落地。安全性已核实：会话树以 projects 为外层循环按 `projectPath` 分组（`ProjectTree.vue` `sessionsOf`），sessions 先到无副作用；且 `currentProjectPath` 无 watcher，不会重复触发。
- 验证：
  - `forge-desktop` 234 单测全过 + `forge-ui` 232 单测全过（合计 466）；两包 typecheck 0 错。
  - **新增 E2E 回归锁 E-SM-008**（`e2e/session.spec.ts` `SESSION-E2E-008`）：init script 抢在 mock 句柄赋值瞬间注入 `seed('project/openProject')` 延迟 6s + 会话种子，断言 `.tree-project` 先到、且 `.tree-session` 在 **2000ms** 内到位。**已实测 RED→GREEN** —— 仅回退 `App.vue` 那一行并行调用，`.tree-session` 在整个 2000ms 窗口内解析为 0 个元素、用例失败；恢复后 543ms 通过。测试文档同步 `test/02_session/e2e.md` + `coverage-matrix.md`。
  - 缺口保留：`main.ts` 侧改动（延后预热）仍无自动化覆盖（Electron 入口，不可单测）。
- **顺带发现（与本次修复无关，未改）**：
  - `SESSION-E2E-001` 在当前工作区**确定性失败**：期望 `.tree-session` 最后一行为新会话名，实得「已有会话」（数量断言 `toHaveCount(2)` 通过，失败在顺序断言）。已用「仅回退本次 `App.vue` 改动」做对照——**失败与本次改动无关**，属工作区既有问题（疑似新建会话进 activatedOrder 后置顶，与用例 `.last()` 期望不符），需另行定位。
  - `docs/test/02_session/e2e.md` 的 `E-SM-007` 与 `coverage-matrix.md` 的 `E-SM-007` **指向不同用例**（前者「多窗口窄窗格工具组」→ `mwToolGroupVisible.spec.ts`；后者 AC-SM-028~030 项目选择器 → `session.spec.ts`）。编号冲突，去留待裁定（同模块 07 双覆盖矩阵的同类问题）。
- 文档同步：`knowledge/pi-extension-cold-load.md` 新增「二次回归」一节（含可复用的排查判据"启动后某块 UI 空白数秒且后续操作正常 → 查是否有重活挂在启动关键路径的同步段上"），并给原「修复模式」条目加上警告——该触发点本身就是本次问题来源。
- 剩余风险：预热推迟 1500ms 后若用户在该窗口内就发首条消息，仍可能冷编译一次（与 v3.46 记录的「预热与首条发送几乎同时发生」同类）；根因（jiti 编译留在主进程）未动，根治仍需把 pi 会话运行时挪出主进程。

## v3.65 (功能：ask_user_question 内嵌问卷 + 自建内置扩展，移除 rpiv 推荐项)

- 需求：模型在多分支决策场景下频繁猜测，需要能在不确定时主动向用户确认（原型 `prototypes/ask-user-question-prototype.html`：内嵌输入框上方、N+1 tab、左右 preview、多选 checkbox、备注、已答折叠摘要、推荐标记）。
- 方案：**Path 2 —— forge 自建 pi 内置扩展**，而非接入 rpiv npm 插件。原因：rpiv 插件的完整 UX 依赖 `ctx.ui.custom()`，而该接口在 RPC 宿主恒返回 `undefined`（`rpc-mode.js` 文档原话），forge 走 RPC 通路只能降级到逐题弹窗（单选点按、多选打数字、无 preview、无备注），原型可还原度仅约 15%。自建扩展用 pi 官方 `registerTool` SDK + 照抄 rpiv 的业务契约（schema / envelope），可 100% 还原原型且完全可控。
  - **扩展层**（`packages/forge-extensions/src/askUserQuestion/`）：`schema.ts`（TypeBox 入参，1–4 题 / 2–4 选项 / label ≤60 / header ≤16）、`types.ts`、`validate.ts`（6 条校验规则）、`envelope.ts`（模型侧三段引导文本逐字照抄 + envelope 三形态）、`format-answer.ts`、`extension.ts`（注册 `ask_user_question` 工具 + 与 pi 解耦的纯逻辑核心）、`channels.ts`。**双阈值超时**：60s 下发面板驱动倒计时（归零由面板主动回填已答部分），extension 实际等 60s + 1.5s 兜底，避免「extension 先超时 → 已答部分丢失」竞态。
  - **传输层**：`conversation.askUserQuestionRequested`（事件，main→renderer，已登记 `FORGE_EVENTS` 白名单）+ `askUserQuestion/reply`（RPC 方法，renderer→main 唯一上行入口）+ `window.forge.askUserQuestion.{onRequest,reply}`。`sessionId` 为**必需字段**。
  - **会话隔离**（关键）：`bindAskUserBus` 按**每会话私有总线**订阅，`sessionId` 取自订阅闭包（无需从 `ctx.sessionManager` 反查）；回填经**该会话**总线投递，无 lease 返回 `delivered:false` 且零投递。防的是「N 窗格同时弹 N 份问卷」与错窗格回填 —— 多窗格画布（`MultiWindowCanvas.vue`，PRD 02 TD-SM-02 方案 A）下比「看不到问卷」更危险的是**无报错的错误数据进入模型上下文**。`removeSession` 退订，迟到请求不再上抛。
  - **UI 层**：`AskUserQuestionPanel.vue`（923 行，原型形态：tab / 左右分栏 preview / 多选 / 备注 / 已答摘要 / 倒计时）+ `utils/askUserQuestion.ts`（纯逻辑，可单测）+ `useSessionConversation` 按 `sessionId` Map 隔离的问卷态。
- **两处有意偏离 rpiv**（契约 §1.4）：① `preview` **不回流**给模型 —— envelope 不含 `selected preview:` 段（rpiv 回流是因 CLI 无面板被迫为之），`details.answers[].preview` 照常填充供 UI 面板渲染，省 token 且上下文干净；② 新增 `options[].recommended?: boolean` 扩展字段（原型有、rpiv schema 无），UI **双通道**识别：`recommended===true` 或 label **尾部** `(Recommended)` 后缀均渲染「推荐」徽标，后缀**仅显示层**剥离、回填 label 保持原始值（模型有很强的旧习惯，双通道才稳）。
- **冲突处置**：`recommendedPlugins.ts` 移除 `@juicesharp/rpiv-ask-user-question`（v1 清单 11 → 10）。运行时不靠「先注册者胜」的注册顺序赌运气，而在 `createPiAgentSessionFactory.ts` 注入 `extensionsOverride` **纯代码过滤**该插件 —— 不写用户 `settings.json`，`pi-subagents` / `rpiv-todo` 不受影响，系统 `pi` CLI 仍照常加载该插件（不同宿主，各自独立）。实测确认过滤语法：`extensions: ["-index.ts"]` ✅ 生效；⚠️ 文档 `docs/packages.md:212` 称 `extensions: []` 表示「load none」，**实测仍加载**（走 `collectDefaultResources` 分支），文档与实现不一致，已记档避坑。
- 代码：新增 `packages/forge-extensions/src/askUserQuestion/*`（8 文件）+ `packages/forge-ui/src/components/AskUserQuestionPanel.vue` + `packages/forge-ui/src/utils/askUserQuestion.ts` + `packages/forge-extensions/test/askUserQuestion/*`（3 文件）+ `packages/forge-ui/test/askUserQuestion.test.ts`；改 `forge-core/src/conversation/conversationService.ts`、`forge-core/src/rpc/conversationMethods.ts`、`forge-core/src/index.ts`、`forge-desktop/src/ipc-contract.ts`、`forge-desktop/src/preload.ts`、`forge-desktop/src/pi/piConversationAdapter.ts`、`forge-desktop/src/pi/createPiAgentSessionFactory.ts`、`forge-desktop/src/pi/recommendedPlugins.ts`、`forge-ui/src/bridge.ts`、`forge-ui/src/mock-bridge.ts`、`forge-ui/src/composables/useSessionConversation.ts`、`forge-ui/src/components/ConversationView.vue`、`forge-desktop/test/pi/piConversationAdapter.test.ts`、`forge-desktop/test/pi/startupUpdate.test.ts`。
- 依赖：`packages/forge-extensions` 声明 `"typebox": "1.3.7"`（**包名是 `typebox`，不是 `@sinclair/typebox`**；版本与 pi 0.84.3 的 pin 一致）。注意 pi **不** re-export `Type`，必须从 `typebox` 直接 `import { type Static, Type } from 'typebox'`。
- 文档：`plan/ask-user-question-contract.md`（契约冻结，三层归属表 + 落地接线点 + 开放项全裁定）+ `plan/ask-user-question-extension.md`（开发计划 WU-00~11）；`prd/03_conversation.md` 新增 CV-S12 与 AC-CV-043~049；`api/03_conversation.md` 新增 §11（事件 + RPC 方法 + preload + 桥接约定 + 状态机）；`test/03_conversation/coverage-matrix.md` 新增 U-CV-022~024 / A-CV-016 / E-CV-025~027，并补上 **CV-S11 遗留未展开**的 E-CV-020~025；`test/03_conversation/e2e.md` 新增 E-CV-020~027 章节与汇总行；`prd/07_installer_update.md` 与 `test/07_pi/coverage-matrix.md`、`test/07_installer_update/coverage-matrix.md` 同步清单 11 → 10 与 AC-IN-015 语义反转；`artifacts.json` 登记 `CV-S12_ask_user_question`。
- 验证：`forge-extensions` 43 单测全绿（schema 约束 / 校验 / envelope / 超时 / 取消 / 部分作答 / execute 端到端 / 注册面）；`forge-ui` 单测全绿；`forge-desktop` 适配器新增 6 例（会话隔离 / 畸形载荷 8 种 / 退订 / leaseless 降级）全绿；全仓 typecheck 通过。**顺带修出一个真 bug**：`removeSession` 未退订新增的问卷 channel（由退订测试暴露）。
- 已知未验证：`execute` await 期间是否阻塞 agent 主循环（需真实 pi 会话）；真实 `pi.events` 总线上的往返；`extensionsOverride` 与自建工具的联合效果。
- 文档结构待整理：模块 07 存在两份覆盖矩阵（`test/07_pi/` 为 artifacts.json 引用的规范版，`test/07_installer_update/` 为 v3.64 新建），E-IN 编号重叠且语义不同，合并去留待裁定。

## v3.64 (扩充：推荐组件清单 v1=10 → 11，添加 ask_user_question)

- 需求：模型在多分支决策场景下频繁猜测，希望让模型在不确定时主动向用户确认（原生 pi TUI 终端插件 `@juicesharp/rpiv-ask-user-question`）。
- 方案：仅完成最小接入（插件上架）。`RECOMMENDED_PLUGINS` 末尾追加 `@juicesharp/rpiv-ask-user-question`，首启静默预装后即被自动写入共享 `~/.pi/agent/settings.packages`。forge UI 内对该工具调用尚无原生 host dialog（Electron 非 TTY，插件原生 TUI 不工作），模型调它时仍会走标准失败路径；完整 UI 接入（按 prototypes/ask-user-question-prototype.html 设计 AskUserQuestionPanel.vue）作为后续独立 work item。
- 文档：`prd/07_installer_update.md` IN-F02 业务规则 / TD-IN-03 / 清单 v1 数 = 10 → 11 三处；新建 `test/07_installer_update/coverage-matrix.md`（AC-IN-015 验证清单包含 ask_user_question）；`recommendedPlugins.ts` 顶部 JSDoc `10 → 11`。
- 范围：仅 plugins 清单 + 文档同步；UI 组件未交付。

## v3.63 (修正：Todo 面板按会话隔离 + 长列表锁进行中)

- 需求：用户反馈「切换会话丢失 todo 任务窗口」+「任务超 3 且 pending > 3 时滚动条锁到 in_progress」（2026-10）。
- 方案：**(1)** `useSessionConversation` 的 `todoSnapshot` 由单 ref 改为 `reactive(new Map<sessionId, TodoSnapshot>())`，对外暴露的 `todoSnapshot` 改 computed = 当前会话 Map 槽位；`resetForSession` 不再清空 todo，按 sessionId 隔离、切走再切回还原上次视图；`onToolCompleted` 的 todo 分支按当前 `sessionId` 写入对应槽位，多会话同时有 todo 互不串。**(2)** TodoPanel 新增可见性保证（v3.63 修正）：有 in_progress 时保证其在 3 行可视窗口内（不强求顶部，用户不需手动滚动即可看到），无 in_progress（全部完成）时滚到最后一行；触发时机：初次挂载 / 折叠→展开 / 布局变化；函数内部检查目标行已可视则 no-op，不抢用户手动滚动位置。v3.63 初版阈值「总任务>3 且 pending>3」过于严格被用户反馈后去掉。
- 限制：仅内存，APP 退出随进程消失；切走会话不清空，切回时还原上一份有效快照；用户手动滚动后状态变化才重新贴顶（与默认下动一律贴顶的差异是用户主动下动不会被抢）。
- 文档：`prd/03_conversation.md` CV-S11 业务规则 / 交互反馈 / 状态流转 / AC 表（AC-CV-041 改为会话隔离语义，新增 AC-CV-042 可见性保证，v3.63 修正去阈值）+ TD-CV-11 改为 B 方案 + 自检表；`api/03_conversation.md` §10 订阅约定同步；`test/03_conversation/coverage-matrix.md` AC-CV-041 / 新增 AC-CV-042；`artifacts.json` `CV-S11_todo_panel` 加 `amended: 2026-10` 与 `AC-CV-042`。
- 代码：`composables/useSessionConversation.ts`（单 ref → reactive Map + computed）、`components/TodoPanel.vue`（ensureTargetRowVisible + layoutKey 触发 + watch/onMounted）。

## v3.62 (功能：输入框上方 Todo 面板 + tool.completed 透传 details)

- 需求：用户要求「想做一个 todo 的页面展示，参考 opencode 的折叠式 checklist 形式」（附 opencode 参考图 2026-09-10）。
- 方案：**(1)** forge-ui 在主会话输入框上方渲染只读 todo 面板（TodoPanel.vue + useTodoPanelSessionState），复用 pi `todo` 工具返回的 `details` 快照作为单数据源（与 pi TUI 端 rpiv-todo 面板同款视觉：标题「已完成 X / 共 Y 个」+ 状态字符 `○/◐/✓` + activeForm 括号 + 完成态删除线 + tree 前缀 `├─/└─`），点击头部任意位置折叠/展开；**(2)** 仅做只读 + 折叠，不做快捷键、手动增删改、拖拽、依赖图编辑、跨会话重放、持久化；**(3)** 空任务时整个面板从 DOM 卸载（不留高度、不留占位）；**(4)** IPC 契约扩展：模块 04 TE-S05 在 `tool.completed.result` 上增加可选 `details` 字段透传 pi 工具结构化详情（补充不重写，旧使用方零变更；JSON omit 语义）。
- 文档：`prd/03_conversation.md` 加 CV-S11（5 项 AC + 1.2/1.3/1.4/2/3.3/3.4/3.5/4 全节承接） + `prd/04_tool_execution.md` 加 TE-S05（3 项 AC + 同节承接）；`prd/index.md` 跨模块索引添 `CV-S11 ↔ TE-S05`；`artifacts.json` 添 `extensions` 节点；`api/04_tool.md` 添 `details` 字段示例 + `api/03_conversation.md` 添 §10 订阅约定；`test/03_conversation/coverage-matrix.md` + `test/04_tool/coverage-matrix.md` 添 5 + 3 行 AC + 对应 unit/api/e2e 设计。
- 范围：仅前/中端（forge-ui + forge-desktop IPC + forge-core 契约）；pi TUI 端 rpiv-todo 不动（单数据源自然一致）。
- 待开发：进入 dev-tdd 完成实现。

## v3.61 (功能：模块 07 IN-S01~04 交付——安装包、静默预装、应用自更新、组件联动更新)

- dev-flow run `20260908164205` 完成（5 WU：startup-state / updater-rpc / updater-ui / updater-e2e / packaging；D0~D8 全过，QA 三轮终审 PASS）。
- 壳层基础（IN-S02/IN-S04）：`updater-state.json`（userData，schemaVersion/lastRunForgeVersion/preinstallDone/preinstallDoneAt/lastUpdateCheckAt/components，原子写+损坏重建）；内置推荐组件清单 10 个；首启静默预装（settings.packages 补缺只增不删，经内置 CLI `pi install`）与 forge 版本变化联动更新（`pi update --extensions`，失败静默保留旧标志）；main.ts 启动后台编排 fire-and-forget 不阻塞启动。
- 应用自更新（IN-S03 后端）：集成 electron-updater（GitHub Releases feed）；`updater/getState|checkForUpdates|downloadUpdate|quitAndInstall` 四方法 + `updater.stateChanged` 事件（FORGE_EVENTS 白名单登记，回归锚点见测试）；错误码 6003/6004/6005；启动自动检查；feed 未配置静默降级不触碰网络；手动更新成功回写 components 快照 +「包名 旧→新 (来源=手动)」结构化日志（QA G1）；检查完成回写 lastUpdateCheckAt（QA G4）。
- 应用自更新（IN-S03 前端）：设置页「关于」Tab 自更新交互——分区打开自动检查 + 手动检查、发现新版 toast 一次 + 分区常驻「发现新版本 + 更新按钮」、下载进度百分比、下载完成「重启安装」→ **居中确认弹窗**（fixed 遮罩 + 居中 box，标题含新版本号 +「关闭应用并安装更新，完成后自动重启。」+ 取消/确认安装，取消停留当前版本；QA G6）；检查/下载/安装失败静默可重试。
- 安装包（IN-S01）：electron-builder NSIS per-user（oneClick + perMachine=false，免管理员）；`dist`/`dist:dir` 脚本；NSIS 实测产出 forge-0.1.0-x64-setup.exe + latest.yml + app-update.yml（发布前替换 publish owner/repo 占位）。
- E2E：`updater.spec.ts` E-IN-001~004（发现新版 toast 一次+常驻、下载进度→确认弹窗→quitAndInstall 调用捕获、检查失败静默、无新版/后台更新无提示无「组件/插件」字样——QA G3）；settings.spec 9/9 回归。
- 验证：typecheck 三包 0 错；单测 core 365 / desktop 223（+31 模块新增）/ ui 178 全过；E2E settings 9/9 + updater 4/4；smoke 为 HEAD 存量已知失败（v3.52 有案）。
- 文档同步（QA G2）：coverage-matrix AC-PI-004 补 manual 标注 + 发布前 manual checklist 第 6 项；B2 备注更正白名单回归锚点（appUpdater.test.ts）。
- 未提交：本 run 全部改动在工作区，待用户决定提交。

## v3.60 (功能：AI 回复改动文件汇总卡片 + 真实 pi 会话 diff 渲染修复)

- 交互原型：`prototypes/changed-files-prototype.html`（流式渐进 / 静态折叠 / 展开态 / 无改动轮次四场景，令牌取自 design-tokens.css）。用户确认：卡片默认折叠、diff 带行号、不出现引导性收尾文案、卡片位于轮末 footer 之下。
- ui 新增「改动文件汇总卡片」：`useChangedFiles.ts`（parseFileToolInput 按入参形状识别修改文件类工具——pi 真实 `{path,edits[]}`/`{path,content}` 与旧形状 `{file_path,old_string,new_string}` 全兼容，read/bash 形状不命中；countDiffLines 经 buildSideBySideDiff 数行；collectTurnChangedFiles 按轮收集，分轮口径同 useTurnFooter，同轮同文件聚合）+ `ChangedFilesCard.vue`（头部「N 个文件已更改」+ 总计与行级 +A -R；默认折叠；行点击行内展开 diff，edit 多 hunk 逐块 hunk i/n 分隔；路径按会话项目根转相对展示）。`displayItems` 新增 `files-summary` 项，轮末（下一条 user 前 / 流式末尾）插入，仅计 `status=completed` 的工具。
- ui 修复：真实 pi 会话工具卡 / 工具组 diff 不渲染——`toToolDiff`/`ToolCallCard` 原只认旧键名 `file_path/old_string/new_string`，pi 真实入参不匹配导致 diff 恒空；统一改共享 `parseFileToolInput`，edit 多 hunk 逐 DiffView 渲染（仅首块显示文件名）。`DiffView` 全局增加行号列（旧/新文件行号独立计数，空侧不留号）。
- desktop：`loadPiSessionHistory` 预扫描 assistant 消息 toolCall parts 建 toolCallId→arguments 映射，回填历史 tool 消息 `input`（条件性添加，无匹配不加字段，旧数据形态不变）；toolResult 缺 toolName 时从 toolCall part 兜底。历史会话切回同样显示卡片。
- 文档：`api/04_tool.md` §2 更正为真实 pi 入参形状（原文档 file_path/old_string/new_string 为 mock 形状，即本次 bug 根源）+ 前端消费口径；`api/03_conversation.md` queryHistory 补历史 tool 消息 `input` 说明。
- 验证：typecheck 三包 0 错；单测 core 365 / ui 178（+17 changedFiles）/ desktop 187（+2 history 回填）全过；E2E 新增 `changedFiles.spec` 4/4（历史回显折叠与行内 diff、工具卡 diff 修复、流式渐进出现、失败与 read 不计入）；全量 E2E 80 过 / 2 挂（smoke、E-SM-001 为 HEAD 存量已知失败，v3.52 已 stash 基线验证与本次无关）。
- 未提交：本 run 全部改动在工作区，待用户决定提交。

## v3.59 (功能：设置页改 Tab 结构「通用/关于」，版本更新迁入关于)

- 用户决策：设置页内容变多，改 Tab 结构。`SettingsPanel.vue`：header 下新增 Tab（通用/关于，active 底线 brand-accent）；「通用」= 模型配置 + 外观（现状不变）；「关于」= 版本更新分区（单栏 about-body，max-width 760px）。
- 同步落实原型反馈：版本更新分区**移除内置组件清单**（v-if Tab + 负向 e2e 断言）。
- 契约收缩：`pi/getInfo` 仅返回 `forgeVersion`（plugins 字段移除；ipc-contract/bridge/mock-bridge 同步；readPiExtensionList 保留在 piRuntime 供 IN-F02/F04 使用）。
- 原型 `updater-prototype.html` 增加设置页 Tab 模拟（通用/关于）。
- 验证：typecheck（ui/desktop）0 错；desktop 单测 piRuntime 5/5；e2e settings.spec 9/9（一次 waitForMock 环境抖动重跑通过）。
- 追加（原型确认后）：Tab 样式定稿**方案 A 分段控件 + 滑动选中块动效**（muted 容器 + 绝对定位 thumb，transform/width 0.28s cubic-bezier；深色用前景色 14% 混合提亮；函数式 ref 测量 offsetLeft/offsetWidth，watch(activeTab)+resize+onMounted 校准）；「关于」Tab 移除「forge 版本与内置组件更新」desc 行；原型整体重写（补丁编辑与 IDE 保存多次互相覆盖，改整文件重写——同文件多次 Edit 严禁并行）。

## v3.58 (原型：模块 07 更新体系交互原型 + 敲定三项反馈)

- 新增 `prototypes/updater-prototype.html`（单文件，明暗可切，令牌取自 design-tokens.css）：展示设置页「版本更新」分区全状态（已是最新/发现新版+toast/下载进度/重启安装/检查失败静默）、自更新状态机示意、后台静默流程模拟面板（updater-state 标志与明细日志）。
- 原型确认三项反馈并同步文档（PRD 07 / api/07_pi.md / db/07_installer / test/07_pi/*）：
  1. 「重启安装」点击后弹确认框（含新版本号与影响说明），确认才执行安装重启 → AC-IN-009 修订；
  2. 设置页不再展示内置组件清单（含已实现的清单 UI 移除，随 dev 调整；AC-PI-002 改为负向断言，AC-PI-003 作废）；
  3. 组件变更明细（包名 · 旧版本 → 新版本 · 来源）写结构化日志（§3.5 字段明确），updater-state.json 新增 `components` 版本快照（db schema 补字段）。
- 待用户最终确认原型后调用 dev 实现 IN-S01~04（含 PU 展示形态调整）。

## v3.57 (文档：模块 07 补齐待开发部分下游文档，dev 可接手)

- DB：新增 `db/07_installer/schema.md`——userData 独立 `updater-state.json`（用户拍板：不进 forge-store），字段 lastRunForgeVersion / preinstallDone / preinstallDoneAt / lastUpdateCheckAt + schemaVersion；损坏按默认值重建；单写者原子写。
- API：`api/07_pi.md` 扩展自更新契约（IN-S03 待开发）——updater/getState、updater/checkForUpdates、updater/downloadUpdate、updater/quitAndInstall 四方法 + `updater.stateChanged` 事件（须登记 FORGE_EVENTS 白名单）；错误码 6003（检查失败，UI 静默）/6004（下载/校验失败）/6005（安装启动失败）；预装/联动更新无 RPC（后台静默）。api/index.md 错误码表同步。
- 测试设计：`test/07_pi/coverage-matrix.md` 补 AC-IN-001~014 全基线（unit U-IN-001~004 / API A-IN-001~003 / E2E E-IN-001~004 / manual 发布前 checklist 5 项）+ 契约完整性走既有 ipcEventContract 静态扫描不单设 AC；新增 `test/07_pi/e2e.md`（自更新 UI 4 用例，mock-backend，含「预装/联动全程无 UI」反向断言）；test/index.md 行更新。
- artifacts.json：登记 07_installer 模块（prd/verification/api/db/test-e2e/test-api 均 approved）。
- 状态：模块 07 文档集就绪，可调用 dev 实现 IN-S01~04。

## v3.56 (文档：PRD 08 并入 PRD 07，合并为完整更新体系需求)

- 按用户决策，安装包与联动更新（原 PRD 08）并入 PRD 07，更名为「版本更新与安装包（pi 运行时）」，作为一套完整需求 PRD；`prd/08_installer_update.md` 删除，PRD 文件定名 `prd/07_installer_update.md`。
- 合并后结构：场景 PU-S01/S02（设置页版本更新分区，已实现）+ IN-S01~04（安装包/预装/自更新/联动更新，待开发）；决策 TD-PI-01~05 + TD-IN-01~06；AC 编号保持稳定（AC-PI-001~008 已实现、AC-IN-001~014 待开发）；自检报告合并全 PASS。
- 索引（prd/index.md、overview.md）同步：模块 08 移除，07 备注含实现进度。API（api/07_pi.md）与测试设计（test/07_pi/*）不变，安装包部分实现时再扩展。

## v3.55 (PRD：模块 08 安装包与联动更新 确认)

- 新增 `prd/08_installer_update.md`（gen-doc-prd 两轮确认，状态 PRD 已确认）：IN-S01 Windows 安装包（NSIS per-user）/ IN-S02 推荐组件首启静默预装（无感、只增不删、幂等）/ IN-S03 应用自更新（GitHub Releases，发现新版提示一次+设置页常驻入口，用户手动点击更新）/ IN-S04 引擎-插件联动更新（forge 版本变化后台静默更新组件，不提示）。
- 用户拍板：更新通道 GitHub Releases；预装对客户完全无感（不做设置页入口）；预装清单=当前 10 个插件；组件自动更新不提示、forge 更新包提示+手动；Windows only v1；semver 单 latest 通道。
- 14 条 AC（AC-IN-001~014）+ 自检报告全 PASS；索引/overview 同步。实现排期未开始。

## v3.54 (功能：模块 07 版本更新分区 + BranchBadge 两处修复)

- BranchBadge 修复（用户报障）：过滤分支输入框无法聚焦/输入——浮窗容器 `@mousedown.prevent` 吞掉 mousedown 聚焦默认行为；移除该修饰符（外层 onDocMouseDown 已按 `.git-badge` 放行）+ 打开浮窗自动聚焦过滤框；E-PM-006 过滤步骤从 `fill()` 改真实点击+键盘输入防回归。徽标图标与文字改顶部对齐（inline-flex + flex-start，原基线对齐致图标高出文字）+ 间距 2px。
- 模块 07 版本更新（设置页「版本更新」分区，明面 forge 产品更新，内部更新 pi 共享扩展）：
  - 需求对齐结论：全局 pi CLI 检测/更新不做；预装推荐插件与安装包/联动更新另立专项 PRD；引擎（内置 SDK）版本不露出。
  - core/desktop：`piRuntime.ts`（readPiExtensionList 读 ~/.pi/agent/settings.json packages + npm 实体版本，JSONC 剥离复用 piModelsFileAdapter.stripJsonComments 并导出；updatePiExtensions 经 ELECTRON_RUN_AS_NODE 跑内置引擎 CLI `pi update --extensions --no-approve`，超时 10 分钟，输出尾部 ≤4000 字符）；createForgeCore 注入 piMethods（pi/getInfo、pi/updatePlugins，6002+output 失败信封，更新器可注入）；main.ts 注入 app.getVersion()。
  - ui：SettingsPanel 新增「版本更新」分区（版本行 + 更新组件按钮 busy 态 + 组件清单/未安装红标/空态；失败内联展示错误与输出尾部，不弹 toast）；契约 ipc-contract/bridge 同步；mock-bridge 默认 mock。
  - 文档：prd/07_pi_runtime.md、api/07_pi.md、api/index.md（6002 + 模块行）、test/07_pi/*（矩阵 + api.md）、test/index.md、prd/index.md。
- 验证：typecheck（ui/desktop）0 错；desktop 单测 piRuntime 5/5；e2e settings.spec 10/10（新增版本更新 3 用例）。
- 未提交：本 run 全部改动在工作区，待用户决定提交。

## v3.52 (开发交付：PM-S05 分支查看与切换，dev-flow run 20260907175149 COMPLETE)

- 交付：4 WU 全部 D4 通过 + D5 Fan-in + D6 模块 QA PASS（gap 0）。
  - wu-01 core：`gitService.ts`（execFile 调 git CLI，gitBin 可注入；getBranchInfo 五态/dirty/dict 序；switchBranch `git switch --` 参数数组防注入，6001+stderr 透传，幂等无事件）+ `gitMethods.ts`（信封 1001/1002/6001/5000，事件 git.branchChanged）+ 21 单测（真实临时仓库含 detached/unborn/远程跟踪）。
  - wu-02 desktop：ipc-contract 方法/事件/白名单 + createForgeCore 同构注入 gitApi；事件白名单静态扫描契约回归绿（修复 wu-01 引入的跨包缺口）；32 单测。
  - wu-03 ui：bridge/types/mock-bridge 契约同步；BranchBadge 组件（徽标+浮窗过滤+dirty 确认框+6001 stderr 展示浮窗不关+busy 禁用态+事件刷新+聚焦重查）；InstructionInput proj-pill 旁挂载；App/MultiWindow 按项目级 busy（任一会话 streaming）逐窗口传；纯函数提取 + 13 单测。
  - wu-04 e2e：branchBadge.spec 5 用例覆盖 E-PM-005~008（含流式禁用/取消确认/冲突 stderr 展示分支不变）；RED 均为真实交互缺陷后修复。
- D5 集成修复 1 项：BranchBadge scoped 样式不继承宿主 `.meta-link svg` 尺寸规则，SVG 默认尺寸撑爆 compose-bar（114px）拦截输入框点击，级联打挂 13 条存量 e2e；单行 `.git-pill svg{13px}` 修复后全部恢复（教训：子组件内的宿主 scoped 规则不可依赖，需显式约束）。
- 验证：typecheck 四包 0 错；单测 706/706（core 365 + desktop 180 + ui 161）；e2e 74 过/2 挂（smoke、E-SM-001 为 HEAD 存量，基线 stash 验证与本次改动无关）。
- 工具链修复：dev skill 的 wu-normalize.js 丢失 test_selector 字段（references/dev-flow.md 明文要求），致 D4 全量跑跨 WU 中间态误报；已补字段透传并重开 run（旧 run 20260907171139 弃用，状态文件 .abandoned 留档）。前一次误提交（cc0d6c2 把三个并行会话未提交改动打包且提交信息声称 PM-S05 已实现）不实，实际实现以本 run 为准。
- 已知偏差（QA 判定不阻塞）：E-PM-005/006/008 以 mock-backend 表达矩阵 real-backend 场景（spec 头部已声明），真实 git 语义由 core 单测真实临时仓库覆盖。
- 未提交：本 run 全部改动在工作区，待用户决定提交。

## v3.51 (功能：模块 01 扩展 PM-S05 分支查看与切换全档确认)

- 需求：在 forge 内感知项目 git 分支并切换。用户拍板：展示/切换入口只放输入框项目选择器旁；流式中徽标与其他控件一致呈禁用态（非点击后拦截）；有未提交更改先弹确认框；确认后切换失败原样展示 git 错误。
- PRD：`prd/01_project_management.md` 扩展 PM-S05（场景行/已确认决策/TD-PM-06~09/功能点 + AC-PM-013~023/徽标与浮窗承载/性能量化，自检 21 项 PASS）；状态 → PRD 已确认（含扩展 PM-S05）。
- 关键决策：TD-PM-06 git CLI（child_process 零新依赖）；TD-PM-07 实时读不缓存不落 forge-store（无 DB 变更）；TD-PM-08 禁用+确认+透传（用户拍板）；TD-PM-09 切换广播 git.branchChanged + 聚焦/打开重查，不做文件监听。
- API：`api/01_project.md` 新增 §10 `git/getBranchInfo`（isGitRepo/branch/branches/dirty/detached；非 git 与 git 不可用均 isGitRepo:false 不报错）与 §11 `git/switchBranch`（git switch 默认语义含远程同名自动建跟踪；冲突返回 6001 + data.stderr，分支不变；幂等重切无事件）；§8 新增事件 `git.branchChanged`；§9 与全局错误码表新增 6001。
- 测试设计：`test/01_project/coverage-matrix.md` 新增 11 条基线（U-PM-006~009 / A-PM-009~010 / E-PM-005~008），覆盖 detached/空仓库/流式禁用/dirty 确认/冲突透传/多窗口同步/实时读收敛。
- 文档同步：`prd/index.md`、`overview.md`（模块表+MVP 范围+当前状态）、`api/index.md`（6001）；`artifacts.json` 无需变更（01_project 各 artifact 路径与状态不变，均 approved）。
- 剩余风险：git CLI 依赖用户机器安装 git（开发者用户群风险低；不可用时徽标隐藏降级，无功能损失）。

## v3.50 (样式：技能引用配色暖琥珀→青瓷绿)

- 背景：用户觉得全 app 黑白太单调，希望技能引用保留颜色但更耐看；通过原型页多方案对比后选定 E 青瓷绿（demo：`prototypes/skill-color-options.html`，可切 light/dark）。
- 改动：`design-tokens.css` `--brand-accent` light `oklch(0.65 0.14 85)` → `oklch(0.62 0.09 170)`，dark `oklch(0.8 0.14 85)` → `oklch(0.78 0.1 170)`；注释同步更新。该令牌当前仅 `MessageCard` 技能名 `.is-skill` 与「技能」标签 `.tag-skill` 引用，零误伤；LOGO（`--logo-gradient-accent`）、Toast 渐变线、shimmer 流光的暖琥珀均为独立变量/字面值，不受影响。
- 备选方案（用户指定留档）：D 淬火钢蓝 light `oklch(0.58 0.08 240)` ≈ #4b81a5 / dark `oklch(0.76 0.08 240)` ≈ #82b8df，将来如需冷色点缀可直接替换 `--brand-accent` 两处值。
- 验证：纯 CSS 变量替换，无测试/e2e 断言颜色值；刷新 dev 页面即可见。

## v3.49 (修复：消息队列浮窗真实端始终不出现——IPC 事件转发白名单漏登记)

- 用户反馈：忙时入队后，发送按钮旁的「待发送 N」徽标/浮窗仍然看不到（v3.47/v3.48 修复后依旧）。
- 根因（forge-desktop `ipc-contract.ts`）：main 进程 `registerIpc` 只把 `FORGE_EVENTS` 白名单内的事件经 `webContents.send` 转发给渲染进程，而 CV-S09 新增的 `conversation.queueUpdated` 通道漏登白名单。链条前段全部正常：pi `queue_update` → adapter `onQueueUpdated` → forge-core `events.emit('conversation.queueUpdated')`——事件在主进程事件总线上发出，但无监听转发，渲染进程 `subscribe('conversation.queueUpdated')` 永不触发，`queueBySession` 恒空，徽标 `v-if` 恒假。
- 为何 v3.47/v3.48 两轮修复都没发现：mock-bridge（浏览器 dev/e2e）在同一 JS 上下文内 emit/consume，不经主进程 IPC 转发，白名单缺失对 mock 路径无影响——单测/e2e 全绿但真实 Electron 端必挂。
- 修复：`ForgeEvent` 联合类型与 `FORGE_EVENTS` 数组补登 `conversation.queueUpdated`（各一行）；新增契约回归测试 `ipcEventContract.test.ts`：静态扫描 forge-core 全部 `events.emit('<channel>')` 字面量，断言每个通道均已登记白名单——以后新增事件漏登直接红。
- 验证：契约测试先红（还原修复精确报出 `conversation.queueUpdated`）后绿；forge-desktop 全量单测 179 过；typecheck 0 错。真实端验证需用户重启 dev（start.bat）后忙时连发两条确认徽标出现。
- 文档同步：知识库新增 kb-2026-09-09-ipc-events-whitelist（IPC 事件转发白名单陷阱，mock 绕过 IPC 导致 e2e 盲区）。

## v3.48 (修复：新建项目未自动选中——新建后下拉置顶但归属仍是旧项目)

- 用户反馈：新建项目（输入框下拉“打开项目…”注册）后，新项目在列表排第一（MRU 置顶生效）但未被选中——草稿归属/当前项目仍是旧项目。
- 根因（App.vue `onAddProject`）：注册成功后只做三件事——`loadProjects()`（仅当 `currentProjectPath === null` 才自动选中，已有选中项目时恒不成立）、`bumpProjectToFront`（只改下拉 MRU 序）、toast；从未切换当前项目。
- 修复：注册后追加 `await onPickProject(path)`——归属切到新项目，复用下拉选中语义（草稿保留），与 v3.21“选中=切换当前项目，草稿保留”一致；空态“打开项目”入口同步受益。MRU 置顶触发点不变（新建项目/创建会话成功）。
- mock 修复（e2e 逼真度）：mock-bridge `project/queryProjectList` 原样返回 `DB.projects` 活数组，而真实 IPC 结构化克隆每次返回新数组——共享实例使 `projects.value` 赋同实例不触发响应式、mock 侧 push 绕过 reactive proxy，computed 缓存永不失效。改为逐项浅拷贝返回；补 `project/addProject` case（重复返 1001、排尾，同真实端未打开垫底语义）。
- 验证：新增 e2e SESSION-E2E-007（E-SM-007 回归）先红后绿（修复前 pill 停留 'forge▾' 复现，修复后归属切新项目+草稿文本保留+树选中态+下拉置顶）；全量 e2e 69 过/2 挂（smoke、E-SM-001 为存量，同 v3.47）；forge-ui typecheck 0 错；单测 148 全过。
- 文档同步：PRD SM-S01 输入框项目选择器（“注册成功后自动切换为当前项目，草稿保留”）、test/02_session/coverage-matrix AC-SM-028 与 E-SM-007（补回归断言）。

## v3.47 (修复：消息队列不稳定——入队徽标不出现/切会话后丢失)

- 用户反馈：消息队列很不稳定，页面上经常看不到待发送徽标。
- 根因①（adapter 分流竞态，主因）：pi `AgentSession.prompt()` 在置位 `_isAgentRunActive`（即 `isStreaming`）前有 preflight 窗口——扩展 input 钩子、鉴权 `checkAuth`（可含网络往返）、压缩预检、before_agent_start 均为 await。适配器仅以 `session.isStreaming` 分流入队/直发，窗口内（首条发送后数百 ms 至数秒）到达的第二条误走直发：重置在途轮次状态 + 二次 `prompt()`，与启动中的轮次相撞（`already processing` → 适配器反手 `abort()` 误杀在途轮并报错；或双重并发轮次交错）。用户在首条发送后立即补发（分段指令习惯）极易命中 → 队列徽标不出现、报错、回复被截断。
  - 修复：适配器增设**直发提交门**（`pendingSubmit`，sessionId → promise）：直发路径登记（先于 factory/preflight 首个 await），pi `preflightResult` 回调（提交完成，含 factory/预检失败释放）提前放行，异常/收尾兑底放行（resolve 幂等）；同会话后续 sendMessage 循环等待提交完成后再按 `isStreaming` 分流（入队等待者 FIFO 保序）；removeSession 同步清理。
- 根因②（UI 队列镜像切换丢失）：`useSessionConversation` 的 `queueItems` 仅镜像当前会话（事件回调过滤非当前 sessionId）且 `resetForSession` 切换即清空，无查询接口可恢复 → 排队后切走再切回，徽标永久丢失（pi 队列仍在，收尾仍会派发，但用户不可见）。
  - 修复：`queueBySession`（reactive Map）按会话镜像全部 `conversation.queueUpdated` 事件，`queueItems` 改为当前会话的 computed 读取；`resetForSession` 不再清队列镜像。
- 验证：adapter 回归用例先红后绿（U-CV-014：preflight 窗口内第二条不二次直发、提交后 followUp 入队——修复前 `promptCalls=2` 复现相撞；U-CV-015：factory 失败释放等待者不悬挂）；e2e QC-004 切走再切回徽标不丢（stash 复原后确认 RED，修复后 GREEN）；三包单测 670 全过（344+178+148）；全量 e2e 68 过/2 挂（smoke、session E-SM-001 为存量，干净工作区同样挂）；typecheck 0 错。
- 文档同步：`api/03_conversation.md`（CV-S09 分流语义 v1.2：提交门 + 按会话镜像）、`test/03_conversation/coverage-matrix.md`（U-CV-014/015 + QC-004）、`test/03_conversation/e2e.md`（QC-004）。
- 剩余风险：①轮次收尾后、forge 状态尚未置 done 的短暂窗口（如子 agent 收尾门控延迟）内入队的消息会由适配器直发，UI 因误判忙时未本地渲染 user 气泡（消息丢失视觉，非队列问题；根治需 sendMessage 响应携带 queued 标志，涉及契约变更未做）；②停止时若有消息仍在提交门等待，门释放后将以直发开启新轮（罕见：停止落在首条 preflight 内且已有第二条在等）。

## v3.46 (修复：发送消息全 app 卡顿——首条冻结 + 流式渲染冻结)

- 用户反馈：发送第一条消息整个 app 很卡、会话树里新会话显示延迟；发送第二条消息也卡住。
- 根因①（首条消息，主进程）：会话工厂冷启动时 pi `DefaultResourceLoader.reload()` 经 jiti 现场编译 settings.packages 全部 npm 扩展（本机 10 个包实测 3~9s，CPU profile 主体为 stat/statSync + jiti 解析转译），同步占用 Electron 主进程事件循环 → 全部 IPC/事件延迟（会话树刷新、窗口控制、@ 补全等），表现为“整个 app 卡”。pi 扩展模块缓存按 cwd 进程内记忆，同进程二次 reload 仅 75~550ms（实测 cold 3848/9077/6987ms vs warm 75/109ms；工厂整体 5444ms → 预热后 175ms）。
  - 修复：新增 `warmPiResourceLoader(cwd)`（forge-desktop/pi/createPiAgentSessionFactory.ts，同 cwd 幂等），main.ts 订阅 `project.opened` 后台预热——启动时自动打开首个项目也触发，冷编译从首条发送路径挪到打开项目时；失败仅告警不影响正常工厂创建。
- 根因②（流式期间，渲染进程）：`MessageCard.renderedContent` 为 computed，逐 delta 全量重跑 marked + hljs + sanitizeHtml（33KB 回复单次 44ms，40 delta/s ≈ 176% 渲染线程）且 bodyHtml 逐 delta 重换 v-html → 长回复流式时整个渲染进程冻结（代码内既有 ponytail 注释预告的天花板）。
  - 修复：流式期间（streaming=true）每 150ms 尾随重渲染一次，非流式（历史加载/终态覆盖/取消收尾）立即渲染；开围栏标记与 html 一同在节流点快照，mermaid/bodyHtml 派生量只依赖节流后状态，不再逐 delta 重算（实测渲染线程占用 176% → ~29%）。角色分支保留（user/system/tool 仍纯文本转义）。
- 验证：forge-desktop/ui typecheck 0 错；三包 668 测试全过（344+176+148）；工厂预热计时脚本（cold 5444ms → warm 175ms）与 renderMarkdown 基准（44ms/次）实测记录于调查过程；MessageCard 节流无组件测试设施（forge-ui 测试均为纯函数 node:test），行为验证依赖 typecheck + 人工流式观察——缺口如实记录。
- 文档同步：PRD CV-S02/AC-CV-004 本就要求“增量渲染不卡顿”，实现已满足，契约无变化；沉淀知识库 kb-2026-09-07-pi-extension-cold-load。
- 剩余风险：①多项目轮流首发仍可能各冷启动一次（pi 缓存按 cwd 记忆，切换预热目标会失效前一个）；②预热与首条发送若几乎同时发生（打开项目后 <5s 内发送）可能双重编译，发送仍可能卡一次；③根治需把 pi 会话运行时挪出主进程（utilityProcess），成本高未做。

## v3.45 (SM-S01 验收修正：下拉项目排序改最近使用置顶 MRU)

- 用户需求：新建项目在下拉里排最后，应排第一；本次选中的项目在创建会话后也应变成第一（原规则=首次选中定序永不重排，与新项目/新会话预期不符）。
- 对齐粒度（用户裁定，方案 B）：下拉序与项目树拖拽序完全独立；置顶触发点仅两个——新建项目（打开项目…注册成功）、创建会话成功（草稿发首条消息归属落定）；纯下拉选中不改序；重复使用也置顶，其余相对顺序不变。
- 实现：App.vue `pickOrder` 写入由「首次选中追加」改为 `bumpProjectToFront`（move-to-front），写入时机从 `onPickProject` 移到 `onAddProject` + `onSessionCreated`（草稿归属即 currentProjectPath）；`orderedProjects` 排序逻辑不变（indexOf 序、未记录按后端序垫底，天然兼容 MRU）；移除项目同步清除记录保留；后端 lastOpenedAt/侧栏语义不变。
- 验证：typecheck 0 错、forge-ui 148 测试全过。
- 文档同步：`prd/02_session_management.md`（选择器排序规则改 MRU + AC-SM-028）、`test/02_session/coverage-matrix.md`（AC-SM-028 断言 + E-SM-007 步骤改置顶断言）。

## v3.44 (CV-S09 消息队列 + CV-S10 输入历史翻阅)

- CV-S09 消息队列（think-1788425299398 对齐，方案 C5 + pi TUI ESC 语义）：忙时发送 = 入队，完全托管 pi —— 适配器以 `session.isStreaming` 分流，streaming 中经 `prompt(content, {streamingBehavior:'followUp'})` 入队，pi 收尾自动 FIFO 派发（投递时 `message_start(role=user)` + `queue_update` 移队，适配器以「离队+message_start(user)」确认派发转发 user 气泡，直发路径不转发无重复）；UI「待发送 N」徽标 + 只读浮窗（无删除/立即发送）；上限 5 条 UI 软校验；**停止 = `clearQueue()`（双层清，防 while 循环续跑）→ `abort()` → 被清文本 `\n\n` 拼接回填输入框**（源码核实 pi TUI ESC 同款，单条删除 pi 无 API、唯一丢弃入口 = 停止）；RPC：cancelStream 响应改带 `clearedMessages`，新增 `conversation.queueUpdated` 事件，忙时 sendMessage 不再返 1001 且不推 statusChanged（防重置读秒）。
- CV-S10 输入历史翻阅（方案 B）：仅输入框为空（或已在历史模式）时 ↑/↓ 触发；`forge.inputHistory.{sessionId}` localStorage 持久化（上限 100 FIFO）；会话隔离 + 切换时历史模式残留清空；连续相同去重；草稿态不翻阅不入栈。
- 附带行为变更：忙时输入框不再禁用（placeholder「Enter 推队发送」、斜杠浮窗 streaming 中可触发）；排队消息派发前只住浮窗不进对话区（方案 A，与 ai-coding 一致）。
- 验证：forge-core 344 单测（含入队/入队失败不影响在途/cancelStream clearedMessages 新断言）、forge-desktop 176（含 CV-S09 adapter 四用例）、forge-ui 148；e2e 新增 queue.spec（QC-001~003）与 inputHistory.spec（AC-IH-001~007）全过；全量 e2e 67 过/2 挂（smoke、session E-SM-001 均为存量，与本批无关）；v3.43 预告的 slashCommands TSC-E2E-001 步骤 5 已随 CV-S09 更新为 streaming 可用断言。
- 文档同步：PRD 03（CV-S01 翻案 + CV-S09/CV-S10 场景与状态机 + 自检报告）、API 03（sendMessage 入队语义/cancelStream 响应/queueUpdated 事件）、test 03 coverage-matrix + e2e（QC/AC-IH 行 + E-CV-014 修正）。

## v3.43 (重构：多窗口会话窗口合并复用 ConversationView)

- 用户决策（think-1788488643459 对齐）：双壳层是“单视图修了、多窗口没份”事故类的根源（footer 重复/读秒/工具条压缩三连），合并后此类问题结构性消失。D1=A：时间线竖条+历史浮窗随 ConversationView 带入多窗口，零刻意差异。
- 实现：`MultiWindowConversation` 重写为 ~40 行薄壳——只保留多窗口专属的每窗口模型状态（getSessionModel/setSessionModel）+ 由 session.projectPath 合成 ConversationView 所需 ProjectItem（其内部只消费 path）；消息流/子 agent/横幅/停止确认全部删除（单实现，-368 行）。`InstructionInput` 的 `compact` 死 prop（无对应样式）一并删除；MultiWindowCanvas 去掉 project-path 传参。App 装配与画布布局/拖拽/吸附不动（win-focus 聚焦层本就渲染 ConversationView，已有先例）。
- 合并后首个回归修复（用户实测反馈：多窗口宽度不对、发送按钮看不到）：旧壳层两条横向防御随删除丢失——① `.mw-body > * { min-width: 0 }`（flex row 子项默认 min-width:auto，长 token/URL/代码行的 min-content 把整列撑宽越出窗口右缘，实测 438px 窗格被撑到 1238px、发送按钮裁在窗外）；② `.conv-messages` 补 `min-width:0 + overflow-x:hidden`（阻断长行 min-content 向上传递，溢出就地隐藏，代码块内部自有横向滚动，单视图同享防御）。回归用例：mwConversationView.spec 长行场景断言视图不超宽 + 发送按钮在窗口内（修复前 1238px/不可见 → 修复后 436px/可见）。
- 附带效果：多窗口获得回看模式/回到底部、空会话欢迎页、时间线竖条+历史浮窗；v3.42 的 `.wc-messages > *` 规则随壳层删除（单视图 `.conv-messages-inner` 包装层结构性免疫 flex 压缩，工具条回归锁 mwToolGroupVisible.spec.ts 继续有效）。
- 验证：新增冒烟 `mwConversationView.spec.ts`（合并前 RED：窗口内无 .conv-view；合并后 GREEN）；全量 e2e 62 过/3 挂，三挂均非本次引入（smoke=存量断言已删元素；session E-SM-001=存量；slashCommands TSC-E2E-001 步骤5=与在途 CV-S09 排队语义冲突，见 v3.42 后工作区说明）；单测 148 全过；vue-tsc 0 错。
- 注：工作区同时存在用户在途 CV-S09 排队发送改动（forge-core/desktop/ui 多文件），本条目仅含合并重构；slashCommands 用例步骤 5 断言 streaming 禁用输入框，与排队语义冲突，需随 CV-S09 交付一并更新。

## v3.42 (修复：多窗口窄窗格工具调用条不显示)

- 用户反馈：多窗口会话窗口里工具调用条不显示（又出现），单视图同一会话正常；并追问多窗口会话窗口与单窗口是否同一组件。
- 组件事实：多窗口 `MultiWindowConversation` 与单视图 `ConversationView` 是两个壳层，共享状态机 `useSessionConversation` 与输入框/子 agent 子组件；本次 bug 不在共享层，在多窗口壳层自己的滚动区。
- 根因（无头浏览器实测复现，量测 DOM 几何）：`.wc-messages` 是 flex column + `overflow-y:auto` 滚动容器，但展示项是它的**直接子元素**且默认 `flex-shrink:1`；窗格矮+会话长内容超高时 flex 先收缩而不滚动——文本消息压到 min-content 地板（中文字块地板高）几乎不变形，而 `overflow:hidden` 的 `.tool-group`/`.tool-calls` min-height 地板为 0，吸收全部收缩量 → 计算高度 0px，视觉“消失”。间歇性 = 仅内容总高超过窗格才触发，多窗口窗格矮几乎必现，单窗口高几乎不现（且单视图 `.conv-messages` 内有唯一的 `.conv-messages-inner` 包装层，子项不直接参与收缩，结构性免疫）。
- 修复：`.wc-messages > * { flex-shrink: 0 }`，超高恢复为正常滚动；compact 横幅/错误/思考指示同为直接子元素一并受保护。单视图不动。
- 验证：新增 e2e `mwToolGroupVisible.spec.ts`（矮窗格 1280×640 + 工具组历史，断言 `.tool-group` offsetHeight > 0）；未修复时 failed、修复后 passed（TDD 闭环）；mw-restore/session/subagent 回归 20 过，session.spec 的 SESSION-E2E-001 为存量失败（不带本改动同样失败，与本次无关）。

## v3.41 (修复：子 agent 头部条窄容器下变形)

- 用户反馈：子 agent 的工具条（头部：描述名 + 类型徽标 + 状态点 + 运行中 + 耗时）有时候会变形。
- 根因：`.srv-header` 是不换行 flex 行，但 `.srv-status-text`（“运行中”）与 `.srv-elapsed`（“· 4 分 58 秒”）无 `white-space: nowrap` / `flex-shrink: 0`；容器不够宽时（多窗口窄分块、描述名长、耗时进位变宽）被 flex 压到 min-content 以下，中文任意字符间可断行——“运行中”竖排成三行、耗时折成两行，整条变高错位。间歇性 = 只有总宽跨过临界值才触发。
- 修复：两项加 `white-space: nowrap` + `flex-shrink: 0`，压缩量全部由描述名（已有 ellipsis，overflow:hidden 使 min-width 归零）吸收；头部最坏情况只截断名字，不再折行变形。单/多窗口共用同一组件，一处修复全覆盖。
- 验证：forge-ui typecheck 0 错（纯 CSS 改动，布局行为人工核验）。

## v3.40 (技能标签语义色：暖琥珀)

- 用户反馈：消息气泡里"技能"标签文字没有颜色。原因：技能名/标签用的是 `--brand`，而本套设计系统 brand=中性灰（chroma 0），视觉上无色。
- 实现：design-tokens 新增 `--brand-accent`（暖琥珀，与 LOGO 渐变点缀色同源；light `oklch(0.65 0.14 85)` / dark `oklch(0.8 0.14 85)` 提亮保对比）；仅 `MessageCard` 消息气泡内技能名 `.is-skill` 与"技能"标签 `.tag-skill` 改用该令牌（用户裁定：浮窗/列表保留原色不夸张）。
- 验证：forge-ui typecheck 0 错、143 测试全过。

## v3.39 (修复：贴图后拖拽输入框高度导致内容重叠)

- 用户反馈：贴图后往下拉（拖拽上边沿调低输入框高度），文本与拼写红线、附件缩略图、底部操作条叠在一起。
- 根因：拖拽下限 `rsFloor = 上内边距12 + 输入区minHeight68 + 底部预留58 − 2 ≈ 136px`，**未计入附件行实高**（贴图后约 74px）；盒子被压到 136px 时内容溢出，`.compose-bar` 是 absolute 钉底，视觉上直接叠在文本上。
- 修复：提取 `minBoxHeight()`（上内边距 + 附件行 offsetHeight + 输入区最小高度 + 底部预留）；拖拽起点与拖拽中均用新下限；另加 `watch(attachments.length)`——手动拖过（inline height 已设）的盒子在附件增减后低于新下限则抬起（nextTick 后量 attach-row 实高，覆盖“先拖矮后贴图”时序）；auto 高度盒子自然增长不干预。
- 验证：forge-ui typecheck 0 错、143 测试全过。

## v3.38 (新建会话默认选中项目列表第一项)

- 用户反馈：新建会话的归属默认不是最近使用的项目，而是某个历史项目。排查：① `lastActiveAt` 仅在 createSession 写一次、之后从不更新，"最近激活项目"实为"最近创建会话的项目"；② 旧默认仅在 `currentProjectPath === null` 时生效，但启动时 `loadProjects` 自动打开 `projects[0]`，条件几乎永远不成立，草稿直接继承侧栏当前选中（可能是钉扎的老项目）。
- 用户裁定（体验定版）：下拉列表**顺序不变**（pickOrder=首次选中次序），新建会话时**默认选中列表第一项**；项目工作区行内"新建会话"仍固定归属所在项目。
- 实现：`App` 提取 `orderedProjects` computed（pickOrder 排序收口，picker 与默认落点共用）；`onCreateSession(sessionProjectPath?)` 无载荷→归属=列表第一项，有载荷（`ProjectTree` 行内新建 emit 携带项目 path）→归属=该项目；删除 `sessionView.defaultDraftProjectPath` 及其 3 个单测（孤儿代码）；工具栏新建按钮改 `@click="onCreateSession()"`（避免 PointerEvent 误作路径载荷）。
- 验证：forge-ui typecheck 0 错、143 测试全过。
- 文档同步：`prd/02_session_management.md` SM-S01 业务规则 + AC-SM-030 + 追溯表 v3.38 行；`test/02_session/coverage-matrix.md` AC-SM-030 / U-SM-006 / E-SM-007。

## v3.37 (流式指示器读秒)

- 用户需求："思考中"动画右侧增加读秒，从 AI 回复开始计时。
- 实现：`useSessionConversation` 新增 `streamElapsedSec`（watch `isStreaming` 唯一收口：置 true 记起点 + 1s interval 计数，置 false/卸载清除归零；覆盖 send/statusChanged/statusHint 兒底全部入口）；单视图 `.conv-thinking` 与多窗口 `.wc-thinking` 指示文字右侧追加计时（tabular-nums 小号弱化色）；格式化 `utils/formatElapsed.ts`：秒→分→小时进位且秒位持续在转（`42s`/`1m26s`/`1h2m8s`，整分/整时省零位 `10m`、`1h`）。
- 验证：typecheck 0 错，forge-ui 143 测试全过。
- 修复（用户反馈：切会话读秒被重置）：起点改存模块级 `turnStartAt`（sessionId → 时刻，跨视图实例共享）——切走仅停表不删起点，切回（statusHint 兒底置 true）按原起点继续读秒；轮次终态 done/idle/canceled/error、取消、send 即时失败才删；`statusChanged streaming` 无条件刷新起点（防切走期间终态事件被过滤后残留旧起点串入新轮次）。
- 修复（用户反馈：单视图切会话读秒全同）：根因是会话切换在同 tick 内 `isStreaming` false→true，`watch(isStreaming)` 去重后视为无变化不触发，计时器永不重启、沿用上个会话起点（多窗口每窗格独立实例故无此问题）。重写为显式 `startElapsed/stopElapsed`（send/statusChanged streaming/statusHint 兒底/restoreStreaming 各真实转折点调用）+ 新增 `restoreStreaming(active)` 供 ConversationView 切会话处替换直写 `isStreaming`（一并接管读秒启停）。新增回归测试 `streamElapsed.test.ts` 2 用例（同 tick 切会话各显各的秒数；跨实例起点共享续算）；src/composables 导入补 `.ts` 后缀使 node --test 可直跑，forge-ui tsconfig `allowImportingTsExtensions` 放开（noEmit 下无构建影响）。

## v3.36 (项目右键菜单：打开项目所在目录)

- 用户需求：侧栏项目右键/⋯ 菜单增加"打开项目所在目录"，快捷定位项目文件夹。
- 实现：forge-desktop 新增 IPC 通道 `forge:shell:openPath`（main 调 `shell.openPath`，成功 true/失败 false；路径非 string/空串直接 false）+ preload `window.forge.shell.openPath` + bridge 类型 + mock-bridge no-op；`ProjectTree` 菜单插入"打开项目所在目录"项（文件夹图标，位于重命名之前、删除项保持最末），点击后关菜单并直接调 shell（沿用 InstructionInput/TitleBar 直调 window.forge 先例，不经 emit 链），菜单高度估算 96→144。
- 验证：typecheck 全 workspace 0 错。
- 文档同步：`prd/01_project_management.md` 操作入口 + v3.36 交互补段。

## v3.35 (展示修复：气泡内孤立 @ 残留)

- 用户反馈：粘贴图片发送后，气泡正文尾部多出一个裸 `@`（用户并未手打 @）。
- 根因：forge 粘贴图发送 `@绝对路径` 行，全局 pi-image-view 扩展在 pi 会话内把路径改写为 `[[Image #N]](file:///…blobs/…)` 链接并附 base64 图 part；forge 展示层剥离链接后行首残留孤立 `@`。
- 实现：`attachmentText.ts` 链接图片正则与 `[Image #N]` 占位行正则均兼容可选 `@` 前缀（`!?@?\[…\](…)`、`@?\s*\[Image #N\]`），改写后的附件行整体剥除不残留；非图片链接/普通 @mention 不受影响（匹配后仍需过图片路径校验）。
- 测试：attachmentText.test 新增 3 用例（真实会话 `@[[]]` 形态 / 裸 `@[Image #N]` / 无 base64 part 时提取缩略图且不留 @），forge-ui 143 全过；typecheck 存量 2 错（useSessionConversation.vue 类型导入）非本次引入。

## v3.34 (SM-S01 验收修正：会话中项目 pill 不再弹浮窗)

- 用户反馈：已创建会话的归属项目浮窗（信息态）不需要，只有新会话（草稿态）选归属才要弹。
- 实现：`InstructionInput.toggleProjMenu` 仅 draft 态生效；删除会话中信息态下拉块及孤立 `.proj-item-static` 样式；会话中 pill 变只读（`proj-pill-static`：无 ▾、无 hover 反馈、cursor default，tooltip 去掉"点击查看"）；`v-if` 加 mode 守卫防草稿转会话瞬间残留空浮窗壳。
- 验证：typecheck 0 错、forge-ui 140 测试全过。
- 文档同步：`prd/02_session_management.md`（v3.21 规则 + AC-SM-029）、`test/02_session/coverage-matrix.md`（AC-SM-029/E-SM-007）。

## v3.33 (PM-S03 决策改判：移除项目级联删除名下会话)

- 用户验收反馈：v3.31 的"有会话禁止移除"不好用；裁定改回"删除项目就连同名下会话一并删除"（经核实旧代码从未是级联逻辑，TD-PM-05 原 A 决策保留会话正是孤儿会话问题的根因；本次正式改判为 B）。
- 实现：`ProjectService` 新增可选 `ProjectSessionsPort`（`deleteSession` 委托 sessionService：停运行+删 pi 会话文件+删 forge 会话记录），`removeProject` 改 async 级联删除后删项目记录；RPC 层逐个发射 `session.removed`（多窗口同步）+ `project.removed`，响应 `data={removedSessions:N}`；未注入端口时保持旧语义（测试兼容）。`createForgeCore` 晚绑定注入端口（同 subagentServiceRef 模式）。前端去掉 v3.31 阻止守卫，toast 汇报"项目已移除，连同 N 个会话一并删除"；下拉 × tooltip 改为"连同其下会话一并删除，源文件保留"。
- 测试：projectService/projectHandler 新增级联用例（只删本项目会话、他项目不受影响、session.removed 逐个发射、幂等 removedSessions:0），存量 removeProject 用例改 async，334/172/140 全过、typecheck 0 错。
- 文档同步：`api/01_project.md`（removeProject 契约改级联 + data 形状）、`prd/01_project_management.md`（TD-PM-05 改判 B + PM-S03 规则/边界/AC-PM-006/007/009）、`prd/02_session_management.md`（AC-SM-028 + v3.21 规则）、两份 coverage-matrix。

## v3.32 (CV-S01 扩展：@ 弹文件补全，与附件 @ 协议闭环)

- 用户需求（已确认）：输入框行内敲 `@` 弹出当前项目文件补全，选中即进待发区——与 v3.30 的 @ 路径行协议、待发区 chip、气泡展示全链路闭环。
- 交互：光标所在 token 以 `@` 开头且 @ 前为空白/行首时触发（邮箱式 token 不误触发）；↑↓ 循环、Enter/Tab/点击选中、Esc/失焦/@ 后空格关闭；与斜杠浮窗互斥。
- 实现：forge-desktop `attachments.ts` 新增 `listProjectFiles`（BFS 遍历项目内白名单文件，忽略 node_modules/.git/dist 等，上限 2000，浅层优先；IPC 通道 `forge:file:listProjectFiles` 直连，不走 RPC 表）；forge-ui 新增 `utils/atCompletion.ts` 纯函数（`detectAtContext` token 检测 + `filterAtFiles` 分级排序：basename 前缀>包含>路径包含、同级路径短者前）；`InstructionInput` 新增 @ 浮窗（复用 slash-menu 样式）与 `projectPath` prop（单视图传 project.path，多窗口经 MultiWindowConversation 透传 session.projectPath）；候选按项目缓存，切项目失效；选中 = 移除 @token + addPaths 进待发区（与选择/粘贴/拖拽同链路，发送时统一拼 @ 路径行）。
- 明确不做：不内联插入路径（保持 v3.30 展示层零歧义）；目录导航；模糊拼音匹配。
- 测试：atCompletion.test 8 用例、desktop attachments.test 补遍历用例（白名单/忽略目录/缺失目录）、e2e 新增 atCompletion.spec（E-CV-019：触发/过滤/选中/空态，全过）；forge-ui 140、desktop 172、core 332 全过，typecheck 0 错。
- 文档同步：`prd/03_conversation.md`（AC-CV-034~036）、`test/03_conversation/coverage-matrix.md`（AC 矩阵 + U-CV-013 + A-CV-014 + E-CV-019）、`test/03_conversation/e2e.md`（E-CV-019）。
- 已知无关失败：e2e smoke/session 两用例因并行 SM-S01 工作树改了 TitleBar（.workspace-brand 移除）而过期，非本交付引入。

## v3.31 (PM-S03 验收修正：项目名下有会话时禁止移除)（已被 v3.33 取代）

- 用户验收反馈：移除项目后，原本在该项目下创建的会话"丢失项目"——项目视角按项目记录分组渲染会话，项目记录删除后其会话不再出现在项目树（任务视角仅剩 basename tag）。侧栏右键移除入口一直存在此问题，下拉删除使其更易触发。
- 实现：`App.onRemoveProject` 增加前置守卫——项目名下仍有会话（含运行中）时 toast 阻止并提示"先删除会话再移除项目"；下拉 × 与侧栏右键两个入口同一 handler 自动全覆盖。服务层 `removeProject` 保持幂等可移除不变（headless 兼容；TD-PM-05 不级联删会话的冻结决策不变）。
- 验证：typecheck 0 错、forge-ui 132 测试全过。
- 文档同步：`prd/01_project_management.md`（PM-S03 异常边界改写 + AC-PM-009 新增 + AC-PM-006 边界条件修正）、`prd/02_session_management.md`（AC-SM-028）、`test/02_session/coverage-matrix.md`（E-SM-007）。

## v3.30 (CV-S01 附件协议标记：@路径行，展示层零歧义)

- 用户方案（已确认）：附件（选择/粘贴/拖拽三入口）发送时路径行统一加 `@` 前缀（`正文\n@C:\a.ts`），手敲裸路径一律当正文——把“展示层猜路径行”换成“显式协议标记”，根除路径开头消息被误吞成 chip 一类问题（v3.26 的根因）。
- 实现：`InstructionInput.onSend` 拼附件行加 `@`；`attachmentText.ts` 新增 `attachmentPathOf`（`@` 后必须是路径形状，防 @mention 被吞），`@` 行优先提取为附件（展示时剥离 @），裸路径行保留为旧会话兼容兕底；模型侧零改动（`@C:\x` 仍是正文里的绝对路径，模型自行 read）。
- 明确不做：手敲 `@` 弹文件补全（Cursor 式，大功能）；正文中间内联 `@路径` 解析（空格分词问题，另立 feature）。
- 测试：attachmentText.test 新增 3 用例（@行提取/@mention 不吞/裸路径兕底），forge-ui 132 全过、typecheck 0 错。
- 文档同步：`api/03_conversation.md`（附件约定改 @ 路径行格式）、`test/03_conversation/coverage-matrix.md`（AC-CV-013/U-CV-005/A-CV-007/E-CV-006 同步措辞）。

## v3.29 (CV-S08 验收扩展：浮窗过滤由前缀匹配放宽为模糊匹配)

- 用户需求：只记得命令名中间的文字（或描述关键词）时前缀匹配搜不到，浮窗筛选改为模糊匹配。
- 实现：`utils/slashCommand.ts` `filterCommands` 由 `startsWith` 改为 `includes`——匹配键=原始名（含 `skill:` 前缀）或描述，大小写不敏感，保持清单原序不做相关度排序；空串仍返回全量副本，入参不变契约保留。此规则与 pi TUI 前缀匹配分叉（用户裁定）。
- 测试：过滤用例改为包含语义并新增中间文字（`tests`）与描述关键词（`推送`/`查看`）用例，forge-ui 132 全过、typecheck 0 锉；e2e（`skill`/`zzz` 序列）语义兼容无需改。
- 文档同步：`prd/03_conversation.md`（场景表/常规默认项/功能点过滤/AC-CV-028/ASCII 图/性能段 6 处）、`test/03_conversation/coverage-matrix.md`（AC-CV-028 与 U-CV-012 断言）。

## v3.29 (SM-S01 验收扩展：下拉项目按选中次序排序)

- 用户需求：A/B/C 三项目，先选 B 再选 C，下拉应为 B、C、A（按最后选中次序，先选中在前）。
- 实现：App.vue 新增 `pickOrder`（localStorage `forge:project-pick-order` 持久，复用 treeView 记忆模式）——`onPickProject` 首次选中追加定序（重复选中不变），移除项目同步清除记录；`projectPicker.items` 按 pickOrder 序稳定排序，未选中的保持后端序排后。仅影响输入框下拉排序，侧栏/后端 lastOpenedAt 语义不变。
- 验证：typecheck 0 错、forge-ui 132 测试全过。
- 文档同步：`prd/02_session_management.md`（选择器排序规则 + AC-SM-028）。

## v3.28 (SM-S01 验收修正：打开项目直达系统选择器 + 下拉去杂标)

- 用户反馈：新建/打开项目不要中间弹窗，直接弹文件夹选择器；下拉条目黄点（运行中）和 ✓ 都去掉，只留悬停删除。
- 实现：删除 `ProjectPickerDialog.vue`（弹窗及其"最近路径"链路一并移除）；App.vue 新增 `openFolderPicker()`——`window.forge.dialog.selectDirectory()` 选中即注册（取消无操作），"打开项目…"菜单项/空态"打开项目"按钮均接此函数；InstructionInput 下拉去掉 `proj-item-dot`/`proj-item-check` 及对应 CSS，条目唯一操作标=悬停裸 ×（无底色），首点变红色「确认」胶囊（同删除会话两阶段款）；types.ts `ProjectPickerDescriptor.items` 去掉孤立字段 `hasRunning`。
- 验证：typecheck 全 workspace 0 错、forge-ui 127 测试全过。
- 文档同步：`prd/01_project_management.md`（操作入口改为直达系统选择器）、`prd/02_session_management.md`（选择器规则 + AC-SM-028）、`test/02_session/coverage-matrix.md`（AC-SM-028/E-SM-007）。

## v3.27 (SM-S01 验收扩展：输入框项目下拉支持移除项目)

- 用户需求：输入框项目选择器下拉（新会话归属项目）中的项目要可删除。
- 实现：`InstructionInput.vue` 草稿态下拉条目悬停显示移除 ×，两阶段确认（首点变红“确认移除”，3s 内再点才发）——与侧栏 ProjectTree 同模式；事件链 `InstructionInput → ConversationView → App.onRemoveProject`（复用已有 `project/removeProject` RPC，仅删 forge 元数据，源文件/会话不动）；移除当前归属项目后由 loadProjects 自动回落首个剩余项目。会话中信息态不下拉列表，不提供移除入口。
- 验证：typecheck 全 workspace 0 错、forge-ui 127 测试全过。
- 文档同步：`prd/02_session_management.md`（v3.21 选择器规则 + AC-SM-028）、`test/02_session/coverage-matrix.md`（AC-SM-028/E-SM-007 补移除断言）。

## v3.26 (CV-S01 修复：路径开头的单行消息不再整行吞成文件 chip)

- 用户验收反馈：单行消息以路径开头（首路径 + 中间长段文字 + 尾路径）发送后，气泡只剩一个文件 chip（尾路径文件名），正文消失。
- 根因：`attachmentText.ts` `isPathLine` 只判行首路径格式，`parseUserContent` 尾部路径行剥离把整行当纯路径行吃进 `files`，`body` 变空。仅展示层问题：消息原文完整发送与存档（复制/模型可见性不受影响）。
- 实现：`isPathLine` 收紧为只认“纯路径行”——空白 + CJK（`C:\x 帮我看这个项目`）或盘符后出现 Windows 文件名非法字符（第二个冒号等，英文混排 `C:\a is at C:\b`）一律不算路径行，保留为正文；无空白的中文路径（`C:\资料\文档.docx`）与含空格英文路径（`C:\Program Files\x`）仍正常出 chip。宁可漏收（真路径显示为文字）不误吞（整条消息变 chip）。
- 测试：attachmentText.test 新增 3 用例（单行混排回归/含空格英文路径/无空白中文路径），forge-ui 14/14 过。
- 文档同步：`test/03_conversation/coverage-matrix.md` E-CV-006「用户气泡按原文展示正文+路径行」契约未变，本次为恢复该契约，无 PRD/API 改动。

## v3.25 (CV-S08 验收扩展：气泡内多个 skill 引用全部美化)

- 用户确认 pi 语义（仅展开消息开头第一个 `/skill:` 命令，其余为字面量参数）后裁定：forge 气泡内出现的全部 `/skill:name` 引用都美化——样式归 forge，执行语义归 pi；美化是样式性的，不代表该引用会被 pi 执行。
- 实现：`utils/slashCommand.ts` 新增 `splitSkillRefs`（正文按 `/skill:name` 切段，名字符集 `[A-Za-z0-9_-]+`，中文标点/`/`不吞进名）；`MessageCard.vue` 用户正文由 v-html 转为分段渲染——文本段原样插值（自动转义），引用段复用浮窗同款美化（品牌色加粗 + 技能胶囊）；命令段与正文同行内联穿插（v3.24）不变；无前导命令但句中含引用的消息同样美化。另：斜杠浮窗加 `max-width: 100%` 封顶输入框宽度（此前长描述把浮窗撑得比输入框宽，超出由条目 ellipsis 截断）。
- 测试：slashCommand.test 新增 3 用例（多引用切段/无引用与防御/标点与连写边界），forge-ui 124 全过、typecheck 0 锉。
- 文档同步：`prd/03_conversation.md`（消息气泡显示规则补多技能引用）、`test/03_conversation/coverage-matrix.md`（U-CV-012 补 splitSkillRefs 断言）。

## v3.24 (CV-S08 验收修正：气泡命令段与正文同行穿插)

- 用户验收反馈：命令段（如 `Git Pull` + 技能标签）单独占一行、正文在下一行，希望穿插在文本中、仅保留自身美化。
- 实现：`MessageCard.vue` 纯 CSS 调整——`.msg-cmd-head` 由 flex 块改为 inline，`.msg-cmd-head + .msg-content` 降为 inline，命令名/标签与剩余正文同行流式排布（间距由 name/tag margin 提供，替代原 flex gap）；美化样式（品牌色加粗 + 来源标签胶囊）不变，长正文自然折行；模板与识别逻辑零改动，复制仍为原始串。
- 验证：forge-ui 121 测试全过、typecheck 0 锉；PRD 03 仅约定「命令段浮窗同款美化 + 剩余正文照常展示」，未约束布局，无需改 PRD。

## v3.23 (CV-S08 验收修正：消息气泡斜杠命令美化 + 技能展开块收起)

- 用户验收反馈：发送 `/skill:gen-doc-all 测试一下技能` 后气泡里命令是 plain 原文，和浮窗的美化样式（Gen Doc All 加粗品牌色 + 技能标签）不一致；且 pi 展开后持久化的 user 消息是整段 `<skill>` 指令文档，历史重载后气泡会渲染出整墙技能说明。
- 实现：`utils/slashCommand.ts` 新增 `extractCommandFromMessage`（识别两种形态：发送原始串「行首 / + 无空白 token」与 pi 展开块 `<skill name=...>…</skill>`，非命令不误伤）；`MessageCard` 用户气泡把命令段渲染为浮窗同款美化（品牌色加粗 + 来源标签胶囊），命令后剩余正文照常展示，展开块指令文档收起不展示；复制按钮仍复制原始内容（语义不变，TD-CV-09 零拦截不受影响）。
- 测试：slashCommand.test 新增 6 用例（40/40），forge-ui 121 全过、typecheck 0 锉、slash/输入框相关 e2e 17/17。
- 文档同步：`prd/03_conversation.md`（CV-S08 消息气泡显示规则）、`test/03_conversation/coverage-matrix.md`（U-CV-012 补气泡命令段识别断言）。

## v3.22 (模块 03 扩展 CV-S08 斜杠命令交付：输入框 / 命令浮窗，pi 原生执行)

- 交付（dev-flow run 20260902145236，5 WU 全过 + D5 Fan-in + D6 模块 QA PASS，开发视图 `plan/cv-s08-slash-commands.md`）：输入框行首 `/` 弹出命令浮窗（pi 生态三类：扩展命令/skills/prompt 模板；pi TUI 内置命令不映射不拦截），↑↓ 循环导航 + Enter/Tab/鼠标单击选择，插入恒为原始命令串（`/skill:git-push ` 尾随空格光标在后），随消息发送后 pi 原生解析执行——零拦截零注册表；浮窗 codex 风格美化（剥前缀/Title Case/skill 加粗品牌色/描述副文本/来源标签），前缀实时过滤，无匹配/无可用命令空态，枚举失败降级空清单不阻塞输入，streaming 期间禁用。
- 实现：forge-core conversationService（SlashCommand 类型/getSlashCommands 双模式/ingest 会话级缓存幂等）；forge-extensions 首个真实 pi 扩展 slashCommandReporter（session_start 调 pi.getCommands() 经 `slash-commands:reported` 总线上报，抛错静默不阻断）；forge-ui utils/slashCommand.ts 纯函数（检测/过滤/美化/插入串，34 用例）+ InstructionInput 浮窗集成；forge-desktop createForgeCore 桥接接线 + 草稿态轻量资源查询 port（DefaultResourceLoader noExtensions 直查，失败返回 []）。
- 测试：core 332 / desktop 171 / ui 112 单测全绿；e2e slashCommands.spec 5 条（E-CV-014~018）全过；PIC-007 真实链路 QA 期验证 5/5（真实 ~/.pi/agent 上报 51 条命令、缓存生效、/skill:git-push 原样发送、草稿态无扩展、降级无报错；模型回复端到端因无真实 LLM 端点按 PIC-005/006 先例记已知集成待办）。
- 修复：e2e 全局超时根因为根入口 `@forge/core` import（node:events 浏览器炸 → mock 注入崩），forge-ui 浏览器引用一律改瘦子路径；TSC-E2E-004 无脚本草稿激活按真实后端语义补两侧事件（树侧 DB done + session.updated、视图侧 conversation.statusChanged）。
- 文档同步：`prd/03_conversation.md`（AC-CV-026~033）、`api/03_conversation.md` §9、`test/03_conversation/coverage-matrix.md` + `e2e.md`（E-CV-014~018）、`test/integration/pi-core.md`（PIC-007）。

## v3.21 (输入框项目选择器：新会话归属显性化，移除侧栏打开项目按钮)

- 用户需求（对齐稿 `plan/input-project-picker-mockup.html` 已确认）：任务视角下新建会话不知道落哪个项目；参考 zcode/WorkBuddy/OpenCode 在输入框附近选项目的做法改造。
- 交互：输入框底行左侧第一位 `📁 项目名 ▾`——**草稿态**=下拉选归属（已打开项目：别名+路径+运行中状态点+当前 ✓；底部"打开项目…"复用 ProjectPickerDialog；选中=切当前项目，草稿保留）；**会话中**=同式样可点，信息态（归属+完整路径，归属绑定 cwd 不可换；定位动作用户裁定裁剪）。任务视角"新建会话"默认落最近激活项目（lastActiveAt），禁用条件放宽为"无任何已打开项目"；侧栏顶部打开项目按钮移除（入口收敏到输入框下拉+内容区空态）。
- 实现：`utils/sessionView.ts` 新增 `defaultDraftProjectPath`（TDD RED→GREEN，4 用例）；`InstructionInput` 新增 `projectPicker` prop + `pick-project/open-project-picker` 事件（多窗口 compact 不传不渲染，窗口标题行已有项目 pill）；`ConversationView` 透传；`App` 组装描述符（`projectTagOf` 复用命名）+ 新建默认落点。
- 测试：forge-ui 115 全过，四包 typecheck 通过。
- 文档同步：PRD 01（入口描述）、PRD 02（SM-S01 交互规则 + AC-SM-028~030 + 自检 24 项）、coverage-matrix（基线 3 行 + U-SM-006 + E-SM-007）。

## v3.20 (会话列表双视角 + LOGO 缩放按钮合一，SM-S06/S07)

- 用户需求（设计稿 `plan/logo-view-mockup.html` 已确认）：①FORGE 文字 LOGO 先隐藏，左上角缩放按钮改 zcode 风格方形 LOGO 瓷片——默认显瓷片、hover 变缩放图标、点击折叠/展开会话树行为不变；②会话列表增加项目/任务双视角——任务视角平摊所有会话不分项目、行尾项目 tag，排序复用激活序（运行中置顶且保留）；项目视角增加「收起全部/展开全部」无 边框 ghost 按钮（对角双箭头内收/外扩两态）；③多窗口「返回多窗口」聚焦行补项目 pill（窗口标题行项目 pill 现状已有，保留）。
- PRD 增量：`prd/02_session_management.md` 新增场景 SM-S06/SM-S07、AC-SM-022~027、已确认决策 3 条、页面承载入口更新、自检扩至 23 项 PASS。
- 实现：新增 `forge-ui/src/utils/sessionView.ts` 纯函数（`sortSessionsByActivation` 激活序排序、`nextFoldAllAction` 两态判定、`projectTagOf` 项目 tag，项目/任务两视角共用）；`ProjectTree.vue` 接 `view` prop 渲染任务视角平摊列表（重命名/删除/拖拽开窗/已开窗灰态与项目视角一致；默认前 20 条截断，多余「展开显示 N 个」），`collapseAll/expandAll` expose + `fold-state` 上报；`App.vue` 侧栏顶部「项目/任务」分段开关（localStorage `forge:sidebar:view` 记忆）+ 收起/展开全部按钮（仅项目视角）+ 聚焦行项目 pill + 移除 FORGE 文字；`TitleBar.vue` 缩放按钮 LOGO 瓷片化（120ms 交叉淡入，折叠态箭头朝右）。
- 测试：TDD RED→GREEN，forge-ui 新增 `test/sessionView.test.ts` 8 用例（激活序稳定排序/纯函数性/两态判定含空列表/项目 tag 别名优先与脏数据回退）；forge-ui 112 全过，四包 typecheck 通过；E2E 补 `E-SM-006`（双视角/收起展开/LOGO 按钮/聚焦行/视角记忆）。
- 文档同步：`test/02_session/coverage-matrix.md`（AC-SM-022~027 基线 + U-SM-005 + E-SM-006）、`test/02_session/e2e.md`（E-SM-006 详情 + 汇总行）。

## v3.19 (附件格式白名单：粘贴/拖拽补上格式校验，新增 Excel/Word)

- 用户需求：上传附件、粘贴、拖拽都要判断文件格式；当前粘贴与拖拽不判格式，任意文件（exe/dll 均可）直接进待发区；同时新增 Excel/Word 支持。
- 现状梳理：格式约束仅存在于文件选择器的 Electron dialog filter（软过滤，可手动输入文件名绕过，选中后渲染层不再复查）；粘贴/拖拽完全不判格式（无盘文件仅收截图图片，其余静默丢弃）。
- 变更：新增 `@forge/core` `attachments.ts` 附件格式白名单（单一事实来源）：图片 `png/jpg/jpeg/gif/webp` + 文本与代码 `txt/md/json/log/csv/yaml/yml/toml/xml/html/css/js/ts/py/java/go/rs/c/cpp/h` + **新增 Office 文档 `xlsx/xls/docx/doc`**；①主进程选择器 dialog filters 改由白名单派生（原硬编码 25 项）；②渲染层 `addPaths` 统一白名单校验（选择/粘贴/拖拽三入口的必经汇聚点），不支持格式拒绝入待发区并提示「不支持的文件格式：xxx」；③粘贴无盘非图片文件从静默跳过改为报错提示。
- 边界：xlsx/xls/docx/doc 为二进制（zip）格式，不参与密钥嗅探（TEXT_SCAN_EXTS 仅收文本扩展名，对压缩字节做明文正则无意义）；无扩展名文件（如 Dockerfile）按白名单拒绝。
- 测试：forge-core 新增 `test/attachments.test.ts`（放行/大小写/拒绝/过滤项派生共 3 用例）；forge-core 332 / forge-desktop 171 / forge-ui 103 全过，三包 typecheck 通过。
- 文档同步：`api/03_conversation.md`（附件格式白名单段落）、`test/03_conversation/coverage-matrix.md`（U-CV-005 补不支持格式拒绝断言）。

## v3.18 (模块 03 扩展 CV-S08 斜杠命令 PRD 确认)

- 用户需求「输入 / 斜杠需要跟 pi 一样把内容浮窗出来，回车或者 tab 或鼠标单击选择，输入之后 pi 要能识别到这些命令」；用户逐步裁定：①命令面板只列 **pi 生态自动发现命令**（扩展命令 + skills + prompt 模板），**pi TUI 内置命令（/model /compact /quit 等）一律不做 forge 侧映射与拦截**（曾考虑映射 /compact，后整层砍掉）；②浮窗显示参考 codex 美化（不显示 `/` 与 `skill:` 前缀、`git-push` → `Git Push`、skill 加粗品牌色）；③草稿态必须能看到 skill 命令。
- PRD 03 新增：场景 CV-S08、技术决策 TD-CV-07/08/09、功能点 CV-S08（含页面承载浮窗 ASCII 图与非功能量化）、AC-CV-026~033（8 条）；自检扩展 10 项全 PASS。
- 关键决策：TD-CV-07=A（forge-extensions 承载**首个真实 pi 扩展**——命令上报扩展，会话启动时调运行时命令枚举经事件总线上报，与 pi-subagents 桥接同构）；TD-CV-08=A（草稿态轻量资源查询直取 skills/模板，扩展命令会话激活后补全）；TD-CV-09=A（选中命令原样经既有发送链路，pi 原生解析执行，零拦截零注册表）。
- 硬边界：插入文本恒为原始命令串（`/skill:git-push ` 尾随空格光标在后），美化名不进输入框；命令枚举失败降级空清单不阻塞输入。
- 同步：`prd/03_conversation.md`（第 1-4 节扩展）、`prd/index.md`（03 行）、`overview.md`（模块表 03 行 + MVP 范围 + 当前状态）。
- API 增量（`api/03_conversation.md` §9）：方法 `conversation/getSlashCommands`（sessionId 可选=会话/草稿态双模式，projectPath 草稿态项目级发现；枚举失败返回空清单不报错）；事件 `conversation.slashCommandsUpdated`（上报到达 → UI 缓存失效重拉）；桥接约定（命令上报扩展 `session_start` 经事件总线上报，与 pi-subagents 同构；命令执行无专用接口，经 sendMessage 原样发送）。
- 测试设计增量：`test/03_conversation/coverage-matrix.md`（AC-CV-026~033 基线含必测标记 + U-CV-011/012 纯函数 + A-CV-011~013 契约）；`test/03_conversation/e2e.md`（E-CV-014~018：触发/美化/过滤/空态、导航/选择/插入原始串、四关闭路径、草稿态补全、枚举失败降级）；`test/integration/pi-core.md` 新增 **PIC-007**（命令上报扩展真实链路：上报清单与 getCommands 一致、skill 原生展开、草稿态降级、扩展缺失降级）；`test/index.md` 03 行 8/8 覆盖。
- DB 增量：无（命令清单会话级内存缓存，不持久化）。
- 状态：gen-doc-all 流程完成——确认点 1、确认点 2、PRD 两轮、API/测试设计均已确认；artifacts.json 03 各项维持 approved（既有文件内容扩展，无新增产物）。下一步可调 `dev` 开发（建议 WU 拆分：forge-extensions 命令上报扩展 + desktop/core 枚举链路 / InstructionInput 斜杠浮窗纯函数与交互 / e2e 与集成验证）。

## v3.17 (附件统一给路径)

- 背景：附件原为「读内容内联」机制——图片转 base64 经 `prompt(images)` 直出、文本 ≤200KB 以受控片段拼入正文，与 pi 原生「路径进消息、模型自行 read」机制并存，两套逻辑维护成本高。
- 变更：附件统一给路径——选择/粘贴/拖入只收集绝对路径，以独立行追加在正文后随消息发送；文件内容由模型自行用 read 工具读取（图片自动转 image 块）。剪贴板截图（无盘文件）由主进程落盘系统临时目录（`forge-paste-HHmmss.png`）再给路径。
- 删除：文本内联拼装与 `TEXT_ATTACHMENT_PREAMBLE` 防注入前导（forge-core）、多模态门控与 `skippedImages`（forge-core + UI 标记；非视觉模型遇图片由 pi-ai 传输层 `downgradeUnsupportedImages` 自动降级占位，不报错）、历史回显的附件片段剥离（loadPiSessionHistory）、base64/文本内容读取与 10MB/200KB/30MB 限制（forge-desktop）。
- 保留：附件密钥嗅探（移至主进程 `attachments.ts`，文本文件命中凭据特征 → 待发区警示边框 + 发送前确认，覆盖选择/粘贴/拖拽三个入口）、附件数上限 10。
- UI 还原（v3.17 追加，用户实测反馈）：① 用户气泡内附件不再显示路径——图片出缩略图（120px，点击灯箱放大，异步读 data URL），非图片出文件占位 chip（icon+文件名，title 显示完整路径）；解析覆盖三种形态：forge 发送的尾部路径行、markdown 链接图片（单层/双层方括号）、pi 会话消息的裸 `[Image #N]` 占位行；**同一条消息同时含 base64 image part 时，文本里的链接/占位符只剥离不渲染（pi 存储格式是链接+base64 双份引用同一张图，否则同一张图出现两遍——v3.17 首版的回归，`hasEmbeddedImages` 修复）**；`attachmentText.ts` `parseUserContent` 纯函数 + 11 单测；② 输入框图片附件恢复 64px 缩略图 + 点击灯箱放大（磁盘图片新增 `file.readImage` IPC 读 data URL（≤10MB），粘贴截图直接复用手上 base64 不回读）。
- 附带修正：`generateSessionTitle` 改取首行（路径行不进标题）；首句切分修正英文句点后跟字母/数字不切（`a.ts`、`1.2` 不被腰斩）。
- 测试：新增 forge-desktop `attachments.test.ts`（嗅探/落盘 5 例）；改写门控/拼片段/剥离相关用例为新契约（RED→GREEN 全过）；三包 typecheck + build 通过。
- 文档同步：`api/03_conversation.md` §1（attachments 参数与 skippedImages 响应移除，补路径行约定）；coverage-matrix AC-CV-013/U-CV-005/A-CV-007/E-CV-006 重写为路径化行为。

## v3.16 (首条消息自动命名不再包含附件占位)

- 用户反馈：带附件发送首条消息时，会话树标题变成「这个文件能识别吗[附件：build_docker_or…]」——附件拼片段被当作标题的一部分。
- 根因（`createForgeCore.ts` `generateSessionTitle`）：RPC 层把文本附件以「不可信声明 + [附件：<name>] 块」拼在正文末尾后才进 `onFirstUserMessage`，标题生成直接对拼接后全文截首句，附件块（及其文件内容）随入标题。
- 修复：`generateSessionTitle` 先剥离拼接的附件片段（按声明标记截断 + 兼容旧格式裸 `[附件：<name>]` 块）再取首句；纯附件消息（无正文）回退「新会话」。已有会话的脏标题可右键重命名修正。
- 测试：forge-desktop `createForgeCore.test.ts` 新增「generateSessionTitle：附件拼片段不进标题」（现格式/旧格式/纯附件/无附件不变共 4 断言）；forge-desktop 150 全过 + typecheck 通过。
- 文档同步：PRD 02 跨模块影响补附件不进标题规则；docs/test/02_session/e2e.md E-SM-001 断言补充。

## v3.15 (子 agent 视图三处体验修正 + 状态回退 bug)

- 用户实测反馈三问题：1) 运行中顶部占位文案"子 Agent 排队中，开始运行后此处将显示进展"多余，且跑了 11 秒状态仍显示"排队中"；2) 消息流外层套边框容器太丑；3) 完成后正文是原始 markdown 源码（pre 纯文本），与过程中的渲染效果不一致。
- 根因与修复：
  - **状态回退 bug（forge-core）**：pi-subagents 实际事件序为 started（spawn 内部）先于 created（工具处理器后补），`SubagentService.applyEvent` 原本允许活跃态任意互转，迟到的 created(queued) 把 running 拉回 queued → 全程误显"排队中"。修复：活跃态只前进不回退（running→queued 回退忽略），新增 U-SA-010 单测。
  - **占位与外框（forge-ui）**：删除占位文案块与 `.srv-stream` 边框容器；改为底部无边框"正在思考…/正在输出…"指示（与主会话一致），消息流直接排版。
  - **终态一致性（forge-ui）**：终态不再切换视图——同一条消息流保留（末条 assistant 正文即 result），指示消失、附 Token 用量；无过程数据时 completed 兜底用 result 全文同源 markdown 渲染。补终态切换时的 tail 补拉（watch isActive），否则完成瞬间拿不到含 result 的完整尾部。
- **尾部悬挂围栏清理（v3.15 追加，用户实测反馈）**：子 agent 嵌套代码块时常把围栏写不配平，渲染成空代码块框或把收尾语套进代码框。`subagentStream.ts` 新增 `stripDanglingFence`（CommonMark 语义模拟开合；消息以未闭合围栏收尾时丢弃该行围栏，其后内容转普通文本），消息流 flush 与 result 兜底路径共用；配平围栏不受影响。
- **工具折叠分组（v3.15 追加，用户实测反馈）**：子 agent 连续工具摘要行刷屏（截图一长串 grep/bash）观感复杂。对齐主会话 tool-group 交互：`subagentStream.ts` 新增 `groupStreamNodes`（连续 ≥2 工具聚组，纯函数），视图渲染折叠头（"工具调用 N 次"+工具名×次数 chips，默认收起，点击展开），单工具行不分组。
- 测试：forge-core 310（+1）、forge-ui 58（+3）全过；subagent e2e 11/11（SUB-E2E-005/011 断言改为新视图语义，mock 终态末条正文=result、双工具连发触发分组，对齐真实链路）；vue-tsc 通过。
- 文档同步：PRD 06 SA-F04 业务规则/AC-SA-013/025/026 改版；docs/test/06_subagent E-SA-010 重写、U-SA-010 新增、coverage-matrix 同步。

## v3.14 (子 agent 实时过程改为可读消息流)

- 用户反馈：切到子 agent 后"实时过程"区显示原始 JSON 协议流与命令输出（如 grep 结果、{"type":"toolResult",...}），用户看不懂；期望与主会话一致看渲染后的文字，大概了解子 agent 在干什么。
- 根因（`SubagentResultView.vue`）：把 `subagent/queryOutput` 返回的输出文件尾部当纯文本 `<pre>` 渲染。该文件是 pi-subagents 写的 JSONL（type=user/assistant/toolResult 条目），内容是 SDK 协议对象而非给人看的过程；主会话的渲染链路（pushDelta→renderMarkdown）与它完全不相通。
- 修复：
  - forge-ui 新增 `utils/subagentStream.ts`：把输出文件尾部按 JSONL 行解析成时间线——assistant 文本块 → markdown 正文条目；toolCall/toolResult → 工具摘要行（工具名+参数预览+running/ok/error，按 toolCallId 配对，切断时从 result 合成）；thinking/user 条目与解析失败行（尾部切断首行残片）静默跳过。
  - `SubagentResultView.vue`：运行中正文改为消息流渲染（renderMarkdown 与主会话同源 + 工具摘要行 + 自动滚动）；删除终态"执行过程"折叠面板与文件大小显示（终态直接看 result 正文）。
  - `mock-bridge.ts` queryOutput 改返回真实 JSONL 格式（运行中按 startedAt 逐步推进，不含末条终态正文）。
- 测试：新增 `test/subagentStream.test.ts`（6 用例）；E2E SUB-E2E-011 重写为消息流断言，subagent 套件 11 用例全过；vue-tsc 通过。
- 文档同步：PRD 06 SA-F04 业务规则与 AC-SA-025/026 改版；docs/test/06_subagent 补 E-SA-010（e2e.md）、U-SA-009（unit.md）、coverage-matrix 两行。

## v3.13 (运行中会话状态点选中态一致性)

- 用户反馈：会话运行中时选中该会话，会话树的状态点（黄点/脉动）不显示；移开（切到其他会话）后状态点才出现。状态可见性与选中态耦合，同一会话表现不一致。
- 根因（`ProjectTree.vue` `shouldShowDot`）：函数首位写死 `currentId === s.sessionId return false`——把"选中高亮"与"状态点"绑在一起，隐含假设高亮已携带状态信息。实际上高亮只表达选中、不表达状态；运行中/出错的状态点必须独立可见，否则用户看不到会话在跑。
- 修复：删除该特判，`shouldShowDot` 不再依赖 `currentSessionId`。done 状态的「查看后隐藏绿点」语义仍由 `doneReadSessions` + `selectSession` / `streaming→done` watcher 兜底，与选中态无关。
- 验证：UI e2e 新增 SESSION-E2E-002b（选中 running 会话→状态点存在；切走→状态点仍存在），全量 47 用例通过；`vue-tsc` typecheck 通过。
- 文档同步：`docs/test/02_session/coverage-matrix.md` 新增 E-SM-002b（AC-SM-010 正交一致性回归）。

## v3.12 (草稿态思考级别切换器：新建会话即可见可选，级别随会话创建写入)

- 用户反馈：新建会话时输入框模型选择旁无思考级别切换器，发送首条消息后才出现。
- 根因（`InstructionInput.vue`）：`loadThinkingState` 要求 `sessionId` 与 `currentModel` 同时存在，草稿态（新会话未创建）无 sessionId → 切换器隐藏。而级别列表只依赖模型（`model/getModelThinkingLevels` 不需要会话），草稿的生效模型（全局默认）是可用的。
- 修复：
  - `forge-core`：`model/getSessionThinkingLevel` 的 `sessionId` 改为可选（`modelService.getSessionThinkingLevel(sessionId: string | null)`；RPC 层缺省时传 null）——缺省直接查全局默认（`effective: "global"`），供草稿态回显「新会话将继承的级别」；显式空串/非法值仍 1001，未知会话仍 1002。
  - `forge-ui`：`loadThinkingState` 拆分守卫——级别列表仅需 `currentModel`；级别回显草稿态传空参查全局默认，有会话则查会话。
  - 草稿态所选级别不丢失：`selectLevel` 在草稿态仅本地记录（原逻辑），`ConversationView.onSend` 草稿分支创建会话后、`session-created` 事件前先 `setSessionThinkingLevel` 落库（与既有 draftModel 写入对称）——保证首条消息按输入框所示级别发送，且先写后 emit 避免与输入框对 sid 的级别查询竞态。`InstructionInput` 经 `defineExpose` 暴露 `currentLevel`。
- 测试：core 新增 `sessionId=null` 查全局默认（service 层）与 `{}` 缺省 sessionId（RPC 层，含空串 1001）用例；E2E TLEVEL-E2E-002 草稿态断言改为「切换器可见 + 回显全局默认 + flush 调用断言」，种子 `getModelThinkingLevels` 对未列入映射的已配模型回退推理级别（修 boot 期 queryModels 未 seed 的全局默认模型无级别问题）。全量：core 311、desktop 141、UI e2e 46 全过；core/desktop/UI typecheck 通过。
- 文档同步：`docs/api/05_model.md` §9 sessionId 改可选；`docs/test/05_model/coverage-matrix.md` A-MP-013 补草稿态用例、E-MP-007 操作/断言同步。

## v3.11 (消息正文块间距统一：修复 pre-wrap 把 markdown 标签间换行渲染成隐形空行)

- 用户需求：对话正文的行距/块间距忽宽忽窄（截图反馈：段落↔标题、列表项、文字卡↔工具条间隙不一致）。
- 根因（无头 Chromium + 真实 renderMarkdown 实测复现，脚本 `prototypes/spacing-repro/`）：`MessageCard.vue` 的 `.msg-content` 带 `white-space: pre-wrap`（本为用户消息纯文本保留换行），但 assistant 消息走 marked 渲染，输出的 HTML 标签间带 `\n`（`</p>\n<h2>`、`</li>\n<li>`、结尾 `\n`），pre-wrap 把这些排版换行渲染成 ~21px 隐形空行：块间 6px 外边距被撑到 25~27px、列表项间 10px（ul 的 `line-height:10px` 压小了空行）、消息尾部多 27px；文字卡↔工具条视觉间隙 45px vs 18px 不对称。
- 修复（均在 `MessageCard.vue`）：① `pre-wrap` 只作用于纯文本消息（user/system/tool），markdown 消息用 normal（breaks:true 已把段内换行转 `<br>`，段内换行不受影响）；② 删除 ul/ol 的 `line-height:10px` 与 `margin-block-end:4px` 覆盖；③ 标题 `margin-block-start:18px`（首块除外，外边距塌陷后标题上方实际 18px）；④ 首块无顶边距、末块无底边距（消息内部不拖空隙）；⑤ 密度校准：基础块间距 6px→**12px**（修复 bug 后用户反馈历史消息过密：同条消息 1077px→614px，密度近翻倍；用会话 JSONL 里的真实历史消息实测后定 12px 档，代码块/表格 margin 同步 12px）。
- 修复后实测（含代码块/表格全场景）：块间 12px / 标题上 18px / 列表项 0（行距即行高）/ 尾部 0px / 文字卡↔工具条上下均 18px 对称；历史消息总高 1077→714px。
- 验证：forge-ui + forge-core 310 测试全过，`vue-tsc` typecheck 通过；复现/验证脚本在 `prototypes/spacing-repro/`（`repro.mjs` 根因对比、`compare-styles.mjs` 三档密度对比+截图、`verify-final.mjs` 终版全场景）。

## v3.10 (图片展示优化：输入框纯缩略图 + 对话框正方形图 + 弹窗看原图)

- 用户需求：①输入框图片附件不再「缩略图+文件名」胶囊，只留固定缩略图；②消息图片固定正方形；③点击放大改为全屏弹窗看原图（取消原气泡内 zoomed class 放大缩小），弹窗支持滚轮缩放。
- 新增共用组件 `ImageLightbox.vue`：全屏遮罩 + 居中原图（初始 fit 屏幕内），滚轮缩放 1x~8x（以光标位置为中心，缩回 1x 自动复位居中），Esc / 点击遮罩关闭；单窗口/多窗口共用（经 MessageCard）。
- `MessageCard.vue`：消息图片改 120px 正方形缩略图（object-fit: cover，多图横排 wrap），点击开弹窗；删除原 `zoomedImage`/`toggleZoom` 气泡内放大逻辑。
- `InstructionInput.vue`：图片附件改 64px 正方形缩略图卡片（无文件名，hover 右上角浮 × 移除），点击开弹窗预览；文本等其他附件胶囊 chip（icon+文件名）保持不变。
- 验证：forge-ui `vue-tsc` typecheck 通过。

## v3.9 (CV-S07 上下文压缩：自动压缩可感知 + 手动压缩反馈修复)

- 背景：检查上下文压缩功能时发现链路「通但不可用」——单测全绿却未覆盖压缩的真实行为。
- **修复 1（P0，dev 预览直接报错）**：`mock-bridge.ts` 未实现 `conversation/compact`，落 default 返回 `data:null`，UI 侧对 null 取值抛 TypeError。补齐该分支，返回与真实链路同构的 `{result:{ok,tokensBefore,tokensAfter,summary}}`，并让 mock 用量压缩后按 40% 回落。
- **修复 2（P1，自动压缩完全静默）**：`piConversationAdapter.handleEvent` 只处理 message/tool/agent 事件，**不处理 compaction_start/compaction_end**——而运行时自动压缩（阈值/溢出触发）只能靠这两个事件感知。新增 `conversation.compacted` 事件（reason 归一为 manual/auto + 前后 token + 摘要），经 `createForgeCore` 转发到 eventBus；UI 订阅后重拉 `conversation/queryHistory` 并显示提示条（压缩会把 transcript 替换为摘要，不重拉则界面与真实上下文不一致）。自动压缩失败改走 `conversation.error` 上报，绝不静默。
- **修复 3（P2，静默截断当前轮）**：压缩按钮此前仅在「压缩中」禁用，流式期间仍可点，而运行时 `compact()` 会先 `abort` 当前轮。改为 streaming 期间一并禁用并给出「回答生成中，暂不支持压缩」。
- **修复 4（P3，结果与详情丢失）**：`compactResult` 只在 script 赋值、**模板从未渲染**，压缩成功/失败在界面上毫无反馈；且适配层取 `result?.message`，而 pi `CompactionResult` 并无 message 字段，压缩前后 token 变化被丢弃。现渲染结果提示（成功显示「压缩完成：90000 → 12000 tokens」，失败显示原因原文），并从 `tokensBefore/estimatedTokensAfter/summary` 透传详情。
- 契约：新增 `conversation.compacted` 事件（`ipc-contract.ts` / `bridge.ts` 同步）；core 新增 `CompactReason` / `ConversationCompactResult` / `ConversationCompactedPayload` 并从 index 导出；`ConversationApi.emitCompacted`。
- 测试（TDD，先 RED 后 GREEN）：适配器层 6 例（自动/手动/失败/中止/详情/异常），集成层 4 例（自动压缩事件、自动压缩失败上报、compact 详情透传、会话不存在 1002），E2E 5 例（mock 默认实现可用、详情展示、失败不静默、流式禁用、自动压缩重拉历史并提示）。全量：core 305、desktop 139、UI e2e 46 全过；core/desktop/UI typecheck 通过。
- 注意：`npm test` 的裸 `node --test` 匹配不到 `.ts`（实跑 0 用例），需用 `node --experimental-strip-types --test "test/**/*.test.ts"`；desktop 测试依赖 `@forge/core` 的 dist，改 core 后须 `npm run build` 才生效。
- 文档同步：PRD 03 新增 CV-S07 场景与 AC-CV-020~024；API 03 补齐查询历史/上下文用量/手动压缩三节与 `conversation.compacted` 事件；`test/03_conversation` 覆盖矩阵与 e2e 新增 E-CV-012/013、U-CV-009/010、A-CV-008~010。

## v3.8 (真实验收状态更新 + forge v1.1 计划草案)

- 验收状态（2026-08-30 用户确认）：真实 provider 内测基本通过（真实对话可正常进行）；PIC-005（思考级别真实链路 + 1M 上下文运行时）、PIC-006（子 agent 真实事件链路）确认 OK。`pi-integration-status.md` 关键风险 1 标记解除，`overview.md` §8 风险项同步；E-SM-001/002 已修复（全量 e2e 41/41 通过，已实测复核）。
- 新增 `plan/forge-v1.1-plan.md`（草案 v2 待确认）：主线 = forge-desktop 桌面壳补全（D-01 单例锁 / D-02 安装器 / D-03 自动更新 / D-04 托盘 / D-05 系统通知 / D-06 健壮性杂项）+ **SQ 发送队列专项**；质量收尾 Q-01 损坏 session 样本 / Q-02 多会话真实并发 / Q-03 CI。
- **F-04（per-tool 审批扩展）、F-05（嵌入式终端）搁置**（2026-08-30 用户指示）；F-07 维持搁置；F-02 子 agent 逐 token / F-03 多窗口时间线 / F-06 子 agent 左树列为 M3 候选。
- **发送队列对标 ai-coding**（`backend/internal/sendqueue` ~440 行 + SendQueuePanel + 4 e2e）：队列状态机（pending/sending/cancelled + dispatch_failed 回退）、5 类 queue.* 事件、4 个 API、turn 完成尾部 auto-dequeue（forceDirect 防死循环）、异常 CancelAll/超时保留、立即发送 interrupt 路径、前端分流（busy→入队）+ 面板 + sending 才上屏时序。结论：forge 可实现 ~90%（单引擎裁掉 capabilities 探测与 runtime 快照；附件队列化是小增量），无需改 pi。现状：forge streaming 中发送返回 1001 拒绝。
- 建议里程碑 M1 桌面壳可用 → M2 发布链路 + 队列 → M3 收尾。待确认点：安装器方案、签名证书/更新源、SQ 范围裁定（立即发送/error 保留/附件上限）、M3 择项、CI 立项。

## v3.7 (CV-S06 时间线波浪衰减 + 定位贴底不退出回看)

- 用户反馈：不只是选中突出——悬停条**周边**要有平滑的波浪衰减（附 ZCode 截图：波峰周围的横条按距离递减伸长）。
- 实现（TDD，E-CV-007b 扩为波浪断言先 RED 后 GREEN）：悬停时以悬停条为中心输出宽度波包（22/18/15/13→12px，按**条目序数**距离衰减——修复了按消息索引算距离导致相邻条目被隔空压缩的问题）；回看选中条目以较低波包（18/15/13）带动邻居；width 200ms 过渡使指针扫过时波包平滑流动。
- **行为修复（AC-CV-016 接线细化）**：定位滚动结束若贴近滚动底部（目标靠后的条目被钳制在底部附近，实测距底 4px），原有"触底退出回看"会立即把回看态退出、选中突出丢失——新增 800ms 定位触底抑制窗口（`LOCATE_NEAR_BOTTOM_SUPPRESS_MS`）：程序化定位 ≠ 手动滚到底，窗口内触底信号不退出；真实手动触底与"回到底部"点击行为不变。
- 测试：E-CV-007b（波峰/一阶/二阶衰减单调、左右对称、选中保持、贴底不退出）RED→GREEN；全量 e2e 40/40、单测 50/50 通过。
- 文档同步：PRD CV-S06 交互与反馈（波浪衰减）、`test/03_conversation/e2e.md` E-CV-007b。
- 备注：本轮末期 typecheck 出现 3 个错误，均位于用户**并发编辑中**的子 Agent 输出查看 WIP（SubagentResultView 的 `subagent/queryOutput` 未注册进 ForgeMethod 等），与本模块改动无关，未代为修改。

## v3.6 (CV-S06 时间线动画修正为 ZCode 悬停伸长风格)

- 用户反馈：上一版"独立指示条滑动"理解偏了——ZCode 的效果是**悬停时横条自身平滑伸长**（指针扫过时"最长的那根"随之流动），点击选中后该条保持加长。
- 实现（TDD，重写 E-CV-007b 先 RED 后 GREEN）：移除独立指示条元素；横条自身 width 过渡（200ms cubic-bezier）承担动画——默认 12px、hover 22px（颜色同步提亮）、回看选中 18px brand 色常驻、定位闪烁 22px brand。
- **根因修复（隐藏 bug）**：横条是按钮（flex，内容宽 12px）的子项，`flex-shrink:1` 把任何 >12px 的宽度压回 12px——**此前 hover 伸长从未真正生效**；加 `flex:none` 并将 Rail 内容区预留伸长空间（宽 28px、左右 padding 3px，`overflow-x:hidden` 不再裁切伸长段）。
- 测试：E-CV-007b 断言改为悬停伸长（>20px）/移开复位/选中保持（>14px + brand 色）/无 thumb 元素；全量 e2e 40/40、单测 50/50、typecheck 通过；hover 态截图 `e2e-report/E-CV-007b-hover-style.png`（伸长条+浮窗，与 ZCode 参考一致）。
- 文档同步：PRD CV-S06 交互与反馈（悬停伸长描述）、`test/03_conversation/e2e.md` E-CV-007b。

## v3.5 (CV-S06 时间线视觉细化：纵向居中 + 选中滑动指示条)

- 用户反馈：风格已接近 ZCode，但需①横条列垂直居中（少量条目时不堆顶部）②滑动横条动画③选中的更长。
- 实现（TDD，新增 E-CV-007b 先 RED 后 GREEN）：Rail `justify-content: safe center`（溢出回退顶部保持可滚动）；新增 18px brand 色滑动指示条（`v-if` 回看态渲染、`top` 260ms cubic-bezier 平滑滑动、首次出现无动画直接就位后淡入——避免从顶部滑入；普通横条 12px 保持不变）。条目 offsetTop 经 ref 登记测量，指示条随内容滚动。
- 排障记录：E-CV-007 曾因**长期复用的 vite dev server（端口 51731）多轮 HMR 后 scoped 样式注入失效**而整块样式不生效（rail 120px、bar inline），重启 dev server 后恢复——与代码无关，测试基建注意项。
- 测试：全量 e2e 40/40（新增 E-CV-007b：居中偏差 ≤30px、指示条宽度>14px、目标对齐 ≤8px、transitionDuration>0）、单测 50/50、typecheck 通过。
- 文档同步：PRD CV-S06 交互与反馈（居中+滑动指示条）、`test/03_conversation/e2e.md`（新增 E-CV-007b + 汇总行）。

## v3.4 (CV-S06 时间线样式简化：横条标记替代文本行，去除分隔竖线)

- 用户反馈：时间线条目应为简化横条/圆点，而非文本行；Rail 与消息区之间的竖线切割感重。
- 实现（TDD，E-CV-007 断言先行 RED→GREEN）：`ConversationTimelineRail.vue` 条目改为 12×3 圆角短横条（不展示文本，截断文本保留在原生 title 提示；hover 加长变品牌色、定位闪烁/回看目标加宽高亮）；Rail 移除 `border-right` 分隔边框、背景透明、宽度 32→24px，融入消息区。交互语义不变（hover 300ms 浮窗、点击定位、高亮态、testid 不变），纯函数与单测零改动（50/50）。
- 测试：E-CV-007 断言改为横条几何（宽>8px、高≤6px）、textContent 为空 + title 承载截断文本、条目 y 正序、Rail borderRight=0；全量 e2e 39/39、typecheck 通过。
- 文档同步（用户裁定的样式修订）：PRD 03 CV-S06 业务规则与 AC-CV-014、`test/03_conversation/coverage-matrix.md`（AC-CV-014/E-CV-007 行）、`test/03_conversation/e2e.md`（E-CV-007 断言）中"条目文本单行截断"改为"简化短横条标记"。

## v3.3 (CV-S06 会话历史导航开发交付：dev-flow run 20260829155926 COMPLETE)

- 交付范围：模块 03 扩展 CV-S06（AC-CV-014~019），纯前端 forge-ui，forge-core/forge-desktop 零改动。3 个 WU 串行链全部通过 D4 验证 + D5 Fan-in + D6 模块 QA PASS。
- 实现结构：
  - 纯函数（零运行时依赖，node --test 直跑 TS）：`src/utils/conversationTimeline.ts`（buildTimelineEntries 时间线条目 40 码点、buildRoundSnapshot 轮次快照 120/200 码点截断、Array.from 码点截断无半代理对、畸形输入按空处理）、`src/utils/popoverPosition.ts`（solvePopoverPosition 右弹/翻左/垂直夹取/极窄收拢，输出恒在视口内）、`src/utils/reviewMode.ts`（browse↔review 状态机：enter 定位、exit/nearBottom 恰好一次退出、autoFollow 结构性门控、reset 会话重置）。
  - 组件：`ConversationTimelineRail.vue`（32px 左缘时间线、空态不渲染、300ms hover 延迟 emit、点击 select、定位闪烁高亮）、`ConversationHistoryPopover.vue`（320px/40vh/纯文本插值无 v-html/150ms 过渡/等待回复与运行中提示态）、`ConversationView.vue` 集成（Rail+浮窗+定位滚动 scrollIntoView+1.5s 高亮、8 处 scrollToBottom 全部经 autoFollow 门控、底部"回到底部"提示条 review 态渲染、120ms 去抖触底退出、会话切换 reset、loadHistory 数组拷贝隔离 mock 引用污染）。
  - 基建：forge-ui package.json 补 `"test": "node --test"`（先例 forge-core/desktop）。
- 测试证据：单测 50/50（22 快照/16 定位/12 状态机，RED→GREEN 全记录）；Playwright 全量回归 39/39（新增 10 条：E-CV-007/008×3/009/010×2/011）+ vite build 通过；QA Agent 独立复跑证实（50 unit + 8 新 e2e + 39 全量 + typecheck 零错误 + 无 v-html/XSS 面 + write_scope 无越界）。证据：`docs/plan/results/`（任务包/结果/验证）、`docs/plan/review-qa/module-qa-20260829155926.json`、`packages/forge-ui/e2e-report/E-CV-0*.png`（10 张截图）、flow state `docs/plan/dev-20260829155926-flow.json`（D8 COMPLETE）。
- 已知语义（非缺陷）：浮窗 Esc 关闭后指针未移开时需重新 hover 才再现（无新 mouseenter 不触发）；触底判定含 120ms 停稳去抖（smooth 滚动途中路过底部不误退）；定位高亮 class 用 ConversationView 内非 scoped 全局命名空间样式块（目标元素在孙组件 fragment 内，仅限该类名影响面）。

## v3.2 (模块 03 扩展 CV-S06 会话历史导航已确认；独立模块 07 方案撤销)

- 背景：用户需求「增加一个这种左侧的用户会话历史，点击可以定位，然后可以看到历史的对话浮窗」（附 ZCode 客户端参考图）。初稿曾按独立模块 07（左侧跨项目历史列表方案）起草；**用户裁定：不单独设模块，并入主会话（对话区）一侧**，07 的 PRD/测试设计文件与全部登记已撤销（`prd/07_session_history.md`、`test/07_session_history/` 删除，index/overview/artifacts 回退）。
- 扩展设计（并入 PRD 03，已确认）：**会话内提问时间线**——对话区左缘按时间正序列出当前会话全部用户消息（单行截断）；hover ≥300ms 弹浮窗预览该轮对话（用户消息 120 码点 + 助手回复 200 码点纯文本截断快照，流式中为快照不实时刷新，Esc/移开即关）；点击定位到该消息并进入**回看模式**（流式不强制滚底 + 底部"回到底部"提示，触底/点击恢复，TD-CV-06）。数据为已加载消息流纯派生：零新增接口、零新增存储（TD-CV-05）。范围限定主会话消息流（子 agent 结果视图不渲染，画布小窗后续）。
- 登记：`prd/03_conversation.md`（场景 CV-S06、TD-CV-05/06、功能点 CV-S06、AC-CV-014~019、页面承载、自检——扩展 6 项 PASS）；`test/03_conversation/coverage-matrix.md`（扩展基线 6 AC + unit U-CV-006~008 + e2e E-CV-007~011 行）；`test/03_conversation/e2e.md`（E-CV-007~011 详设 + 汇总行）；`prd/index.md`、`overview.md`（03 行扩展标记 + MVP 范围 + 当前状态）、`test/index.md`（03 行）。扩展为纯前端派生视图，无 API/DB 增量文档。
- 确认（2026-08-29）：用户确认扩展章节；PRD 03 与测试设计 03（含扩展 CV-S06）全部转「已确认」，`prd/index.md`、`overview.md`（03 行 + MVP 范围 + 当前状态）、`test/index.md` 同步；artifacts 03 各项维持 approved（verification/api/test-e2e 为既有文件，已覆盖扩展内容，无新增登记）。下一步可调 `dev` 开发（建议拆 WU：时间线组件与派生纯函数 / 浮窗交互 / 定位与回看模式）。

## v3.1 (PRD 06 配套 API 文档与测试设计)

- API（`api/06_subagent.md` 新增，`api/index.md` 登记）：方法 `subagent/queryList` / `subagent/stop` / `subagent/clearFinished`；事件 `subagent.updated`（完整记录幂等 upsert）/ `subagent.removed`；跨模块语义扩展 `conversation/cancelStream`（级联终止全部活跃子 agent）与 `conversation.statusChanged`（done 判据 = 主轮结束且活跃计数为 0，30 分钟兜底）；Subagent 业务对象与状态机定义；扩展缺失走非错误路径（空列表/1002）。
- 测试设计（`test/06_subagent/` 新增 coverage-matrix.md + unit.md + e2e.md）：24 条 AC 全映射（U-SA-001~007 状态机/门控/兜底/级联/隔离清理；E-SA-001~009 mock 事件序列驱动 UI 用例）；`test/integration/pi-core.md` 新增 PIC-006（真实 pi + pi-subagents 事件链路，不得全 mock）；`test/index.md` 登记（模块 06 功能点 8/8、P0/P1 100%，3 项风险维度不适用有据）。

## v3.0 (新增 PRD 06 子 Agent 管理并确认；footer 轮次分组修复)

- PRD 06（`prd/06_subagent_management.md`）从无到有并确认：背景为派生后台子 agent 后主会话误判"已完成"且完全不可见。范围：SA-F01 事件接入（pi.events 共享事件总线，TD-SA-01）、SA-F02 主会话状态联动（done = 主 agent 本轮结束且活跃子 agent 计数为 0，30 分钟超时兜底，TD-SA-02）、SA-F03 Tab 栏（输入框上方，主会话+子 agent Tab，参照 ai-coding 模式，TD-SA-04）、SA-F04 结果视图（状态/实时耗时/result 全文/Token，v-show 切换）、SA-F05 停止按钮级联终止（主 agent 本轮+全部活跃子 agent，TD-SA-03）、SA-F06 单个终止（二次确认）、SA-F07 运行期内存态按会话隔离+重启不恢复（TD-SA-05）、SA-F08 扩展缺失静默降级（TD-SA-06）。24 条 AC（AC-SA-001~024）。明确不做：spawn、左树"子 Agent (N)"分组（用户裁定 v1 不加）、子 agent 逐 token 实时查看。`prd/index.md`、`overview.md`（模块表/MVP 范围）同步更新。
- UI 修复：一次 AI 回复被工具调用拆成多张 assistant 卡片时复制按钮+时间戳重复出现。新增 `forge-ui/src/composables/useTurnFooter.ts` 轮次分组（以 user 消息为界，仅末卡显示 footer，复制内容为整轮文本）；MessageCard 增加 showFooter/copyText；ConversationView 与 MultiWindowConversation 同步接入；新增 e2e `footerTurn.spec.ts`（E-CV-FOOTER-001），全套 21/21 通过。

## v2.9 (桌面应用打包：免安装 forge.exe 手动组装流程)

- 实现范围：新增 `scripts/package.mjs`（一条命令出免安装包）与 `scripts/collect-prod-deps.mjs`（production 依赖扁平收集）。背景：electron-builder 在 npm workspaces + pi 生态大 node_modules 上依赖扫描卡死（"searching for node modules" 无进展），改为确定性手动组装：构建 workspaces → 收集 @forge/core/pi-ai/pi-coding-agent production 依赖（136 包，Dereference 穿透 workspace symlink）→ 组装 `release/`（forge.exe + resources/app）→ 拷贝 Electron 运行时。
- 产物布局：`release/forge.exe` 双击即用；主进程 `resources/app/{package.json,dist/,node_modules/}`；UI 在 `resources/forge-ui/dist/`（对齐 `src/main.ts` 生产路径 `../../forge-ui/dist/index.html`）。
- 生效方式：`node scripts/package.mjs` 重新打包，产物在 `release/`，已 .gitignore；运行用 data 目录不变（forge-store.json 照常落盘）。
- 验证：全链路冒烟通过——主进程稳定（多进程存活）、`forge-store.json` 落盘、CDP 确认 UI 渲染（FORGE/项目树/设置等，58 DOM 节点）。
- 文档同步：`scripts/package.mjs` 头部注释（背景/布局/用法）；changelog 本条。

## v2.8 (项目拖拽排序：会话树项目按优先级钉扎)

- 实现范围：
  - forge-core：`ProjectRecord` 新增 `priority`（number | null，null=未钉扎）；store `listProjects` 排序改为 priority 升序优先、未钉扎按最近打开倒序排其后；新增 `reorderProjects(paths)` 全量重排（按顺序写 priority=0..n-1 一次落盘，含未注册路径返回 1003 不写盘）；`projectService.reorderProjects`（非法 1001 / 未注册 1002）；RPC 新增 `project/reorderProjects`（requireArray 校验 paths 非空字符串数组）。
  - forge-desktop：ipc-contract 新增 `project/reorderProjects`。
  - forge-ui：ProjectTree 项目节点拖拽排序（指针在目标节点上半部插入其前、下半部其后，容器空白处放下排末尾），发射 `reorder-project` 全量新顺序；修复会话拖拽冒泡触发项目拖拽的隐患（onSessionDragStart 阻止传播）；App 接管 `reorder-project` 调 RPC 并刷新列表。
- 生效方式：拖拽项目排序立即持久化（写 forge-store.json priority），刷新/重启保持；首次拖拽后项目全部钉扎，打开项目不再重排列表；之后新增项目保持未钉扎（排钉扎之后）。
- 测试：forge-core 新增 7 例（store 重排/持久化/未注册不写盘/钉扎优先排序、service 校验透传、rpc 参数与合法重排），全套 267 绿；forge-desktop 107 绿；typecheck 全绿。
- 文档同步：`prd/01_project_management.md`（PM-S01 排序规则 + AC-PM-012）、`api/01_project.md`（queryProjectList 排序说明 + 新增 project/reorderProjects 章节）、`db/forge-store/schema.md`（project.priority 字段 + 索引/设计说明）、`test/01_project/coverage-matrix.md`（AC-PM-012、U-PM-004/005、A-PM-008）。

## v2.7 (火山方舟自动兼容：保存 provider 时按地址自动补 compat)

- 实现范围：
  - forge-desktop：piModelsFileAdapter `writeProviders` 按 `baseUrl` 判定火山方舟地址（域名含 `volces.com`），自动为缺 `compat` 的模型记录补默认兼容块（`thinkingFormat: deepseek` / `supportsDeveloperRole: false` / `maxTokensField: max_tokens` / `requiresReasoningContentOnAssistantMessages: true`）；已有手配 `compat` 保留不覆盖，非火山地址不注入。
- 生效方式：保存火山地址 provider 后 models.json 模型记录出现默认 compat，pi 加载即按 DeepSeek 系协议请求；存量无 compat 的火山模型在下一次任何保存时自愈。
- 测试：forge-desktop 新增 2 例（火山注入 + 已有 compat 保留），相关回归 15 例全过，typecheck 全绿。
- 文档同步：`prd/05_model_provider.md`（MP-S01 业务规则 + AC-MP-028）、`api/05_model.md`（saveProvider 落盘附加行为）、`test/05_model/coverage-matrix.md`（AC-MP-028、U-MP-012/013）。

## v2.6 (思考等级配置：模型表单「思考强度」勾选 + 思考等级多选下拉)

- 实现范围：
  - forge-core：`saveProvider` 新增 `reasoning`（布尔校验）与 `thinkingLevels`（THINKING_LEVELS 内去重列表，null 移除）参数；新增导出 `THINKING_LEVELS`/`DEFAULT_THINKING_LEVELS`/`buildThinkingLevelMap`（全量 7 项显式 map：选中=级别名，未选=null，TD-MP-07）；`ProviderConfig` 回显 `reasoning` 与 `thinkingLevels`；RPC 解析层校验去重。
  - forge-desktop：piModelsFileAdapter 首模型 `reasoning` 写/移除、`thinkingLevels` 映射写 `thinkingLevelMap`（数组覆盖/ null 移除/缺省不触碰）；读侧按 pi `getSupportedThinkingLevels` 语义推导白名单回显。
  - forge-ui：设置页模型表单新增「思考强度」勾选 + 下方思考等级多选下拉（off 不参与配置、写 null 隐藏，对话框不出现「关闭思考」挡位；未勾选时禁用置灰、编辑回显按 pi 语义推导、触发器显示已选挡位）。
- 生效方式：保存写 models.json（reasoning/thinkingLevelMap）→ pi 重载 → 对话框思考级别切换器可选挡位按白名单变化。
- 测试：forge-core 259 例、forge-desktop 105 例（新增 buildThinkingLevelMap/service 校验透传/解析层去重/adapter 读写回显 7 例），typecheck 全绿。
- 文档同步：`prd/05_model_provider.md`（新增 MP-S07 场景/TD-MP-07/功能点/AC-MP-023~027）、`api/05_model.md`（provider.reasoning/thinkingLevels、saveProvider.reasoning/thinkingLevels）、`test/05_model/coverage-matrix.md`（AC-MP-023~027、代码后记 U/A/E-MP-009 等）。

## v2.5 (多模态图片支持：模型配置「支持图片输入」勾选 + 发送门控)

- 根因修复：MiniMax-M3 等多模态模型在 models.json 中未声明 `input` 能力时，pi 默认按纯文本处理，图片被降级为占位文本、模型回复"无法识别图片"。本版本提供配置 + 发送侧双保险。
- 实现范围：
  - forge-core：`saveProvider` 新增 `vision` 参数（布尔校验，缺省保留原值），`ProviderConfig` 回显 `vision`；`conversation/sendMessage` 新增多模态门控（注入 `modelSupportsImages` 端口，不支持图片时过滤图片附件、内容追加跳过说明、响应返回 `skippedImages`）。
  - forge-desktop：piModelsFileAdapter 首模型 `input: ["text","image"]` 写/移除/回显（与 contextWindow 同模式，undefined 不覆盖手工 input）；createForgeCore 注入 `modelSupportsImages`（`resolvePiModel(model).input.includes("image")`）。
  - forge-ui：设置页「支持图片输入（多模态）」勾选（编辑回显、列表「多模态」标签）；发送后气泡显示「图片未发送：当前模型不支持图片输入」标记（单/多窗口同步）。
- 生效方式：勾选保存触发模型运行时缓存刷新，立即生效无需重启。
- 测试：forge-core 248 例、forge-desktop 101 例（新增 vision 落盘/回显、能力门控 skippedImages 等），typecheck 全绿。
- 文档同步：`api/05_model.md`（provider.vision / saveProvider.vision）、`api/03_conversation.md`（sendMessage attachments/skippedImages）、05/03 coverage-matrix 新增 AC-MP-020~022、AC-CV-013。

## v2.4 (PRD 05 扩展开发完成：思考级别选择 + 上下文 1M)

- dev-flow run `20260827115957` 交付模块 05 扩展，6 个 WU 全部通过 D3/D4，D5 Fan-in、D6 模块 QA 终审 PASS（含一轮回流：MP-QA-G01 修复 + G03 证据闭合），dev-flow 返回 COMPLETE。
- 实现范围：
  - forge-core：ModelService 新增 `getModelThinkingLevels`/`getSessionThinkingLevel`/`setSessionThinkingLevel`（写会话+同步全局默认、null 清除覆盖、off 兜底），`SaveProviderInput`/`ProviderConfig` 增加 contextWindow 透传与回显；store settings 播种 `thinkingLevel='off'`；RPC 注册三新方法。
  - forge-desktop：piModelsFileAdapter 首模型 contextWindow 写/移除/回显；piModelResolver 消费 `@earendil-works/pi-ai` 官方 `getSupportedThinkingLevels`/`clampThinkingLevel`（TD-MP-04，新增依赖 pi-ai@0.84.3）；AgentSession.setThinkingLevel 应用（创建/发送/去重）；createForgeCore 注入 ThinkLevelsPort、resolveSendOptions 实时读取全局默认（修复 QA-G01 快照不一致）。
  - forge-ui：设置页「上下文窗口 1M」勾选（按勾选覆盖、编辑回显 ===1000000）；输入框模型选择旁思考级别切换器（仅 >1 显示/降级隐藏、会话隔离、无多余 toast）与 **max 金色流光动画**（纯 CSS conic-gradient+mask、rotate 合成器动画，实测 ≈61fps / ≈2.6s）。
- 测试：forge-core 240 例、forge-desktop 90 例、settings.spec 5、thinkingLevel.spec 4（含时长/帧率量化断言），typecheck 全绿。
- 已知待办：AC-MP-019 运行时「上下文按 1000000 计算」与思考级别持久化的真实 pi 集成验证需集成环境执行 PIC-005（docs/test/integration/pi-core.md，QA 接受为 documented limitation）。

## v2.3 (PRD 05 扩展：思考级别选择 + 上下文 1M)

- `prd/05_model_provider.md` 由"PRD 已确认"重新进入草稿并完成扩展确认：新增 MP-S05 思考级别选择（输入框模型选择旁切换器，按 pi `getSupportedThinkingLevels` 渲染可用级别，会话级 + 同步全局默认，非推理模型隐藏入口，切 max 触发金色流光动画）、MP-S06 上下文大小配置（表单「上下文窗口 1M」勾选，写 `contextWindow: 1000000`，取消移除字段）。
- 新增关键技术决策 TD-MP-04（能力来源 = pi SDK）、TD-MP-05（输入框切换 + 会话级 + 全局默认）、TD-MP-06（contextWindow=1000000，取消移除）。
- 新增验收 AC-MP-010~014（思考级别）与 AC-MP-015~019（上下文 1M）。
- 当前生效语义（已确认）：思考级别切换下一轮生效、不打断；正常切换无提示、切 max 输入框金色流光动画约 2-3s；上下文保存一律按勾选覆盖（非 1M 存量未勾选保存会移除字段）。
- 下游文档已同步：`db/forge-store/schema.md`（session.thinkingLevel、settings.thinkingLevel seed）、`api/05_model.md`（saveProvider.contextWindow、getModelThinkingLevels、get/setSessionThinkingLevel，错误码扩充）、`test/05_model/coverage-matrix.md`（AC-MP-010~019 + PIC-005 真实集成）、`test/integration/pi-core.md`（PIC-005）、`test/index.md`（05 覆盖率 6/6、17/17）、forge-core `types/forge-store.ts`（SessionRecord.thinkingLevel、StoreKey thinkingLevel）。
- 思考级别计划文档：`plan/think-20260827102000138-plan.md`。
- 文档状态：PRD/DB/API/测试均保持"已确认"（含扩展），`docs/artifacts.json` 状态不变（approved）。

## v2.2 (DB/API/测试设计三档确认)

- DB schema（`db/forge-store/schema.md` + `db/README.md`）、API 契约（`api/index.md` + 01~05）、测试设计（`test/index.md` + 5 模块 coverage-matrix + 02/03/04 e2e + 05 api + `test/integration/pi-core.md`）状态由"规划中"确认置为"已确认"。
- `docs/artifacts.json` 各模块与 per-artifact 状态同步为 `approved`。
- `overview.md` §5 配套设计文档、§8 当前状态同步：文档全部冻结，可进入 `dev` 开发阶段。

## v2.1 (测试设计改进 F1-F6)

- F1：`test/index.md` 修自洽缺口：必测场景口径定义 + “P0 断言 100% 自动覆盖，manual 仅补充”（纠正误标“P0 无 manual”）。
- F2：PRD 02 补多窗口 AC（AC-SM-017~020：8 区吸附/4 窗格/resize/窗口崩溃恢复），02 覆盖矩阵跟进。
- F3：展开 `test/02_session/e2e.md`（多窗口交互，按新 skill 前置/步骤/断言三要素）。
- F4：展开 `test/03_conversation/e2e.md`（流式 mock 时序/XSS）、`test/04_tool/e2e.md`（Diff fixtures/大文件）、`test/05_model/api.md`（keychain mock/models.json 断言）。
- F5/F6：新增 `test/integration/pi-core.md`——pi 事件→CanonicalEvent 映射完整性（PIC-001）、AgentSession 生命周期（PIC-002）、多 AgentSession 真实并发非 mock（PIC-003）、后端健康+契约（PIC-004）。补各矩阵把 pi 当 mock 之下的真实集成层（最大后端盲区）。
- 同步更新 `test/index.md` 模块展开文档列 + 新增跨模块集成入口。
- 关联：skill 加强（gen-doc-test-cases C1-C7）已落地，本批按新 contract 触发展开。

## v1.9 (下游文档审核修正)

审核其他模型生成的 db/api/test/artifacts，修正 3 处：
- **artifacts.json**：补登 `db`/`api` 产物声明（01/02/05 含 db，全 5 模块含 api）；改为 per-artifact 状态（`prd`=approved、`verification`/`api`/`db`=draft），纠正原 verification 误标 approved。
- **DB schema/README**：存储介质表述由"Electron userData 目录"改为"forge-desktop 传入的路径"（forge-core 纯 Node 不调 Electron API）；补并发选型理由（forge-core 单一写入中心串行化->JSON+原子写安全；SQLite 为后续升级路径，呼应决策 4 消除并发写者）。
- **API 01**：澄清 `openProject` 同步返回 `code=1005` 是 v1 信任询问主路径，`project.trustRequested` 事件为预留不依赖。

审核结论：其他模型文档质量高、正确采纳传输无关决策 4、数据归属正确、AC 覆盖完整，无原则性错误。

## v2.0 (gen-doc-all：DB/API/测试设计生成)

- 新增 `docs/db/forge-store/schema.md`：forge 自有存储设计（本地 JSON 文件，无传统数据库）。3 张表：project / session / settings；明确 forge-pi 数据边界（pi 会话、models.json、keychain 归 pi，forge 不重造）。
- 新增 `docs/db/README.md`：DB 索引。
- 新增 `docs/api/`：forge-core 传输无关接口契约（方法+事件，桌面 IPC v1 / headless v2+），index.md + 01 项目管理 / 02 会话 / 03 对话 / 04 工具 / 05 模型五个模块文档，统一响应格式 `{code,message,data}` 与错误码。
- 新增 `docs/test/`：5 个模块 coverage-matrix.md（unit/api/api/e2e 内嵌设计），功能点/风险维度/必测场景覆盖率见 `docs/test/index.md`。
- 新增 `docs/artifacts.json`：5 个模块 PRD + verification 登记（approved）。
- overview §5 增补配套设计文档导航；§8 状态更新为"DB/API/测试设计待确认"。
- 待确认：DB schema、API 契约、测试设计三者的"规划中 → 已确认"。确认后即可进入 `dev`。

## v1.9 (PRD 残留修正)

- 修正 `docs/overview.md` §7：MVP 范围"多窗口观察"中 **Aero Snap 吸附** -> **窗口吸附**（v1.6 已改术语，此处残留旧词）。
- 修正 `docs/prd/03_conversation.md` CV-S02 业务规则："pi 事件 -> CanonicalEvent -> SSE -> 前端" -> "-> 增量事件推送（桌面 IPC 事件 / headless SSE）"（v1.8 传输架构修正后桌面端走 IPC，此处仍残留 SSE；headless SSE 仅 v2+）。
- 修正 `docs/prd/02_session_management.md` 多窗口状态同步："SSE 流由 forge-core 统一管理" -> "会话输出流经 IPC 事件推送"（同上，对齐 v1.8）。

## v1.8 (架构决策修正 + PRD 次要修正)

**B. 传输架构修正（决策 4）**：forge-core 由"REST/SSE 服务层"改为**传输无关接口**（方法+事件）；桌面端走 **Electron IPC**、headless 走 **HTTP/SSE**（v2+）。原因：HTTP-in-Electron 有本地攻击面（同机其他进程可打端口借 AgentSession 执行任意操作）；IPC 只许自家渲染进程调用，堵死攻击面。功能不变、更安全、接缝更干净。涉及：`forge-v1-plan` 决策4、`overview` 原则6/技术栈/技术分层/风险、`PRD 03` TD-CV-01+1.4、`embedded-agent-discussion` §6。

**A. 三处次要修正**：
- PRD 01：project_trust 拦截注明"以 user/global 扩展形式（project-local 信任前未加载）、SDK 模式不走 ctx.ui、经 forge-core 桥接 Vue"。
- PRD 05：注明 forge 需自带跨 OS keychain 读取命令（`!forge-secret get <provider>`，macOS/Windows/Linux 适配）。
- PRD 02：跨项目会话池由 forge 自行遍历 `~/.pi/agent/sessions/` 解码 cwd 枚举（pi 无此 API）。

**风险项更新**：多 AgentSession 并发由"待 spike"改为"源码分析支持 + demo 已运行时验证 2 并发"。

## v1.7 (会议室概念存档)

- 新增 `plan/meeting-room-concept.md`：会议室（多模型互相审核）概念文档，含架构A（编排器+对等 AgentSession，非子agent）、3轮流程图、分阶段、demo 验证证据。
- demo 佐证：2 并发 AgentSession 运行时跑通（顺带验证 PRD 02 TD-SM-01）；真模型调用（minimax 官方站 + huoshan ARK）有 fetch 拦截 + request-id 证据。
- 会议室定位为 v2+ 候选（非 v1 MVP），待 v1 多会话能力落地后 Phase 1 顺手可做。
- 关联产物：`meeting-room-demo.mjs`（脚本）、`meeting-room-demo.html`（可视化）、`meeting-room-demo-output.md`（纪要）。

## v1.6 (PRD 审核修正)

- 多窗口正式纳入 MVP（用户决策，非常想要）。
- PRD 02 修正：明确视窗形态=**应用内画布**（单 BrowserWindow 模拟多窗口，非真 OS 窗口）；"Aero Snap" 改为 "窗口吸附"（自定义 snap，非 OS）；标注不支持跨屏（跨屏需改真 BrowserWindow，属重写）；标注多窗口为新开发、会话内部组件复用 ai-coding。
- PRD 02 TD-SM-01 补并发纪律（源码分析）：AgentSession 无全局单例、事件总线 per-loader、扩展实例 per-loader；纪律=每会话独立 ResourceLoader + forge 扩展不得用模块级可变状态。新增 SM-S04/SM-S05 解耦说明（多窗口 UI 不依赖并发，仅并行执行依赖）。印证 v1.2 风险降级判断。
- 新增 `plan/spike-multi-session.ts`：pi 多 AgentSession 并发运行时验证脚本（需先构建 pi；此环境缺 tsgo 未能跑，源码分析已支持结论）。
- 修正原型 `window-mode-mockup.html`：去掉方案A 跨屏错误声称；演示文本 `beforeToolCall` 改为正确的 `tool_call` 事件。
- 次要项待修（PRD 01/05）：project_trust 拦截细节（user/global 扩展+forge-core 桥接非 ctx.ui）、PRD 05 注明 forge 需自带跨 OS keychain 读取命令、PRD 02 跨项目会话池由 forge 自行遍历 sessions 目录。

## v1.5

- 模块 05 模型与 Provider 配置 PRD 确认：完成第 3、4 节（详细设计 + 自检报告，14 项 PASS，0 WARN/FAIL）。
- 确认 3 项技术决策：密钥安全引用 !command/env（TD-MP-01）、全局默认+会话覆盖（TD-MP-02）、复用 pi models.json 不用 registerProvider（TD-MP-03）。
- 澄清：v1 forge 是 pi models.json 的可视化编辑器，扩展层 registerProvider 不在 v1 范围。
- 5 个 PRD 模块全部确认完成，进入 gen-doc-all 确认点 2。

## v1.4

- 模块 04 工具执行展示 PRD 确认：完成第 3、4 节（详细设计 + 自检报告，14 项 PASS，0 WARN/FAIL）。
- 确认 3 项技术决策：并排 Diff（TD-TE-01）、长结果折叠（TD-TE-02）、对话流穿插（TD-TE-03）。

## v1.3

- 模块 03 对话与消息 PRD 确认：完成第 3、4 节（详细设计 + 自检报告，17 项 PASS，0 WARN/FAIL）。
- 确认 4 项技术决策：流式增量传输（TD-CV-01）、Markdown 白名单安全渲染（TD-CV-02，防 XSS）、取消+保留已生成（TD-CV-03）、历史全量加载（TD-CV-04）。

## v1.2

- 模块 02 会话管理 PRD 确认：完成第 3、4 节（详细设计 + 自检报告，18 项 PASS，0 WARN/FAIL）。
- 确认 5 项技术决策：多会话并行（TD-SM-01）、多窗口画布+Aero Snap（TD-SM-02）、跨项目会话池（TD-SM-03）、会话输出与窗口解耦+一会话一窗口（TD-SM-04）、硬删+二次确认（TD-SM-05）。
- 多会话并行风险降级：CLI 多进程已证明 pi 支持多 session，进程内多 AgentSession 仅需验证全局状态隔离，风险中低。

## v1.1

- 模块 01 项目管理 PRD 确认：完成第 3、4 节（详细设计 + 自检报告，14 项 PASS，0 WARN/FAIL）。
- 作废 TD-PM-03「工作区模型」：项目仅为会话分类容器，非活动单元；会话执行模型与视窗模型移至模块 02。
- 新增 v1 需求：多窗口观察（多会话跨项目并排，Aero Snap 吸附 + 自由 resize + z-index 置顶），纳入 MVP 范围，归入模块 02 会话管理。
- 新增风险项：pi 多 AgentSession 并发可行性、pi 信任事件拦截可行性。
- 新增原型：`plan/window-mode-mockup.html`（多窗口形态对比 + 方案 A 交互验证）。

## v1.0 (初始化)

- 立项 forge：以 pi 为固定引擎的桌面项目工作台。
- 锁定架构决策：pi 进程内 SDK + Electron + 复用 ai-coding Vue + 业务=pi 扩展 + 权限/存储跟 pi 一致 + v1 MVP。
- 初始化 docs 目录（specs/templates/prd/db/api/test/plan/ui）。
- 新增 PRD 队列（5 个业务模块，均草稿-待确认）：项目管理、会话管理、对话与消息、工具执行展示、模型与 Provider 配置。
- 关联文档：`plan/forge-v1-plan.md`、`plan/embedded-agent-discussion.md`、`plan/think-1786004271124-plan.md`。
