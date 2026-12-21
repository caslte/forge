/**
 * IPC 方法名清单（唯一事实来源，FORGE-014）。
 *
 * 背景：`forge-ui/src/bridge.ts` 与 `forge-desktop/src/ipc-contract.ts` 曾各自手抄一份
 * `ForgeMethod` union，P3 三卡合入后漂移了 7 项（ipc 106 vs bridge 113）。
 *
 * 现在清单只在这里维护：
 * - `ForgeMethod` 类型 = 本清单元素的联合；
 * - 两处（ui bridge / desktop ipc-contract）都只 re-export，不再本地定义；
 * - `createForgeCore.test.ts` 的守卫断言「本清单集合 = createForgeCore 的 methodTable 键集合」，
 *   漏登记或多余登记都会红。
 *
 * 依赖方向：forge-ui 与 forge-desktop 都依赖 @forge/core，故清单放 core；
 * 提供瘦 subpath `@forge/core/ipc`，ui 侧不会因此拖入 node 内置模块。
 */
export const FORGE_METHOD_NAMES = [
  // project（01）
  'project/addProject',
  'project/removeProject',
  'project/clearSessions',
  'project/queryProjectList',
  'project/openProject',
  'project/updateProjectAlias',
  'project/reorderProjects',
  'project/setTrust',
  'session/createSession',
  'session/querySessionList',
  'session/deleteSession',
  'session/updateSessionAlias',
  'session/updateSessionProject',
  'session/markSessionRead',
  'session/getSessionStatus',
  'session/attachSessionWindow',
  'session/detachSessionWindow',
  'conversation/sendMessage',
  'conversation/cancelStream',
  // CV-S09 队列编辑：删除 / 立即发送（打断当前轮并直发该条）
  'conversation/queueRemove',
  'conversation/queueSendNow',
  'conversation/queryHistory',
  'conversation/getLastError',
  'conversation/getContextUsage',
  'conversation/compact',
  'conversation/getSlashCommands',
  // CV-S15（2026-12-18）：读当前会话步骤快照（rpiv-todo 转录 last-write-wins）
  'conversation/getTodoSnapshot',
  'tool/queryToolEvents',
  'model/queryProviderList',
  'model/saveProvider',
  'model/testProvider',
  'model/deleteProvider',
  'model/queryModels',
  'model/setDefault',
  'model/getSessionModel',
  'model/setSessionModel',
  'model/getModelThinkingLevels',
  'model/getSessionThinkingLevel',
  'model/setSessionThinkingLevel',
  'subagent/queryList',
  'subagent/stop',
  'subagent/clearFinished',
  'subagent/queryOutput',
  // skill（09：Skill 管理，docs/prd/09_skill_management.md）
  'skill/listSkills',
  'skill/checkImport',
  'skill/importSkill',
  'skill/createSkill',
  'skill/deleteSkill',
  // term（10：内嵌终端，docs/prd/10_embedded_terminal.md）
  'term/create',
  'term/write',
  'term/kill',
  'term/resize',
  // file（12：内置代码浏览器，docs/prd/12_code_explorer.md）
  'file/listDir',
  'file/readFile',
  'file/searchFiles',
  // 自动刷新：以传入集合为准对齐「已打开文件」的磁盘监听
  'file/watchSync',
  'git/getBranchInfo',
  'git/switchBranch',
  'git/getStatus',
  'git/getFileDiff',
  'git/getCommitLog',
  'git/getCommitDetail',
  'git/getCommitFileDiff',
  'git/commit',
  'git/push',
  'git/generateCommitMessage',
  'pi/getInfo',
  'pi/updatePlugins',
  // 插件市场（07 扩展）
  'plugin/list',
  'plugin/search',
  'plugin/inspect',
  'plugin/install',
  'plugin/remove',
  'app/getUpdateDebug',
  'updater/getState',
  'updater/checkForUpdates',
  'updater/downloadUpdate',
  'updater/quitAndInstall',
  'updater/getReleaseNotes',
  'updater/markNotesShown',
  // ask_user_question（Path 2）：问卷回填
  'askUserQuestion/reply',
  // goal 接入：回填 / 状态 / 设置
  'goal/uiReply',
  'goal/status',
  'goal/getSettings',
  'goal/saveSettings',
  // 记忆（P3c）：自动复盘开关 + 旧记忆只读入口
  'memory/getSettings',
  'memory/setSettings',
  'memory/listLegacy',
  'memory/readLegacy',
  // Bot / 群 / 话题 / 记忆 / 会话归档
  'bot/createBot',
  'bot/updateBot',
  'bot/deleteBot',
  'bot/listBots',
  'bot/getMemory',
  'bot/saveMemory',
  'group/createGroup',
  'group/updateGroup',
  'group/deleteGroup',
  'group/listGroups',
  'group/getGroup',
  'group/getMemory',
  'group/saveMemory',
  'topic/createTopic',
  'topic/listTopics',
  'topic/archiveTopic',
  // P4a：派活（await 回执）+ 读话题日志
  'topic/dispatch',
  'topic/getMessages',
  'memory/read',
  'memory/write',
  'memory/append',
  'memory/remove',
  'memory/recall',
  'session/archiveSession',
  'session/unarchiveSession',
  'agent/queryAgentList',
] as const;

/** 全部可调用方法（= forge-core 各 Api 的 methods map 键并集） */
export type ForgeMethod = (typeof FORGE_METHOD_NAMES)[number];
