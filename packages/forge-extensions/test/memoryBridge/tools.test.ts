/**
 * FORGE-008 / P2c：记忆写工具 remember / forget / recall（契约 §3.6.4）。
 *
 * 用**真实 MemoryStore + 临时目录**做夹具：工具的价值全在「写进去的东西对不对」，
 * 假 store 会把 300 字上限、单行限制、pinned 保护这些口径测成假的。
 *
 * 守护的安全边界（本文件最重要的一组）：
 * - 作用域只由宿主按会话推导，入参里没有 scope —— 模型写不了别的 Bot / 别的群；
 * - 没有作用域就明确拒绝，不猜一个默认作用域出来。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { MemoryStore, parseMemoryFile, type MemoryScope } from '@forge/core';

import {
  FORGET_TOOL_NAME,
  RECALL_TOOL_NAME,
  REMEMBER_TOOL_NAME,
  runForget,
  runRecall,
  runRemember,
  type MemoryToolDeps,
} from '../../src/memoryBridge/tools.ts';
import { createMemoryBridgeExtension } from '../../src/memoryBridge/extension.ts';

/** 建临时记忆根 + 真实 MemoryStore */
function newStore(): { root: string; store: MemoryStore } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-memtools-'));
  return { root, store: new MemoryStore(root) };
}

const USER: MemoryScope = { kind: 'user' };

/** 按会话映射作用域的夹具 */
function makeDeps(store: MemoryStore, scope: MemoryScope | null = USER): MemoryToolDeps {
  return { scopeFor: () => scope, memory: store };
}

/** 读某作用域的全部条目正文 */
async function entryTexts(store: MemoryStore, scope: MemoryScope): Promise<string[]> {
  const read = await store.read(scope);
  assert.ok(read.ok);
  return read.data.entries.map((entry) => entry.text);
}

// ===== remember =====

test('U-MT-001 remember：写入当前会话作用域，正文原样、来源记 user', async () => {
  const { store } = newStore();
  const result = await runRemember(makeDeps(store), 's1', { text: '用户喜欢简洁的深色界面' });
  assert.equal(result.details.ok, true);
  const texts = await entryTexts(store, USER);
  assert.deepEqual(texts, ['用户喜欢简洁的深色界面']);
  const resolved = store.resolve(USER);
  assert.ok(resolved.ok);
  const file = fs.readFileSync(resolved.data.filePath, 'utf8');
  assert.match(file, /source: user/, 'user 层的模型写入来源记 user');
});

test('U-MT-002 remember：作用域由宿主定，Bot 会话写 bot 层（不是 user 层）', async () => {
  const { store } = newStore();
  const bot: MemoryScope = { kind: 'bot', botId: 'bot-9' };
  await runRemember(makeDeps(store, bot), 's-bot', { text: '这个 Bot 负责前端' });
  assert.deepEqual(await entryTexts(store, bot), ['这个 Bot 负责前端'], '应写进 bot 层');
  assert.deepEqual(await entryTexts(store, USER), [], 'user 层不该被写');
  const resolved = store.resolve(bot);
  assert.ok(resolved.ok);
  assert.match(fs.readFileSync(resolved.data.filePath, 'utf8'), /by: bot-9/, 'bot 层记写入者');
});

test('U-MT-003 remember：换行被拒（提示拆成多条）', async () => {
  const { store } = newStore();
  const result = await runRemember(makeDeps(store), 's1', { text: '第一行\n第二行' });
  assert.equal(result.details.error !== undefined, true);
  assert.match(String(result.content[0]?.text), /换行/);
  assert.deepEqual(await entryTexts(store, USER), [], '被拒的内容不该落盘');
});

test('U-MT-004 remember：单条 300 字为上限（300 可写、301 被拒）', async () => {
  const { store } = newStore();
  const ok = await runRemember(makeDeps(store), 's1', { text: '字'.repeat(300) });
  assert.equal(ok.details.ok, true, '300 字应可写');
  const tooLong = await runRemember(makeDeps(store), 's1', { text: '字'.repeat(301) });
  assert.equal(tooLong.details.error !== undefined, true, '301 字应被拒');
  assert.equal((await entryTexts(store, USER)).length, 1);
});

test('U-MT-005 remember：空正文被拒', async () => {
  const { store } = newStore();
  const result = await runRemember(makeDeps(store), 's1', { text: '   ' });
  assert.equal(result.details.error !== undefined, true);
  assert.deepEqual(await entryTexts(store, USER), []);
});

test('U-MT-006 remember：满额不拒绝，最旧非钉扎条目被移到 earlier.md', async () => {
  const { store } = newStore();
  // 先把 bot 层（8000 字上限）填到接近满额：每条 300 字（单条上限）
  const bot: MemoryScope = { kind: 'bot', botId: 'bot-1' };
  let filled = 0;
  for (let i = 0; i < 40; i += 1) {
    const result = await store.append(bot, { text: `${i}-${'字'.repeat(295)}`, source: 'bot' });
    assert.ok(result.ok, '预填不该失败');
    filled = result.data.chars;
    if (filled > 7_400) break;
  }
  assert.ok(filled > 7_000, `预填应接近上限，实际 ${filled} 字`);
  const before = await store.read(bot);
  assert.ok(before.ok);
  const beforeCount = before.data.entries.length;

  const result = await runRemember(makeDeps(store, bot), 's-bot', {
    text: `最后一条-${'新'.repeat(280)}`,
  });
  assert.equal(result.details.ok, true, '满额也不该拒绝写入');
  const after = await store.read(bot);
  assert.ok(after.ok);
  const texts = after.data.entries.map((entry) => entry.text);
  assert.ok(
    texts.some((text) => text.startsWith('最后一条')),
    '新条目必须写进去',
  );
  assert.ok(Number(result.details.moved) > 0, `应报告移出了几条（实际 ${String(result.details.moved)}）`);
  assert.ok(after.data.chars <= after.data.cap, '写完之后仍不超上限');
  assert.ok(after.data.entries.length < beforeCount + 1, '至少移出一条');
  const resolved = store.resolve(bot);
  assert.ok(resolved.ok);
  assert.ok(fs.existsSync(resolved.data.earlierPath), '溢流文件应生成');
});

test('U-MT-007 无作用域：明确拒绝，不猜默认作用域', async () => {
  const { store } = newStore();
  const deps = makeDeps(store, null);
  const result = await runRemember(deps, 's1', { text: '随便写点什么' });
  assert.equal(result.details.error !== undefined, true);
  assert.match(String(result.content[0]?.text), /作用域/);
  assert.deepEqual(await entryTexts(store, USER), [], '不该写进 user 层兜底');
});

// ===== forget =====

test('U-MT-008 forget：按 id 删掉一条', async () => {
  const { store } = newStore();
  await runRemember(makeDeps(store), 's1', { text: '要忘掉的那条' });
  await runRemember(makeDeps(store), 's1', { text: '要留着的那条' });
  const read = await store.read(USER);
  assert.ok(read.ok);
  const victim = read.data.entries.find((entry) => entry.text === '要忘掉的那条')!;
  const result = await runForget(makeDeps(store), 's1', { id: victim.id });
  assert.equal(result.details.ok, true);
  assert.deepEqual(await entryTexts(store, USER), ['要留着的那条']);
});

test('U-MT-009 forget：按正文子串删掉一条', async () => {
  const { store } = newStore();
  await runRemember(makeDeps(store), 's1', { text: '用户住在杭州' });
  await runRemember(makeDeps(store), 's1', { text: '用户喜欢深色' });
  const result = await runForget(makeDeps(store), 's1', { text: '杭州' });
  assert.equal(result.details.ok, true);
  assert.deepEqual(await entryTexts(store, USER), ['用户喜欢深色']);
});

test('U-MT-010 forget：钉扎条目删不掉，并明确告诉模型', async () => {
  const { store } = newStore();
  await store.append(USER, { text: '用户是后端工程师', source: 'user', pinned: 'user' });
  const read = await store.read(USER);
  assert.ok(read.ok);
  const pinned = read.data.entries[0]!;
  const result = await runForget(makeDeps(store), 's1', { id: pinned.id });
  assert.equal(result.details.error !== undefined, true, '钉扎条目应拒绝删除');
  assert.deepEqual(await entryTexts(store, USER), ['用户是后端工程师'], '内容必须还在');
});

test('U-MT-011 forget：既没 id 也没正文 → 拒绝', async () => {
  const { store } = newStore();
  const result = await runForget(makeDeps(store), 's1', {});
  assert.equal(result.details.error !== undefined, true);
});

// ===== recall =====

test('U-MT-012 recall：子串匹配（大小写不敏感），返回带 id', async () => {
  const { store } = newStore();
  await runRemember(makeDeps(store), 's1', { text: '用户喜欢 Vim 编辑器' });
  await runRemember(makeDeps(store), 's1', { text: '用户住在杭州' });
  const result = await runRecall(makeDeps(store), 's1', { query: 'vim' });
  assert.equal(result.details.ok, true);
  const entries = result.details.entries as Array<{ id: string; text: string }>;
  assert.equal(entries.length, 1);
  assert.equal(entries[0]!.text, '用户喜欢 Vim 编辑器');
  assert.match(entries[0]!.id, /^[0-9a-f]{8}$/, '应返回 8 位 id');
  assert.match(String(result.content[0]?.text), /\[[0-9a-f]{8}\]/, '文本结果里也带 id');
});

test('U-MT-013 recall：最多 20 条；无匹配时明确说没有', async () => {
  const { store } = newStore();
  for (let i = 0; i < 25; i += 1) {
    await store.append(USER, { text: `第${i}条关于测试的记忆`, source: 'user' });
  }
  const many = await runRecall(makeDeps(store), 's1', { query: '测试' });
  assert.equal((many.details.entries as unknown[]).length, 20, '最多返回 20 条');
  assert.equal(many.details.total, 25, '总数照实报告');
  const none = await runRecall(makeDeps(store), 's1', { query: '不存在的词' });
  assert.equal(none.details.total, 0);
  assert.match(String(none.content[0]?.text), /没有匹配/);
});

test('U-MT-014 recall：空查询被拒', async () => {
  const { store } = newStore();
  const result = await runRecall(makeDeps(store), 's1', { query: '  ' });
  assert.equal(result.details.error !== undefined, true);
});

// ===== 注册与作用域锁 =====

test('U-MT-015 只配读端口 → 不注册写工具（写能力必须显式授予）', () => {
  const { store } = newStore();
  const registered: string[] = [];
  const pi = {
    on: () => () => undefined,
    registerTool: (tool: { name: string }) => registered.push(tool.name),
  };
  createMemoryBridgeExtension({ scopeFor: () => USER, read: store }).factory(pi as never);
  assert.deepEqual(registered, [], '没有写端口就不该注册 remember/forget/recall');
});

test('U-MT-016 配了写端口 → 注册三个工具，且入参 schema 里没有 scope', () => {
  const { store } = newStore();
  const tools = new Map<string, { name: string; parameters: unknown }>();
  const pi = {
    on: () => () => undefined,
    registerTool: (tool: { name: string; parameters: unknown }) => tools.set(tool.name, tool),
  };
  createMemoryBridgeExtension({ scopeFor: () => USER, read: store, write: store }).factory(pi as never);
  assert.deepEqual([...tools.keys()].sort(), [FORGET_TOOL_NAME, RECALL_TOOL_NAME, REMEMBER_TOOL_NAME].sort());
  for (const tool of tools.values()) {
    const props = (tool.parameters as { properties?: Record<string, unknown> }).properties ?? {};
    assert.equal(Object.hasOwn(props, 'scope'), false, `${tool.name} 的入参不该有 scope（服务端锁死）`);
  }
});

test('U-MT-017 工具经 pi 调用时按 pi 会话 ID 解析作用域（前缀剥离由宿主做）', async () => {
  const { store } = newStore();
  const bot: MemoryScope = { kind: 'bot', botId: 'bot-7' };
  // 宿主侧的 scopeFor 收到的是 forge 会话 ID（生产由 createSessionMemoryBridge 剥前缀）
  const seen: string[] = [];
  const tools = new Map<string, { execute: (...args: unknown[]) => Promise<unknown> }>();
  const pi = {
    on: () => () => undefined,
    registerTool: (tool: { name: string; execute: (...args: unknown[]) => Promise<unknown> }) =>
      tools.set(tool.name, tool),
  };
  createMemoryBridgeExtension({
    scopeFor: (sessionId: string) => {
      seen.push(sessionId);
      return sessionId === 'forge-s9' ? bot : null;
    },
    read: store,
    write: store,
  }).factory(pi as never);

  const remember = tools.get(REMEMBER_TOOL_NAME)!;
  await remember.execute('call-1', { text: '这个 Bot 管前端' }, undefined, undefined, {
    sessionManager: { getSessionId: () => 'forge-s9' },
  });
  assert.deepEqual(seen, ['forge-s9']);
  assert.deepEqual(await entryTexts(store, bot), ['这个 Bot 管前端']);
});

test('U-MT-018 落盘格式可被解析回来（工具写的内容与 memoryFormat 口径一致）', async () => {
  const { store } = newStore();
  await runRemember(makeDeps(store), 's1', { text: '用户要求回复用中文' });
  const resolved = store.resolve(USER);
  assert.ok(resolved.ok);
  const entries = parseMemoryFile(fs.readFileSync(resolved.data.filePath, 'utf8'));
  assert.equal(entries.length, 1);
  assert.equal(entries[0]!.text, '用户要求回复用中文', '正文口径不含行首 "- "');
  assert.equal(entries[0]!.source, 'user');
});

test('U-MT-019 remember：溢流移无可移时把 1008 作为失败回执告知模型（不静默丢）', async () => {
  const { store } = newStore();
  const bot: MemoryScope = { kind: 'bot', botId: 'bot-full' };
  // 21 条 pinned 各 300 字 → 7685 字；再写 300 字会 1008 且两文件不变
  for (let i = 0; i < 21; i += 1) {
    const r = await store.append(bot, {
      text: `${String(i).padStart(2, '0')}${'字'.repeat(298)}`,
      source: 'user',
      pinned: 'user',
    });
    assert.ok(r.ok);
  }
  const resolved = store.resolve(bot);
  assert.ok(resolved.ok);
  const before = fs.readFileSync(resolved.data.filePath, 'utf8');
  const result = await runRemember(makeDeps(store, bot), 's-full', { text: '新'.repeat(300) });
  assert.equal(result.details.ok, undefined, '失败不该报 ok');
  assert.match(String(result.details.error ?? ''), /超出上限|移出/, '1008 原因要回给模型');
  assert.match(result.content[0]?.text ?? '', /记不下来/, '明确告知写失败');
  assert.equal(fs.readFileSync(resolved.data.filePath, 'utf8'), before, '失败时不回退也不改动已有内容');
});
