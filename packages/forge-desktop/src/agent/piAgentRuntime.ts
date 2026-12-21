/**
 * pi 引擎的薄封装（FORGE-005 / P1b，契约 §8.1）。
 *
 * core 的 `AgentRuntime` 只认三件事：引擎 ID、能力表、会话适配器。pi 的工厂、
 * resource loader、内联扩展全在 desktop 层（`pi/`），**不上浮到 core**——
 * 这样以后接第三方 CLI 时 core 一行不改，只多一个 desktop 适配器。
 *
 * v1 只注册 pi（契约 D5）：第三方 CLI 适配器单独立卡（12–18 人日），不进本轮。
 */
import {
  AGENT_ENGINES,
  type AgentRuntime,
  type AgentRuntimeRegistry,
  type PiConversationAdapter,
} from '@forge/core';

/**
 * 把 pi 的会话适配器包成引擎运行时。
 *
 * 能力表直接复用 core 的常量（不在这里复制一份）：两处各写一份必然漂移，
 * 而 `agent/queryAgentList` 下发给 UI 的就是这张表。
 */
export function createPiAgentRuntime(adapter: PiConversationAdapter): AgentRuntime {
  return {
    engine: 'pi',
    capabilities: AGENT_ENGINES.pi,
    adapter,
  };
}

/**
 * v1 的引擎注册表：只有 pi。
 *
 * 返回新对象（不返回模块级单例）：注册表会被路由层按会话读取，模块级单例会让
 * 测试之间的替换互相污染。
 */
export function createAgentRuntimeRegistry(
  piAdapter: PiConversationAdapter,
): AgentRuntimeRegistry {
  return {
    pi: createPiAgentRuntime(piAdapter),
  };
}
