/**
 * FORGE-005 / P1b：工厂接线 + 生产装配集成（契约 §3.6.3 / §8.1）。
 *
 * 这是「生产默认工厂路径下扩展确实装上」那条门禁的落点：用**真实** `ForgeStore`
 * （写真实 SessionRecord/BotRecord/TopicRecord）+ **真实** `MemoryStore` + **真实**
 * `MemoryService`，走 `createForgeCore` 里同一份装配函数 `createMemoryBridgeOptions`，
 * 再交给 `createSessionMemoryBridge`（工厂里唯一装扩展的地方），最后用假 ctx 驱动
 * `before_agent_start`，断言注入的是**该会话作用域**的文件。
 *
 * 为什么不在这里起真实 pi 会话：真实会话要跑完整 loader（数秒、依赖本机包），
 * 接线正确性用「真数据 + 假 ctx」就能钉死；端到端另见 createPiAgentSessionFactory.test.ts。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ForgeStore, MemoryService, MemoryStore, type MemoryScope, type SessionRecord } from '@forge/core';

import { createSessionMemoryBridge } from '../../src/pi/createPiAgentSessionFactory.ts';
import { createMemoryBridgeOptions } from '../../src/createForgeCore.ts';

/** 一次集成夹具：真实 store + 真实记忆层 + 三种会话 */
function setup(): {
  root: string;
  memoryStore: MemoryStore;
  writeMemory: (scope: MemoryScope, content: string) => void;
  options: ReturnType<typeof createMemoryBridgeOptions>;
} {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-mem-wiring-'));
  const forgeStore = new ForgeStore(path.join(root, 'forge-store.json'));
  const memoryStore = new MemoryStore(root);
  const memoryService = new MemoryService({ store: forgeStore, memoryStore });

  const now = new Date().toISOString();
  const session = (sessionId: string, extra: Partial<SessionRecord>): SessionRecord => ({
    sessionId,
    projectPath: null,
    alias: null,
    lastActiveAt: now,
    createdAt: now,
    modelOverride: null,
    thinkingLevel: null,
    ...extra,
  });

  forgeStore.saveSession(session('s-user', { kind: 'single' }));
  forgeStore.saveSession(session('s-bot', { kind: 'bot', botId: 'b1' }));
  forgeStore.saveTopic({
    topicId: 't1',
    groupId: 'g1',
    sessionId: 's-topic',
    title: '话题',
    objective: '验证群记忆注入',
    participants: [],
    claims: [],
    state: 'open',
    createdAt: now,
    archivedAt: null,
    conclusion: null,
  });
  forgeStore.saveSession(session('s-topic', { kind: 'group-topic', topicId: 't1' }));

  const writeMemory = (scope: MemoryScope, content: string): void => {
    const resolved = memoryStore.resolve(scope);
    assert.ok(resolved.ok);
    fs.mkdirSync(path.dirname(resolved.data.filePath), { recursive: true });
    fs.writeFileSync(resolved.data.filePath, content, 'utf8');
  };

  return {
    root,
    memoryStore,
    writeMemory,
    options: createMemoryBridgeOptions({ memoryService, memoryStore }),
  };
}

/** 驱动一次 before_agent_start（pi 侧会话 ID 带 `forge-` 前缀） */
async function runBridge(
  ext: { factory: (pi: never) => void },
  sessionId: string,
): Promise<{ systemPrompt?: string }> {
  const handlers = new Map<string, (e: unknown, c: unknown) => unknown>();
  ext.factory({
    on: (name: string, handler: (e: unknown, c: unknown) => unknown) => {
      handlers.set(name, handler);
      return () => undefined;
    },
  } as never);
  const result = await handlers.get('before_agent_start')?.(
    { messageType: 'user', prompt: 'hi', systemPrompt: 'BASE' },
    {
      model: { contextWindow: 200_000 },
      sessionManager: { getSessionId: () => `forge-${sessionId}` },
    },
  );
  return (result ?? {}) as { systemPrompt?: string };
}

test('U-AG-015 生产装配：未配 memoryRead 时不产出扩展（半套配置不装）', () => {
  const { options } = setup();
  assert.equal(createSessionMemoryBridge({ memoryScopeFor: options.memoryScopeFor }, 's-user'), undefined);
});

test('U-AG-016 生产装配：普通会话注入 user 层记忆（不是 Bot/群层）', async () => {
  const { writeMemory, options } = setup();
  writeMemory({ kind: 'user' }, '- 用户层：中文回复 [id: u1; source: user]');
  writeMemory({ kind: 'bot', botId: 'b1' }, '- Bot 层：不该出现 [id: b1; source: bot]');

  const ext = createSessionMemoryBridge(options, 's-user');
  assert.ok(ext);
  const out = await runBridge(ext, 's-user');
  assert.match(out.systemPrompt ?? '', /用户层：中文回复/);
  assert.doesNotMatch(out.systemPrompt ?? '', /Bot 层：不该出现/);
});

test('U-AG-017 生产装配：Bot 单聊注入 bot 层记忆（按 session.botId）', async () => {
  const { writeMemory, options } = setup();
  writeMemory({ kind: 'user' }, '- 用户层：不该出现 [id: u1; source: user]');
  writeMemory({ kind: 'bot', botId: 'b1' }, '- Bot 层：b1 的私有记忆 [id: b1; source: bot]');

  const ext = createSessionMemoryBridge(options, 's-bot');
  assert.ok(ext);
  const out = await runBridge(ext, 's-bot');
  assert.match(out.systemPrompt ?? '', /b1 的私有记忆/);
  assert.doesNotMatch(out.systemPrompt ?? '', /用户层：不该出现/);
});

test('U-AG-018 生产装配：群话题注入 group 层记忆（topicId→groupId，按群不按话题）', async () => {
  const { writeMemory, options } = setup();
  writeMemory({ kind: 'group', groupId: 'g1' }, '- 群层：g1 共享记忆 [id: g1; source: archive]');

  const ext = createSessionMemoryBridge(options, 's-topic');
  assert.ok(ext);
  const out = await runBridge(ext, 's-topic');
  assert.match(out.systemPrompt ?? '', /g1 共享记忆/);
});

test('U-AG-019 生产装配：会话不存在 → 不注入且不抛（记忆读不到不影响会话）', async () => {
  const { options } = setup();
  const ext = createSessionMemoryBridge(options, 's-missing');
  assert.ok(ext);
  const out = await runBridge(ext, 's-missing');
  assert.deepEqual(out, {});
});

test('U-AG-020 生产装配：scope 解析器抛错 → 不注入且不抛', async () => {
  const ext = createSessionMemoryBridge(
    {
      memoryScopeFor: () => {
        throw new Error('boom');
      },
      memoryRead: { read: async () => ({ ok: false as const, code: 1002, message: 'x' }) },
    },
    's1',
  );
  assert.ok(ext);
  const out = await runBridge(ext, 's1');
  assert.deepEqual(out, {});
});
