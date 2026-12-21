# forge-core 接口设计索引（API）

> 按模块定位 forge-core 暴露的接口契约。只维护目录与状态，详细签写各模块 API 文档。

## 传输无关约定

forge-core 暴露 **方法（Method）+ 事件（Event）** 两类接口，**不绑定具体传输层**：

| 传输 | 场景 | 状态 |
|---|---|---|
| Electron IPC（invoke/handle + send） | 桌面端 v1 | 本期实现 |
| HTTP/SSE | headless v2+ | 规划中，本期不实现 |

接口签名与语义在任意传输上一致（方法=请求-响应，事件=单向推送）。方法路径命名沿用 RPC 风格（模块/方法名），**不加版本号、不加 `/api` 前缀、不在路径嵌入资源 ID**，禁止靠 HTTP 方法区分同名方法。

## 响应格式

所有方法统一返回：

```json
{ "code": 0, "message": "success", "data": { ... } }
```

| code | 含义 |
|---|---|
| 0 | 成功 |
| 1001 | 参数错误 |
| 1002 | 资源不存在 |
| 1003 | 重名（Bot 名 / 群名全局唯一） |
| 1004 | provider 未配置 |
| 1005 | 信任未通过 |
| 1006 | 模型连通性测试失败（网络/超时/鉴权/模型不可用；message 不含密钥，见 api/05_model.md §10） |
| 1007 | 会话已归档（只读，写操作被拒；UI 显示「该会话已归档，只读」） |
| 1008 | 超出字数上限（记忆条目 >300 字 / 作用域超出上限，见 api/12_memory.md） |
| 1009 | 文件已被外部修改（记忆文件 mtime 与调用方读到的不一致，需重读） |
| 1010 | 文件认领冲突（`data.conflicts: [{ path, botId }]`，见契约 §2.1 认领表） |
| 1011 | 群成员超上限（≤12；换管理员自动入群同样计入，见 api/14_bot_group_topic.md） |
| 4090 | skill 同名冲突待用户确认（data.conflictPath；正常分支，UI 弹确认后带 overwrite=true 重调） |
| 6001 | git 切换失败（data.stderr 附 git 原始错误） |
| 6002 | 组件更新失败（data.output 附更新器输出尾部） |
| 6003 | 应用更新检查失败（feed 不可达/网络失败；UI 静默处理） |
| 6004 | 应用更新下载失败/校验失败 |
| 6005 | 应用更新安装启动失败 |
| 6006 | git 提交失败（data.stderr 附 git 原始错误；暂存区为空亦 6006） |
| 6007 | git 推送失败（data.stderr 附 git 原始错误；分离 HEAD 拒绝同码） |
| 6008 | AI 生成提交说明失败（无变更/未配置模型/网络/非 2xx；message 不含密钥） |
| 5000 | 内部错误 |

## 模块清单

| 编号 | 模块 | 接口文档 | 状态 | 对应 PRD |
|---|---|---|---|---|
| 01 | 项目管理 | api/01_project.md | 已确认 | 01 |
| 02 | 会话管理 | api/02_session.md | 已确认 | 02 |
| 03 | 对话与消息 | api/03_conversation.md | 已确认 | 03 |
| 04 | 工具执行 | api/04_tool.md | 已确认 | 04 |
| 05 | 模型与 Provider | api/05_model.md | 已确认 | 05 |
| 06 | 子 Agent 管理 | api/06_subagent.md | 已确认 | 06 |
| 07 | 版本更新与安装包（pi 运行时） | api/07_pi.md | 已确认 | 07 |
| 08 | UI 国际化 | —（纯前端，无 RPC 接口） | 已实现 | 08 |
| 09 | Skill 管理 | api/09_skill.md | 已确认 | 09 |
| 11 | Git 提交与推送 | api/11_git_commit_push.md | 已确认 | 11 |
| 12 | 记忆（user / Bot / 群三作用域） | api/12_memory.md | 已实现（FORGE-004 P1a：存储与 RPC；FORGE-011 P3c：pi-memory 清理、旧记忆只读入口、自动复盘开关） | 多 Bot 群聊 MVP |
| 13 | 引擎管理（引擎清单 / 能力表 / 会话路由） | api/13_agent.md | 已实现（P1b） | —（契约 §8.1，PRD 待 P2 随 Bot/群补） |
| 14 | Bot / 群 / 话题（存储与 API 层） | api/14_bot_group_topic.md | 已实现（FORGE-006 P2a；派活 P4、会话归档 guard P2b、UI P3） | 15 |

### goal 通道（模块 03 内的 pi-goal 宿主适配）

goal 不单列模块，挂在模块 03「对话与消息」下，完整契约见 `api/03_conversation.md` §goal 通道。
索引如下（方法=请求-响应，事件=单向推送，命名与传输约定同上）：

| 类型 | 名称 | 用途 |
|---|---|---|
| 事件 | `goal.statusChanged` | 状态徽标主数据源（active/paused/blocked/complete 等 + 用量） |
| 事件 | `goal.notified` | 状态通知 → toast |
| 事件 | `goal.uiRequested` | confirm/input/editor/select 四类裁决请求 |
| 事件 | `goal.uiTimedOut` | 裁决超时（已按取消收敛） |
| 方法 | `goal/uiReply` | 裁决回填唯一上行入口 |
| 方法 | `goal/status` | 读当前目标全文 + 精确计数（数据源＝会话转录的 `goal-state` entry） |
| 方法 | `goal/getSettings` | 读 `pi-goal.json`（automaticTurns / noProgressTurns） |
| 方法 | `goal/saveSettings` | 读-改-写 `pi-goal.json`，保留未知键 |
| 方法 | `conversation/getTodoSnapshot` | CV-S15 目标跟踪：读会话转录 `rpiv-todo-state`（last-write-wins）返回 TodoSnapshot，供右侧抽屉展示步骤 |

> 设计稿与实施记录：`docs/plan/goal-ui-completion-20261103095500.md`、`docs/plan/goal-integration-20261010101023.md`；目标跟踪见 PRD `03_conversation.md` CV-S15。

## 更新规则

- 方法命名遵循方法与事件契约；PRD 变更时同步更新各文档与 `docs/changelog.md`。