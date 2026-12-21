import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

import {
  createAgentSession,
  DefaultResourceLoader,
  ProjectTrustStore,
  SessionManager,
  SettingsManager,
  type AgentSession,
  type CreateAgentSessionOptions,
} from '@earendil-works/pi-coding-agent';

import { askUserQuestionExtension, canvasHintExtension, createForgeUiContext, createMemoryBridgeExtension, goalBridgeExtension, slashCommandReporterExtension, suggestNextStepsExtension } from '@forge/extensions';
import type { ExtraSystemBlocksProvider, MemoryBridgeReader, MemoryScope, MemoryToolPort } from '@forge/extensions';
import type { InlineExtension } from '@earendil-works/pi-coding-agent';

import type {
  MinimalPiSession,
  PiAgentSessionFactoryOptions,
} from './piConversationAdapter.ts';
import { resolvePiAgentDir, resolveProjectSessionDir, forgePiSessionId } from './piSessionPaths.ts';
import { resolvePiModel } from './piModelResolver.ts';

export interface PiSessionHandle {
  sessionFile: string | undefined;
  /** cross-extension-rpc 通道：向 pi-subagents 扩展发终止请求并等回复信封 */
  stopSubagent(agentId: string): Promise<void>;
}

export interface CreatePiAgentSessionFactoryOptions {
  agentDir?: string;
  /** pi models.json 路径（生产由 createForgeCore 注入 <agentDir>/models.json），用于模型字符串解析 */
  modelsPath?: string;
  /**
   * 项目信任判定（CV-TRUST-01）：会话创建 / 预热加载项目资源（.pi 扩展、项目 settings、
   * 项目包）前的信任门。生产由 createForgeCore 注入组合判定
   * （pi 持久决策 ∨ trustOnce 会话内放行）；未注入时缺省按 pi 信任存储判定
   * （get(cwd) === true，未决/拒绝/异常一律视为未信任——安全默认）。
   */
  projectTrustedFor?: (cwd: string) => boolean;
  /**
   * 子 agent 扩展事件总线（pi-subagents 在 pi.events 上的生命周期事件）。
   * 注入时：所有会话共享同一总线，扩展可观察到全部会话。
   * 未注入时：每会话创建独立总线（事件归组隔离）。
   */
  eventBus?: SubagentEventBus;
  /**
   * 跨扩展 RPC stop 回复超时（毫秒）。默认 10 秒；超时 reject 后由上层
   * SubagentService.stop 的「重试恰一次 → 5000」路径收敛，避免通道无响应时
   * 终止请求永久挂起。测试注入小窗口验证。
   */
  stopRpcTimeoutMs?: number;
  /**
   * 会话 → 记忆作用域（FORGE-005 / P1b，契约 §3.6.3）。
   *
   * 入参是 **forge 会话 ID**（不是 pi 的 `forge-<id>` 形式）：宿主按
   * `SessionRecord.kind/botId/topicId` 解析到具体 `MEMORY.md`。
   * 未注入 = 不装 memoryBridge（默认关闭，保旧调用兼容；pi-memory 在 P3 前仍在，
   * 此时普通会话没有记忆注入（P3c 起 pi-memory 已全局过滤）。
   */
  memoryScopeFor?: (sessionId: string) => MemoryScope | null | undefined;
  /**
   * 记忆读取端口（FORGE-005 / P1b）。生产 = P1a `MemoryStore`（`read(scope)`）。
   *
   * 与 `memoryScopeFor` 成对：只配一个不装扩展（半套配置等于不知道读哪里）。
   * 解析与读盘都走 `@forge/core`，扩展层不再自带 Markdown 解析（P1b 返工口径）。
   */
  memoryRead?: MemoryBridgeReader;
  /**
   * 记忆写端口（FORGE-008 / P2c，契约 §3.6.4）。生产 = P1a `MemoryStore`。
   *
   * 配了才注册 `remember/forget/recall` 三个模型工具；不配 = 只有注入、模型不能写
   * （半套配置会让模型看得到记忆却改不了，像 bug）。
   * 作用域仍由宿主锁死（`memoryScopeFor`），模型入参里没有 scope。
   */
  memoryWrite?: MemoryToolPort;
  /**
   * 附加系统块来源（P4a：群话题的管理员身份块 / 群公告 / 工作目录约定）。
   *
   * 回调而非静态数组：群公告随时会改，静态数组会把内容冻结在建会话那一刻。
   */
  extraSystemBlocks?: ExtraSystemBlocksProvider;
}

/** 子 agent 扩展事件总线最小接口（forge-core / pi-subagents 都按此订阅） */
export interface SubagentEventBus {
  emit(channel: string, data: unknown): void;
  on(channel: string, handler: (data: unknown) => void): () => void;
}

type PiAgentSessionRuntimeFactory = (request: FactoryOptions) => Promise<{
  session: AgentSession & { setThinkingLevel(level: string): Promise<void> };
  dispose: () => void;
  /** 子 agent 扩展事件总线（lease 暴露供适配器订阅生命周期事件） */
  events: SubagentEventBus;
  /** 子 agent 句柄（暴露 sessionFile + cross-extension-rpc stop 通道） */
  handle: PiSessionHandle;
}>;

interface FactoryOptions extends PiAgentSessionFactoryOptions {
  sessionId?: string;
}

/** 创建默认子 agent 事件总线（per-session 独立总线） */
function createDefaultSubagentEventBus(): SubagentEventBus {
  const handlers = new Map<string, Set<(data: unknown) => void>>();
  return {
    emit(channel: string, data: unknown): void {
      for (const handler of [...(handlers.get(channel) ?? [])]) handler(data);
    },
    on(channel: string, handler: (data: unknown) => void): () => void {
      let set = handlers.get(channel);
      if (set === undefined) {
        set = new Set();
        handlers.set(channel, set);
      }
      set.add(handler);
      return () => set.delete(handler);
    },
  };
}

/** stop RPC 回复默认超时：10 秒（通道无响应时 reject，上层走重试→5000） */
export const DEFAULT_STOP_RPC_TIMEOUT_MS = 10_000;

/**
 * 扩展清单过滤（主会话 loader 的 `extensionsOverride`，纯函数便于单测）。
 *
 * - `rpiv-ask-user-question`：forge 有自建同名工具，屏蔽插件本体防「先注册者胜」的薛定谔状态（契约 §5）。
 * - `pi-memory`：已退出（契约 §3.6.6）。老用户 settings.json 里残留的旧包仍会被 loader 加载，
 *   不过滤就是双份记忆注入 + 暴露旧 `memory_*` 工具。所有会话一律过滤，不写用户 settings.json。
 */
export function filterForgeExtensions<T extends { path: string }>(extensions: readonly T[]): T[] {
  return extensions.filter(
    (ext) => !ext.path.includes('rpiv-ask-user-question') && !ext.path.includes('pi-memory'),
  );
}

/**
 * pi 信任存储口径的项目信任判定（CV-TRUST-01 的缺省实现）。
 * 决策来源 = pi ProjectTrustStore（agentDir 下 trust.json）——与 TrustAskDialog /
 * project/setTrust 写入的是同一份权威存储，UI 决策即会话/预热资源加载的门。
 * null（从未询问）、false（拒绝）、存储异常一律按未信任处理：加载项目资源前必须显式信任。
 * 子目录继承由 ProjectTrustStore 自带（父目录信任后子目录放行）。
 */
export function resolveProjectTrustedForPi(cwd: string, agentDir?: string): boolean {
  try {
    const store = new ProjectTrustStore(resolvePiAgentDir(agentDir));
    return store.get(cwd) === true;
  } catch {
    return false;
  }
}

/**
 * 构建 cross-extension-rpc 终止通道：
 * 1. 申请 requestId → emit('subagents:rpc:stop', { requestId, agentId })
 * 2. 订阅 reply channel → 收到 { success: true } resolve / { success: false, error } reject
 * 3. 超时无回复 → reject（扩展缺失/事件丢失时终止请求不得永久挂起）
 * 通道缺失（无 bus）时返回的 stopSubagent 直接 reject，保持上层 1002/5000 语义。
 */
function createStopSubagent(
  bus: SubagentEventBus | undefined,
  timeoutMs: number = DEFAULT_STOP_RPC_TIMEOUT_MS,
): (agentId: string) => Promise<void> {
  return (agentId: string): Promise<void> => {
    if (bus === undefined) {
      return Promise.reject(new Error('终止通道不可用'));
    }
    return new Promise<void>((resolve, reject) => {
      const requestId = randomUUID();
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        off();
        reject(new Error(`终止请求超时（${timeoutMs}ms 无回复）`));
      }, timeoutMs);
      const off = bus.on(`subagents:rpc:stop:reply:${requestId}`, (raw) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        off();
        const reply = raw as { success?: boolean; error?: string } | null;
        if (reply !== null && typeof reply === 'object' && reply.success === true) {
          resolve();
        } else {
          const message = reply !== null && typeof reply === 'object' && typeof reply.error === 'string'
            ? reply.error
            : '终止失败';
          reject(new Error(message));
        }
      });
      bus.emit('subagents:rpc:stop', { requestId, agentId });
    });
  };
}

/**
 * 构建 cross-extension-rpc **spawn** 通道（FORGE-016 / P4a）。
 *
 * 与 `createStopSubagent` 对称：
 * 1. 申请 requestId → emit('subagents:rpc:spawn', { requestId, type, prompt, options })
 * 2. 订阅 reply channel `subagents:rpc:spawn:reply:<requestId>` →
 *    收到 { success: true, data: { id } } resolve / { success: false, error } reject
 * 3. 超时无回复 → reject（扩展缺失/事件丢失时派活不得永久挂起）
 *
 * **回执里的 id 字段是 `data.id`**（不是 agentId）——这是 pi-subagents 的实际形状，
 * 写错会拿到 undefined 的 agentId，后续事件全归不了组。
 */
export function createSpawnSubagent(
  bus: SubagentEventBus | undefined,
  timeoutMs: number = DEFAULT_SPAWN_RPC_TIMEOUT_MS,
): (request: SpawnRpcRequest) => Promise<string> {
  return (request: SpawnRpcRequest): Promise<string> => {
    if (bus === undefined) {
      return Promise.reject(new Error('派活通道不可用'));
    }
    return new Promise<string>((resolve, reject) => {
      const requestId = randomUUID();
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        off();
        reject(new Error(`派活回执超时（${timeoutMs}ms 无回复）`));
      }, timeoutMs);
      const off = bus.on(`subagents:rpc:spawn:reply:${requestId}`, (raw) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        off();
        const reply = raw as { success?: boolean; error?: string; data?: { id?: unknown } } | null;
        if (reply !== null && typeof reply === 'object' && reply.success === true) {
          const id = reply.data?.id;
          if (typeof id === 'string' && id !== '') {
            resolve(id);
          } else {
            reject(new Error('派活回执缺少 agent id'));
          }
          return;
        }
        const message =
          reply !== null && typeof reply === 'object' && typeof reply.error === 'string'
            ? reply.error
            : '派活失败';
        reject(new Error(message));
      });
      bus.emit('subagents:rpc:spawn', {
        requestId,
        type: request.type,
        prompt: request.prompt,
        options: request.options,
      });
    });
  };
}

/** spawn RPC 入参 */
export interface SpawnRpcRequest {
  /** pi-subagents 的 agent 类型（= `bot-<botId>`） */
  type: string;
  /** 成员 prompt */
  prompt: string;
  /** pi-subagents 的 SpawnOptions */
  options: Record<string, unknown>;
}

/** spawn 回执超时（默认 30 秒） */
export const DEFAULT_SPAWN_RPC_TIMEOUT_MS = 30_000;

/** pi-subagents 的 agent 概览（`rpc:list` 的返回项） */
export interface SubagentInfo {
  id: string;
  type?: string;
  status?: string;
  /** 创建时间（queued 记录只有它，没有 startedAt） */
  createdAt?: number;
  startedAt?: number;
  sessionFile?: string;
}

/**
 * 构建 cross-extension-rpc **list** 通道（P4a：spawn 回执超时后对账收编）。
 *
 * 回 `{ success: true, data: { agents: [...] } }`；失败 reject。
 */
export function createListSubagents(
  bus: SubagentEventBus | undefined,
  timeoutMs: number = DEFAULT_SPAWN_RPC_TIMEOUT_MS,
): () => Promise<SubagentInfo[]> {
  return (): Promise<SubagentInfo[]> => {
    if (bus === undefined) {
      return Promise.reject(new Error('派活通道不可用'));
    }
    return new Promise<SubagentInfo[]>((resolve, reject) => {
      const requestId = randomUUID();
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        off();
        reject(new Error(`派活对账超时（${timeoutMs}ms 无回复）`));
      }, timeoutMs);
      const off = bus.on(`subagents:rpc:list:reply:${requestId}`, (raw) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        off();
        const reply = raw as { success?: boolean; error?: string; data?: { agents?: unknown } } | null;
        if (reply !== null && typeof reply === 'object' && reply.success === true) {
          const agents = reply.data?.agents;
          resolve(Array.isArray(agents) ? (agents as SubagentInfo[]) : []);
          return;
        }
        const message =
          reply !== null && typeof reply === 'object' && typeof reply.error === 'string'
            ? reply.error
            : '派活对账失败';
        reject(new Error(message));
      });
      bus.emit('subagents:rpc:list', { requestId });
    });
  };
}

/**
 * 为单个会话创建 memoryBridge 扩展（FORGE-005 / P1b，契约 §3.6.3）。
 *
 * 返回 `undefined` = 不装该扩展（宿主没配 `memoryScopeFor` / `memoryRead`）。扩展实例是
 * **每会话一份**：`extensionFactories` 在每次 `factory(request)` 里新建，故这里可以
 * 把该会话的 forge ID 闭包进去，不必依赖运行时反查。
 *
 * @param options 工厂选项（只读 `memoryScopeFor` / `memoryRead`）
 * @param forgeSessionId 本会话的 forge 会话 ID（`SessionRecord.sessionId`）
 */
export function createSessionMemoryBridge(
  options: Pick<
    CreatePiAgentSessionFactoryOptions,
    'memoryScopeFor' | 'memoryRead' | 'memoryWrite' | 'extraSystemBlocks'
  >,
  forgeSessionId: string,
): InlineExtension | undefined {
  const resolver = options.memoryScopeFor;
  const reader = options.memoryRead;
  const hasExtra = options.extraSystemBlocks !== undefined;
  if (resolver === undefined || reader === undefined) {
    // 没配记忆端口时仍可只装附加块（群话题身份块不依赖记忆）
    if (!hasExtra) return undefined;
    return createMemoryBridgeExtension({
      scopeFor: undefined,
      read: undefined,
      extraSystemBlocks: options.extraSystemBlocks,
    });
  }
  return createMemoryBridgeExtension({
    scopeFor: (piSessionId: string) => {
      // pi 侧会话 ID 是 `forge-<forgeSessionId>`（piSessionPaths.forgePiSessionId）；
      // 宿主的 scope 解析器只认 forge 会话 ID（= SessionRecord.sessionId），故剥前缀。
      // 前缀对不上（理论上不该发生）时回落到建会话时闭包进来的那个 ID。
      const forgeId = piSessionId.startsWith(PI_SESSION_ID_PREFIX)
        ? piSessionId.slice(PI_SESSION_ID_PREFIX.length)
        : forgeSessionId;
      return resolver(forgeId) ?? null;
    },
    read: reader,
    // 写端口有才注册 remember/forget/recall（FORGE-008 / P2c）
    ...(options.memoryWrite !== undefined ? { write: options.memoryWrite } : {}),
    ...(options.extraSystemBlocks !== undefined
      ? { extraSystemBlocks: options.extraSystemBlocks }
      : {}),
  });
}

/** pi 会话文件名前缀（与 piSessionPaths.forgePiSessionId 的 `forge-` 一致） */
const PI_SESSION_ID_PREFIX = 'forge-';

export function createPiAgentSessionFactory(
  options: CreatePiAgentSessionFactoryOptions = {},
): PiAgentSessionRuntimeFactory {
  const stopRpcTimeoutMs = options.stopRpcTimeoutMs ?? DEFAULT_STOP_RPC_TIMEOUT_MS;
  const factory: PiAgentSessionRuntimeFactory = async (request) => {
    const cwd = request.cwd ?? process.cwd();
    const agentDir = resolvePiAgentDir(options.agentDir);
    const sessionDir = resolveProjectSessionDir(cwd, agentDir);
    // piSessionId = forge-<forgeSessionId>（建/读/删共用 piSessionPaths 单一定义源，
    // 非法 ID 早失败，避免建出删除时无法定位的文件）
    const forgeSessionId = request.sessionId ?? crypto.randomUUID().replace(/-/g, '');
    const piSessionId = forgePiSessionId(forgeSessionId);

    // 模型字符串解析为 pi Model（失败则抛稳定错误）。
    // 必须排在任何磁盘写入之前：模型解析是这条链路上最便宜的早失败点，而
    // SessionManager.create + 手写 header 都会落盘。旧实现先写 header 再解析模型，
    // 于是「模型未配置或不可用」之后 agent 目录里多出一个只有 header 的
    // forge-<id>.jsonl（约 154 字节）——pi 不认它是一个真会话，下次打开该会话
    // 会报「会话历史文件已损坏」，把一个可自愈的模型错误变成看起来像数据损坏的死结。
    let resolvedModel: CreateAgentSessionOptions['model'] | undefined;
    if (typeof request.model === 'string') {
      resolvedModel = await resolvePiModel(request.model, options.modelsPath);
    } else if (request.model !== undefined) {
      resolvedModel = request.model as CreateAgentSessionOptions['model'];
    }

    const sessionFile = path.join(sessionDir, `${piSessionId}.jsonl`);
    const manager = fs.existsSync(sessionFile)
      ? SessionManager.open(sessionFile, sessionDir)
      : SessionManager.create(cwd, sessionDir);
    if (!fs.existsSync(sessionFile)) {
      const header = {
        type: 'session',
        version: 3,
        id: piSessionId,
        timestamp: new Date().toISOString(),
        cwd,
      };
      // pi 1.8 起 SessionManager.open/create 不再代建 session 目录（改到 pi 自己首次
      // 写会话文件时）。这里仍由 forge 手写 header，必须先确保父目录存在，否则
      // writeFileSync 直接 ENOENT，建会话整条链路断掉（0.84 无此问题）。
      fs.mkdirSync(sessionDir, { recursive: true });
      fs.writeFileSync(sessionFile, `${JSON.stringify(header)}\n`, 'utf8');
    }
    manager.setSessionFile(sessionFile);

    // P1-C：模型字符串解析为 pi Model 后注入新会话；解析失败抛稳定错误
    const createOptions: CreateAgentSessionOptions = {
      agentDir,
      cwd,
      sessionManager: manager,
    };
    if (resolvedModel !== undefined) {
      createOptions.model = resolvedModel;
    }
    // MP-S05：创建会话时应用生效思考级别（pi 内部按模型能力 clamp 就近收敛）
    if (typeof request.thinkingLevel === 'string' && request.thinkingLevel !== '') {
      createOptions.thinkingLevel = request.thinkingLevel as CreateAgentSessionOptions['thinkingLevel'];
    }

    // wu-06 总线桥接：把本会话的子 agent 总线注入 pi 扩展加载
    // （DefaultResourceLoader eventBus → loadExtensions → 扩展拿到的 pi.events），
    // 使 pi-subagents 的 subagents:* 生命周期事件与 cross-extension-rpc stop
    // 真正到达 forge。不注入则 pi 内部自建总线，forge 永远收不到扩展事件。
    // 装配与 createAgentSession 默认路径一致（cwd/agentDir/settingsManager），
    // 仅多传 eventBus，扩展发现逻辑（settings packages 等）不变。
    // CV-S08：同时经 extensionFactories 装载命令上报扩展（slash-commands:reported
    // 与 subagents:* 同构，session_start 时上报三类斜杠命令清单）。
    const subagentEventBus: SubagentEventBus = options.eventBus ?? createDefaultSubagentEventBus();
    // CV-TRUST-01：信任门禁接入执行链——未信任项目不加载项目资源（.pi/extensions
    // 经 jiti 编译执行，等价于主进程任意代码）。决策来自 UI 信任询问（见上注释）。
    const projectTrustedFor =
      options.projectTrustedFor ?? ((c: string) => resolveProjectTrustedForPi(c, agentDir));
    const settingsManager = SettingsManager.create(cwd, agentDir, {
      projectTrusted: projectTrustedFor(cwd),
    });
    // FORGE-005 / P1b：本会话的 memoryBridge（未配 memoryScopeFor 时为 undefined）
    const memoryBridge = createSessionMemoryBridge(options, forgeSessionId);
    const resourceLoader = new DefaultResourceLoader({
      cwd,
      agentDir,
      settingsManager,
      eventBus: subagentEventBus,
      // CV-S08：命令上报扩展（slash-commands:reported）。
      // Path 2（ask_user_question 自建内置扩展，契约见 docs/plan/ask-user-question-contract.md）：
      // 与 rpiv 插件工具同名，靠下方 extensionsOverride 屏蔽插件本体，二者不共存。
      extensionFactories: [
        slashCommandReporterExtension,
        askUserQuestionExtension,
        suggestNextStepsExtension,
        canvasHintExtension,
        goalBridgeExtension,
        // FORGE-005 / P1b：常驻记忆注入（未配 memoryScopeFor 时不装 = 旧行为不变）
        ...(memoryBridge === undefined ? [] : [memoryBridge]),
      ],
      // 冲突处置（契约 §5 / 计划 §3.5）：agent 目录 settings.json 的 packages
      // 含 @juicesharp/rpiv-ask-user-question，DefaultResourceLoader.reload() 会经
      // packageManager.resolve() 把它也加载进来并注册同名 ask_user_question。
      // pi 的统一工具命名优先级的规则是「先注册者胜」但加载顺序无保证（runner.js:280），
      // 会出现「有时自建生效、有时插件生效」的薛定谔状态。
      // 这里在内存里直接过滤掉该扩展——纯代码，不写用户 settings.json；
      // 只屏蔽这一个包，pi-subagents / rpiv-todo 不受影响（TodoPanel 不回归）；
      // 系统 pi CLI 是另一个宿主，照常加载插件，左右分栏不受影响。
      extensionsOverride: (base) => ({
        ...base,
        extensions: filterForgeExtensions(base.extensions),
      }),
    });
    await resourceLoader.reload();
    createOptions.resourceLoader = resourceLoader;
    createOptions.settingsManager = settingsManager;

    const result = await createAgentSession(createOptions);

    // 真实 AgentSession.setThinkingLevel 为同步方法，而上层合约（MinimalPiSession）
    // 需要 async 形式的思考级别设置；用 Proxy 仅包装该方法为 Promise，其余能力
    // （prompt/subscribe/abort/setModel/getContextUsage/compact/modelRuntime 等）原样委托。
    const rawSession = result.session;

    // wu-06：绑定扩展运行时并触发 session_start（pi 宿主 TUI/RPC 模式创建会话后
    // 均如此；不绑定则 session_start 不发射）。pi-subagents 的跨扩展 RPC 处理器
    // （subagents:rpc:*）与会话级调度器都在 session_start 中注册，缺失时 forge 的
    // 终止 RPC 与扩展侧会话级行为永远不会激活。
    //
    // uiContext（2026-10-10 goal 接入）：此前**不传** uiContext，pi 回落到
    // `noOpUIContext`（pi-coding-agent/dist/core/extensions/runner.js:88）——
    // `confirm` 恒返回 false、`notify`/`setStatus` 空实现。对无 UI 依赖的扩展无影响，
    // 但会让 pi-goal 彻底不可用：替换未完成目标时确认框恒 false ⇒ 静默拒绝且无提示
    // （pi-goal commands.ts:59），且全部状态通知丢失（用户看不到进度/预算耗尽）。
    // 现传入真实实现：交互转发到会话事件总线由 renderer 渲染，回填后 resolve。
    // 详见 docs/plan/goal-integration-20261010101023.md。
    const goalUi = createForgeUiContext({ bus: subagentEventBus });
    try {
      await rawSession.bindExtensions({
        mode: 'rpc',
        uiContext: goalUi.ui,
        onError: (err) => {
          console.warn(
            `[createPiAgentSessionFactory] extension error (${err.extensionPath}) on ${err.event}: ${err.error}`,
          );
        },
      });
    } catch (err) {
      // 绑定失败不阻断会话创建（降级为扩展会话级行为不可用，事件仍可桥接）
      console.warn('[createPiAgentSessionFactory] bindExtensions failed', err);
    }
    const session = new Proxy(rawSession, {
      get(target, prop, receiver) {
        if (prop === 'setThinkingLevel') {
          return (level: string) => {
            target.setThinkingLevel(level as AgentSession['thinkingLevel']);
            return Promise.resolve();
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }) as AgentSession & { setThinkingLevel(level: string): Promise<void> };

    const stopSubagent = createStopSubagent(subagentEventBus, stopRpcTimeoutMs);

    return {
      session,
      // goalUi.dispose 必须先跑：它会把所有等待中的 UI 请求按缺省值收敛，
      // 否则 pi-goal 的 confirm/input await 会随会话销毁悬挂。
      dispose: () => {
        goalUi.dispose();
        rawSession.dispose();
      },
      events: subagentEventBus,
      handle: {
        get sessionFile() {
          return rawSession.sessionFile;
        },
        stopSubagent,
      },
    };
  };

  return factory;
}

/**
 * 预热 pi 扩展加载缓存（首条消息卡顿修复）。
 *
 * 会话工厂冷启动时 resourceLoader.reload() 经 jiti 现场编译 settings.packages 全部
 * npm 扩展（实测本机 10 个包 3~9s），同步占用 Electron 主进程事件循环 → 全 app IPC
 * 延迟、会话树刷新延迟。pi 扩展模块缓存按 cwd 记忆（进程内 Map），预热后同 cwd
 * 工厂 reload 仅需 ~100ms。在 project.opened 时对项目 cwd 后台预热，把冷编译
 * 从首条消息发送路径挪到打开项目时。
 * 同 cwd 只预热一次；失败仅告警（预热不能影响正常工厂创建）。
 * 已知边界：pi 缓存按 cwd 记忆，切换预热另一个项目会使上一项目缓存失效
 * （多项目轮流首发仍可能冷启动一次）。
 */
const warmedCwds = new Set<string>();
const warmingCwds = new Map<string, Promise<void>>();

export function warmPiResourceLoader(
  cwd: string,
  agentDir?: string,
  projectTrustedFor?: (cwd: string) => boolean,
): Promise<void> {
  if (warmedCwds.has(cwd)) return Promise.resolve();
  // CV-TRUST-01：未信任项目不预热——预热经 jiti 编译执行项目扩展，必须在信任决策
  // 之后。boot 门闩前的预热（main.ts 用 store 最近项目触发）发生在任何信任询问之前，
  // 此门是「打开过恶意仓库后每次启动都在信任窗前执行其代码」的堵点。
  // 不进 warmedCwds：用户随后点「信任」后仍可正常触发预热。
  // 已知取舍：trustOnce（会话内放行）用户若注入组合判定可预热；缺省 pi store 口径下
  // 「仅本次信任」的项目跳过预热，仅首条消息冷启动慢（功能不受影响）。
  const trusted = projectTrustedFor?.(cwd) ?? resolveProjectTrustedForPi(cwd, agentDir);
  if (!trusted) {
    console.log(`[warmup] 项目未信任，跳过扩展预热（cwd=${cwd}）`);
    return Promise.resolve();
  }
  const inFlight = warmingCwds.get(cwd);
  if (inFlight !== undefined) return inFlight;
  const run = (async () => {
    try {
      const dir = resolvePiAgentDir(agentDir);
      const settingsManager = SettingsManager.create(cwd, dir, { projectTrusted: true });
      const resourceLoader = new DefaultResourceLoader({ cwd, agentDir: dir, settingsManager });
      await resourceLoader.reload();
      warmedCwds.add(cwd);
    } catch (err) {
      console.warn(`[createPiAgentSessionFactory] 扩展加载预热失败 (cwd=${cwd})`, err);
    } finally {
      warmingCwds.delete(cwd);
    }
  })();
  warmingCwds.set(cwd, run);
  return run;
}