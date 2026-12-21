/**
 * 记忆服务 + RPC 单测（契约 §2.1 / §3.6.4）。
 *
 * 覆盖：sessionId → 作用域解析（single/bot/group-topic）、三类错误（1002 会话/作用域不存在）、
 * 读写落到对应文件、侧栏别名（bot/getMemory、group/saveMemory）、RPC 信封与错误码
 * （1001 参数 / 1008 超字数 / 1009 外部已改）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ForgeStore } from '../../src/store/forgeStore.ts';
import { MemoryStore } from '../../src/memory/memoryStore.ts';
import { MemoryService } from '../../src/memory/memoryService.ts';
import { createMemoryApi } from '../../src/rpc/memoryMethods.ts';
import type { BotRecord, GroupRecord, SessionRecord, TopicRecord } from '../../src/types/forge-store.ts';

/** 测试环境：临时 userData + store + memoryService + api */
interface Env {
  root: string;
  store: ForgeStore;
  memory: MemoryStore;
  service: MemoryService;
  api: ReturnType<typeof createMemoryApi>;
}

function makeEnv(): Env {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-memory-svc-'));
  const store = new ForgeStore(path.join(root, 'forge-store.json'));
  const memory = new MemoryStore(root);
  const service = new MemoryService({ store, memoryStore: memory });
  const api = createMemoryApi(service);
  return { root, store, memory, service, api };
}

function cleanup(env: Env): void {
  fs.rmSync(env.root, { recursive: true, force: true });
}

function bot(botId: string): BotRecord {
  return {
    botId,
    name: botId,
    role: 'dev',
    color: 'blue',
    engine: 'pi',
    model: null,
    thinking: null,
    instructions: '',
    workDir: null,
    createdAt: '2026-12-21T00:00:00.000Z',
    updatedAt: '2026-12-21T00:00:00.000Z',
  };
}

function group(groupId: string, adminBotId: string): GroupRecord {
  return {
    groupId,
    name: groupId,
    notice: '',
    adminBotId,
    workDir: 'C:/proj/group',
    createdAt: '2026-12-21T00:00:00.000Z',
  };
}

function session(sessionId: string, overrides: Partial<SessionRecord> = {}): SessionRecord {
  return {
    sessionId,
    projectPath: null,
    alias: null,
    lastActiveAt: '2026-12-21T00:00:00.000Z',
    createdAt: '2026-12-21T00:00:00.000Z',
    modelOverride: null,
    thinkingLevel: null,
    ...overrides,
  };
}

function topic(topicId: string, groupId: string, sessionId: string): TopicRecord {
  return {
    topicId,
    groupId,
    sessionId,
    title: topicId,
    objective: '',
    participants: [],
    claims: [],
    state: 'open',
    createdAt: '2026-12-21T00:00:00.000Z',
    archivedAt: null,
    conclusion: null,
  };
}

test('U-MEM-201 scope 解析：普通会话 → user，Bot 单聊 → bot，群话题 → group（按群不按话题）', () => {
  const env = makeEnv();
  try {
    env.store.saveBot(bot('bot-1'));
    env.store.saveGroup(group('group-1', 'bot-1'));
    env.store.saveTopic(topic('topic-1', 'group-1', 'sess-topic'));
    env.store.saveSession(session('sess-single'));
    env.store.saveSession(session('sess-bot', { kind: 'bot', botId: 'bot-1' }));
    env.store.saveSession(session('sess-topic', { kind: 'group-topic', topicId: 'topic-1' }));

    assert.deepEqual(env.service.resolveScope('sess-single'), {
      ok: true,
      data: { scope: { kind: 'user' }, session: env.store.getSession('sess-single') },
    });
    const botScope = env.service.resolveScope('sess-bot');
    assert.ok(botScope.ok);
    assert.deepEqual(botScope.data.scope, { kind: 'bot', botId: 'bot-1' });
    const groupScope = env.service.resolveScope('sess-topic');
    assert.ok(groupScope.ok);
    assert.deepEqual(groupScope.data.scope, { kind: 'group', groupId: 'group-1' });
  } finally {
    cleanup(env);
  }
});

test('U-MEM-202 scope 解析失败：会话不存在 / 缺 botId / 缺 topicId / 话题丢失 → 1002', () => {
  const env = makeEnv();
  try {
    assert.equal(env.service.resolveScope('nope').ok, false);
    assert.equal((env.service.resolveScope('nope') as { code: number }).code, 1002);
    env.store.saveSession(session('sess-bot-broken', { kind: 'bot' }));
    env.store.saveSession(session('sess-topic-broken', { kind: 'group-topic' }));
    env.store.saveSession(session('sess-topic-orphan', { kind: 'group-topic', topicId: 'topic-x' }));
    for (const sid of ['sess-bot-broken', 'sess-topic-broken', 'sess-topic-orphan']) {
      const result = env.service.resolveScope(sid);
      assert.equal(result.ok, false, `${sid} 应解析失败`);
      assert.equal((result as { code: number }).code, 1002);
    }
  } finally {
    cleanup(env);
  }
});

test('U-MEM-203 读写落点：Bot 单聊写 bot 文件、群话题读写 group 文件', async () => {
  const env = makeEnv();
  try {
    env.store.saveBot(bot('bot-1'));
    env.store.saveGroup(group('group-1', 'bot-1'));
    env.store.saveTopic(topic('topic-1', 'group-1', 'sess-topic'));
    env.store.saveSession(session('sess-bot', { kind: 'bot', botId: 'bot-1' }));
    env.store.saveSession(session('sess-topic', { kind: 'group-topic', topicId: 'topic-1' }));

    const botWrite = await env.service.writeSession('sess-bot', '- Bot 私有记忆 [id: aaaaaaaa; source: user]\n');
    assert.ok(botWrite.ok);
    assert.deepEqual(botWrite.data.scope, { kind: 'bot', botId: 'bot-1' });
    assert.ok(fs.existsSync(path.join(env.root, 'memory', 'bots', 'bot-1', 'MEMORY.md')));

    const groupWrite = await env.service.writeSession('sess-topic', '- 群共享记忆 [id: bbbbbbbb; source: user]\n');
    assert.ok(groupWrite.ok);
    assert.deepEqual(groupWrite.data.scope, { kind: 'group', groupId: 'group-1' });

    const groupRead = await env.service.readSession('sess-topic');
    assert.ok(groupRead.ok);
    assert.match(groupRead.data.text, /群共享记忆/);
    assert.ok(!groupRead.data.text.includes('Bot 私有记忆'));
  } finally {
    cleanup(env);
  }
});

test('U-MEM-204 侧栏别名：bot/group 直取，未知 ID 返回 1002', async () => {
  const env = makeEnv();
  try {
    env.store.saveBot(bot('bot-1'));
    env.store.saveGroup(group('group-1', 'bot-1'));
    const botRead = await env.service.readBot('bot-1');
    assert.ok(botRead.ok);
    assert.deepEqual(botRead.data.scope, { kind: 'bot', botId: 'bot-1' });
    const missingBot = await env.service.readBot('bot-x');
    assert.equal(missingBot.ok, false);
    assert.equal(!missingBot.ok && missingBot.code, 1002);
    const groupRead = await env.service.readGroup('group-x');
    assert.equal(groupRead.ok, false);
    assert.equal(!groupRead.ok && groupRead.code, 1002);
  } finally {
    cleanup(env);
  }
});

test('U-MEM-205 RPC 信封：memory/read 成功与参数校验', async () => {
  const env = makeEnv();
  try {
    env.store.saveSession(session('sess-single'));
    const bad = await env.api.methods['memory/read']?.({});
    assert.equal(bad?.code, 1001);
    const okRead = await env.api.methods['memory/read']?.({ sessionId: 'sess-single' });
    assert.equal(okRead?.code, 0);
    const data = okRead?.data as { text: string; mtime: number | null; scope: { kind: string } };
    assert.equal(data.text, '');
    assert.equal(data.mtime, null);
    assert.equal(data.scope.kind, 'user');
    const missing = await env.api.methods['memory/read']?.({ sessionId: 'nope' });
    assert.equal(missing?.code, 1002);
  } finally {
    cleanup(env);
  }
});

test('U-MEM-206 RPC：memory/write 超上限 1008、mtime 冲突 1009', async () => {
  const env = makeEnv();
  try {
    env.store.saveSession(session('sess-single'));
    const lines: string[] = [];
    for (let i = 0; i < 120; i += 1) {
      lines.push(`- ${'记'.repeat(290)} [id: ${i.toString(16).padStart(8, '0')}; source: user]`);
    }
    const tooLong = await env.api.methods['memory/write']?.({
      sessionId: 'sess-single',
      text: `${lines.join('\n')}\n`,
    });
    assert.equal(tooLong?.code, 1008);

    const first = await env.api.methods['memory/write']?.({
      sessionId: 'sess-single',
      text: '- 第一条 [id: 12345678; source: user]\n',
    });
    assert.equal(first?.code, 0);
    const mtime = (first?.data as { mtime: number }).mtime;
    fs.writeFileSync(
      path.join(env.root, 'agent', 'memory', 'MEMORY.md'),
      '- 外部改动 [id: 87654321]\n',
      'utf8',
    );
    fs.utimesSync(path.join(env.root, 'agent', 'memory', 'MEMORY.md'), new Date(), new Date(Date.now() + 5000));
    const conflict = await env.api.methods['memory/write']?.({
      sessionId: 'sess-single',
      text: '- 第二条 [id: 33333333; source: user]\n',
      mtime,
    });
    assert.equal(conflict?.code, 1009);
  } finally {
    cleanup(env);
  }
});

test('U-MEM-207 RPC：bot/getMemory 与 group/saveMemory 别名转发', async () => {
  const env = makeEnv();
  try {
    env.store.saveBot(bot('bot-1'));
    env.store.saveGroup(group('group-1', 'bot-1'));
    const botRead = await env.api.methods['bot/getMemory']?.({ botId: 'bot-1' });
    assert.equal(botRead?.code, 0);
    assert.deepEqual((botRead?.data as { scope: unknown }).scope, { kind: 'bot', botId: 'bot-1' });
    const groupSave = await env.api.methods['group/saveMemory']?.({
      groupId: 'group-1',
      text: '- 群规 [id: cccccccc; source: user]\n',
    });
    assert.equal(groupSave?.code, 0);
    const groupRead = await env.api.methods['group/getMemory']?.({ groupId: 'group-1' });
    assert.match((groupRead?.data as { text: string }).text, /群规/);
    const unknown = await env.api.methods['bot/getMemory']?.({ botId: 'nope' });
    assert.equal(unknown?.code, 1002);
  } finally {
    cleanup(env);
  }
});

test('U-MEM-208 RPC：memory/recall 与 memory/remove', async () => {
  const env = makeEnv();
  try {
    env.store.saveSession(session('sess-single'));
    const appended = await env.api.methods['memory/append']?.({
      sessionId: 'sess-single',
      text: '接口先定契约',
    });
    assert.equal(appended?.code, 0);
    const recalled = await env.api.methods['memory/recall']?.({
      sessionId: 'sess-single',
      query: '接口',
    });
    assert.equal(recalled?.code, 0);
    const entries = (recalled?.data as { entries: { id: string }[] }).entries;
    assert.equal(entries.length, 1);
    const removed = await env.api.methods['memory/remove']?.({
      sessionId: 'sess-single',
      id: entries[0]?.id,
    });
    assert.equal(removed?.code, 0);
    const after = await env.api.methods['memory/read']?.({ sessionId: 'sess-single' });
    assert.equal((after?.data as { text: string }).text.trim(), '');
  } finally {
    cleanup(env);
  }
});

test('U-MEM-209 RPC：memory/getSettings 默认开，setSettings 即时生效，非布尔 1001', async () => {
  const env = makeEnv();
  try {
    let autoReview = true;
    const api = createMemoryApi(env.service, {
      userDataDir: env.root,
      autoReview: {
        get: () => autoReview,
        set: (enabled) => {
          autoReview = enabled;
        },
      },
    });
    const initial = await api.methods['memory/getSettings']?.({});
    assert.equal(initial?.code, 0);
    assert.deepEqual(initial?.data, { autoReview: true });

    const off = await api.methods['memory/setSettings']?.({ autoReview: false });
    assert.equal(off?.code, 0);
    assert.deepEqual(off?.data, { autoReview: false });
    assert.equal(autoReview, false, '端口必须收到写入（即时生效）');
    const afterOff = await api.methods['memory/getSettings']?.({});
    assert.deepEqual(afterOff?.data, { autoReview: false });

    const on = await api.methods['memory/setSettings']?.({ autoReview: true });
    assert.equal(on?.code, 0);
    assert.equal(autoReview, true);

    for (const bad of [{}, { autoReview: 'yes' }, { autoReview: 1 }, null]) {
      const r = await api.methods['memory/setSettings']?.(bad);
      assert.equal(r?.code, 1001, `${JSON.stringify(bad)} 应 1001`);
    }
  } finally {
    cleanup(env);
  }
});

test('U-MEM-210 RPC：memory/listLegacy 与 memory/readLegacy 只读且越界 1001', async () => {
  const env = makeEnv();
  try {
    const legacyDir = path.join(env.root, 'agent', 'memory');
    fs.mkdirSync(path.join(legacyDir, 'daily'), { recursive: true });
    fs.writeFileSync(path.join(legacyDir, 'SCRATCHPAD.md'), '旧草稿', 'utf8');
    fs.writeFileSync(path.join(legacyDir, 'daily', '2026-12-20.md'), '旧日记', 'utf8');
    const api = createMemoryApi(env.service, { userDataDir: env.root });
    const listed = await api.methods['memory/listLegacy']?.({});
    assert.equal(listed?.code, 0);
    const items = (listed?.data as { items: { path: string }[] }).items;
    assert.deepEqual(items.map((i) => i.path).sort(), ['SCRATCHPAD.md', 'daily/2026-12-20.md']);
    const read = await api.methods['memory/readLegacy']?.({ path: 'daily/2026-12-20.md' });
    assert.equal(read?.code, 0);
    assert.equal((read?.data as { text: string }).text, '旧日记');
    const escape = await api.methods['memory/readLegacy']?.({ path: '../forge-store.json' });
    assert.equal(escape?.code, 1001);
  } finally {
    cleanup(env);
  }
});
