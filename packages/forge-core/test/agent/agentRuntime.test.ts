/**
 * FORGE-005 / P1b：引擎端口（AgentRuntime）+ 按 sessionId 路由。
 *
 * 守护：
 * - 能力表只声明已接入引擎（v1 = pi），`agent/queryAgentList` 不返回未接入引擎；
 * - 路由按会话记录 `engine` 选 adapter，缺省 pi；
 * - 未注册的引擎 id → 明确错误（不是静默走 pi，否则第三方 CLI 会话会用错引擎跑）；
 * - 路由层对会话方法是**纯委托**（不改参数、不改返回值），
 *   所以 `ConversationService` 只换一个持有对象，行为不变；
 * - 可选能力（队列/压缩/goal/todo）按目标引擎是否实现动态挂载，
 *   目标没实现时**不挂方法**，服务层的 `=== undefined` 判据才继续有效。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  AGENT_ENGINES,
  isAgentEngineId,
  listAvailableEngines,
} from '../../src/agent/capabilities.ts';
import {
  createRoutedAgentAdapter,
  effectiveAgentEngine,
  resolveAgentRuntime,
  UnknownAgentEngineError,
} from '../../src/agent/router.ts';
import type { AgentRuntime } from '../../src/agent/runtime.ts';
import type {
  ConversationMessage,
  PiConversationAdapter,
} from '../../src/conversation/conversationService.ts';

/** 记录调用的假 adapter（只实现必需方法） */
class FakeAdapter implements PiConversationAdapter {
  calls: string[] = [];
  async sendMessage(sessionId: string, content: string): Promise<void> {
    this.calls.push(`send:${sessionId}:${content}`);
  }
  async loadHistory(sessionId: string): Promise<ConversationMessage[]> {
    this.calls.push(`history:${sessionId}`);
    return [{ role: 'user', content: 'hi', ts: '2026-12-21T00:00:00.000Z' }];
  }
  async cancelStream(sessionId: string): Promise<string[]> {
    this.calls.push(`cancel:${sessionId}`);
    return [];
  }
}

function runtime(overrides: Partial<AgentRuntime> = {}): AgentRuntime {
  return {
    engine: 'pi',
    capabilities: AGENT_ENGINES.pi,
    adapter: new FakeAdapter(),
    ...overrides,
  };
}

test('U-AG-001 能力表：v1 只有 pi 已接入，且六项能力齐全', () => {
  const engines = listAvailableEngines();
  assert.deepEqual(
    engines.map((e) => e.engine),
    ['pi'],
  );
  const pi = engines[0];
  assert.ok(pi);
  assert.equal(pi.label, 'pi');
  assert.equal(pi.goal, true);
  assert.equal(pi.todo, true);
  assert.equal(pi.askUser, true);
  assert.equal(pi.approval, true);
  assert.equal(pi.subagents, true);
});

test('U-AG-002 isAgentEngineId：只认已声明引擎，其余（含 undefined/空串）为 false', () => {
  assert.equal(isAgentEngineId('pi'), true);
  assert.equal(isAgentEngineId('claude-cli'), false);
  assert.equal(isAgentEngineId(''), false);
  assert.equal(isAgentEngineId(undefined), false);
  assert.equal(isAgentEngineId(123), false);
});

test('U-AG-003 effectiveAgentEngine：缺省/空串/空白 → pi（旧数据无 engine 字段）', () => {
  assert.equal(effectiveAgentEngine(undefined), 'pi');
  assert.equal(effectiveAgentEngine(null), 'pi');
  assert.equal(effectiveAgentEngine(''), 'pi');
  assert.equal(effectiveAgentEngine('   '), 'pi');
  assert.equal(effectiveAgentEngine('pi'), 'pi');
});

test('U-AG-004 resolveAgentRuntime：未注册引擎抛 UnknownAgentEngineError（不静默回落 pi）', () => {
  assert.throws(
    () => resolveAgentRuntime({ pi: runtime() }, { sessionId: 's1', engine: 'claude-cli' }),
    (err: unknown) =>
      err instanceof UnknownAgentEngineError && err.engine === 'claude-cli' && err.sessionId === 's1',
  );
});

test('U-AG-005 resolveAgentRuntime：同 registry 两个会话各取各自引擎', () => {
  const pi = runtime();
  const other = runtime({ engine: 'pi' });
  const registry = { pi, other };
  assert.equal(resolveAgentRuntime(registry, { sessionId: 'a', engine: 'pi' }), pi);
  assert.equal(resolveAgentRuntime(registry, { sessionId: 'b', engine: 'other' }), other);
});

test('U-AG-006 createRoutedAgentAdapter：按 engineOf 解析的引擎转发（纯委托，签名不变）', async () => {
  const piAdapter = new FakeAdapter();
  const otherAdapter = new FakeAdapter();
  const routed = createRoutedAgentAdapter({
    registry: { pi: runtime({ adapter: piAdapter }), other: runtime({ adapter: otherAdapter }) },
    engineOf: (id) => (id === 's-b' ? 'other' : 'pi'),
  });

  await routed.sendMessage('s-a', 'hello');
  await routed.sendMessage('s-b', 'world');

  assert.deepEqual(piAdapter.calls, ['send:s-a:hello']);
  assert.deepEqual(otherAdapter.calls, ['send:s-b:world']);
});

test('U-AG-007 createRoutedAgentAdapter：不注入 engineOf 时全部走 pi（v1 兼容）', async () => {
  const piAdapter = new FakeAdapter();
  const routed = createRoutedAgentAdapter({ registry: { pi: runtime({ adapter: piAdapter }) } });
  await routed.sendMessage('s-a', 'x');
  await routed.cancelStream('s-a');
  assert.deepEqual(piAdapter.calls, ['send:s-a:x', 'cancel:s-a']);
});

test('U-AG-008 createRoutedAgentAdapter：读方法同样按会话引擎路由', async () => {
  const piAdapter = new FakeAdapter();
  const otherAdapter = new FakeAdapter();
  const routed = createRoutedAgentAdapter({
    registry: { pi: runtime({ adapter: piAdapter }), other: runtime({ adapter: otherAdapter }) },
    engineOf: () => 'other',
  });
  const history = await routed.loadHistory('s-b');
  assert.equal(history.length, 1);
  assert.deepEqual(piAdapter.calls, []);
  assert.deepEqual(otherAdapter.calls, ['history:s-b']);
});

test('U-AG-009 createRoutedAgentAdapter：未注册引擎的会话 → sendMessage 抛 UnknownAgentEngineError', async () => {
  const routed = createRoutedAgentAdapter({
    registry: { pi: runtime() },
    engineOf: () => 'claude-cli',
  });
  await assert.rejects(() => routed.sendMessage('s-x', 'x'), UnknownAgentEngineError);
});

test('U-AG-010 createRoutedAgentAdapter：目标引擎未实现可选方法 → 路由层不挂该方法（服务层按 undefined 降级）', () => {
  const routed = createRoutedAgentAdapter({ registry: { pi: runtime() } });
  // FakeAdapter 只实现三个必需方法
  assert.equal(routed.compact, undefined);
  assert.equal(routed.replyAskUserQuestion, undefined);
  assert.equal(routed.getGoalStatus, undefined);
  assert.equal(routed.getTodoSnapshot, undefined);
  assert.equal(routed.getContextUsage, undefined);
  assert.equal(routed.removeQueuedMessage, undefined);
  assert.equal(routed.sendQueuedMessageNow, undefined);
});

test('U-AG-011 createRoutedAgentAdapter：目标引擎实现了可选方法 → 路由层挂上并转发', async () => {
  class FullAdapter extends FakeAdapter {
    compactCalls: string[] = [];
    async compact(sessionId: string) {
      this.compactCalls.push(sessionId);
      return { ok: true, tokensBefore: 10, tokensAfter: 5, summary: 's' };
    }
    getTodoSnapshot() {
      return { tasks: [], nextId: 1 };
    }
  }
  const full = new FullAdapter();
  const routed = createRoutedAgentAdapter({ registry: { pi: runtime({ adapter: full }) } });
  assert.equal(typeof routed.compact, 'function');
  const compacted = await routed.compact?.('s-a');
  assert.equal(compacted?.ok, true);
  assert.deepEqual(full.compactCalls, ['s-a']);
  const todo = await routed.getTodoSnapshot?.('s-a');
  assert.deepEqual(todo, { tasks: [], nextId: 1 });
});
