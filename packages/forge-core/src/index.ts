/**
 * forge-core 引擎层公开入口。
 *
 * 按 docs/overview.md 四层架构，forge-core 为纯 Node 引擎层。本入口对外暴露
 * forge-store 持久化、项目管理服务与传输无关的 RPC 方法层，供 forge-desktop /
 * forge-ui / 测试直接消费。不引入任何 Electron / Vue / pi 依赖。
 */

// forge-store 持久化层（wu-1-store）
export { ForgeStore, ForgeStoreError, normalizeProjectPath, CURRENT_SCHEMA_VERSION } from './store/index.ts';
export type { AddProjectResult, UpdateProjectResult, RemoveProjectResult } from './store/index.ts';

// 项目管理服务（wu-01-project-service）
export { ProjectService } from './project/projectService.ts';
export type {
  TrustDecision,
  TrustPrompt,
  TrustStorePort,
  ProjectSessionsPort,
  ProjectResult,
  OpenProjectResult,
} from './project/projectService.ts';

// 项目管理 RPC 方法层（wu-01-rpc）
export { ProjectApi, createProjectApi } from './rpc/projectMethods.ts';
export type { RpcResult, EventSink } from './rpc/projectMethods.ts';
// IPC 方法名清单（FORGE-014）：ui bridge 与 desktop ipc-contract 的唯一来源
export { FORGE_METHOD_NAMES } from './rpc/methodNames.ts';
export type { ForgeMethod } from './rpc/methodNames.ts';

// Git 分支服务（wu-01-project-git-core）
export { GitService } from './git/gitService.ts';
export type {
  GitBranchInfo,
  GitResult,
  SwitchBranchData,
  SwitchResult,
  GitStatusInfo,
  CommitData,
  CommitResult,
  PushData,
  PushResult,
  CommitDiffContext,
  GitWriteResult,
  GitStatusFile,
} from './git/gitService.ts';

// Git RPC 方法层（wu-01-project-git-core）
export { GitApi, createGitApi } from './rpc/gitMethods.ts';
export type { GitApiDeps } from './rpc/gitMethods.ts';

// 会话管理服务（wu-02-session-service）
export { SessionService } from './session/sessionService.ts';
export type {
  SessionStatus,
  SessionStatusOptions,
  PiSessionAdapter,
  SessionResult,
  SessionListItem,
  CreateSessionOptions,
  SessionServiceOptions,
} from './session/sessionService.ts';

// 归档只读门禁（FORGE-007 / P2b，契约 §8.5）
export { assertWritable, createWritableGuard, ARCHIVED_SESSION_MESSAGE } from './session/writableGuard.ts';
export type { WritableCheck, SessionReadable } from './session/writableGuard.ts';

// 会话管理 RPC 方法层（wu-02-rpc）
export { SessionApi, createSessionApi } from './rpc/sessionMethods.ts';

// 对话与消息服务（wu-03-conversation-service）
export { ConversationService } from './conversation/conversationService.ts';
export type {
  ConversationStatus,
  ConversationRole,
  ConversationMessage,
  ConversationDelta,
  PiConversationAdapter,
  StreamState,
  ConversationStatusOptions,
  ConversationServiceOptions,
  ConversationResult,
  CompactReason,
  ConversationCompactResult,
  ConversationCompactingPayload,
  ConversationCompactedPayload,
  SlashCommand,
  SlashCommandResources,
  GetSlashCommandsParams,
  AskUserQuestionOption,
  AskUserQuestionItem,
  AskUserQuestionRequestPayload,
  AskUserQuestionAnswer,
  AskUserQuestionReplyParams,
  AskUserQuestionReplyData,
} from './conversation/conversationService.ts';
// goal UI 回填（goal 接入，2026-10-10）
export type {
  GoalUiReplyData,
  GoalUiReplyParams,
} from './conversation/conversationService.ts';
// goal 目标状态读取（goal 接入，2026-11-03）
export type { GoalStatusSnapshot } from './conversation/conversationService.ts';
// CV-S15 步骤快照读取（2026-12-18）
export type { TodoSnapshot } from './conversation/conversationService.ts';

// 对话与消息 RPC 方法层（wu-03-rpc）
export { ConversationApi, createConversationApi } from './rpc/conversationMethods.ts';
export type { ConversationErrorPayload, ConversationRetryInfo } from './rpc/conversationMethods.ts';

// 对话错误分类（CV-ERR-01）
export { classifyError } from './errors/errorClassifier.ts';
export type {
  ClassifiedError,
  ClassifyErrorContext,
  ForgeErrorCategory,
  ForgeErrorSource,
} from './errors/errorClassifier.ts';

// 工具事件服务（wu-04-tool-service）
export { ToolEventService } from './tool/toolService.ts';
export type {
  ToolStatus,
  ToolEventBase,
  ToolStartedEvent,
  ToolCompletedEvent,
  ToolErrorEvent,
  ToolEvent,
  ToolStatusExtra,
  ToolStatusResult,
  DiffData,
} from './tool/toolService.ts';

// 工具事件 RPC 方法层（wu-04-rpc）
export { ToolApi, createToolApi } from './rpc/toolMethods.ts';
export type { ToolDescriptor, ToolResult, ToolErrorInfo, ToolEmitResult } from './rpc/toolMethods.ts';

// edit 工具并排 Diff 行生成（P1-B）
export { buildSideBySideDiff } from './tool/sideBySideDiff.ts';
export type { SideBySideRow, SideBySideCell } from './tool/sideBySideDiff.ts';

// 安全 Markdown 渲染（P2-B）
export { renderMarkdown, looksLikeMermaid, hasOpenFence } from './markdown/renderMarkdown.ts';

// 多窗口画布几何（P3-C）
export {
  detectSnapZone,
  snapRectFor,
  arrangeAutoLayout,
  clampWindowBounds,
  unshrinkLegacyBounds,
  MW_GAP,
  MW_MIN_W,
  MW_MIN_H,
} from './multiwin/windowLayout.ts';
export type { SnapZone, SnapRect, AutoWin } from './multiwin/windowLayout.ts';

// 模型与 Provider 配置服务（wu-05-model-service）
export { ModelService, THINKING_LEVELS, DEFAULT_THINKING_LEVELS, buildThinkingLevelMap } from './model/modelService.ts';
export type {
  ProviderConfig,
  ProviderFileRecord,
  ModelRegistry,
  SessionModelInfo,
  SaveProviderInput,
  ModelsFileAdapter,
  KeychainAdapter,
  ModelStorePort,
  ThinkLevelsPort,
  ModelServiceDeps,
  ModelResult,
  ThinkingLevel,
} from './model/modelService.ts';

// 模型与 Provider 配置 RPC 方法层（wu-05-rpc）
export { ModelApi, createModelApi } from './rpc/modelMethods.ts';

// 子 Agent 管理服务（wu-06-subagent-core）
export {
  SubagentRegistry,
  SubagentService,
  SUBAGENT_DONE_TIMEOUT_MS,
  isTerminalStatus,
} from './subagent/subagentService.ts';
export type {
  SubagentStatus,
  SubagentUsage,
  SubagentRecord,
  SubagentEventInput,
  SubagentRegistryOptions,
  IngestResult,
  SubagentClock,
  SubagentStopPort,
  SubagentEventSink,
  SubagentLogger,
  SubagentServiceOptions,
  SubagentResult,
  StopAllActiveResult,
} from './subagent/subagentService.ts';

// forge-store 类型（docs/db/forge-store/schema.md）
export type {
  TrustState,
  ProjectRecord,
  SessionRecord,
  StoreKey,
  SettingsRecord,
  ForgeStoreData,
} from './types/forge-store.ts';

// 附件格式白名单（选择器过滤 + 粘贴/拖拽校验三入口共用，单一事实来源）
export { ATTACHMENT_EXTENSIONS, ATTACHMENT_DIALOG_FILTER, isAllowedAttachmentPath } from './attachments.ts';

// 内置代码浏览器 · 文件系统服务（模块 12，docs/prd/12_code_explorer.md）
export {
  FileService,
  compileIgnoreMatcher,
  readGitignorePatterns,
  resolveInside,
  normalizeRelPath,
  toPosixRel,
  displayRelPath,
  looksBinary,
  statSize,
  DEFAULT_IGNORES,
  FILE_ERROR,
  MAX_READ_BYTES,
  MAX_READ_LINES,
  BINARY_SNIFF_BYTES,
  MAX_SEARCH_RESULTS,
  MAX_SEARCH_DEPTH,
  MAX_SEARCH_NODES,
} from './file/fileService.ts';
export type {
  FileResult,
  FileServiceOptions,
  FileNode,
  ListDirData,
  ReadFileData,
  SearchFilesData,
  TruncatedBy,
  IgnoreMatcher,
} from './file/fileService.ts';

// 内置代码浏览器 · 文件 RPC 方法层（模块 12）
export { FileApi, createFileApi } from './rpc/fileMethods.ts';
export type { FileApiDeps } from './rpc/fileMethods.ts';

// 引擎端口与路由（FORGE-005 / P1b，契约 §8.1）
export {
  AGENT_ENGINES,
  isAgentEngineId,
  listAvailableEngines,
} from './agent/capabilities.ts';
export type {
  AgentCapabilities,
  AgentEngineId,
  AgentEngineInfo,
} from './agent/capabilities.ts';
export {
  createRoutedAgentAdapter,
  effectiveAgentEngine,
  resolveAgentRuntime,
  UnknownAgentEngineError,
} from './agent/router.ts';
export type { AgentEngineResolver, CreateRoutedAgentAdapterOptions } from './agent/router.ts';
export type { AgentRuntime, AgentRuntimeRegistry, AgentSessionKey } from './agent/runtime.ts';

// 引擎 RPC 方法层（FORGE-005 / P1b）
export { AgentApi, createAgentApi } from './rpc/agentMethods.ts';

// 记忆层（FORGE-004 / P1a，契约 §3.6）：三作用域文件读写 + RPC
export {
  MEMORY_LIMITS,
  createEntry,
  deriveEntryId,
  isExpired,
  matchEntry,
  parseMemoryFile,
  serializeEntry,
  serializeMemoryFile,
  textChars,
  today,
  totalChars,
} from './memory/memoryFormat.ts';
export type { MemoryEntry, MemorySource } from './memory/memoryFormat.ts';
export { MemoryStore, scopeKey } from './memory/memoryStore.ts';
export type {
  MemoryAppendInput,
  MemoryReadData,
  MemoryRemoveSelector,
  MemoryReplaceInput,
  MemoryResult,
  MemoryScope,
  MemoryScopeKind,
  MemoryWriteData,
  MemoryWriteOptions,
} from './memory/memoryStore.ts';
export { MemoryService } from './memory/memoryService.ts';
export type {
  MemoryScopeReadData,
  MemoryScopeWriteData,
  MemorySessionStore,
} from './memory/memoryService.ts';
export { MemoryApi, createMemoryApi } from './rpc/memoryMethods.ts';
export type { MemoryApiDeps } from './rpc/memoryMethods.ts';
// 旧记忆只读入口（FORGE-011 / P3c，契约 §3.6.6）
export {
  LEGACY_MEMORY_MAX_BYTES,
  legacyMemoryRoot,
  listLegacyMemory,
  readLegacyMemory,
} from './memory/legacyMemory.ts';
export type {
  LegacyMemoryItem,
  LegacyMemoryKind,
  LegacyMemoryReadData,
  LegacyMemoryResult,
} from './memory/legacyMemory.ts';

// Bot / 群 / 话题（FORGE-006 / P2a，契约 §1.2 / §2.1 / §2.4）
export { BotService } from './bot/botService.ts';
export type { BotDeleteData, BotInput, BotResult } from './bot/botService.ts';
export { GroupService, GROUP_LIMITS } from './group/groupService.ts';
export type {
  GroupDeleteData,
  GroupDetail,
  GroupInput,
  GroupResult,
} from './group/groupService.ts';
export { TopicService } from './topic/topicService.ts';
export type {
  ArchiveTopicData,
  CreateTopicData,
  CreateTopicInput,
  DispatchData,
  DispatchInput,
  TopicArchiveHook,
  TopicResult,
} from './topic/topicService.ts';
// P4a：群话题运行时（派活 / 日志 / 提示词 / 认领）
export { parseMentions } from './topic/mentions.ts';
export type { MentionCandidate, MentionMatch } from './topic/mentions.ts';
export { TopicLogService, isValidTopicId } from './topic/topicLog.ts';
export type { TopicLogAppendResult, TopicLogEntry, TopicLogReadResult } from './topic/topicLog.ts';
export {
  detectClaimConflicts,
  mergeClaims,
  normalizeClaimPath,
  releaseClaims,
} from './topic/topicClaims.ts';
export type { ClaimConflict, ClaimInput } from './topic/topicClaims.ts';
export { TopicRuntime, botIdOfType, MEMBER_IDLE_TIMEOUT_MS, TOPIC_MAX_RUNNING } from './topic/topicRuntime.ts';
export type {
  AdminStatus,
  DispatchOutcome,
  DispatchParams,
  InjectRequest,
  MemberLifecycleEvent,
  MemberRun,
  MemberRunStatus,
  MemberSpawnRequest,
  MemberSpawnResult,
  TopicBatch,
  TopicContextPort,
  TopicRuntimePorts,
} from './topic/topicRuntime.ts';
export {
  buildAdminIdentityBlock,
  buildBotIdentityBlock,
  buildGroupNoticeBlock,
  buildMemberPrompt,
  buildMemberSummaryLine,
  buildWorkDirConventionBlock,
  extractPendingItems,
  pickFinalAdminText,
  ADMIN_IDENTITY_MAX,
  BOT_IDENTITY_MAX,
  GROUP_MEMORY_MAX,
  GROUP_NOTICE_MAX,
  MEMBER_PROMPT_MAX,
  MEMBER_RULES,
  PENDING_ITEMS_MISSING,
  PENDING_ITEMS_PREFIX,
  SUMMARY_MAX_CHARS,
  SUMMARY_RESULT_CHARS,
} from './topic/topicPrompt.ts';
export { BotApi, createBotApi } from './rpc/botMethods.ts';
export { GroupApi, createGroupApi } from './rpc/groupMethods.ts';
export { TopicApi, createTopicApi } from './rpc/topicMethods.ts';

// 自动复盘（FORGE-008 / P2c，契约 §3.6.9）：空闲调度 + 游标 + keep/change/remove
export {
  MemoryReview,
  REVIEW_CHANGES_MAX,
  REVIEW_DELAY_MS,
  REVIEW_OTHER_LINE_MAX,
  REVIEW_PASSES_MAX,
  REVIEW_READ_MS,
  REVIEW_RETRY_BACKOFF_MS,
  REVIEW_RETRY_MAX,
  REVIEW_TEXT_MAX,
  REVIEW_USER_LINE_MAX,
  buildReviewRequest,
  buildReviewSystemPrompt,
  clipLine,
  fenceLengthOf,
  fenceNeed,
  fenceQuotedText,
  fitBatch,
  parseReviewReply,
  renderLines,
  tailAnchor,
} from './memory/memoryReview.ts';
export type {
  MemoryReviewDeps,
  ReviewBatch,
  ReviewChange,
  ReviewCompletePort,
  ReviewCursorMapPort,
  ReviewEntryView,
  ReviewLine,
  ReviewMemoryPort,
  ReviewOutcome,
  ReviewParseResult,
  ReviewRequestInput,
  ReviewSystemInput,
  ReviewTranscriptPort,
  ReviewWho,
} from './memory/memoryReview.ts';
export { ReviewCursors } from './memory/reviewCursors.ts';
export type { ReviewCursorMap } from './memory/reviewCursors.ts';

/** forge-core 当前版本号（骨架期固定为 0.1.0） */
export const FORGE_CORE_VERSION = '0.1.0';