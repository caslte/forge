/**
 * FORGE-005 / P1b：memoryBridge 注入契约（契约 §3.6.2 / §3.6.3）。
 *
 * P1b 返工后**不再自带 Markdown 解析**：解析与读盘都走 `@forge/core` 的
 * `MemoryStore.read`（P1a `memoryFormat.parseMemoryFile`）。因此本文件直接用
 * **真实 MemoryStore + 临时目录**做夹具，而不是造假 reader——假 reader 会让
 * 「旧/新混合格式边界」这类问题重新变成测不到的口径差。
 *
 * 守护：
 * - 三种 scope（user/bot/group）各读对文件，互不串；
 * - 同进程两会话快照互不影响（不能用模块级单份快照）；
 * - 预算 `clamp(2% × 窗口, 4000, scopeCap)`；超预算保留「最新 + pinned」并附
 *   「另有 N 条」提示；单条超预算也给提示；
 * - 无 scopeFor / 无 read 时不注入（旧调用兼容）；
 * - 读失败降级为空块 + warn，不让建会话挂掉；
 * - `until` 过期条目不注入；注入块不含行尾元数据；正文里的 "pinned" 不误判置顶；
 * - 旧/新混合格式不丢条目（P1a 边界规则，注入侧直接受益）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

import { MEMORY_LIMITS, MemoryStore, parseMemoryFile, type MemoryScope } from '@forge/core';

import {
  applyMemoryBridge,
  computeResidentChars,
  createMemoryBridgeExtension,
  MemoryBridgeStore,
  MEMORY_SCOPE_CAPS,
} from '../../src/memoryBridge/extension.ts';

/** 建临时记忆根 + 真实 MemoryStore */
function newRoot(): { root: string; store: MemoryStore } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-mem-'));
  return { root, store: new MemoryStore(root) };
}

/** 直接写某作用域的 MEMORY.md（夹具造数；生产写入口是 store.append/write） */
function writeScope(store: MemoryStore, scope: MemoryScope, content: string): void {
  const resolved = store.resolve(scope);
  assert.ok(resolved.ok);
  fs.mkdirSync(path.dirname(resolved.data.filePath), { recursive: true });
  fs.writeFileSync(resolved.data.filePath, content, 'utf8');
}

/** 某作用域 MEMORY.md 路径 */
function scopeFile(store: MemoryStore, scope: MemoryScope): string {
  const resolved = store.resolve(scope);
  assert.ok(resolved.ok);
  return resolved.data.filePath;
}

/** 造 n 条新格式条目 */
function newEntries(n: number, body: string): string {
  const lines: string[] = [];
  for (let i = 0; i < n; i += 1) lines.push(`- ${body}${i} [id: e${i}; source: user]`);
  return lines.join('\n');
}

const USER: MemoryScope = { kind: 'user' };
const BOT: MemoryScope = { kind: 'bot', botId: 'bot-1' };
const GROUP: MemoryScope = { kind: 'group', groupId: 'g-1' };

/** 跑一次注入（假 ctx） */
async function runBridge(
  ext: { factory: (pi: never) => void },
  event: { messageType: 'user' | 'custom'; systemPrompt: string },
  ctx: { sessionId: string; contextWindow?: number },
): Promise<{ systemPrompt?: string }> {
  const handlers = new Map<string, (e: unknown, c: unknown) => unknown>();
  ext.factory({
    on: (name: string, handler: (e: unknown, c: unknown) => unknown) => {
      handlers.set(name, handler);
      return () => undefined;
    },
  } as never);
  const result = await handlers.get('before_agent_start')?.(event, {
    model: { contextWindow: ctx.contextWindow ?? 200_000 },
    sessionManager: { getSessionId: () => `forge-${ctx.sessionId}` },
  });
  return (result ?? {}) as { systemPrompt?: string };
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

test('U-MB-002 三种 scope 各自读对文件（user/bot/group 不串）', async () => {
  const { store } = newRoot();
  writeScope(store, USER, '- 用户层记忆 [id: u1; source: user]');
  writeScope(store, BOT, '- Bot 层记忆 [id: b1; source: bot]');
  writeScope(store, GROUP, '- 群层记忆 [id: g1; source: archive]');
  const bridge = new MemoryBridgeStore(store);

  const user = await bridge.snapshot('s1', USER, 200_000);
  const bot = await bridge.snapshot('s2', BOT, 200_000);
  const group = await bridge.snapshot('s3', GROUP, 200_000);

  assert.match(user, /用户层记忆/);
  assert.doesNotMatch(user, /Bot 层记忆|群层记忆/);
  assert.match(bot, /Bot 层记忆/);
  assert.doesNotMatch(bot, /用户层记忆|群层记忆/);
  assert.match(group, /群层记忆/);
  assert.doesNotMatch(group, /用户层记忆|Bot 层记忆/);
});

test('U-MB-003 applyMemoryBridge：无 scopeFor 时不注入（旧调用兼容）', async () => {
  const { store } = newRoot();
  writeScope(store, USER, '- 不该被注入 [id: x1]');
  const out = await applyMemoryBridge('BASE', {
    sessionId: 's1',
    memoryScopeFor: undefined,
    contextWindow: 200_000,
    read: store,
  });
  assert.equal(out, 'BASE');
});

test('U-MB-004 applyMemoryBridge：无 read 时不注入（半套配置）', async () => {
  const out = await applyMemoryBridge('BASE', {
    sessionId: 's1',
    memoryScopeFor: () => USER,
    contextWindow: 200_000,
    read: undefined,
  });
  assert.equal(out, 'BASE');
});

test('U-MB-005 applyMemoryBridge：scope 解析为 null 时不注入', async () => {
  const { store } = newRoot();
  writeScope(store, USER, '- 不该被注入 [id: x1]');
  const out = await applyMemoryBridge('BASE', {
    sessionId: 's1',
    memoryScopeFor: () => null,
    contextWindow: 200_000,
    read: store,
  });
  assert.equal(out, 'BASE');
});

test('U-MB-006 applyMemoryBridge：有 scope 时拼在 systemPrompt 之后（幂等，不重复拼）', async () => {
  const { store } = newRoot();
  writeScope(store, USER, '- 用户偏好：中文回复 [id: m1; source: user]');
  const opts = {
    sessionId: 's1',
    memoryScopeFor: () => USER,
    contextWindow: 200_000,
    read: store,
  };
  const once = await applyMemoryBridge('BASE', opts);
  assert.ok(once.startsWith('BASE'));
  assert.match(once, /用户偏好/);
  // 再调一次不重复拼（event.systemPrompt 是链上当前值）
  assert.equal(await applyMemoryBridge(once, opts), once);
});

test('U-MB-007 applyMemoryBridge：文件不存在 → 空块（不抛，不注入头）', async () => {
  const { store } = newRoot();
  const out = await applyMemoryBridge('BASE', {
    sessionId: 's1',
    memoryScopeFor: () => USER,
    contextWindow: 200_000,
    read: store,
  });
  assert.equal(out, 'BASE');
});

test('U-MB-008 applyMemoryBridge：读取失败（作用域非法）→ 降级为空块不抛', async () => {
  const { store } = newRoot();
  const out = await applyMemoryBridge('BASE', {
    sessionId: 's1',
    // botId 非法 → MemoryStore.read 返回 1001
    memoryScopeFor: () => ({ kind: 'bot', botId: '../escape' }),
    contextWindow: 200_000,
    read: store,
  });
  assert.equal(out, 'BASE');
});

test('U-MB-009 同进程两个会话快照互不串（会话级 Map）', async () => {
  const { store } = newRoot();
  writeScope(store, USER, '- A 的记忆 [id: a1]');
  writeScope(store, BOT, '- B 的记忆 [id: b1]');
  const bridge = new MemoryBridgeStore(store);

  const a = await bridge.snapshot('sess-a', USER, 200_000);
  const b = await bridge.snapshot('sess-b', BOT, 200_000);
  assert.match(a, /A 的记忆/);
  assert.doesNotMatch(a, /B 的记忆/);
  assert.match(b, /B 的记忆/);
  assert.doesNotMatch(b, /A 的记忆/);
});

test('U-MB-010 快照在文件 mtime 变化后刷新（未变则逐字节稳定）', async () => {
  const { store } = newRoot();
  const file = scopeFile(store, USER);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '- 旧内容 [id: x1]', 'utf8');
  const bridge = new MemoryBridgeStore(store);

  const first = await bridge.snapshot('s1', USER, 200_000);
  assert.match(first, /旧内容/);
  assert.equal(await bridge.snapshot('s1', USER, 200_000), first);

  fs.writeFileSync(file, '- 新内容 [id: x2]', 'utf8');
  const future = new Date(Date.now() + 5000);
  fs.utimesSync(file, future, future);
  const second = await bridge.snapshot('s1', USER, 200_000);
  assert.match(second, /新内容/);
  assert.doesNotMatch(second, /旧内容/);
});

test('U-MB-011 超预算：保留最新 + pinned，附「另有 N 条未注入」', async () => {
  const { store } = newRoot();
  const lines: string[] = [];
  for (let i = 0; i < 120; i += 1) {
    lines.push(`- 普通条目${i} ${'字'.repeat(40)} [id: n${i}; source: user]`);
  }
  lines.push('- 置顶条目 [id: p1; pinned: user; source: user]');
  lines.push('- 最新条目 [id: z9; source: user]');
  writeScope(store, BOT, lines.join('\n'));

  const bridge = new MemoryBridgeStore(store);
  // bot cap 8000，窗口 200k → 预算 4000
  const out = await bridge.snapshot('s1', BOT, 200_000);
  assert.match(out, /置顶条目/, 'pinned 必须保留');
  assert.match(out, /最新条目/, '最新条目必须保留');
  assert.match(out, /另有 \d+ 条未注入/);
});

test('U-MB-012 预算下限 4000：小文件永不截断（普通会话不比今天少）', async () => {
  const { store } = newRoot();
  const lines: string[] = [];
  for (let i = 0; i < 60; i += 1) lines.push(`- 条目${i} ${'字'.repeat(40)} [id: s${i}]`);
  writeScope(store, USER, lines.join('\n'));

  const bridge = new MemoryBridgeStore(store);
  const out = await bridge.snapshot('s1', USER, 200_000);
  assert.doesNotMatch(out, /另有 \d+ 条未注入/);
  assert.match(out, /条目0/);
  assert.match(out, /条目59/);
});

test('U-MB-013 作用域上限与 core MEMORY_LIMITS 同源（无第二份常量）', () => {
  assert.equal(MEMORY_SCOPE_CAPS.user, MEMORY_LIMITS.user);
  assert.equal(MEMORY_SCOPE_CAPS.bot, MEMORY_LIMITS.bot);
  assert.equal(MEMORY_SCOPE_CAPS.group, MEMORY_LIMITS.group);
  assert.equal(MEMORY_SCOPE_CAPS.user, 32_000);
  assert.equal(MEMORY_SCOPE_CAPS.bot, 8_000);
  assert.equal(MEMORY_SCOPE_CAPS.group, 12_000);
});

test('U-MB-014 createMemoryBridgeExtension：形态正确，未配 scopeFor/read 时不注入', async () => {
  const ext = createMemoryBridgeExtension({});
  assert.equal(ext.name, 'forge-memory-bridge');
  const out = await runBridge(ext, { messageType: 'user', systemPrompt: 'BASE' }, { sessionId: 's1' });
  assert.deepEqual(out, {});
});

test('U-MB-015 createMemoryBridgeExtension：配了 scopeFor + read 时按会话注入', async () => {
  const { store } = newRoot();
  writeScope(store, USER, '- 注入内容 [id: i1; source: user]');
  const ext = createMemoryBridgeExtension({ scopeFor: () => USER, read: store });
  const out = await runBridge(ext, { messageType: 'user', systemPrompt: 'BASE' }, { sessionId: 's1' });
  assert.ok(out.systemPrompt);
  assert.match(out.systemPrompt, /注入内容/);
});

test('U-MB-016 createMemoryBridgeExtension：custom 轮次（非用户提问）原样放过', async () => {
  const { store } = newRoot();
  writeScope(store, USER, '- 不该注入内部轮次 [id: c1]');
  const ext = createMemoryBridgeExtension({ scopeFor: () => USER, read: store });
  const out = await runBridge(ext, { messageType: 'custom', systemPrompt: 'BASE' }, { sessionId: 's1' });
  assert.deepEqual(out, {});
});

test('U-MB-017 until 过期条目不再注入（有效条目照常注入）', async () => {
  const { store } = newRoot();
  writeScope(
    store,
    USER,
    [
      '- 有效条目 [id: a1; added: 2026-12-01; source: user]',
      '- 过期条目 [id: a2; until: 2020-01-02; source: user]',
    ].join('\n'),
  );
  const bridge = new MemoryBridgeStore(store);
  const out = await bridge.snapshot('s1', USER, 200_000);
  assert.match(out, /有效条目/);
  assert.doesNotMatch(out, /过期条目/);
});

test('U-MB-018 注入块剥掉行尾元数据（与正文口径一致）', async () => {
  const { store } = newRoot();
  writeScope(store, USER, '- 正文条目 [id: a1; source: user; added: 2026-12-01]');
  const bridge = new MemoryBridgeStore(store);
  const out = await bridge.snapshot('s1', USER, 200_000);
  assert.match(out, /正文条目/);
  assert.doesNotMatch(out, /\[id:/);
  assert.doesNotMatch(out, /source:/);
});

test('U-MB-019 正文出现 pinned 一词不误判置顶（按元数据解析）', async () => {
  const { store } = newRoot();
  const fake = `- 这条正文里出现了 pinned 这个词但它没置顶 ${'x'.repeat(1000)} [id: f1; source: user]`;
  const realPinned = `- 真置顶条目 ${'y'.repeat(1000)} [id: p1; pinned: user; source: user]`;
  const normals = [0, 1, 2, 3].map((i) => `- 普通条目${i} ${'n'.repeat(880)} [id: q${i}; source: user]`);
  writeScope(store, BOT, [fake, realPinned, ...normals].join('\n'));

  const bridge = new MemoryBridgeStore(store);
  const out = await bridge.snapshot('s1', BOT, 200_000);
  assert.match(out, /真置顶条目/);
  assert.doesNotMatch(out, /出现了 pinned 这个词/);
});

test('U-MB-020 单条超预算时仍给出「另有 N 条未注入」提示（不静默空块）', async () => {
  const { store } = newRoot();
  writeScope(store, USER, `- ${'z'.repeat(4500)} [id: big; source: user]`);
  const bridge = new MemoryBridgeStore(store);
  const out = await bridge.snapshot('s1', USER, 200_000);
  assert.notEqual(out, '');
  assert.match(out, /另有 1 条未注入/);
  assert.doesNotMatch(out, /zzzz/);
});

test('U-MB-021 旧段 + 新条目混合：解析与注入都不丢条目（P1a 边界规则）', async () => {
  const { store } = newRoot();
  const legacySections = [
    '<!-- 2026-09-25 10:37:14 [forge-3a] -->',
    '#偏好',
    '- 中文回复',
    '',
    '<!-- 2026-09-26 09:00:00 [forge-3b] -->',
    '#环境',
    '- Windows',
    '',
    '<!-- 2026-09-27 09:00:00 [forge-3c] -->',
    '#工具',
    '- pwsh',
  ].join('\n');
  const newBlock = newEntries(60, '新条目');
  const raw = `${legacySections}\n\n${newBlock}\n`;
  writeScope(store, USER, raw);

  // 解析口径（P1a）：3 旧段 + 60 新条 = 63
  assert.equal(parseMemoryFile(raw).length, 63);

  const bridge = new MemoryBridgeStore(store);
  const out = await bridge.snapshot('s1', USER, 200_000);
  // 注入不得为 0 字，且新旧两侧都要有内容
  assert.notEqual(out, '');
  assert.match(out, /#偏好|中文回复/);
  assert.match(out, /新条目/);
});

test('U-MB-022 真实旧文件副本 append 新条目后注入非 0 字（走 P1a 写入口）', async () => {
  const { store } = newRoot();
  // 真实旧文件形态副本（注释分段 + #tag + 明细行）
  writeScope(
    store,
    USER,
    [
      '<!-- 2026-09-25 10:37:14 [forge-3a] -->',
      '#用户偏好',
      '- 中文回复，简洁',
      '- 不要长篇说明',
      '',
      '<!-- 2026-09-26 11:20:03 [forge-3b] -->',
      '#项目',
      '- forge 桌面端',
    ].join('\n'),
  );

  const before = await new MemoryBridgeStore(store).snapshot('s1', USER, 200_000);
  assert.match(before, /中文回复/);

  // 用 P1a 的写入口追加（真实路径：read-改-写 + 上限/溢流）
  const appended = await store.append(USER, { text: '新增一条：记忆注入验证', source: 'user' });
  assert.ok(appended.ok);
  assert.equal(appended.data.entries.length, 3);

  const after = await new MemoryBridgeStore(store).snapshot('s1', USER, 200_000);
  assert.notEqual(after, '');
  assert.match(after, /新增一条：记忆注入验证/);
  // 旧段内容仍在（append 不得吞掉旧记忆）
  assert.match(after, /中文回复/);
});
