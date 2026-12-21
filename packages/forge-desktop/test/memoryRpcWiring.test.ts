/**
 * FORGE-005 / P1b 接线：`createForgeCore` 把 P1a 的记忆层接进方法表（FORGE-004 遗留的
 * `MemoryApi` 注册 + 记忆文件落在 `<userDataDir>` 而不是 pi agent 目录）。
 *
 * 守护：
 * - `memory/*`、`bot/getMemory`、`group/getMemory` 在 methodTable 里真实可调；
 * - `agent/queryAgentList` 与它们并存（P1b 自己那组）；
 * - 写入落到注入的 `userDataDir`（三作用域路径由 P1a `MemoryStore` 决定，这里不重算）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createForgeCore } from '../src/createForgeCore.ts';
import type { PiAgentSessionFactory } from '../src/pi/piConversationAdapter.ts';

/** 最小假 pi 会话工厂（本文件不驱动会话，只要 core 能建起来） */
const fakeFactory = (async () => ({
  session: {
    subscribe: () => () => undefined,
    prompt: async () => undefined,
    abort: async () => undefined,
    dispose: () => undefined,
  },
  dispose: () => undefined,
})) as unknown as PiAgentSessionFactory<never>;

/** 调一个 RPC 方法并返回信封 */
async function invoke(
  table: Record<string, (params: unknown) => unknown>,
  method: string,
  params: unknown,
): Promise<{ code: number; message: string; data: unknown }> {
  const handler = table[method];
  assert.ok(handler, `methodTable 缺少 ${method}`);
  return (await handler(params)) as { code: number; message: string; data: unknown };
}

test('U-AG-021 createForgeCore：记忆 RPC 与引擎清单同时在方法表里', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-core-mem-'));
  try {
    const { methodTable } = createForgeCore(path.join(root, 'forge-store.json'), {
      piAgentSessionFactory: fakeFactory,
      userDataDir: root,
    });
    for (const method of [
      'memory/read',
      'memory/write',
      'memory/append',
      'memory/remove',
      'memory/recall',
      'bot/getMemory',
      'bot/saveMemory',
      'group/getMemory',
      'group/saveMemory',
      'agent/queryAgentList',
    ]) {
      assert.equal(typeof methodTable[method], 'function', `缺少 ${method}`);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('U-AG-022 createForgeCore：自由会话的记忆写入落在注入的 userDataDir', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-core-mem2-'));
  try {
    const { methodTable } = createForgeCore(path.join(root, 'forge-store.json'), {
      piAgentSessionFactory: fakeFactory,
      userDataDir: root,
    });

    // 自由会话（projectPath=null）：不需要项目、不需要模型
    const created = await invoke(methodTable, 'session/createSession', { projectPath: null });
    assert.equal(created.code, 0);
    const sessionId = (created.data as { session: { sessionId: string } }).session.sessionId;

    const appended = await invoke(methodTable, 'memory/append', {
      sessionId,
      text: '接线验证：一条用户记忆',
    });
    assert.equal(appended.code, 0, appended.message);

    const read = await invoke(methodTable, 'memory/read', { sessionId });
    assert.equal(read.code, 0);
    // memory/read 的视图是全文（P1a toView：text/mtime/chars/cap/scope，不回传 entries）
    const data = read.data as { text: string; scope: { kind: string } };
    assert.equal(data.scope.kind, 'user');
    assert.match(data.text, /接线验证/);

    // 落盘位置 = <userDataDir>/agent/memory/MEMORY.md（P1a 口径，不由本层重算）
    const expected = path.join(root, 'agent', 'memory', 'MEMORY.md');
    assert.equal(fs.existsSync(expected), true);
    assert.equal(fs.existsSync(expected) && fs.readFileSync(expected, 'utf8').includes('接线验证'), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
