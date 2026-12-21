/**
 * 引擎端口（P1b，契约 §8.1）。
 *
 * 为什么要有这一层：`ConversationService` 现在直接持有 `PiConversationAdapter`，
 * 会话与引擎是 1:1 写死的。三线 MVP 里「会话创建时定引擎、不可换」，且以后要接
 * 第三方 CLI（单独立卡）——服务层不该知道 pi，也不该为每个新引擎改一遍。
 *
 * 设计取舍：
 * 1. `AgentRuntime.adapter` 复用既有 `PiConversationAdapter` **结构类型**，不新造一套
 *    会话方法签名。理由：这套签名已经 20+ 张 Map、14 个 RPC 方法压过一轮，重定义会
 *    让 `ConversationService` / adapter / 测试三方同时改，收益为零。
 * 2. 路由键是 `sessionId → SessionRecord.engine`，**不是**模型名或 cwd：引擎在会话创建
 *    时定死（D5），之后不可换，所以一个会话永远只属于一个引擎。
 * 3. 能力表放 `capabilities.ts`，UI 的引擎下拉与 `agent/queryAgentList` 共用同一份，
 *    避免「下拉里有、真路由时没有」的漂移。
 */
import type { AgentEngineId, AgentCapabilities } from './capabilities.ts';
import type { PiConversationAdapter } from '../conversation/conversationService.ts';

/**
 * 会话的引擎归属（路由入参）。
 *
 * 刻意不直接收 `SessionRecord`：本层只需要这两个字段，收整条记录会让
 * 「路由」与「store 形状」耦合，测试也得造一条完整会话记录。
 */
export interface AgentSessionKey {
  sessionId: string;
  /** 会话引擎；缺省/空串视为 pi（旧数据没有该字段） */
  engine?: string | null;
}

/**
 * 一个已接入引擎的运行时。
 *
 * @param engine 引擎 ID（与 {@link AgentEngineId} 同域）
 * @param capabilities 能力表（UI 据此决定显示哪些入口）
 * @param adapter 该引擎的会话适配器（实现结构同 {@link PiConversationAdapter}）
 */
export interface AgentRuntime {
  engine: AgentEngineId;
  capabilities: AgentCapabilities;
  adapter: PiConversationAdapter;
}

/** 引擎 ID → 运行时（未注册的引擎不在表里） */
export type AgentRuntimeRegistry = Partial<Record<string, AgentRuntime>>;

/**
 * 会话运行时选项（发给 adapter 的 `ConversationRuntimeOptions` 的超集）。
 *
 * 多带一个 `engine`：路由层据此选 adapter，但**不会**把它透传给底层 adapter
 * （pi 的 adapter 不认识这个字段，透传只会让运行时选项漂移）。
 */
export interface AgentRuntimeOptions {
  sessionId?: string;
  cwd?: string;
  model?: string;
  engine?: string | null;
}
