/**
 * 群话题附加系统块（P4a，QA P2-4）：真实注入路径，不用纯函数恒真断言。
 *
 * 安全边界：管理员私有记忆（bot 作用域）里的哨兵串不得出现在群话题 systemPrompt；
 * 群共享记忆的哨兵必须出现。顺序：身份块 → 群公告 → 群记忆 → 工作目录约定。
 * 每轮现算：回调第二次返回值变化，下一轮注入立即反映。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MemoryStore } from '@forge/core';
import {
  applyMemoryBridge,
  createMemoryBridgeExtension,
  type SystemBlock,
} from '../../src/memoryBridge/extension.ts';

const GROUP_SENTINEL = 'GROUP-SENTINEL-9f2';
const PRIVATE_SENTINEL = 'PRIVATE-SENTINEL-7a1';

function newStore(): { store: MemoryStore; root: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-p4-inj-'));
  return { store: new MemoryStore(root), root };
}

test('U-P4-INJ-007 管理员私有记忆哨兵不进群话题 systemPrompt，群记忆哨兵在', async () => {
  const { store } = newStore();
  await store.append({ kind: 'group', groupId: 'g1' }, { text: `- 群结论 ${GROUP_SENTINEL}`, source: 'archive' });
  await store.append({ kind: 'bot', botId: 'admin' }, { text: `- 私有 ${PRIVATE_SENTINEL}`, source: 'bot' });
  const out = await applyMemoryBridge('BASE', {
    sessionId: 's1',
    // 群话题的管理员作用域是群，不是管理员 Bot
    memoryScopeFor: () => ({ kind: 'group', groupId: 'g1' }),
    contextWindow: 200_000,
    read: store,
    extraBlocks: [
      { text: '## 你的身份\nIDENTITY' },
      { text: '## 群公告\nNOTICE' },
      { text: '## 工作目录约定\nWORKDIR', after: 'memory' },
    ],
  });
  assert.match(out, /GROUP-SENTINEL-9f2/, '群记忆必须注入');
  assert.doesNotMatch(out, /PRIVATE-SENTINEL-7a1/, '管理员私有记忆绝不能进群话题');
  // 顺序：身份 → 公告 → 群记忆 → 工作目录
  const order = ['IDENTITY', 'NOTICE', 'GROUP-SENTINEL-9f2', 'WORKDIR'].map((s) => out.indexOf(s));
  assert.deepEqual([...order].sort((a, b) => a - b), order, '顺序必须是 identity→notice→memory→workdir');
});

test('U-P4-INJ-008 base 已有记忆头时仍拼附加块（不提前 return）', async () => {
  const out = await applyMemoryBridge('BASE\n\n<!-- forge-memory -->\n旧记忆块', {
    sessionId: 's1',
    memoryScopeFor: () => ({ kind: 'group', groupId: 'g1' }),
    contextWindow: 200_000,
    read: () => Promise.reject(new Error('不该再读')),
    extraBlocks: [{ text: '## 你的身份\nIDENTITY' }],
  });
  assert.match(out, /IDENTITY/, '已有记忆头也要拼身份块');
  assert.match(out, /旧记忆块/);
});

test('U-P4-INJ-009 extraSystemBlocks 每轮现算：改群公告下一轮立即生效', async () => {
  let notice = '公告 v1';
  const blocks: () => SystemBlock[] = () => [{ text: `## 群公告\n${notice}` }];
  const ext = createMemoryBridgeExtension({
    scopeFor: () => undefined,
    read: undefined,
    extraSystemBlocks: () => blocks(),
  });
  const handlers = new Map<string, (e: unknown, c: unknown) => unknown>();
  ext.factory({
    on: (name, handler) => {
      handlers.set(name, handler);
      return () => undefined;
    },
  } as never);
  const run = async (): Promise<string> => {
    const result = (await handlers.get('before_agent_start')?.(
      { messageType: 'user', systemPrompt: 'BASE' },
      { model: { contextWindow: 200_000 }, sessionManager: { getSessionId: () => 'forge-s1' } },
    )) as { systemPrompt?: string } | undefined;
    return result?.systemPrompt ?? 'BASE';
  };
  assert.match(await run(), /公告 v1/);
  notice = '公告 v2';
  assert.match(await run(), /公告 v2/, '回调每轮现算，不是建会话时冻结');
});
