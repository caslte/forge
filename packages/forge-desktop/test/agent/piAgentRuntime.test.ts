/**
 * FORGE-005 / P1b：pi 引擎的薄封装（desktop 层）。
 *
 * 把「pi 的会话适配器」包成 core 的 `AgentRuntime`：core 只认 `engine + capabilities +
 * adapter` 三件事，pi 的工厂、加载器、扩展都在 desktop 层，不上浮。
 *
 * v1 只有 pi 一个引擎（契约 D5），所以注册表只有一项；第三方 CLI 适配器单独立卡。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createPiAgentRuntime, createAgentRuntimeRegistry } from '../../src/agent/piAgentRuntime.ts';
import type { PiConversationAdapter } from '@forge/core';

/** 最小假 adapter（本测试只验证封装形状，不驱动会话） */
const fakeAdapter = {
  sendMessage: async () => undefined,
  loadHistory: async () => [],
  cancelStream: async () => [],
} as unknown as PiConversationAdapter;

test('U-AG-012 createPiAgentRuntime：engine=pi，能力表与 core 的 pi 一致', () => {
  const runtime = createPiAgentRuntime(fakeAdapter);
  assert.equal(runtime.engine, 'pi');
  assert.equal(runtime.adapter, fakeAdapter);
  assert.equal(runtime.capabilities.label, 'pi');
  assert.equal(runtime.capabilities.available, true);
  assert.equal(runtime.capabilities.goal, true);
  assert.equal(runtime.capabilities.todo, true);
  assert.equal(runtime.capabilities.askUser, true);
  assert.equal(runtime.capabilities.approval, true);
  assert.equal(runtime.capabilities.subagents, true);
});

test('U-AG-013 createAgentRuntimeRegistry：v1 只注册 pi 一个引擎', () => {
  const registry = createAgentRuntimeRegistry(fakeAdapter);
  assert.deepEqual(Object.keys(registry), ['pi']);
  assert.equal(registry.pi?.engine, 'pi');
});

test('U-AG-014 createAgentRuntimeRegistry：能力表是只读常量（同对象，不随调用变）', () => {
  const a = createAgentRuntimeRegistry(fakeAdapter);
  const b = createAgentRuntimeRegistry(fakeAdapter);
  assert.equal(a.pi?.capabilities, b.pi?.capabilities);
});
