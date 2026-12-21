/**
 * FORGE-005 / P1b：工厂接入 memoryBridge（契约 §3.6.3 / §3.6.7）。
 *
 * 守护：
 * - 未传 `memoryScopeFor` → 不产出 memoryBridge 扩展（默认关闭，旧调用兼容）；
 * - 传了 → 产出扩展，且**按 forge 会话 ID**解析作用域（不是 pi 的 `forge-xxx` 形式）；
 * - 解析器抛错 / 返回 null → 不注入，不影响会话创建。
 *
 * 为什么不在这里起真实 pi 会话：真实会话要跑完整 loader（3~9s，且依赖本机包），
 * 接线正确性用「扩展对象 + 假 ctx」就能钉死；端到端另有 createPiAgentSessionFactory.test.ts。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createSessionMemoryBridge } from '../../src/pi/createPiAgentSessionFactory.ts';

/** 跑一次 before_agent_start，返回注入结果 */
async function runBridge(
  ext: NonNullable<ReturnType<typeof createSessionMemoryBridge>>,
  opts: { sessionId: string; systemPrompt?: string; messageType?: 'user' | 'custom' },
): Promise<{ systemPrompt?: string }> {
  const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
  ext.factory({
    on: (name: string, handler: (event: unknown, ctx: unknown) => unknown) => {
      handlers.set(name, handler);
      return () => undefined;
    },
  } as never);
  const result = await handlers.get('before_agent_start')?.(
    {
      messageType: opts.messageType ?? 'user',
      prompt: 'hi',
      systemPrompt: opts.systemPrompt ?? 'BASE',
    },
    {
      model: { contextWindow: 200_000 },
      // pi 侧的会话 ID 是 forge-<forgeSessionId>：工厂必须把它还原成 forge 会话 ID
      sessionManager: { getSessionId: () => `forge-${opts.sessionId}` },
    },
  );
  return (result ?? {}) as { systemPrompt?: string };
}

test('U-AG-015 未传 memoryScopeFor → 不产出 memoryBridge（默认关闭）', () => {
  assert.equal(createSessionMemoryBridge({}, 's1'), undefined);
});

test('U-AG-016 传了 memoryScopeFor → 按 forge 会话 ID 注入对应记忆', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-mem-bridge-'));
  try {
    const file = path.join(root, 'MEMORY.md');
    fs.writeFileSync(file, '- 工厂注入验证 [id: f1]', 'utf8');
    const seen: string[] = [];
    const ext = createSessionMemoryBridge(
      {
        memoryScopeFor: (sessionId) => {
          seen.push(sessionId);
          return { kind: 'user', file };
        },
      },
      's-42',
    );
    assert.ok(ext);
    const out = await runBridge(ext, { sessionId: 's-42' });
    assert.match(out.systemPrompt ?? '', /工厂注入验证/);
    // 关键：解析器拿到的是 forge 会话 ID，不是 pi 的 forge- 前缀形式
    assert.deepEqual(seen, ['s-42']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('U-AG-017 解析器抛错 → 不注入且不抛（会话创建不受影响）', async () => {
  const ext = createSessionMemoryBridge(
    {
      memoryScopeFor: () => {
        throw new Error('boom');
      },
    },
    's1',
  );
  assert.ok(ext);
  const out = await runBridge(ext, { sessionId: 's1' });
  assert.equal(out.systemPrompt, undefined);
});
