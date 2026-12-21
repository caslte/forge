import fs from 'node:fs';

import {
  SessionManager,
  calculateContextTokens,
  estimateTokens,
  type AgentSession,
} from '@earendil-works/pi-coding-agent';
import type {
  ConversationMessage,
  ConversationCompactResult,
  ConversationCompactedPayload,
  AskUserQuestionRequestPayload,
  AskUserQuestionReplyData,
  AskUserQuestionItem,
  GoalStatusSnapshot,
  TodoSnapshot,
} from '@forge/core';
// L3 传输契约的通道名以 forge-extensions 为唯一事实来源（extension ↔ bridge 同在
// main 进程内），此处不复制字面量，避免两侧漂移（契约 §4.2）。
import { ASK_USER_REQUEST_CHANNEL, askUserReplyChannel, GOAL_STATUS_CHANNEL, GOAL_UI_NOTIFY_CHANNEL, GOAL_UI_REQUEST_CHANNEL, GOAL_UI_TIMEOUT_CHANNEL, goalUiReplyChannel } from '@forge/extensions';
import type { GoalUiReplyPayload as PiGoalUiReplyPayload, GoalUiRequestPayload as PiGoalUiRequestPayload, GoalStatusPayload as PiGoalStatusPayload, GoalUiNotifyPayload as PiGoalNotifyPayload } from '@forge/extensions';
import { readLatestGoalState } from './readLatestGoalState.ts';
import { readLatestTodoState } from './readLatestTodoState.ts';
import { stripThinkingContent } from './thinkingFilter.ts';
import {
  createListSubagents,
  createSpawnSubagent,
  type SubagentEventBus,
  type SubagentInfo,
} from './createPiAgentSessionFactory.ts';

/**
 * 命令上报 channel（冻结契约：docs/api/03_conversation.md「桥接约定」，
 * 与 pi-subagents 的 subagents:* 生命周期事件同构）。
 */
export const SLASH_COMMANDS_REPORTED_CHANNEL = 'slash-commands:reported';

export interface PiAgentSessionLease<TSession> {
  session: TSession;
  dispose: () => void;
  /** 子 agent 扩展事件总线（生命周期事件订阅源；扩展缺失时可缺省） */
  events?: SubagentEventBus;
  /** 句柄：暴露 sessionFile + cross-extension-rpc stop 通道 */
  handle?: {
    sessionFile?: string;
    stopSubagent?: (agentId: string) => Promise<void>;
  };
}

export interface PiAgentSessionFactoryOptions {
  sessionId?: string;
  cwd?: string;
  /** forge 模型 ID 字符串，或已解析的 pi Model 对象（热切换时由适配器解析后传入） */
  model?: unknown;
  /** 会话生效思考级别（MP-S05）：创建会话时应用；与当前已应用级别不同时运行时调整 */
  thinkingLevel?: string;
}

/** 结构化最小 pi 会话接口（真实 AgentSession 与测试 fake 共同满足） */
export type MinimalPiSession = {
  subscribe(listener: (event: unknown) => void): () => void;
  /** prompt：第二参为图片附件（真实 AgentSession 收 PromptOptions，fake 收图片数组） */
  prompt(text: string, imagesOrOptions?: unknown): Promise<void>;
  abort(): Promise<void>;
  /** 是否在流式运行中（CV-S09 队列分流用）；真实 AgentSession 支持，fake 可选 */
  isStreaming?: boolean;
  /**
   * 清空待发队列（CV-S09）：真实 AgentSession 同步返回被清空的 steering/followUp
   * 文本（fake 可选；缺失时视为无队列）。
   */
  clearQueue?(): { steering: string[]; followUp: string[] };
  /**
   * steer/followUp 直入队（CV-S09 队列编辑用）：真实 AgentSession 支持——内部为同步
   * push + queue_update，入队动作在首个 await 前完成；fake 可选，缺失时经
   * prompt + streamingBehavior 降级（仅 streaming 中可用）。
   *
   * 返回类型刻意放宽为 `Promise<unknown>`：pi 1.0 起返回 `QueuedInputDisposition`
   * （"handled" | "queued"，0.84 时代是 void），而 forge 从不读这个返回值——
   * 钉死 `Promise<void>` 会让真实 AgentSession 不再满足本端口，钉死新联合类型
   * 又逼测试 fake 去模拟一无用处的枚举。unknown 两头都容得下。
   */
  steer?(text: string): Promise<unknown>;
  followUp?(text: string): Promise<unknown>;
  /** 运行中热切换模型（真实 AgentSession 支持；fake 可选实现） */
  setModel?(model: unknown): Promise<void>;
  /** 上下文用量查询（P3-A）；真实 AgentSession 支持，fake 可选；结构兼容 ContextUsage */
  getContextUsage?(): unknown;
  /** 手动压缩（P3-A）；真实 AgentSession 支持，fake 可选；返回压缩结果 */
  compact?(customInstructions?: string): Promise<unknown>;
  /** 思考级别设置（默认关闭策略）；真实 AgentSession 为同步，适配层 async 包装 */
  setThinkingLevel?(level: string): Promise<void>;
  /**
   * 模型运行时刷新（provider 配置变更用）：重读 models.json 重组 providers，
   * 使已保存的 API Key 引用立即生效；真实 AgentSession 经 modelRuntime 暴露。
   */
  modelRuntime?: { refresh(options?: unknown): Promise<unknown> };
};

/** 命令上报扩展上报的命令条目（forge-extensions SlashCommandReporter 载荷，纯数据） */
export interface PiReportedSlashCommand {
  name: string;
  description: string | null;
  source: string;
}

/** 适配器构造选项（模型解析器可注入；缺省走真实 pi models.json 解析） */
export interface PiConversationAdapterOptions {
  resolveModel?: (model: string) => Promise<unknown>;
  /**
   * 由 forge sessionId 定位 pi 会话文件（P2-D 重启恢复）：
   * 重启后内存 sessionFiles 为空，命中磁盘 JSONL 时据此恢复历史。
   */
  resolveSessionFile?: (sessionId: string) => string | undefined;
  /**
   * 由 forge sessionId 解析会话模型字符串（P3-A 重启恢复）：无 lease 时磁盘估算
   * 用量需要模型元数据（contextWindow）。数据源为 DB 持久化的会话模型，
   * 由 createForgeCore 注入（modelService.getSessionModel）。
   */
  resolveSessionModel?: (sessionId: string) => Promise<string | undefined>;
  /**
 * 全局默认思考级别（默认 'off'：thinking 内容默认不产生不展示）。
 * 每次发送前应用到会话（幂等；pi 内部按模型能力 clamp，级别未变化不写
 * transcript）。改为其它级别时，思考内容仍会被展示层过滤，仅影响模型是否思考。
 */
defaultThinkingLevel?: string;
/**
 * 实时读取全局默认思考级别（MP-QA-G01 修复）：运行中 `model/setSessionThinkingLevel`
 * 会同步全局 settings.thinkingLevel，须每次发送前实时读取，消除「启动快照 vs
 * 实时全局」不一致。缺省时不注入，退化为 defaultThinkingLevel 常量兜底。
 */
resolveDefaultThinkingLevel?: () => string;
  /**
   * 子 agent 管理服务（wu-06）。未注入时适配器静默降级：忽略 lease.events、
   * stopSubagent 直接 reject（适配器层错误，createForgeCore 映射 1002）。
   */
  subagentService?: SubagentServiceLike;
  /**
   * 主轮完成回调（wu-06 done 门控入口）：prompt 解析（成功/中止）后触发，
   * 由上层（createForgeCore）转发到 subagentService.notifyMainTurnEnd
   * 实现「活跃子 agent 全部完成才发 done」的语义。
   */
  onMainTurnEnd?: (sessionId: string) => void;
}

/** SubagentService 适配子集（仅消费 ingest/notifyMainTurnEnd/disposeSession；解耦 @forge/core 强依赖） */
export interface SubagentServiceLike {
  ingest(sessionId: string, event: SubagentAdapterEvent): void;
  notifyMainTurnEnd(sessionId: string): void;
  disposeSession(sessionId: string): void;
}

/** 适配层喂入的子 agent 事件（与 forge-core SubagentEventInput 字段对齐） */
export interface SubagentAdapterEvent {
  agentId: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'stopped';
  agentType?: string;
  description?: string;
  result?: string;
  error?: string;
  usage?: { inputTokens: number; outputTokens: number };
}

export type PiAgentSessionFactory<TSession = AgentSession> = (
  options: PiAgentSessionFactoryOptions,
) => Promise<PiAgentSessionLease<TSession>>;

interface SessionCallbacks {
  onDelta: (text: string) => void;
  onMessage: (message: ConversationMessage) => void;
  onError?: (error: PiConversationError) => void;
}

export interface PiConversationError {
  /**
   * 展示文本。CV-ERR-01 起**等于 raw**：文案生成职责从本层上移到 UI（按分类统一生成），
   * 本层不再逐处加工原始错误（旧的 “No API key found” 中文改写已由分类器接管）。
   */
  message: string;
  /** provider / 底层原始错误文本，原样透传、永不加工 */
  raw: string;
  /**
   * 本轮在出错前是否已产出可见内容（thinking/text）。
   * 为真时错误只发生在收尾，UI 应降级为最轻的语气（不当作断裂）。
   */
  hasVisibleContent: boolean;
}

/** 构造上报用错误对象（统一三个字段，避免各处遗漏 raw/degraded 依据） */
function makeError(raw: string, hasVisibleContent: boolean): PiConversationError {
  return { message: raw, raw, hasVisibleContent };
}

/** pi 自动重试开始事件载荷（attempt/maxAttempts 由 pi 提供，每轮独立计数） */
export interface PiAutoRetryInfo {
  attempt: number;
  maxAttempts: number;
  errorMessage: string;
}

/**
 * 压缩完成回调载荷（P3-A）：复用 core 契约，去掉事件层才有的 sessionId。
 */
export type CompactionInfo = Omit<ConversationCompactedPayload, 'sessionId'>;

/**
 * 手动压缩返回（P3-A）：与 core `ConversationCompactResult` 同构。
 * 注意 pi CompactionResult 本身不含 message 字段，该字段只在失败时由适配层填充。
 */
export type CompactOutcome = ConversationCompactResult;

/** 工具开始事件载荷（映射 pi tool_execution_start） */
export interface PiToolStartedPayload {
  toolEventId: string;
  tool: { name: string; input: Record<string, unknown> };
}

/** 工具完成事件载荷（映射 pi tool_execution_end 且 isError=false） */
export interface PiToolCompletedPayload {
  toolEventId: string;
  /**
   * TE-S05：result 增加可选 details 字段透传 pi 工具结构化详情（如 rpiv-todo
   * 工具的 `{ action, tasks, nextId }`）。仅补充不重写，原 text/image 字段语义
   * 不变；pi 工具未携带 details 时 result 中不出现该字段。
   */
  result: { text: string | null; image: string | null; details?: unknown };
}

/** 工具错误事件载荷（映射 pi tool_execution_end 且 isError=true） */
export interface PiToolErrorPayload {
  toolEventId: string;
  error: { message: string };
}

/** 实例级事件处理器：按 sessionId 回调，供内核统一接线（未注册会话级监听时生效） */
export interface PiConversationEventHandlers {
  onDelta?: (sessionId: string, text: string) => void;
  onMessage?: (sessionId: string, message: ConversationMessage) => void;
  onError?: (sessionId: string, error: PiConversationError) => void;
  /**
   * 子代理**活动**事件（P4a）：`subagents:usage|steered|compacted` 不改状态，
   * 只用来重置群话题成员的 4 分钟计时。
   */
  onSubagentActivity?: (sessionId: string, agentId: string) => void;
  /**
   * pi 自动重试开始（可重试错误后触发）：轮次仍在运行。此前 message_end(error)
   * 已把会话置为 error（红点），上层应恢复 streaming 并提示，否则红点永不恢复、
   * UI 与真实轮次脱节（重试成功后轮次继续跑，界面却显示已断）。
   */
  onAutoRetryStart?: (sessionId: string, info: PiAutoRetryInfo) => void;
  onToolStarted?: (sessionId: string, event: PiToolStartedPayload) => void;
  onToolCompleted?: (sessionId: string, event: PiToolCompletedPayload) => void;
  onToolError?: (sessionId: string, event: PiToolErrorPayload) => void;
  /**
   * 上下文压缩开始（P3-A）：手动与自动压缩均回调，UI 据此锁定输入框并
   * 显示"正在压缩"横幅（与 onCompacted 成对，压缩失败时以 onError 收尾）。
   */
  onCompacting?: (sessionId: string, info: { reason: 'manual' | 'auto' }) => void;
  /**
   * 上下文压缩完成（P3-A）：手动与自动压缩均回调，UI 据此刷新消息列表。
   * 自动压缩（pi 按阈值/溢出触发）没有 RPC 入口，只能靠本回调让 UI 感知，
   * 否则用户会看到历史被摘要替换却毫无提示。
   */
  onCompacted?: (sessionId: string, info: CompactionInfo) => void;
  /**
   * 队列变更（CV-S09）：pi followUp 队列每次变化全量推送待发文本列表，
   * 上层转发 conversation.queueUpdated 供 UI 渲染待发送徽标/浮窗。
   */
  onQueueUpdated?: (sessionId: string, followUp: string[]) => void;
  /**
   * 斜杠命令清单上报到达（CV-S08）：命令上报扩展在 session_start 时经
   * 会话事件总线上报三类命令（extension / prompt / skill），此处按会话
   * 上抛；上层据此写会话级缓存并转发 conversation.slashCommandsUpdated。
   * 上报缺失/迟到前不回调（上层降级为轻量资源查询）。
   */
  onSlashCommandsReported?: (sessionId: string, commands: PiReportedSlashCommand[]) => void;
  /**
   * 问卷请求到达（Path 2 ask_user_question，契约 §4.2.1 ①）：模型调用
   * `ask_user_question` 后，扩展经**该会话的**事件总线投递问卷；bridge 按会话
   * 订阅时天然持有 sessionId，此处按会话上抛（载荷已补齐必需 sessionId）。
   * 上层据此转发 `conversation.askUserQuestionRequested` 到渲染进程。
   */
  onAskUserQuestionRequested?: (sessionId: string, payload: AskUserQuestionRequestPayload) => void;
  /**
   * pi-goal 状态行更新（goal 接入，2026-10-10）：pi-goal 每次状态变化调
   * `ctx.ui.setStatus("goal", <紧凑状态串>)`，由 forge 的 uiContext 转发到会话总线
   * （`goal:status`），此处按会话上抛。载荷 text 为 undefined 表示清除徽标。
   * 这是 goal 徽标的**主数据源**（覆盖 active/waiting/paused/blocked/usage/budget/complete
   * 全部形态且带用量；RPC 事件通道只覆盖受管运行模式）。
   */
  onGoalStatusChanged?: (sessionId: string, payload: PiGoalStatusPayload) => void;
  /**
   * pi-goal 状态通知（goal 接入）：pi-goal 的 notify 全部经此上抛
   * （目标已启动 / 已暂停 / 预算耗尽等），修掉 no-op UI 导致的「用户零感知」。
   */
  onGoalNotified?: (sessionId: string, payload: PiGoalNotifyPayload) => void;
  /**
   * pi-goal 请求用户裁决（confirm / input / editor / select）：由 uiContext 转发到
   * 会话总线（`goal-ui:request`），此处按会话上抛。上层转发到渲染进程弹窗，
   * 用户作答后经 {@link replyGoalUi} 回填。
   */
  onGoalUiRequested?: (sessionId: string, payload: PiGoalUiRequestPayload) => void;
  /**
   * pi-goal 宽限到期未回填：宿主已按缺省值（confirm=false）收敛，并发此事件以便
   * UI 提示用户「刚才那个确认超时了」。避免退化成无迹可寻的静默拒绝。
   */
  onGoalUiTimeout?: (sessionId: string, payload: { requestId: string; title: string }) => void;
}

type TurnCompletionHandler = (sessionId: string) => void;

type MinimalPiEvent = {
  type: string;
  message?: {
    role?: string;
    /** pi AssistantMessage.content：字符串或内容块数组（{type:'text',text}） */
    content?: string | Array<{ type?: string; text?: string }>;
    stopReason?: string;
    errorMessage?: string;
    error?: string;
  };
  /** pi AssistantMessageEvent：仅 text_delta 携带文本增量 */
  assistantMessageEvent?: { type?: string; delta?: string };
  toolCallId?: string;
  toolName?: string;
  args?: unknown;
  result?: unknown;
  isError?: boolean;
  // agent_end / turn_end 可能携带错误
  errorMessage?: string;
  willRetry?: boolean;
  // auto_retry_start / auto_retry_end：pi 自动重试事件（可重试错误如 network_error/429/5xx）
  attempt?: number;
  maxAttempts?: number;
  success?: boolean;
  finalError?: string;
  // compaction_start / compaction_end：触发原因（manual / threshold / overflow）
  reason?: string;
  // compaction_end：是否被中止
  aborted?: boolean;
};

export class PiConversationAdapter {  private readonly leases = new Map<string, PiAgentSessionLease<MinimalPiSession>>();
  private readonly callbacks = new Map<string, SessionCallbacks>();
  private readonly partialContent = new Map<string, string>();
  /** 当前未完成 assistant 消息的清洗后累计文本（message_end/轮次结束即清空）。
   *  pi 仅在 message_end 时把 assistant 消息写入会话 JSONL，流式进行中切回会话时
   *  loadHistory 从磁盘读不到这条消息，后续 delta 会失去追加基点（界面内容截断，
   *  直到 message_end 才被完整消息覆盖自愈）。loadHistory 用它补上未完成快照。 */
  private readonly livePartial = new Map<string, string>();
  /** 流式清洗后已转发的累计文本（供增量求差，思考块剥除后仍能正确续传） */
  private readonly forwardedClean = new Map<string, string>();
  private readonly errorListeners = new Map<string, (error: PiConversationError) => void>();
  private readonly sessionFiles = new Map<string, string>();
  /** 本轮 prompt 已通过 handleEvent 触发过错误，避免 catch 重复上报 */
  private readonly errorEmittedThisTurn = new Set<string>();
  /** 内存会话记录（无 pi session 文件时的历史回退，含 user 与 assistant） */
  private readonly transcripts = new Map<string, ConversationMessage[]>();
  /** 每会话最近一次压缩后的估算 token 数（pi 在压缩边界后返回 null 用量时合成百分比） */
  private readonly lastCompactTokensAfter = new Map<string, number>();
  /** 会话当前生效模型字符串（热切换差异比较用） */
  private readonly leaseModels = new Map<string, string | undefined>();
  /** 每会话最后应用/已生效的思考级别（差异比较用；未应用过则为 undefined） */
  private readonly appliedThinkingLevels = new Map<string, string>();
  /** 每会话在底层 AgentSession 上的单次订阅取消函数（防重复订阅） */
  private readonly unsubs = new Map<string, () => void>();
  /** 每会话在子 agent 扩展事件总线上的订阅取消函数（removeSession 时释放） */
  private readonly subagentUnsubs = new Map<string, () => void>();
  /** 每会话在命令上报 channel 上的订阅取消函数（removeSession 时释放） */
  private readonly slashCommandUnsubs = new Map<string, () => void>();
  /** 每会话在问卷请求 channel 上的订阅取消函数（removeSession 时释放） */
  private readonly askUserUnsubs = new Map<string, () => void>();
  /** 每会话在 goal 四条通道（状态行 / 通知 / UI 请求 / 超时）上的退订集合（removeSession 时释放） */
  private readonly goalUnsubs = new Map<string, () => void>();
  private eventHandlers: PiConversationEventHandlers = {};
  /** 队列镜像（CV-S09）：sessionId -> pi 当前 followUp 队列文本（FIFO 序），来自 queue_update 事件 */
  private readonly queueMirror = new Map<string, string[]>();
  /** 直发提交门（CV-S09 竞态修复）：sessionId -> 本会话在途直发的提交 promise。
   * pi 的 prompt() 在置位 isStreaming 前有 preflight 窗口（鉴权/压缩预检等 await），
   * 期间 isStreaming 仍为 false；后续消息若据它分流会误走直发与启动中的轮次相撞
   * （already processing / 双重并发轮次）。故从直发起（含 factory/preflight）到提交
   * 完成（preflightResult 回调）期间，同会话后续 sendMessage 先等此 promise 再分流。 */
  private readonly pendingSubmit = new Map<string, Promise<void>>();
  /** 待派发确认（CV-S09）：已离开队列但尚未收到 message_start(user) 的文本（FIFO 序），
   * 用于区分「派发」（转发 user 气泡）与「清空」（不转发）；直发起点/取消时清空 */
  private readonly pendingDelivery = new Map<string, string[]>();
  /**
   * 打断抑制窗（CV-S09 队列编辑/停止共用）：正在 abort 在途轮次的会话集合。
   * abort 打断在途工具/LLM 调用时 pi 会发带 errorMessage（如 "This operation was
   * aborted"）的 agent_end/turn_end/error 事件——这是主动打断的正常收尾而非故障，
   * 抑制窗内不上报（否则 UI 弹「出了点没预料到的问题」错误横幅）。pi 的事件都在
   * abort() resolve 前同步派发完毕，await abort() 返回后即撤窗。
   */
  private readonly abortingTurns = new Set<string>();
  private completionHandler: TurnCompletionHandler | undefined;
  /** 主轮完成回调（wu-06 done 门控）：prompt 解析后调用，转发到 subagentService.notifyMainTurnEnd */
  private mainTurnEndHandler: ((sessionId: string) => void) | undefined;

  private readonly factory: PiAgentSessionFactory<MinimalPiSession>;
  private readonly resolveModel: (model: string) => Promise<unknown>;
  private readonly resolveSessionFile: ((sessionId: string) => string | undefined) | undefined;
  /** 会话模型解析（P3-A 磁盘估算用量用）；未注入时无 lease 会话返回未知用量 */
  private readonly resolveSessionModel: ((sessionId: string) => Promise<string | undefined>) | undefined;
  /** 全局默认思考级别；缺省 'off'（thinking 内容默认不产生不展示） */
  private readonly defaultThinkingLevel: string;
  /** 实时读取全局默认思考级别（MP-QA-G01 修复）；未注入则用 defaultThinkingLevel 常量兜底 */
  private readonly resolveDefaultThinkingLevel: (() => string) | undefined;
  /** 子 agent 管理服务（wu-06）：生命周期事件喂入入口；缺省静默降级 */
  private readonly subagentService: SubagentServiceLike | undefined;

  constructor(
    factory: PiAgentSessionFactory<MinimalPiSession>,
    options: PiConversationAdapterOptions = {},
  ) {
    this.factory = factory;
    this.defaultThinkingLevel = options.defaultThinkingLevel ?? 'off';
    this.resolveDefaultThinkingLevel = options.resolveDefaultThinkingLevel;
    this.resolveSessionFile = options.resolveSessionFile;
    this.resolveSessionModel = options.resolveSessionModel;
    this.subagentService = options.subagentService;
    this.mainTurnEndHandler = options.onMainTurnEnd;
    // 缺省实现不带 modelsPath，回退 defaultPiModelsPath（~/.pi/agent/models.json，
    // 终端 pi CLI 的配置）；生产必须由 createForgeCore 注入绑定 agentDir 下
    // models.json 的实现，否则热切换/磁盘用量估算解析不到仅在 Forge 配置的模型
    this.resolveModel =
      options.resolveModel ??
      (async (model: string) => {
        const { resolvePiModel } = await import('./piModelResolver.ts');
        return resolvePiModel(model);
      });
  }

  onDelta(sessionId: string, listener: (text: string) => void): void {
    this.callbacks.set(sessionId, {
      ...(this.callbacks.get(sessionId) ?? { onMessage: () => undefined }),
      onDelta: listener,
    });
  }

  onMessage(sessionId: string, listener: (message: ConversationMessage) => void): void {
    this.callbacks.set(sessionId, {
      ...(this.callbacks.get(sessionId) ?? { onDelta: () => undefined }),
      onMessage: listener,
    });
  }

  onError(sessionId: string, listener: (error: PiConversationError) => void): void {
    this.errorListeners.set(sessionId, listener);
    const callback = this.callbacks.get(sessionId);
    if (callback) {
      callback.onError = listener;
    }
  }

  getPartialContent(sessionId: string): string {
    return this.partialContent.get(sessionId) ?? '';
  }

  setEventHandlers(handlers: PiConversationEventHandlers): void {
    this.eventHandlers = handlers;
  }

  setCompletionHandler(handler: TurnCompletionHandler): void {
    this.completionHandler = handler;
  }

  async sendMessage(
    sessionId: string,
    content: string,
    options: PiAgentSessionFactoryOptions = {},
  ): Promise<void> {
    // CV-S09 竞态修复：同会话上一条直发尚未提交给 pi（factory/preflight 窗口）时
    // 先等它提交完成再分流；循环重读防止排队等待者相继触发新直发时序交错。
    for (;;) {
      const submitting = this.pendingSubmit.get(sessionId);
      if (submitting === undefined) break;
      await submitting;
    }
    // P1-D：同一会话复用已持有的 AgentSession lease，避免每轮重建上下文
    const existing = this.leases.get(sessionId);
    if (existing !== undefined && existing.session.isStreaming === true) {
      // CV-S09 消息队列：在途轮次未结束 → 以 followUp 入队（pi 收尾自动投递），
      // 立即返回；不重置轮次状态（partialContent 等归属在途轮），不应用模型/思考
      // 级别变更（在途轮次不因入队改变）。扩展命令不能排队（pi 抛错）→ 向上抛由
      // service 返 5000，不影响在途轮次状态。
      await existing.session.prompt(content, { streamingBehavior: 'followUp' });
      return;
    }
    // CV-S09 竞态修复：登记提交门（同步完成，先于下方首个 await），任何出口都会
    // 释放等待者：preflightResult 提前放行，异常/收尾路径兑底放行（resolve 幂等）。
    let releaseSubmit!: () => void;
    const submitted = new Promise<void>((resolve) => {
      releaseSubmit = resolve;
    });
    this.pendingSubmit.set(sessionId, submitted);
    const releaseWaiters = (): void => {
      releaseSubmit();
      if (this.pendingSubmit.get(sessionId) === submitted) this.pendingSubmit.delete(sessionId);
    };
    let lease: PiAgentSessionLease<MinimalPiSession>;
    try {
      if (existing === undefined) {
        lease = await this.factory(options);
        this.leases.set(sessionId, lease);
        this.leaseModels.set(sessionId, typeof options.model === 'string' ? options.model : undefined);
      } else {
        lease = existing;
        await this.applyModelChange(sessionId, lease, options);
      }
    } catch (err) {
      releaseWaiters(); // factory/模型切换失败：释放等待者（不悬挂后续消息）
      throw err;
    }
    this.partialContent.set(sessionId, '');
    this.forwardedClean.set(sessionId, '');
    this.livePartial.set(sessionId, '');
    this.errorEmittedThisTurn.delete(sessionId);
    this.pendingDelivery.delete(sessionId); // 新直发轮次起点：清待派发确认（CV-S09）
    // 思考级别应用（MP-S05）：目标级别 = options.thinkingLevel（会话生效级别，
    // 由上层 resolveSendOptions 计算：session.thinkingLevel ?? settings，兜底 off），
    // 缺省降级 defaultThinkingLevel。仅当目标级别与当前已应用级别不同时才调用
    // setThinkingLevel（幂等：未变化不打断/不写 transcript）。clamp 收敛由上层/
    // 服务保证，此处不得越权扩容；lease 无此能力则忽略不报错。
    const targetLevel = options.thinkingLevel ?? this.getDefaultThinkingLevel();
    if (targetLevel !== this.appliedThinkingLevels.get(sessionId)) {
      try {
        lease.session.setThinkingLevel?.(targetLevel);
      } catch (err) {
        console.warn(`[piConversationAdapter] 设置思考级别 ${targetLevel} 失败`, err);
      }
      this.appliedThinkingLevels.set(sessionId, targetLevel);
    }
    this.transcripts.set(sessionId, [
      ...(this.transcripts.get(sessionId) ?? []),
      { role: 'user', content, ts: new Date().toISOString() },
    ]);
    const handle = (lease as PiAgentSessionLease<MinimalPiSession> & {
      handle?: { sessionFile?: string; stopSubagent?: (agentId: string) => Promise<void> };
    }).handle;
    if (handle?.sessionFile) {
      this.sessionFiles.set(sessionId, handle.sessionFile);
    }
    // 每会话在底层 AgentSession 上仅订阅一次，避免同一会话重复 subscribe 导致增量成倍重复
    if (!this.unsubs.has(sessionId)) {
      const unsub = lease.session.subscribe((event) => this.handleEvent(sessionId, event));
      this.unsubs.set(sessionId, unsub);
    } else if (this.leases.get(sessionId) !== lease) {
      // 模型热切换重建了 lease（旧 lease 已 dispose），需要换订阅到新 session 对象
      const prev = this.unsubs.get(sessionId);
      try {
        prev?.();
      } catch {}
      const unsub = lease.session.subscribe((event) => this.handleEvent(sessionId, event));
      this.unsubs.set(sessionId, unsub);
    }
    // wu-06：订阅子 agent 扩展事件总线（created/started/completed/failed）→ SubagentService.ingest
    // lease.events 缺失（扩展未激活）时跳过；每个会话独立订阅，removeSession 时退订。
    this.bindSubagentBus(sessionId, lease as PiAgentSessionLease<MinimalPiSession>);
    // CV-S08：订阅命令上报 channel（slash-commands:reported）→ onSlashCommandsReported
    this.bindSlashCommandBus(sessionId, lease as PiAgentSessionLease<MinimalPiSession>);
    // Path 2：订阅问卷请求 channel（ask-user:request）→ onAskUserQuestionRequested
    this.bindAskUserBus(sessionId, lease as PiAgentSessionLease<MinimalPiSession>);
    // goal 接入：订阅 pi-goal 的状态行 / 通知 / UI 请求 / 超时四条 channel
    this.bindGoalBus(sessionId, lease as PiAgentSessionLease<MinimalPiSession>);
    try {
      // 附件统一给路径：路径行已随 content 发送，模型自行 read；
      // 非视觉模型遇图片时 pi-ai 传输层自动降级占位，adapter 恒单参调用。
      // preflightResult：pi 完成预检并提交轮次时回调，用于提前放行提交门等待者
      await lease.session.prompt(content, { preflightResult: () => releaseWaiters() });
    } catch (err) {
      releaseWaiters();
      // 轮次已结束（无论成败）：进行中快照不再需要，避免与已落盘消息重复
      this.livePartial.delete(sessionId);
      const error = err instanceof Error ? err : new Error(String(err));
      // 撞车自愈：forge 状态已收敛但 pi run 仍挂着（如看门狗前的竞态窗口）时，
      // prompt 会被 pi 以 "Agent is already processing" 拒绝。abort 掉僵尸轮，
      // 会话即恢复可用，再报错提示重发。
      if (/already processing/i.test(error.message)) {
        try {
          await lease.session.abort();
        } catch {}
      }
      // 保留 pi 原始错误：文案加工一律交给分类器（CV-ERR-01），本层只传原文
      const raw = error.message;
      const message = /already processing/i.test(raw)
        ? '上一轮任务仍在后台执行，已将其结束，请重新发送'
        : raw;
      // 若本轮已通过 handleEvent 上报过同类错误（如 message_end error），避免重复
      if (!this.errorEmittedThisTurn.has(sessionId)) {
        const reported = makeError(message, (this.partialContent.get(sessionId) ?? '') !== '');
        this.errorListeners.get(sessionId)?.(reported);
        this.eventHandlers.onError?.(sessionId, reported);
      }
      this.errorEmittedThisTurn.delete(sessionId);
      throw new Error(message);
    }
    releaseWaiters(); // 轮次结束兑底释放（真实 pi 在 preflightResult 已提前放行，此处幂等）
    // 轮次正常结束：进行中快照不再需要（终态消息已由 message_end 清理/落盘）
    this.livePartial.delete(sessionId);
    const hadError = this.errorEmittedThisTurn.has(sessionId);
    this.errorEmittedThisTurn.delete(sessionId);

    if (!hadError && !this.abortingTurns.has(sessionId)) {
      // wu-06 done 门控：prompt 解析后转发到 subagentService.notifyMainTurnEnd，
      // 由服务层决策「计数=0 立即 done / >0 延迟 + 超时兜底」。completionHandler 保留
      // 给旧路径兼容（与 onMainTurnEnd 二选一，优先 onMainTurnEnd）。
      // 打断收尾（CV-S09 队列编辑）：被 ⚡立即发送/停止 abort 掉的轮次不发
      // mainTurnEnd——此刻 done 门控会把状态打成 done，而打断的新轮次紧接着在途
      //（sendNow 在 adapter 内直发，不走 service.setStatus(streaming)），状态会被
      // 压成 done 直到新轮次自然结束。顺延由新轮次自己的收尾触发。
      if (this.mainTurnEndHandler !== undefined) {
        this.mainTurnEndHandler(sessionId);
      } else {
        this.completionHandler?.(sessionId);
      }
    }
  }

  /**
   * 取消当前轮（CV-S04/CV-S09）：先清空待发队列（防止中止后 while 循环自动续跑
   * 队列，对齐 pi TUI ESC 语义）再中止，返回被清空的队列文本供 UI 回填输入框。
   */
  async cancelStream(sessionId: string): Promise<string[]> {
    const lease = this.leases.get(sessionId);
    if (!lease) return [];
    const cleared = lease.session.clearQueue?.() ?? { steering: [], followUp: [] };
    this.pendingDelivery.delete(sessionId); // 清空 ≠ 派发，不转发 user 气泡
    // 打断抑制窗：abort 打断在途工具/LLM 时 pi 的 aborted 错误事件是正常收尾，
    // 不上报（否则停止/打断会弹「出了点没预料到的问题」横幅）
    this.abortingTurns.add(sessionId);
    try {
      await lease.session.abort();
    } finally {
      this.abortingTurns.delete(sessionId);
    }
    return cleared.followUp;
  }

  /**
   * 删除待发队列第 index 条（CV-S09 队列编辑）：clearQueue + 重建实现按条删除，
   * 返回操作后的队列文本（FIFO 序）。index 越界（UI 镜像过期）抛错且队列原样保留。
   */
  async removeQueuedMessage(sessionId: string, index: number): Promise<string[]> {
    return this.mutateFollowUpQueue(sessionId, (items) => {
      if (!Number.isInteger(index) || index < 0 || index >= items.length) {
        throw new Error('队列已变化，删除未生效，请展开队列后重试');
      }
      items.splice(index, 1);
      return items;
    });
  }

  /**
   * 立即发送第 index 条（CV-S09 队列编辑，打断语义）：摘出该条 → 中止当前轮 →
   * 剩余队列先回灌挂回 pi → 再直发该条起全新轮次。pi 的 agent 循环在每个轮次边界
   * 自动按 FIFO 消费 followUp 队列，因此「立即发送的跑完 → 接着跑队列其他」由 pi
   * 原生保证；剩余必须在新轮次启动**之前**回灌（sendMessage 会 await 整轮结束，
   * 之后再入队就是无人消费的死队列）。返回操作后的队列。
   */
  async sendQueuedMessageNow(sessionId: string, index: number): Promise<string[]> {
    const lease = this.requireLease(sessionId);
    const cleared = lease.session.clearQueue?.() ?? { steering: [], followUp: [] };
    const items = cleared.followUp.slice();
    if (!Number.isInteger(index) || index < 0 || index >= items.length) {
      // index 越界（UI 镜像过期）：原样回灌后抛错，不打断当前轮
      await this.rebuildFollowUpQueue(lease, items);
      throw new Error('队列已变化，发送未生效，请展开队列后重试');
    }
    const removed = items.splice(index, 1)[0];
    if (removed === undefined) {
      // 索引在校验后不可能越界（同步窗口），此处仅为类型收窄兜底
      await this.rebuildFollowUpQueue(lease, items);
      throw new Error('队列已变化，发送未生效，请展开队列后重试');
    }
    // 中止当前轮：队列已清空（先 clear 再 abort，pi 不会自动续跑剩余队列），
    // 已生成内容按 abort 语义保留（与停止按钮同款，stopReason=aborted）
    if (lease.session.isStreaming === true) {
      this.pendingDelivery.delete(sessionId); // 中止 ≠ 派发，不转发被截断轮的 user 气泡
      this.abortingTurns.add(sessionId); // aborted 错误事件是打断收尾，不上报
      try {
        await lease.session.abort();
      } finally {
        this.abortingTurns.delete(sessionId);
      }
    }
    // 剩余队列回灌（此刻空闲，pi 暂不消费；下一步起轮后由循环在轮次边界接手），
    // 再直发摘出条目——它插队到最前，剩余按 FIFO 排其后
    for (const text of items) await this.enqueueFollowUp(lease, text);
    await this.sendMessage(sessionId, removed);
    return items;
  }

  /** 会话 lease 必须存在（队列编辑都作用在已建立的 pi 会话上） */
  private requireLease(sessionId: string): PiAgentSessionLease<MinimalPiSession> {
    const lease = this.leases.get(sessionId);
    if (lease === undefined) {
      throw new Error('会话尚未初始化，无法操作待发队列');
    }
    return lease;
  }

  /**
   * followUp 直入队（CV-S09 队列编辑基建）：优先 pi 的 session.followUp（同步 push，
   * 空闲时也可入队）；fake/旧实现缺失时经 prompt + followUp 分流降级（仅 streaming
   * 中可用，空闲时抛错——此时没有在途轮次，队列本应为空）。
   */
  private async enqueueFollowUp(
    lease: PiAgentSessionLease<MinimalPiSession>,
    text: string,
  ): Promise<void> {
    if (typeof lease.session.followUp === 'function') {
      await lease.session.followUp(text);
      return;
    }
    if (lease.session.isStreaming === true) {
      await lease.session.prompt(text, { streamingBehavior: 'followUp' });
      return;
    }
    throw new Error('当前会话不支持待发队列');
  }

  /**
   * 按序重建 followUp 队列（clearQueue 之后的回灌步骤）。单条失败（如重建时命令
   * 校验不过）不中断其余条目回灌，全部尝试完后抛出首个错误——保证清空后的队列
   * 尽可能完整恢复。
   */
  private async rebuildFollowUpQueue(
    lease: PiAgentSessionLease<MinimalPiSession>,
    items: readonly string[],
  ): Promise<void> {
    let firstError: unknown;
    for (const text of items) {
      try {
        await this.enqueueFollowUp(lease, text);
      } catch (err) {
        firstError ??= err;
      }
    }
    if (firstError !== undefined) throw firstError;
  }

  /**
   * followUp 队列统一编辑原语（CV-S09 队列编辑）：clearQueue 取回全量 → mutate 出
   * 新序 → 原样回灌（steering 防御性回灌）。pi 的 clearQueue/followUp 内部均为同步
   * push（入队动作先于首个 await），clear 与首次回灌之间不存在事件循环空窗，agent
   * 循环观察不到中间空队列态。mutate 抛错时先回灌原队列再上抛（UI 镜像过期等软
   * 失败不丢队列）。
   */
  private async mutateFollowUpQueue(
    sessionId: string,
    mutate: (items: string[]) => string[],
  ): Promise<string[]> {
    const lease = this.requireLease(sessionId);
    const cleared = lease.session.clearQueue?.() ?? { steering: [], followUp: [] };
    // forge 自身只入 followUp；steering 非空属异常态，防御性原样回灌
    if (cleared.steering.length > 0 && typeof lease.session.steer === 'function') {
      for (const text of cleared.steering) await lease.session.steer(text);
    }
    let next: string[];
    try {
      next = mutate(cleared.followUp.slice());
    } catch (err) {
      await this.rebuildFollowUpQueue(lease, cleared.followUp); // 软失败：原样恢复
      throw err;
    }
    await this.rebuildFollowUpQueue(lease, next);
    // 竞态兜底：重建期间轮次恰好收尾，回灌的条目将无人派发（pi 空闲时不消费
    // followUp 队列）——清掉重灌，改走直发路径起全新轮次逐条递送
    const [first, ...rest] = next;
    if (first !== undefined && lease.session.isStreaming !== true) {
      lease.session.clearQueue?.();
      await this.sendMessage(sessionId, first);
      for (const text of rest) await this.enqueueFollowUp(lease, text);
    }
    return next;
  }

  /**
   * 读取回退默认思考级别（MP-QA-G01 修复）：优先调用注入的实时 getter
   * （每次发送前读取 settings.thinkingLevel），否则退化为构造时默认常量。
   */
  private getDefaultThinkingLevel(): string {
    if (this.resolveDefaultThinkingLevel !== undefined) {
      return this.resolveDefaultThinkingLevel();
    }
    return this.defaultThinkingLevel;
  }

  /**
   * 会话复用时的模型热切换（P1-C）：模型字符串变化才切换；解析失败抛稳定
   * 错误且不破坏已有会话。会话不支持 setModel 时降级为销毁重建（下一轮生效）。
   */
  private async applyModelChange(
    sessionId: string,
    lease: PiAgentSessionLease<MinimalPiSession>,
    options: PiAgentSessionFactoryOptions,
  ): Promise<void> {
    const { model } = options;
    if (typeof model !== 'string') {
      return;
    }
    const previous = this.leaseModels.get(sessionId);
    if (previous === model) {
      return;
    }
    const piModel = await this.resolveModel(model);
    if (typeof lease.session.setModel === 'function') {
      await lease.session.setModel(piModel);
      this.leaseModels.set(sessionId, model);
      return;
    }
    // 不支持热切换：释放旧会话并按新模型重建（等价于下一轮生效）
    // 先清理旧订阅
    const prevUnsub = this.unsubs.get(sessionId);
    try {
      prevUnsub?.();
    } catch {}
    this.unsubs.delete(sessionId);
    lease.dispose();
    const created = await this.factory({ ...options, model: piModel });
    this.leases.set(sessionId, created);
    this.leaseModels.set(sessionId, model);
  }

  async loadHistory(sessionId: string): Promise<ConversationMessage[]> {
    let sessionFile = this.sessionFiles.get(sessionId);
    // P2-D 重启恢复：内存无记录时经注入解析器定位磁盘 JSONL（重启后历史不丢）
    if (sessionFile === undefined && this.resolveSessionFile !== undefined) {
      sessionFile = this.resolveSessionFile(sessionId);
      if (sessionFile !== undefined) {
        this.sessionFiles.set(sessionId, sessionFile);
      }
    }
    if (sessionFile) {
      const { loadPiSessionHistory } = await import('./loadPiSessionHistory.ts');
      const messages = await loadPiSessionHistory(sessionFile);
      // 流式进行中切回：磁盘还没有这条未完成消息，补上快照作为后续 delta 的追加基点
      const partial = this.livePartial.get(sessionId);
      if (partial) {
        messages.push({ role: 'assistant', content: partial, ts: new Date().toISOString() });
      }
      return messages;
    }
    const messages = [...(this.transcripts.get(sessionId) ?? [])];
    if (!messages.some((message) => message.role === 'assistant')) {
      // 优先用清洗后的进行中快照（partialContent 为未清洗原始累计，混流思考未剥除）
      const content = this.livePartial.get(sessionId) || this.partialContent.get(sessionId);
      if (content) {
        messages.push({ role: 'assistant', content, ts: new Date().toISOString() });
      }
    }
    return messages;
  }

  /**
   * 查询会话上下文用量（P3-A）：优先委托活跃 lease 的 getContextUsage()；
   * 无 lease（重启后仅加载历史）时回落磁盘估算——pi 的用量本身就是「最后一条
   * 有效 assistant usage + 尾部字符估算」，会话 JSONL 里都有，不必激活运行时。
   * 无文件/无模型元数据/无法解析时返回 null（UI 显示未知，不报错）。
   */
  async getContextUsage(
    sessionId: string,
  ): Promise<{ tokens: number | null; contextWindow: number; percent: number | null } | null> {
    const lease = this.leases.get(sessionId);
    let usage: { tokens: number | null; contextWindow: number; percent: number | null } | null = null;
    if (lease !== undefined && typeof lease.session.getContextUsage === 'function') {
      const raw = lease.session.getContextUsage();
      if (raw !== null && raw !== undefined) {
        const u = raw as { tokens?: number | null; contextWindow?: number; percent?: number | null };
        usage = {
          tokens: typeof u.tokens === 'number' ? u.tokens : null,
          contextWindow: typeof u.contextWindow === 'number' ? u.contextWindow : 0,
          percent: typeof u.percent === 'number' ? u.percent : null,
        };
      }
    }
    if (usage === null) usage = await this.estimateUsageFromDisk(sessionId);
    // 压缩边界后 pi 返回 null 用量（边界前 usage 只会虚报）：用最近一次压缩的
    // tokensAfter 合成百分比，让 UI 压缩后立即显示新的上下文占用而非"? tokens"
    if (usage !== null && usage.percent === null) {
      const after = this.lastCompactTokensAfter.get(sessionId);
      const tokens = usage.tokens ?? (typeof after === 'number' ? after : null);
      if (typeof tokens === 'number' && usage.contextWindow > 0) {
        return { tokens, contextWindow: usage.contextWindow, percent: (tokens / usage.contextWindow) * 100 };
      }
    }
    return usage;
  }

  /**
   * 无活跃 lease 时的磁盘用量估算（P3-A 重启恢复）：读会话 JSONL 分支条目，
   * 按 pi AgentSession.getContextUsage 同一规则计算——最后一条有效 assistant
   * 用量（totalTokens）+ 之后消息的字符估算；全无用量时逐条估算。压缩边界
   * 之后没有新 assistant 用量时 tokens 不可信（pi 同样返回 null）。
   * 解析失败静默降级为 null：用量查询不能破坏历史加载主流程。
   */
  private async estimateUsageFromDisk(
    sessionId: string,
  ): Promise<{ tokens: number | null; contextWindow: number; percent: number | null } | null> {
    let sessionFile = this.sessionFiles.get(sessionId);
    if (sessionFile === undefined && this.resolveSessionFile !== undefined) {
      sessionFile = this.resolveSessionFile(sessionId);
    }
    if (sessionFile === undefined || !fs.existsSync(sessionFile)) return null;
    const modelString = this.leaseModels.get(sessionId) ?? (await this.resolveSessionModel?.(sessionId));
    if (typeof modelString !== 'string' || modelString === '') return null;

    try {
      // 模型解析也在 try 内：会话模型可能已从 models.json 删除，解析失败降级为
      // 未知用量而非 5000 错误（用量查询不能比历史加载更躁）
      const piModel = (await this.resolveModel(modelString)) as { contextWindow?: unknown } | undefined;
      const contextWindow = typeof piModel?.contextWindow === 'number' ? piModel.contextWindow : 0;
      if (contextWindow <= 0) return null;
      const entries = SessionManager.open(sessionFile, undefined, undefined).getBranch();
      // 最后一条有效 assistant（stopReason 非 aborted/error 且 usage>0）的真实用量
      let usageTokens = 0;
      let usageIndex = -1;
      for (let i = entries.length - 1; i >= 0; i--) {
        const entry = entries[i];
        if (entry?.type !== 'message' || entry.message.role !== 'assistant') continue;
        const assistant = entry.message;
        if (assistant.stopReason === 'aborted' || assistant.stopReason === 'error') continue;
        if (!assistant.usage || calculateContextTokens(assistant.usage) <= 0) continue;
        usageTokens = calculateContextTokens(assistant.usage);
        usageIndex = i;
        break;
      }
      // 压缩边界守卫（与 pi 一致）：压缩后上下文已重建，边界前的 usage 只会虚报；
      // 边界之后没有新 assistant 用量则视为未知
      for (let i = entries.length - 1; i >= 0; i--) {
        if (entries[i]?.type === 'compaction') {
          if (usageIndex < i) return { tokens: null, contextWindow, percent: null };
          break;
        }
      }
      // 尾部消息（最后真实用量之后）按字符估算；无任何用量时全量估算
      let trailing = 0;
      for (let i = usageIndex + 1; i < entries.length; i++) {
        const entry = entries[i];
        if (entry?.type !== 'message') continue;
        trailing += estimateTokens(entry.message);
      }
      const tokens = usageIndex >= 0 ? usageTokens + trailing : trailing;
      return { tokens, contextWindow, percent: (tokens / contextWindow) * 100 };
    } catch {
      // 损坏/无法解析的会话文件：用量未知（历史加载已有稳定错误提示，此处不重复报错）
      return null;
    }
  }

  /**
   * 手动压缩上下文（P3-A）：委托会话 compact()；无 lease / 不支持时返回
   * 明确失败信息（不破坏会话历史）。
   */
  async compact(sessionId: string): Promise<CompactOutcome> {
    const lease = this.leases.get(sessionId);
    if (lease === undefined) {
      return { ok: false, message: '会话未激活，无法压缩' };
    }
    if (typeof lease.session.compact !== 'function') {
      return { ok: false, message: '当前会话不支持手动压缩' };
    }
    try {
      // pi CompactionResult 为 { summary, firstKeptEntryId, tokensBefore,
      // estimatedTokensAfter, usage, details }，不含 message 字段——详情必须从这里取，
      // 否则 UI 只能显示「压缩完成」而丢失压缩前后的 token 变化。
      const raw = await lease.session.compact();
      return { ok: true, ...extractCompactionDetails(raw) };
    } catch (err) {
      const message = err instanceof Error ? err.message : '压缩失败';
      return { ok: false, message };
    }
  }

  /**
   * 删除会话时释放运行资源（P2-D）：停止执行、dispose lease、清理内存态。
   * 幂等：未知会话无操作。磁盘文件删除由 PiSessionAdapter 负责。
   * wu-06：同时退订该会话在子 agent 扩展事件总线上的订阅，避免迟到事件误处理。
   * Path 2：同样退订问卷请求 channel（见下方注释）。
   */
  async removeSession(sessionId: string): Promise<void> {
    this.pendingSubmit.delete(sessionId); // CV-S09：会话删除时清理提交门（等待者由 release 兑底）
    const unsub = this.unsubs.get(sessionId);
    if (unsub !== undefined) {
      try {
        unsub();
      } catch {}
      this.unsubs.delete(sessionId);
    }
    const subagentUnsub = this.subagentUnsubs.get(sessionId);
    if (subagentUnsub !== undefined) {
      try {
        subagentUnsub();
      } catch {}
      this.subagentUnsubs.delete(sessionId);
    }
    // CV-S08：退订命令上报 channel（迟到上报不再上抛）
    const slashCommandUnsub = this.slashCommandUnsubs.get(sessionId);
    if (slashCommandUnsub !== undefined) {
      try {
        slashCommandUnsub();
      } catch {}
      this.slashCommandUnsubs.delete(sessionId);
    }
    // Path 2：退订问卷请求 channel。**必须退订**——否则会话删除后扩展若仍 emit
    // 迟到请求（例如 dispose 竞态），会在已无窗格承载的情况下上抛，渲染进程收到一个
    // 谁都不认领的 requestId（回填必然 delivered:false），表现为弹出一个无主问卷。
    const askUserUnsub = this.askUserUnsubs.get(sessionId);
    if (askUserUnsub !== undefined) {
      try {
        askUserUnsub();
      } catch {}
      this.askUserUnsubs.delete(sessionId);
    }
    // goal 接入：退订 pi-goal 四条 channel。**必须退订**——否则会话删除后
    // pi-goal 若仍 emit 迟到通知/请求，会上抛到已无窗格承载的渲染进程，
    // 表现为弹出无主的确认框或幽灵徽标。
    const goalUnsub = this.goalUnsubs.get(sessionId);
    if (goalUnsub !== undefined) {
      try {
        goalUnsub();
      } catch {}
      this.goalUnsubs.delete(sessionId);
    }
    // wu-06：退订后清空子 agent 会话内存态（会话删除是子 agent 注销的最终时机）
    this.subagentService?.disposeSession(sessionId);
    const lease = this.leases.get(sessionId);
    if (lease !== undefined) {
      try {
        await lease.session.abort();
      } catch {
        // 停止失败不阻断删除
      }
      lease.dispose();
      this.leases.delete(sessionId);
    }
    this.callbacks.delete(sessionId);
    this.errorListeners.delete(sessionId);
    this.partialContent.delete(sessionId);
    this.livePartial.delete(sessionId);
    this.forwardedClean.delete(sessionId);
    this.transcripts.delete(sessionId);
    this.sessionFiles.delete(sessionId);
    this.leaseModels.delete(sessionId);
    this.appliedThinkingLevels.delete(sessionId);
    this.lastCompactTokensAfter.delete(sessionId);
    this.queueMirror.delete(sessionId);
    this.pendingDelivery.delete(sessionId);
  }

  /**
   * 委托 lease 句柄的 cross-extension-rpc stop 通道终止单个子 agent。
   * lease 缺失/无 stopSubagent 通道（扩展未激活）时抛错，上层映射 1002。
   */
  async stopSubagent(sessionId: string, agentId: string): Promise<void> {
    const lease = this.leases.get(sessionId);
    if (lease === undefined) {
      throw new Error('终止通道不可用');
    }
    const handle = (lease as PiAgentSessionLease<MinimalPiSession> & {
      handle?: { stopSubagent?: (agentId: string) => Promise<void> };
    }).handle;
    if (handle?.stopSubagent === undefined) {
      throw new Error('终止通道不可用');
    }
    await handle.stopSubagent(agentId);
  }

  /**
   * 派活成员子代理（FORGE-016 / P4a，设计稿 §6.2）。
   *
   * 顺序**必须**是：ensureLease → bindSubagentBus → 发 spawn。
   * - lease 缺失时先建（否则没有 bus，spawn 无处可发）；
   * - bus 绑定要在 spawn **之前**（否则 started/completed 事件赶在订阅前到达，
   *   批次永不关闸）。
   *
   * lease 与 `sendMessage` 共用 `pendingSubmit` 串行门：首条消息触发 @ 派活时，
   * 派活与消息发送可能同时要 lease，串行门保证只建一个 lease、只订阅一次 bus。
   *
   * 回执超时（30s）不直接判失败：先用 `rpc:list` 对账——同 type、非终态、
   * 未被任何 run 认领、启动时间 ≥ 本次 spawn 发送时刻的 agent 收编回来。
   */
  async spawnSubagent(
    sessionId: string,
    request: { type: string; prompt: string; options: Record<string, unknown> },
    leaseOptions: PiAgentSessionFactoryOptions = {},
    opts?: { isAgentClaimed?: (agentId: string) => boolean },
  ): Promise<{ ok: true; agentId: string } | { ok: false; message: string }> {
    // 与 sendMessage 共用提交门（同一时刻只建一个 lease）
    for (;;) {
      const submitting = this.pendingSubmit.get(sessionId);
      if (submitting === undefined) break;
      await submitting;
    }
    let releaseSubmit!: () => void;
    const submitted = new Promise<void>((resolve) => {
      releaseSubmit = resolve;
    });
    this.pendingSubmit.set(sessionId, submitted);
    let lease: PiAgentSessionLease<MinimalPiSession>;
    try {
      const existing = this.leases.get(sessionId);
      if (existing === undefined) {
        lease = await this.factory(leaseOptions);
        this.leases.set(sessionId, lease);
        this.leaseModels.set(sessionId, typeof leaseOptions.model === 'string' ? leaseOptions.model : undefined);
      } else {
        lease = existing;
      }
      // 事件订阅先于 spawn 绑定
      this.bindSubagentBus(sessionId, lease as PiAgentSessionLease<MinimalPiSession>);
    } catch (err) {
      releaseSubmit();
      if (this.pendingSubmit.get(sessionId) === submitted) this.pendingSubmit.delete(sessionId);
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
    releaseSubmit();
    if (this.pendingSubmit.get(sessionId) === submitted) this.pendingSubmit.delete(sessionId);

    const bus = lease.events;
    if (bus === undefined) {
      return { ok: false, message: '派活通道不可用（扩展未激活）' };
    }
    const sentAt = Date.now();
    try {
      const agentId = await createSpawnSubagent(bus)({
        type: request.type,
        prompt: request.prompt,
        options: request.options,
      });
      return { ok: true, agentId };
    } catch (err) {
      const reconciled = await this.reconcileSpawn(bus, request.type, sentAt, opts?.isAgentClaimed);
      if (reconciled !== null) return { ok: true, agentId: reconciled };
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * spawn 回执超时后的对账收编（设计稿 §6.2）。
   *
   * 候选条件（PM 裁定 g）：**同 type + 非终态 + 未被任何 run 认领 + 启动时间 ≥ 本次
   * spawn 发送时刻**；同 Bot 多条在途 run 按「启动时间离发送时刻最近」配对，避免认错。
   */
  private async reconcileSpawn(
    bus: SubagentEventBus,
    type: string,
    sentAt: number,
    isAgentClaimed?: (agentId: string) => boolean,
  ): Promise<string | null> {
    let agents: SubagentInfo[];
    try {
      agents = await createListSubagents(bus)();
    } catch {
      return null;
    }
    const candidates = agents
      .filter((a) => a.type === type)
      .filter((a) => !SUBAGENT_TERMINAL_STATUSES.has(a.status ?? ''))
      .filter((a) => (isAgentClaimed?.(a.id) ?? false) === false)
      // queued 记录没有 startedAt：用创建时间兜底（QA P2-7），否则超时后已排队的成员会被判失败成孤儿
      .filter((a) => (a.startedAt ?? a.createdAt ?? 0) >= sentAt - 1000)
      .sort((a, b) => (a.startedAt ?? a.createdAt ?? 0) - (b.startedAt ?? b.createdAt ?? 0));
    return candidates.length > 0 ? candidates[0]!.id : null;
  }

  /**
   * 回灌管理员（FORGE-016 / P4a，契约 §8.6 实测通道）。
   *
   * 只走 `session.sendCustomMessage({customType, content, display, details}, {triggerTurn:true})`：
   * 落 `role:'custom'` 条目（不占用户消息位）并起轮。
   * `followUp` 不作回灌通道（会落 `role:'user'`，占用户消息位）。
   *
   * @param sessionId 管理员会话
   * @param payload custom 消息体
   * @param triggerTurn 是否起轮（汇总回灌 = true）
   */
  async sendCustomMessage(
    sessionId: string,
    payload: { customType: string; content: string; display: boolean; details?: Record<string, unknown> },
    opts?: { triggerTurn?: boolean },
  ): Promise<boolean> {
    const lease = this.leases.get(sessionId);
    if (lease === undefined) return false;
    const session = lease.session as MinimalPiSession & {
      sendCustomMessage?: (
        message: { customType: string; content: string; display: boolean; details?: Record<string, unknown> },
        options?: { triggerTurn?: boolean },
      ) => Promise<void>;
    };
    if (typeof session.sendCustomMessage !== 'function') return false;
    // 真实 pi 语义（QA P1-1，agent-session.js _startRun）：
    // - 空闲时 triggerTurn 会 await 整轮，agent_end 在 promise resolve **之前**发出，
    //   所以「await 返回」= 这一轮已经跑完，完成信号要在这里补发，等之后的 agent_end 永远等不到；
    // - 已在 streaming 时 pi 走 steer，不产生新轮，**不能**补发 mainTurnEnd。
    const wasStreaming = session.isStreaming === true;
    const triggersTurn = opts?.triggerTurn ?? true;
    // idle 起的新轮：先清上一轮的错误旗标，否则本轮出错后仍会被当成正常收尾
    if (triggersTurn && !wasStreaming) this.errorEmittedThisTurn.delete(sessionId);
    try {
      await session.sendCustomMessage(payload, { triggerTurn: triggersTurn });
      // 本轮出错时 agent.prompt 也是正常 resolve 的（pi 只发 message_end(error) + agent_end），
      // 有错误旗标就不补发主轮完成，让 error 状态保留（与普通 prompt 路径的 hadError 守卫一致）。
      if (triggersTurn && !wasStreaming && !this.errorEmittedThisTurn.has(sessionId)) {
        this.mainTurnEndHandler?.(sessionId);
      }
      return true;
    } catch (err) {
      console.warn(`[piConversationAdapter] sendCustomMessage 失败: ${sessionId}`, err);
      return false;
    }
  }

  /**
   * wu-06：按 lease 的扩展事件总线订阅生命周期事件，喂入 SubagentService.ingest。
   * 每个 channel 独立绑定，便于 removeSession 时统一退订；总线/服务缺失时静默跳过。
   */
  private bindSubagentBus(
    sessionId: string,
    lease: PiAgentSessionLease<MinimalPiSession>,
  ): void {
    if (this.subagentService === undefined) {
      return;
    }
    const bus = lease.events;
    if (bus === undefined) {
      return;
    }
    // 重建 lease 时退订旧订阅（适配器持有 lease 引用，旧 bus 可能被 dispose）
    const prev = this.subagentUnsubs.get(sessionId);
    if (prev !== undefined) {
      try { prev(); } catch {}
      this.subagentUnsubs.delete(sessionId);
    }
    const channels = ['subagents:created', 'subagents:started', 'subagents:completed', 'subagents:failed'];
    const offs: Array<() => void> = [];
    for (const channel of channels) {
      offs.push(
        bus.on(channel, (raw) => {
          this.subagentService!.ingest(sessionId, mapSubagentExtensionEvent(channel, raw));
        }),
      );
    }
    // P4a：活动事件（usage/steered/compacted）不改状态，只用来重置成员的 4 分钟计时。
    // 没有 agentId 的事件无法归属 → 忽略（设计稿 §6.2）。
    for (const channel of ['subagents:usage', 'subagents:steered', 'subagents:compacted']) {
      offs.push(
        bus.on(channel, (raw) => {
          const agentId = extractAgentId(raw);
          if (agentId === null) return;
          this.eventHandlers.onSubagentActivity?.(sessionId, agentId);
        }),
      );
    }
    this.subagentUnsubs.set(sessionId, () => {
      for (const off of offs) {
        try { off(); } catch {}
      }
    });
  }

  /**
   * CV-S08：按 lease 的扩展事件总线订阅命令上报 channel
   * （slash-commands:reported，与 bindSubagentBus 的 subagents:* 同构：
   * 先退订旧订阅再重绑防重复，removeSession 时统一退订），
   * 载荷归一后经 onSlashCommandsReported 上抛。总线缺失时静默跳过。
   */
  private bindSlashCommandBus(
    sessionId: string,
    lease: PiAgentSessionLease<MinimalPiSession>,
  ): void {
    const bus = lease.events;
    if (bus === undefined) {
      return;
    }
    const prev = this.slashCommandUnsubs.get(sessionId);
    if (prev !== undefined) {
      try { prev(); } catch {}
      this.slashCommandUnsubs.delete(sessionId);
    }
    const off = bus.on(SLASH_COMMANDS_REPORTED_CHANNEL, (raw) => {
      const commands = extractReportedSlashCommands(raw);
      if (commands === null) {
        return;
      }
      this.eventHandlers.onSlashCommandsReported?.(sessionId, commands);
    });
    this.slashCommandUnsubs.set(sessionId, off);
  }

  /**
   * Path 2：按 lease 的扩展事件总线订阅**问卷请求** channel
   * （`ask-user:request`，与 bindSlashCommandBus / bindSubagentBus 同构：先退订旧订阅
   * 再重绑防重复，removeSession 时统一退订）。
   *
   * 会话隔离（契约 §4.4）：总线是**该会话私有**的，所以订阅闭包里天然有 sessionId，
   * 无需（也不应）从 `ctx.sessionManager` 反查——载荷强制带上 sessionId 后上抛，
   * 渲染进程各窗格按它认领，避免「N 个窗格同时弹出 N 份问卷」。
   * 总线缺失（扩展未激活）/ 载荷非法时静默跳过，不崩不投递。
   */
  private bindAskUserBus(
    sessionId: string,
    lease: PiAgentSessionLease<MinimalPiSession>,
  ): void {
    const bus = lease.events;
    if (bus === undefined) {
      return;
    }
    const prev = this.askUserUnsubs.get(sessionId);
    if (prev !== undefined) {
      try { prev(); } catch {}
      this.askUserUnsubs.delete(sessionId);
    }
    const off = bus.on(ASK_USER_REQUEST_CHANNEL, (raw) => {
      const request = extractAskUserRequest(raw);
      if (request === null) {
        return;
      }
      const payload: AskUserQuestionRequestPayload = {
        sessionId,
        requestId: request.requestId,
        questions: request.questions,
        timeoutMs: request.timeoutMs,
      };
      this.eventHandlers.onAskUserQuestionRequested?.(sessionId, payload);
    });
    this.askUserUnsubs.set(sessionId, off);
  }

  /**
   * goal 接入：按 lease 的事件总线订阅 pi-goal 的四条 channel（与 bindSlashCommandBus /
   * bindAskUserBus 同构：先退订旧订阅再重绑防重复，removeSession 时统一退订）。
   *
   * 四条 channel 各自解决一个「用户看不见」的问题：
   * - `goal:status`      pi-goal 的 `ui.setStatus("goal", …)` → 徽标（主数据源，含用量）
   * - `goal-ui:notify`   pi-goal 的 `ui.notify(…)`        → 状态播报（启动/暂停/预算耗尽）
   * - `goal-ui:request`  pi-goal 的 `ui.confirm/input/editor/select` → 用户裁决弹窗
   * - `goal-ui:timeout`  宽限到期未回填 → 提示（避免静默拒绝无迹可寻）
   *
   * 会话隔离：总线是该会话私有的，订阅闭包天然持有 sessionId，跨进程载荷补 sessionId
   * 后上抛，渲染端各窗格按它认领（与 askUserQuestion 的会话隔离约定一致）。
   * 载荷非法时静默跳过（不崩、不投递）。
   */
  private bindGoalBus(
    sessionId: string,
    lease: PiAgentSessionLease<MinimalPiSession>,
  ): void {
    const bus = lease.events;
    if (bus === undefined) {
      return;
    }
    const prev = this.goalUnsubs.get(sessionId);
    if (prev !== undefined) {
      try { prev(); } catch {}
      this.goalUnsubs.delete(sessionId);
    }

    const offs: Array<() => void> = [
      bus.on(GOAL_STATUS_CHANNEL, (raw) => {
        const payload = extractGoalStatusPayload(raw);
        if (payload === null) return;
        this.eventHandlers.onGoalStatusChanged?.(sessionId, payload);
      }),
      bus.on(GOAL_UI_NOTIFY_CHANNEL, (raw) => {
        const payload = extractGoalNotifyPayload(raw);
        if (payload === null) return;
        this.eventHandlers.onGoalNotified?.(sessionId, payload);
      }),
      bus.on(GOAL_UI_REQUEST_CHANNEL, (raw) => {
        const payload = extractGoalUiRequestPayload(raw);
        if (payload === null) return;
        this.eventHandlers.onGoalUiRequested?.(sessionId, payload);
      }),
      bus.on(GOAL_UI_TIMEOUT_CHANNEL, (raw) => {
        if (!raw || typeof raw !== 'object') return;
        const v = raw as Record<string, unknown>;
        if (typeof v.requestId !== 'string' || typeof v.title !== 'string') return;
        this.eventHandlers.onGoalUiTimeout?.(sessionId, { requestId: v.requestId, title: v.title });
      }),
    ];

    this.goalUnsubs.set(sessionId, () => {
      for (const off of offs) {
        try { off(); } catch {}
      }
    });
  }

  /**
   * goal UI 回填：把 renderer 的裁决结果经该会话总线投回 pi-goal 的 uiContext。
   *
   * 与 replyAskUserQuestion 同构（适配器此前只有 bus.on 面，这里补 emit 面）。
   * 会话隔离：以 sessionId 定位 lease（无 lease = 错窗格 / 会话已删 → 不投递），
   * 再以 requestId 定位监听者（该请求已超时收敛则 emit 落空）。
   * @returns 是否已投递（false = 该会话无 lease 或无事件总线，作答被丢弃）
   */
  replyGoalUi(sessionId: string, requestId: string, payload: PiGoalUiReplyPayload): boolean {
    const bus = this.leases.get(sessionId)?.events;
    if (bus === undefined) {
      return false;
    }
    bus.emit(goalUiReplyChannel(requestId), {
      requestId,
      value: payload.value,
      cancelled: payload.cancelled,
    });
    return true;
  }

  /**
   * 读当前目标（goal 接入，2026-11-03）。
   *
   * 走磁盘转录而不是运行时 lease：目标状态是 pi-goal 持久在会话里的
   * `goal-state` entry，**没有 lease 也要读得出来**（会话切走、重启后打开旧会话
   * 都得看到目标）。这也让本方法与窗口/连接无关，天然多窗格一致。
   *
   * 无转录 / 无目标 / 读不出 → null（UI 当作无目标）。
   */
  getGoalStatus(sessionId: string): GoalStatusSnapshot | null {
    const sessionFile = this.resolveSessionFile?.(sessionId);
    if (sessionFile === undefined) return null;
    return readLatestGoalState(sessionFile);
  }

  /**
   * 读当前会话的步骤快照（CV-S15）。
   *
   * 与 getGoalStatus 同款：走磁盘转录而不是 lease（无 lease 也要读得出，重启/切回历史会话
   * 都能恢复步骤），按 sessionId 隔离。转录缺失 / 损坏 / 无 rpiv-todo-state → null（UI 降级）。
   */
  getTodoSnapshot(sessionId: string): TodoSnapshot | null {
    const sessionFile = this.resolveSessionFile?.(sessionId);
    if (sessionFile === undefined) return null;
    return readLatestTodoState(sessionFile);
  }

  /**
   * 问卷回填（Path 2，契约 §4.2.1 ④ / §4.4 ③）：把 renderer 的作答经**该会话的**
   * 事件总线投回扩展侧等待中的 Promise。
   *
   * 为什么必须有这个方法：适配器此前只有 `bus.on(...)`（订阅），**没有任何对外
   * `bus.emit` 面**；不补则回填无通道，100% 走满超时兜底、用户作答被丢弃。
   * 注意不要照搬 `createStopSubagent`：那条通道的 bus 是 session factory 内部闭包、
   * 经 `handle` 暴露，路径不同。
   *
   * 会话隔离：以 `sessionId` 定位 lease（无 lease = 错窗格 / 会话已删 → 不投递）；
   * 再以 `requestId` 定位监听者（该请求已超时收敛则 emit 落空）。两道匹配共同保证
   * 「错窗格回填」不会污染别的会话。
   * @returns 是否已投递（false = 该会话无 lease 或无事件总线，作答被丢弃）
   */
  replyAskUserQuestion(
    sessionId: string,
    requestId: string,
    payload: AskUserQuestionReplyData,
  ): boolean {
    const bus = this.leases.get(sessionId)?.events;
    if (bus === undefined) {
      return false;
    }
    bus.emit(askUserReplyChannel(requestId), {
      requestId,
      answers: payload.answers,
      cancelled: payload.cancelled,
      ...(payload.globalNote !== undefined ? { globalNote: payload.globalNote } : {}),
    });
    return true;
  }

  /**
   * 刷新模型配置（provider 增删改后调用）：
   * 1. 清空模型解析缓存（下次 resolvePiModel 重读 models.json）；
   * 2. 对每个活跃会话 lease 调用底层 modelRuntime.refresh()（重读 models.json
   *    重组 providers），使新保存的 API Key 引用立即生效，无需重启会话/应用。
   * 单个会话刷新失败不影响其余（该会话下次重建时自然用新配置）。
   */
  async refreshModelConfig(): Promise<void> {
    const { clearPiModelRuntimeCache } = await import('./piModelResolver.ts');
    clearPiModelRuntimeCache();
    for (const [sessionId, lease] of this.leases) {
      const runtime = lease.session.modelRuntime;
      if (runtime === undefined || typeof runtime.refresh !== 'function') continue;
      try {
        await runtime.refresh({ allowNetwork: false });
      } catch (err) {
        console.error(`[refreshModelConfig] session ${sessionId} refresh failed`, err);
      }
    }
  }

  private handleEvent(sessionId: string, rawEvent: unknown): void {
    const event = rawEvent as MinimalPiEvent;
    const callback = this.callbacks.get(sessionId);

    // CV-S09：队列变更转发 + 维护镜像/待派发确认。
    // pi 在投递用户消息时先从镜像移除并发 queue_update，再发 message_start(user)，
    // 因此「离开队列的文本」先入 pendingDelivery，待 message_start(user) 到达时
    // FIFO 确认为派发 → 转发为 user 气泡事件（conversation.message role=user）。
    if (event.type === 'queue_update') {
      const prev = this.queueMirror.get(sessionId) ?? [];
      const followUpRaw = (event as { followUp?: unknown }).followUp;
      const next = Array.isArray(followUpRaw)
        ? followUpRaw.filter((s): s is string => typeof s === 'string')
        : [];
      const departedCount = prev.length - next.length;
      if (departedCount > 0) {
        const departed = prev.slice(0, departedCount);
        this.pendingDelivery.set(sessionId, [
          ...(this.pendingDelivery.get(sessionId) ?? []),
          ...departed,
        ]);
      }
      this.queueMirror.set(sessionId, next);
      this.eventHandlers.onQueueUpdated?.(sessionId, next);
      return;
    }
    // CV-S09：排队消息派发确认 → 以 user 气泡进对话区（直发路径 pendingDelivery
    // 已在 sendMessage 起点清空，不会重复渲染本地已 push 的 user 消息）
    if (event.type === 'message_start' && event.message?.role === 'user') {
      const text = extractAssistantText(event.message.content);
      const pending = this.pendingDelivery.get(sessionId);
      if (pending !== undefined && pending.length > 0) {
        pending.shift();
        if (pending.length === 0) this.pendingDelivery.delete(sessionId);
        const message: ConversationMessage = {
          role: 'user',
          content: text,
          ts: new Date().toISOString(),
        };
        if (callback) {
          callback.onMessage(message);
        } else {
          this.eventHandlers.onMessage?.(sessionId, message);
        }
      }
      return;
    }

    // 仅转发 text_delta（thinking/toolcall 增量不进正文，避免污染回答）
    const delta =
      event.type === 'message_update' &&
      event.assistantMessageEvent?.type === 'text_delta' &&
      typeof event.assistantMessageEvent.delta === 'string'
        ? event.assistantMessageEvent.delta
        : undefined;

    if (typeof delta === 'string') {
      // 仅转发 text_delta（thinking/toolcall 增量本身已丢弃）。MiniMax 等模型会把
      // 思考以「正文混流」形式输出（thinking…response），此处对整条累计文本做
      // 展示层清洗，转发「清洗后相对已转发部分的新增增量」：思考块剥除时本次
      // 不发（"助手正在思考"占位保持可见），收尾标记一出现即一次性补发正式回答。
      const raw = `${this.partialContent.get(sessionId) ?? ''}${delta}`;
      this.partialContent.set(sessionId, raw);
      const clean = stripThinkingContent(raw);
      const prev = this.forwardedClean.get(sessionId) ?? '';
      this.forwardedClean.set(sessionId, clean);
      // 维护未完成快照（loadHistory 切回补齐用）；值为清洗后全文，与持续挂载的
      // UI 收到的内容严格一致（增量 = clean 相对 prev 的新增部分）
      this.livePartial.set(sessionId, clean);
      if (prev === clean) return;
      const inc = clean.length >= prev.length ? clean.slice(prev.length) : '';
      if (inc === '') return;
      if (callback) {
        callback.onDelta(inc);
      } else {
        this.eventHandlers.onDelta?.(sessionId, inc);
      }
      return;
    }

    if (
      event.type === 'message_end' &&
      event.message?.role === 'assistant'
    ) {
      const rawMsg: unknown = event.message as unknown;
      const stopReason = (rawMsg as { stopReason?: string }).stopReason;
      const errMsgRaw =
        (rawMsg as { errorMessage?: string }).errorMessage ??
        (rawMsg as { error?: string }).error;
      // 关键修复：stopReason === 'error' 时必须透传错误到对话框（超时/拒绝连接/鉴权失败等）
      if (stopReason === 'error') {
        if (this.abortingTurns.has(sessionId)) return; // 打断收尾：aborted 不上报
        const content = extractAssistantText(event.message.content);
        const raw = errMsgRaw || content || '对话处理失败';
        if (content !== '') this.partialContent.set(sessionId, content);
        this.livePartial.delete(sessionId);
        this.errorEmittedThisTurn.add(sessionId);
        // 真机场景（MiniMax 流尾错误）：内容已完整输出但 stopReason=error，
        // 带上 hasVisibleContent 让上层把它降级为提示而非红色断裂。
        const error = makeError(raw, content !== '');
        this.errorListeners.get(sessionId)?.(error);
        this.eventHandlers.onError?.(sessionId, error);
        return;
      }
      // pi AssistantMessage.content 为内容块数组（或字符串），提取纯文本
      const content = extractAssistantText(event.message.content);
      this.forwardedClean.set(sessionId, content);
      // 消息已终态落盘：清掉进行中快照，避免 loadHistory 与文件内容重复
      this.livePartial.delete(sessionId);
      // 流式累计按【消息级】收敛：无论本条清洗后是否有正文，都以本条结果整体覆盖
      // partialContent。此前只在 content!=='' 时覆盖，一轮多条 assistant 消息
      // （MiniMax-M3 每步工具调用都是独立一条消息、正文混流 <think> 包裹）场景下：
      // 上一条正文（如"明白了…"）残留在 partialContent，本条纯思考消息的
      // message_end 又把 forwardedClean 置空 → 下一条纯思考消息流式时
      // strip(partialContent 残留 + 思考 delta) = 旧正文 ≠ prev('') → 整段旧正文
      // 被当成新增量重发，前端在工具卡片之后 push 出重复文本卡
      //（真机表现：「AI 回复时重复发同样的话，切会话再切回才恢复」——磁盘历史
      // 本就正确，重发只发生在实时链路）。
      this.partialContent.set(sessionId, content);
      if (content !== '') {
        const message: ConversationMessage = {
          role: 'assistant',
          content,
          ts: new Date().toISOString(),
        };
        this.transcripts.set(sessionId, [...(this.transcripts.get(sessionId) ?? []), message]);
        // 打断收尾（CV-S09 队列编辑）：被 abort 轮的最终 assistant 消息不转发 UI
        // （记账照做：partialContent/forwardedClean/livePartial/transcripts 保持与
        // 磁盘一致）。流式占位里已展示同文，转发是重复；且此刻打断新轮次的 user
        // 气泡可能已由 UI 本地入列——转发会落在该气泡之后，观感即「上一轮的文本
        // 接到新消息上」（真机表现：⚡立即发送 5 后，被打断轮次的「收到 2。……」
        // 整段落在 5 下面）。
        if (!this.abortingTurns.has(sessionId)) {
          if (callback) {
            callback.onMessage(message);
          } else {
            this.eventHandlers.onMessage?.(sessionId, message);
          }
        }
      }
      return;
    }

    // 兜底：agent/turn 级错误（超时/网络拒绝等）也需透传
    if (
      (event.type === 'agent_end' || event.type === 'turn_end') &&
      typeof (event as { errorMessage?: unknown }).errorMessage === 'string' &&
      ((event as { errorMessage: string }).errorMessage.length > 0)
    ) {
      if (this.abortingTurns.has(sessionId)) return; // 打断收尾："This operation was aborted" 不上报
      const raw = (event as { errorMessage: string }).errorMessage;
      this.errorEmittedThisTurn.add(sessionId);
      const error = makeError(raw, (this.partialContent.get(sessionId) ?? '') !== '');
      this.errorListeners.get(sessionId)?.(error);
      this.eventHandlers.onError?.(sessionId, error);
      return;
    }
    if (event.type === 'error') {
      if (this.abortingTurns.has(sessionId)) return; // 打断收尾：aborted 不上报
      const raw = event as unknown as { error?: unknown; message?: unknown };
      const rawMsg =
        typeof raw.error === 'string'
          ? raw.error
          : typeof raw.message === 'string'
            ? raw.message
            : undefined;
      if (typeof rawMsg === 'string' && rawMsg.length > 0) {
        this.errorEmittedThisTurn.add(sessionId);
        const error = makeError(rawMsg, (this.partialContent.get(sessionId) ?? '') !== '');
        this.errorListeners.get(sessionId)?.(error);
        this.eventHandlers.onError?.(sessionId, error);
        return;
      }
    }

    // pi 自动重试开始：可重试错误后 pi 内部自动重试，轮次并未终止。此前
    // message_end(stopReason=error) 已把状态打成 error（红点），这里做两件事：
    // 1) 清 errorEmittedThisTurn——重试成功后 prompt 正常返回时 hadError 必须为
    //    false，done 门控（notifyMainTurnEnd）才能照常触发，否则 done 被跳过、
    //    会话卡死到看门狗兜底；
    // 2) 通知上层恢复 streaming（红点回进行中）。
    if (event.type === 'auto_retry_start') {
      this.errorEmittedThisTurn.delete(sessionId);
      this.eventHandlers.onAutoRetryStart?.(sessionId, {
        attempt: typeof event.attempt === 'number' ? event.attempt : 0,
        maxAttempts: typeof event.maxAttempts === 'number' ? event.maxAttempts : 0,
        errorMessage: typeof event.errorMessage === 'string' ? event.errorMessage : '未知错误',
      });
      return;
    }
    // 重试耗尽：终态错误，走既有错误上报（最后一次 message_end(error) 已上报过
    // 则跳过，避免重复推送）
    if (event.type === 'auto_retry_end' && event.success === false) {
      if (!this.errorEmittedThisTurn.has(sessionId)) {
        const raw =
          typeof event.finalError === 'string' && event.finalError !== ''
            ? event.finalError
            : '对话处理失败';
        this.errorEmittedThisTurn.add(sessionId);
        const reported = makeError(raw, (this.partialContent.get(sessionId) ?? '') !== '');
        this.errorListeners.get(sessionId)?.(reported);
        this.eventHandlers.onError?.(sessionId, reported);
      }
      return;
    }

    // 上下文压缩开始（P3-A）：转发 UI 锁定输入框 / 显示"正在压缩"横幅；
    // pi reason（manual / threshold / overflow）归一为 manual / auto
    if (event.type === 'compaction_start') {
      this.eventHandlers.onCompacting?.(sessionId, {
        reason: event.reason === 'manual' ? 'manual' : 'auto',
      });
      return;
    }

    // 上下文压缩收敛（P3-A）：手动与自动压缩都在此汇合。自动压缩（reason 为
    // threshold / overflow）没有 RPC 入口，UI 只能靠本回调感知——否则历史被摘要
    // 替换却毫无提示；压缩失败必须上报，不能静默。
    if (event.type === 'compaction_end') {
      const failure =
        typeof event.errorMessage === 'string' && event.errorMessage.length > 0
          ? event.errorMessage
          : undefined;
      if (failure !== undefined) {
        this.errorEmittedThisTurn.add(sessionId);
        const reported = makeError(failure, false);
        this.errorListeners.get(sessionId)?.(reported);
        this.eventHandlers.onError?.(sessionId, reported);
        return;
      }
      // 被中止（用户取消 / 无可压缩内容）既不算完成也不算错误
      if (event.aborted === true || !isRecord(event.result)) return;
      const info = normalizeCompactionInfo(event.reason, event.result);
      // 记录压缩后估算 token：pi 在压缩边界之后无新 assistant 用量时返回 null
      // 用量，据此合成"压缩后百分比"（否则 UI 只能显示"? tokens"）
      if (typeof info.tokensAfter === 'number') {
        this.lastCompactTokensAfter.set(sessionId, info.tokensAfter);
      }
      this.eventHandlers.onCompacted?.(sessionId, info);
      return;
    }

    if (event.type === 'tool_execution_start' && typeof event.toolCallId === 'string') {
      this.eventHandlers.onToolStarted?.(sessionId, {
        toolEventId: event.toolCallId,
        tool: {
          name: typeof event.toolName === 'string' ? event.toolName : 'unknown',
          input: isRecord(event.args) ? event.args : {},
        },
      });
      return;
    }

    if (event.type === 'tool_execution_end' && typeof event.toolCallId === 'string') {
      const text = extractToolResultText(event.result);
      if (event.isError === true) {
        this.eventHandlers.onToolError?.(sessionId, {
          toolEventId: event.toolCallId,
          error: { message: text ?? '工具执行失败' },
        });
      } else {
        // TE-S05: 从 pi 工具结果透传 details（仅当 details 是合法值时携带，undefined/null 跳过）
        const details = extractToolResultDetails(event.result);
        const resultPayload: { text: string | null; image: null; details?: unknown } = {
          text,
          image: null,
        };
        if (details !== undefined) resultPayload.details = details;
        this.eventHandlers.onToolCompleted?.(sessionId, {
          toolEventId: event.toolCallId,
          result: resultPayload,
        });
      }
    }
  }
}

/** 类型守卫：对象（含数组） */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * 从 pi 压缩载荷提取展示用详情。
 * pi CompactionResult 形如 `{ summary, firstKeptEntryId, tokensBefore, estimatedTokensAfter,
 * usage, details }`；缺失字段归一为 null，避免 UI 出现 undefined。
 */
function extractCompactionDetails(raw: unknown): {
  tokensBefore: number | null;
  tokensAfter: number | null;
  summary: string | null;
} {
  if (!isRecord(raw)) return { tokensBefore: null, tokensAfter: null, summary: null };
  return {
    tokensBefore: typeof raw.tokensBefore === 'number' ? raw.tokensBefore : null,
    tokensAfter: typeof raw.estimatedTokensAfter === 'number' ? raw.estimatedTokensAfter : null,
    summary: typeof raw.summary === 'string' ? raw.summary : null,
  };
}

/**
 * 归一化 pi `compaction_end` 载荷为 CompactionInfo。
 * @param reason pi 触发原因：manual / threshold / overflow；非 manual 一律归为 auto
 * @param result pi CompactionResult
 */
function normalizeCompactionInfo(reason: string | undefined, result: unknown): CompactionInfo {
  return {
    reason: reason === 'manual' ? 'manual' : 'auto',
    ...extractCompactionDetails(result),
  };
}

/**
 * 从 pi assistant 消息 content 提取纯文本（字符串透传；块数组取 type==='text'
 * 的 text 拼接），并按需要剥离混入正文的 thinking/reasoning 包裹块（兜底展示过滤）。
 */
function extractAssistantText(content: unknown): string {
  const raw =
    typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content
            .map((part) =>
              isRecord(part) && part.type === 'text' && typeof part.text === 'string' ? part.text : '',
            )
            .join('')
        : '';
  return stripThinkingContent(raw);
}

/** 从 pi 工具结果提取文本（content[].text 拼接；空内容返回 null） */
function extractToolResultText(result: unknown): string | null {
  if (typeof result === 'string') {
    return result === '' ? null : result;
  }
  if (!isRecord(result)) {
    return null;
  }
  const content = result.content;
  if (!Array.isArray(content)) {
    return null;
  }
  const text = content
    .map((part) => (isRecord(part) && typeof part.text === 'string' ? part.text : ''))
    .filter((t) => t !== '')
    .join('\n');
  return text === '' ? null : text;
}

/**
 * TE-S05：从 pi 工具结果提取 details 字段透传（保留原值，不解析）。
 * 仅当 details 是有效值（非 undefined / 非 null）时返回；其余情况返回 undefined
 * 让上层判定省略字段（JSON omit 语义，向后兼容）。
 */
function extractToolResultDetails(result: unknown): unknown {
  if (!isRecord(result)) return undefined;
  if (!('details' in result)) return undefined;
  const details = (result as Record<string, unknown>).details;
  if (details === undefined || details === null) return undefined;
  return details;
}

/**
 * 归一化命令上报扩展的载荷（CV-S08）：{ commands: [...] } → 纯数据数组。
 * 载荷非法（非对象/commands 非数组）返回 null（静默忽略，上层维持降级清单）；
 * 条目缺 name 或 source 非字符串时跳过该条；description 非 string 归一为 null。
 */
function extractReportedSlashCommands(raw: unknown): PiReportedSlashCommand[] | null {
  if (!isRecord(raw) || !Array.isArray(raw.commands)) {
    return null;
  }
  const commands: PiReportedSlashCommand[] = [];
  for (const item of raw.commands) {
    if (!isRecord(item) || typeof item.name !== 'string' || item.name === '') continue;
    if (typeof item.source !== 'string') continue;
    commands.push({
      name: item.name,
      description: typeof item.description === 'string' ? item.description : null,
      source: item.source,
    });
  }
  return commands;
}

/**
 * 归一化问卷请求载荷（Path 2 ask_user_question）：扩展侧
 * `{ requestId, questions, timeoutMs }` → 结构校验后的纯数据。
 *
 * 载荷非法（非对象 / requestId 空 / questions 非非空数组 / timeoutMs 非正数）
 * 返回 null —— 静默忽略，不投递半成品问卷（宁可不弹，也不弹一个残缺面板）。
 * questions 内部结构不再深校验：schema 已在扩展侧（TypeBox）与工具层兜过，
 * 且面板自身对未知字段按可选项渲染。
 */
function extractAskUserRequest(
  raw: unknown,
): { requestId: string; questions: AskUserQuestionItem[]; timeoutMs: number } | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.requestId !== 'string' || raw.requestId === '') return null;
  if (!Array.isArray(raw.questions) || raw.questions.length === 0) return null;
  if (typeof raw.timeoutMs !== 'number' || !Number.isFinite(raw.timeoutMs) || raw.timeoutMs <= 0) {
    return null;
  }
  return {
    requestId: raw.requestId,
    questions: raw.questions as AskUserQuestionItem[],
    timeoutMs: raw.timeoutMs,
  };
}

/**
 * goal 接入载荷提取（三个通道共用的防御性归一）。
 *
 * 沿用 extractAskUserRequest 的口径：**非法载荷一律返回 null 静默丢弃**，不崩不投递。
 * 这些数据来自扩展侧总线，属跨信任边界输入。
 */

/** goal:status —— pi-goal 的紧凑状态串（text 可为 undefined = 清除徽标）。 */
function extractGoalStatusPayload(raw: unknown): PiGoalStatusPayload | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.key !== 'string' || raw.key === '') return null;
  if (raw.text !== undefined && typeof raw.text !== 'string') return null;
  return { key: raw.key, text: raw.text as string | undefined };
}

/** goal-ui:notify —— pi-goal 的状态播报。 */
function extractGoalNotifyPayload(raw: unknown): PiGoalNotifyPayload | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.message !== 'string' || raw.message === '') return null;
  const level = raw.level;
  if (level !== 'info' && level !== 'warning' && level !== 'error') return null;
  return { message: raw.message, level };
}

/** goal-ui:request —— pi-goal 请求用户裁决（confirm / input / editor / select）。 */
function extractGoalUiRequestPayload(raw: unknown): PiGoalUiRequestPayload | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.requestId !== 'string' || raw.requestId === '') return null;
  const kind = raw.kind;
  if (kind !== 'confirm' && kind !== 'input' && kind !== 'editor' && kind !== 'select') return null;
  if (typeof raw.title !== 'string') return null;
  if (typeof raw.message !== 'string') return null;
  if (typeof raw.timeoutMs !== 'number' || !Number.isFinite(raw.timeoutMs) || raw.timeoutMs <= 0) {
    return null;
  }
  const placeholder = typeof raw.placeholder === 'string' ? raw.placeholder : undefined;
  const options = Array.isArray(raw.options)
    ? raw.options.filter((item): item is string => typeof item === 'string')
    : undefined;
  return {
    requestId: raw.requestId,
    kind,
    title: raw.title,
    message: raw.message,
    ...(placeholder !== undefined ? { placeholder } : {}),
    ...(options !== undefined ? { options } : {}),
    timeoutMs: raw.timeoutMs,
  };
}

/** 子代理终态（pi-subagents `AgentRecord.status`：completed/steered/aborted/stopped/error） */
const SUBAGENT_TERMINAL_STATUSES: ReadonlySet<string> = new Set([
  'completed',
  'steered',
  'aborted',
  'stopped',
  'error',
]);

/** 从原始事件里取 agentId（活动事件用；取不到返回 null） */
function extractAgentId(raw: unknown): string | null {
  const payload = (raw ?? {}) as { id?: unknown; agentId?: unknown };
  if (typeof payload.id === 'string' && payload.id !== '') return payload.id;
  if (typeof payload.agentId === 'string' && payload.agentId !== '') return payload.agentId;
  return null;
}

/**
 * 映射 pi-subagents 扩展事件 → SubagentService.ingest 入参（wu-06）。
 * - subagents:created → status='queued'（首次建档）
 * - subagents:started → status='running'（推进状态机）
 * - subagents:completed → status='completed' + result + usage（按 tokens 转换）
 * - subagents:failed：按 payload.status 子状态映射：
 *   error → 'failed'；stopped/aborted → 'stopped'（统一终态语义）
 */
function mapSubagentExtensionEvent(
  channel: string,
  raw: unknown,
): SubagentAdapterEvent {
  const payload = (raw ?? {}) as {
    id?: unknown;
    type?: unknown;
    description?: unknown;
    status?: unknown;
    result?: unknown;
    error?: unknown;
    tokens?: unknown;
  };
  const agentId = typeof payload.id === 'string' && payload.id !== '' ? payload.id : '';
  const agentType = typeof payload.type === 'string' ? payload.type : undefined;
  const description = typeof payload.description === 'string' ? payload.description : undefined;
  const errorMessage = typeof payload.error === 'string' && payload.error !== '' ? payload.error : undefined;
  const resultText = typeof payload.result === 'string' && payload.result !== '' ? payload.result : undefined;
  let status: SubagentAdapterEvent['status'];
  if (channel === 'subagents:created') {
    status = 'queued';
  } else if (channel === 'subagents:started') {
    status = 'running';
  } else if (channel === 'subagents:completed') {
    status = 'completed';
  } else {
    // subagents:failed（status: error/stopped/aborted → 映射为失败/停止）
    const subStatus = typeof payload.status === 'string' ? payload.status : 'error';
    status = subStatus === 'stopped' || subStatus === 'aborted' ? 'stopped' : 'failed';
  }
  const event: SubagentAdapterEvent = {
    agentId,
    status,
  };
  if (agentType !== undefined) event.agentType = agentType;
  if (description !== undefined) event.description = description;
  if (resultText !== undefined) event.result = resultText;
  if (errorMessage !== undefined) event.error = errorMessage;
  if (isRecord(payload.tokens)) {
    const t = payload.tokens as { input?: unknown; output?: unknown };
    if (typeof t.input === 'number' && typeof t.output === 'number') {
      event.usage = { inputTokens: t.input, outputTokens: t.output };
    }
  }
  return event;
}
