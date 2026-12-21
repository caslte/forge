/**
 * 引擎路由（P1b，契约 §8.1）。
 *
 * 两件事：
 * 1. {@link resolveAgentRuntime}：`sessionId + engine` → 运行时；未注册引擎**抛错**。
 * 2. {@link createRoutedAgentAdapter}：把「按会话选引擎」包装成一个
 *    `PiConversationAdapter`，于是 `ConversationService` 只需把持有的 adapter 换成它，
 *    服务层一行不动（契约 §8.1「服务层不用改」）。
 *
 * 引擎来源为什么是外部解析器而不是方法参数：`ConversationService` 调用 adapter 的
 * 19 个位置都是 `this.adapter.xxx(sessionId, ...)`，**不带**引擎。给每个方法加末位
 * 参数等于改服务层 19 处签名，与「服务层不用改」相悖。改成构造期注入
 * `engineOf(sessionId)`：服务层签名零变化，引擎归属由宿主（知道 SessionRecord 的那层）
 * 提供，路由层只管查表。
 *
 * 为什么未注册引擎要抛错而不是回落 pi：静默回落会让第三方 CLI 会话用 pi 的引擎跑，
 * 用户看到的是「引擎选错了但没报错」。宁可在第一条消息就明确失败。
 */
import type { PiConversationAdapter } from '../conversation/conversationService.ts';
import type { AgentRuntime, AgentRuntimeRegistry, AgentSessionKey } from './runtime.ts';

/** 会话的引擎没有注册运行时（= 未接入的引擎 / 配置缺失） */
export class UnknownAgentEngineError extends Error {
  readonly sessionId: string;
  readonly engine: string;

  constructor(sessionId: string, engine: string) {
    super(`引擎未接入: ${engine}（会话 ${sessionId}）`);
    this.name = 'UnknownAgentEngineError';
    this.sessionId = sessionId;
    this.engine = engine;
  }
}

/** 会话生效引擎：缺省/空串 → pi（旧数据没有 engine 字段） */
export function effectiveAgentEngine(engine: string | null | undefined): string {
  if (typeof engine !== 'string' || engine.trim() === '') return 'pi';
  return engine;
}

/**
 * 解析会话运行时。
 * @throws {UnknownAgentEngineError} 该引擎没有注册运行时
 */
export function resolveAgentRuntime(
  registry: AgentRuntimeRegistry,
  key: AgentSessionKey,
): AgentRuntime {
  const engine = effectiveAgentEngine(key.engine);
  const runtime = registry[engine];
  if (runtime === undefined) throw new UnknownAgentEngineError(key.sessionId, engine);
  return runtime;
}

/** 会话 ID → 生效引擎（宿主提供；通常是 `store.getSession(id)?.engine`） */
export type AgentEngineResolver = (sessionId: string) => string | null | undefined;

export interface CreateRoutedAgentAdapterOptions {
  /** 引擎 ID → 运行时 */
  registry: AgentRuntimeRegistry;
  /**
   * 会话引擎解析器。未注入 = 全部走 pi（v1 单引擎，既有测试与调用方零改动）。
   */
  engineOf?: AgentEngineResolver;
}

/**
 * 把「多引擎」包装成单个 adapter。
 *
 * 返回类型就是 {@link PiConversationAdapter}（结构同形）：`ConversationService`
 * 的 `private readonly adapter: PiConversationAdapter` 一行不用改。
 *
 * 可选方法（队列编辑 / 压缩 / 回填 / goal / todo）按目标 adapter 是否实现动态决定：
 * 目标没实现时**不挂**该方法（而不是挂一个返回空值的实现）——服务层正是靠
 * `=== undefined` 判断「该引擎不支持此能力」，挂空实现会把「不支持」伪装成「支持但失败」。
 */
export function createRoutedAgentAdapter(
  options: CreateRoutedAgentAdapterOptions,
): PiConversationAdapter {
  const { registry, engineOf } = options;

  const pick = (sessionId: string): PiConversationAdapter =>
    resolveAgentRuntime(registry, { sessionId, engine: engineOf?.(sessionId) }).adapter;

  // 三个必需方法一律 `async`：`pick` 抛错时必须变成 rejected promise，
  // 而不是从方法体同步抛出——服务层对 adapter 的调用都在 `await` 之后，
  // 同步抛出会绕过它的错误映射（5000 兜底），变成调用方拿不到的未捕获异常。
  const routed: PiConversationAdapter = {
    async sendMessage(sessionId, content, opts) {
      await pick(sessionId).sendMessage(sessionId, content, opts);
    },
    async loadHistory(sessionId) {
      return pick(sessionId).loadHistory(sessionId);
    },
    async cancelStream(sessionId) {
      return pick(sessionId).cancelStream(sessionId);
    },
  };

  // 可选方法：逐个按「**任一**已注册引擎实现了它」决定是否挂到路由层。
  // 用独立的 `has` 判断而不是直接赋值 undefined：`verbatimModuleSyntax` 下
  // `routed.x = adapter.x` 会把 undefined 也写成自有属性，
  // 服务层的 `!== undefined` 判据就永远为真。
  // 只看 pi 一个 adapter 是错的：某能力 pi 没有、别的引擎有（或反过来）时，
  // 路由层会把「引擎 A 支持」伪装成「路由层不支持」。
  const adapters = Object.values(registry).filter(
    (r): r is AgentRuntime => r !== undefined,
  );
  const anyHas = <K extends keyof PiConversationAdapter>(method: K): boolean =>
    adapters.some((r) => typeof r.adapter[method] === 'function');

  if (anyHas('removeQueuedMessage')) {
    routed.removeQueuedMessage = async (sessionId, index) => {
      const target = pick(sessionId);
      if (typeof target.removeQueuedMessage !== 'function') {
        throw new Error(`引擎 ${effectiveAgentEngine(engineOf?.(sessionId))} 不支持队列编辑`);
      }
      return target.removeQueuedMessage(sessionId, index);
    };
  }
  if (anyHas('sendQueuedMessageNow')) {
    routed.sendQueuedMessageNow = async (sessionId, index) => {
      const target = pick(sessionId);
      if (typeof target.sendQueuedMessageNow !== 'function') {
        throw new Error(`引擎 ${effectiveAgentEngine(engineOf?.(sessionId))} 不支持队列编辑`);
      }
      return target.sendQueuedMessageNow(sessionId, index);
    };
  }
  if (anyHas('getContextUsage')) {
    routed.getContextUsage = async (sessionId) => {
      const target = pick(sessionId);
      if (typeof target.getContextUsage !== 'function') return null;
      return target.getContextUsage(sessionId);
    };
  }
  if (anyHas('compact')) {
    routed.compact = async (sessionId) => {
      const target = pick(sessionId);
      if (typeof target.compact !== 'function') {
        // 该引擎没有压缩能力：返回 ok:false 的**结果**（不是抛错），
        // 与 ConversationService 在 adapter 未实现时的降级文案同形。
        return { ok: false, message: `引擎 ${effectiveAgentEngine(engineOf?.(sessionId))} 不支持上下文压缩` };
      }
      return target.compact(sessionId);
    };
  }
  if (anyHas('replyAskUserQuestion')) {
    routed.replyAskUserQuestion = async (sessionId, requestId, payload) => {
      const target = pick(sessionId);
      if (typeof target.replyAskUserQuestion !== 'function') return false;
      return target.replyAskUserQuestion(sessionId, requestId, payload);
    };
  }
  if (anyHas('replyGoalUi')) {
    routed.replyGoalUi = async (sessionId, requestId, payload) => {
      const target = pick(sessionId);
      if (typeof target.replyGoalUi !== 'function') return false;
      return target.replyGoalUi(sessionId, requestId, payload);
    };
  }
  if (anyHas('getGoalStatus')) {
    routed.getGoalStatus = async (sessionId) => {
      const target = pick(sessionId);
      if (typeof target.getGoalStatus !== 'function') return null;
      return target.getGoalStatus(sessionId);
    };
  }
  if (anyHas('getTodoSnapshot')) {
    routed.getTodoSnapshot = async (sessionId) => {
      const target = pick(sessionId);
      if (typeof target.getTodoSnapshot !== 'function') return null;
      return target.getTodoSnapshot(sessionId);
    };
  }

  return routed;
}
