/**
 * FORGE-005 / P1b：memoryBridge 注入契约（契约 §3.6.3）。
 *
 * 守护：
 * - 三种 scope（user/bot/group）各自读对文件，互不串；
 * - 同进程两个会话快照互不影响（不能用模块级单份快照）；
 * - 预算 `residentChars = clamp(2% × 窗口, 4000, scopeCap)`，超预算保留「最新 + pinned」
 *   并附「另有 N 条」提示，不静默丢；
 * - 无 scopeFor 时不注入（旧调用兼容）；
 * - 文件读失败降级为空块 + warn，不让建会话挂掉；
 * - 注入内容只来自宿主（sessionId → scope），不接受模型输入。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

import {
  applyMemoryBridge,
  computeResidentChars,
  createMemoryBridgeExtension,
  MemoryBridgeStore,
  type MemoryScope,
} from '../../src/memoryBridge/extension.ts';
import { MEMORY_SCOPE_CAPS } from '../../src/memoryBridge/scope.ts';

/** 建临时目录并写入若干 MEMORY.md */
function tmpRoot(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'forge-mem-'));
}

function writeFile(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
}

/** 造 n 条条目（每条 `line` 字，便于算预算） */
function entries(n: number, line: string, pinned = false): string {
  const out: string[] = [];
  for (let i = 0; i < n; i += 1) {
    const tag = pinned ? '; pinned: user' : '';
    out.push(`- ${line} ${i} [id: e${i}${tag}]`);
  }
  return out.join('\n');
}

test('U-MB-001 computeResidentChars：clamp(2% × 窗口, 4000, scopeCap)', () => {
  // 200k 窗口 → 2% = 4000（下限）
  assert.equal(computeResidentChars(200_000, MEMORY_SCOPE_CAPS.user), 4000);
  // 500k 窗口 → 2% = 10000
  assert.equal(computeResidentChars(500_000, MEMORY_SCOPE_CAPS.user), 10_000);
  // 极大窗口 → 被 scopeCap 截住
  assert.equal(computeResidentChars(5_000_000, MEMORY_SCOPE_CAPS.bot), MEMORY_SCOPE_CAPS.bot);
  assert.equal(computeResidentChars(5_000_000, MEMORY_SCOPE_CAPS.group), MEMORY_SCOPE_CAPS.group);
  // 窗口未知（0/负数/NaN）→ 下限 4000，不比今天少
  assert.equal(computeResidentChars(0, MEMORY_SCOPE_CAPS.user), 4000);
  assert.equal(computeResidentChars(Number.NaN, MEMORY_SCOPE_CAPS.user), 4000);
});

test('U-MB-002 三种 scope 各自读对文件（user/bot/group）', () => {
  const root = tmpRoot();
  const userFile = path.join(root, 'agent', 'memory', 'MEMORY.md');
  const botFile = path.join(root, 'memory', 'bots', 'bot-1', 'MEMORY.md');
  const groupFile = path.join(root, 'memory', 'groups', 'g-1', 'MEMORY.md');
  writeFile(userFile, '- user entry [id: u1]');
  writeFile(botFile, '- bot entry [id: b1]');
  writeFile(groupFile, '- group entry [id: g1]');

  const store = new MemoryBridgeStore();
  assert.match(store.read({ kind: 'user', file: userFile }, 4000), /user entry/);
  assert.match(store.read({ kind: 'bot', botId: 'bot-1', file: botFile }, 4000), /bot entry/);
  assert.match(store.read({ kind: 'group', groupId: 'g-1', file: groupFile }, 4000), /group entry/);
});

test('U-MB-003 applyMemoryBridge：无 scopeFor 时不注入（旧调用兼容）', () => {
  const out = applyMemoryBridge('BASE', {
    sessionId: 's1',
    memoryScopeFor: undefined,
    contextWindow: 200_000,
  });
  assert.equal(out, 'BASE');
});

test('U-MB-004 applyMemoryBridge：scope 解析为 null 时不注入', () => {
  const out = applyMemoryBridge('BASE', {
    sessionId: 's1',
    memoryScopeFor: () => null,
    contextWindow: 200_000,
  });
  assert.equal(out, 'BASE');
});

test('U-MB-005 applyMemoryBridge：有 scope 时把记忆拼在 systemPrompt 之后（幂等，不重复拼）', () => {
  const root = tmpRoot();
  const file = path.join(root, 'agent', 'memory', 'MEMORY.md');
  writeFile(file, '- 用户偏好：中文回复 [id: m1]');
  const scope: MemoryScope = { kind: 'user', file };
  const opts = {
    sessionId: 's1',
    memoryScopeFor: () => scope,
    contextWindow: 200_000,
  };
  const once = applyMemoryBridge('BASE', opts);
  assert.ok(once.startsWith('BASE'));
  assert.match(once, /用户偏好/);
  // 再调一次不重复拼（event.systemPrompt 是链上当前值）
  const twice = applyMemoryBridge(once, opts);
  assert.equal(twice, once);
});

test('U-MB-006 applyMemoryBridge：文件不存在 → 空块（不抛，注入头也没有）', () => {
  const scope: MemoryScope = { kind: 'user', file: path.join(tmpRoot(), 'nope', 'MEMORY.md') };
  const out = applyMemoryBridge('BASE', {
    sessionId: 's1',
    memoryScopeFor: () => scope,
    contextWindow: 200_000,
  });
  assert.equal(out, 'BASE');
});

test('U-MB-007 同进程两个会话快照互不串（会话级 Map）', () => {
  const root = tmpRoot();
  const fileA = path.join(root, 'a', 'MEMORY.md');
  const fileB = path.join(root, 'b', 'MEMORY.md');
  writeFile(fileA, '- A 的记忆 [id: a1]');
  writeFile(fileB, '- B 的记忆 [id: b1]');

  const store = new MemoryBridgeStore();
  const scopeA: MemoryScope = { kind: 'user', file: fileA };
  const scopeB: MemoryScope = { kind: 'bot', botId: 'b', file: fileB };

  const a = store.snapshot('sess-a', scopeA, 200_000);
  const b = store.snapshot('sess-b', scopeB, 200_000);
  assert.match(a, /A 的记忆/);
  assert.doesNotMatch(a, /B 的记忆/);
  assert.match(b, /B 的记忆/);
  assert.doesNotMatch(b, /A 的记忆/);
});

test('U-MB-008 快照在文件 mtime 变化后刷新（会话内逐字节稳定，改文件才变）', () => {
  const root = tmpRoot();
  const file = path.join(root, 'MEMORY.md');
  writeFile(file, '- 旧内容 [id: x1]');
  const store = new MemoryBridgeStore();
  const scope: MemoryScope = { kind: 'user', file };
  const first = store.snapshot('s1', scope, 200_000);
  assert.match(first, /旧内容/);
  // 同一 mtime 下反复取 → 同一份（稳定）
  assert.equal(store.snapshot('s1', scope, 200_000), first);
  // 写文件（mtime 变化）→ 刷新
  writeFile(file, '- 新内容 [id: x2]');
  const future = new Date(Date.now() + 5000);
  fs.utimesSync(file, future, future);
  const second = store.snapshot('s1', scope, 200_000);
  assert.match(second, /新内容/);
  assert.doesNotMatch(second, /旧内容/);
});

test('U-MB-009 超预算：保留最新 + pinned，附「另有 N 条未注入」', () => {
  const root = tmpRoot();
  const file = path.join(root, 'MEMORY.md');
  // 预算下限是 4000 字（scope cap 之外还有 floor），所以要让总量**明显超过 4000**。
  // bot 作用域 cap = 8000；这里造 120 条 × 约 47 字 ≈ 5600 字，落在 4000~8000 之间，
  // 预算 = max(2%×200k=4000, 4000) = 4000，必然截断。
  // 注意：行尾 `[id: …]` 元数据在注入时会被剥掉，不计入正文长度。
  const lines: string[] = [];
  for (let i = 0; i < 120; i += 1) {
    lines.push(`- 普通条目${i} ${'字'.repeat(40)} [id: n${i}]`);
  }
  lines.push('- 置顶条目 pinned [id: p1; pinned: user]');
  lines.push('- 最新条目 [id: z9]');
  writeFile(file, lines.join('\n'));

  const store = new MemoryBridgeStore();
  const out = store.snapshot('s1', { kind: 'bot', botId: 'b', file }, 200_000);
  assert.match(out, /置顶条目/, 'pinned 必须保留');
  assert.match(out, /最新条目/, '最新条目必须保留');
  assert.match(out, /另有 \d+ 条未注入/);
});

test('U-MB-010 预算下限 4000：小文件永不截断（普通会话不比今天少）', () => {
  const root = tmpRoot();
  const file = path.join(root, 'MEMORY.md');
  // 3000 字 < 4000 下限 → 必须全量注入
  const lines: string[] = [];
  for (let i = 0; i < 60; i += 1) {
    lines.push(`- 条目${i} ${'字'.repeat(40)} [id: s${i}]`);
  }
  writeFile(file, lines.join('\n'));
  const store = new MemoryBridgeStore();
  const out = store.snapshot('s1', { kind: 'user', file }, 200_000);
  assert.doesNotMatch(out, /另有 \d+ 条未注入/);
  assert.match(out, /条目0/);
  assert.match(out, /条目59/);
});

test('U-MB-011 scope cap：group 作用域注入上限不超过 12000 字', () => {
  assert.equal(MEMORY_SCOPE_CAPS.user, 32_000);
  assert.equal(MEMORY_SCOPE_CAPS.bot, 8_000);
  assert.equal(MEMORY_SCOPE_CAPS.group, 12_000);
});

test('U-MB-012 createMemoryBridgeExtension：InlineExtension 形态与名称正确，且未配 scopeFor 时不注入', async () => {
  const ext = createMemoryBridgeExtension({ scopeFor: undefined });
  assert.equal(ext.name, 'forge-memory-bridge');
  const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
  const pi = {
    on: (name: string, handler: (event: unknown, ctx: unknown) => unknown) => {
      handlers.set(name, handler);
      return () => undefined;
    },
  };
  ext.factory(pi as never);
  const handler = handlers.get('before_agent_start');
  assert.ok(handler);
  const result = await handler(
    { messageType: 'user', prompt: 'hi', systemPrompt: 'BASE' },
    { model: { contextWindow: 200_000 }, sessionManager: { getSessionId: () => 's1' } },
  );
  assert.deepEqual(result, {});
});

test('U-MB-013 createMemoryBridgeExtension：配了 scopeFor 时按会话注入', async () => {
  const root = tmpRoot();
  const file = path.join(root, 'MEMORY.md');
  writeFile(file, '- 注入内容 [id: i1]');
  const ext = createMemoryBridgeExtension({
    scopeFor: () => ({ kind: 'user', file }),
  });
  const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
  ext.factory({
    on: (name: string, handler: (event: unknown, ctx: unknown) => unknown) => {
      handlers.set(name, handler);
      return () => undefined;
    },
  } as never);
  const result = (await handlers.get('before_agent_start')?.(
    { messageType: 'user', prompt: 'hi', systemPrompt: 'BASE' },
    { model: { contextWindow: 200_000 }, sessionManager: { getSessionId: () => 's1' } },
  )) as { systemPrompt?: string };
  assert.ok(result.systemPrompt);
  assert.match(result.systemPrompt, /注入内容/);
});

test('U-MB-014 createMemoryBridgeExtension：custom 轮次（非用户提问）原样放过', async () => {
  const root = tmpRoot();
  const file = path.join(root, 'MEMORY.md');
  writeFile(file, '- 不该注入到内部轮次 [id: c1]');
  const ext = createMemoryBridgeExtension({ scopeFor: () => ({ kind: 'user', file }) });
  const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
  ext.factory({
    on: (name: string, handler: (event: unknown, ctx: unknown) => unknown) => {
      handlers.set(name, handler);
      return () => undefined;
    },
  } as never);
  const result = await handlers.get('before_agent_start')?.(
    { messageType: 'custom', systemPrompt: 'BASE' },
    { model: { contextWindow: 200_000 }, sessionManager: { getSessionId: () => 's1' } },
  );
  assert.deepEqual(result, {});
});

test('U-MB-015 until 过期条目不再注入（有效条目照常注入）', () => {
  const root = tmpRoot();
  const file = path.join(root, 'MEMORY.md');
  writeFile(
    file,
    ['- 有效条目 [id: a1; added: 2026-12-01]', '- 过期条目 [id: a2; until: 2020-01-02]'].join('\n'),
  );
  const store = new MemoryBridgeStore();
  const out = store.snapshot('s1', { kind: 'user', file }, 200_000);
  assert.match(out, /有效条目/);
  assert.doesNotMatch(out, /过期条目/);
});

test('U-MB-016 注入块剥掉行尾元数据（与正文口径一致）', () => {
  const root = tmpRoot();
  const file = path.join(root, 'MEMORY.md');
  writeFile(file, '- 正文条目 [id: a1; source: user; added: 2026-12-01]');
  const store = new MemoryBridgeStore();
  const out = store.snapshot('s1', { kind: 'user', file }, 200_000);
  assert.match(out, /正文条目/);
  assert.doesNotMatch(out, /\[id:/);
  assert.doesNotMatch(out, /source:/);
});

test('U-MB-017 正文出现 pinned 一词不误判置顶（按元数据解析）', () => {
  const root = tmpRoot();
  const file = path.join(root, 'MEMORY.md');
  const fake = `- 这条正文里出现了 pinned 这个词但它没置顶 ${'x'.repeat(1000)}`;
  const realPinned = `- 真置顶条目 ${'y'.repeat(1000)} [id: p1; pinned: user]`;
  const normals = [0, 1, 2, 3].map((i) => `- 普通条目${i} ${'n'.repeat(880)}`);
  writeFile(file, [fake, realPinned, ...normals].join('\n'));

  const store = new MemoryBridgeStore();
  // bot cap 8000，窗口 200k → 预算 4000：装不下全部，必须按 pinned 优先级取舍
  const out = store.snapshot('s1', { kind: 'bot', botId: 'b', file }, 200_000);
  assert.match(out, /真置顶条目/);
  assert.doesNotMatch(out, /出现了 pinned 这个词/);
});

test('U-MB-018 单条超预算时仍给出「另有 N 条未注入」提示（不静默空块）', () => {
  const root = tmpRoot();
  const file = path.join(root, 'MEMORY.md');
  writeFile(file, `- ${'z'.repeat(4500)} [id: big; added: 2026-12-01]`);
  const store = new MemoryBridgeStore();
  const out = store.snapshot('s1', { kind: 'user', file }, 200_000);
  assert.notEqual(out, '');
  assert.match(out, /另有 1 条未注入/);
  assert.doesNotMatch(out, /zzzz/);
});
