/**
 * 会话 RPC 的会话种类 / 归档扩展（FORGE-007 / P2b，契约 §2.1、§2.2、§8.5）。
 *
 * 覆盖 docs/test/02_session/coverage-matrix-p2b.md：
 * - A-SM-010 session/createSession 透传 kind/engine/botId/topicId/workDir（缺省=现状）
 * - A-SM-011 session/querySessionList 返回新字段并支持 kind 过滤
 * - A-SM-012 session/archiveSession / unarchiveSession 信封 + session.archived 事件
 * - A-SM-013 归档会话写操作经 RPC 返回 1007（错误码不被改写成 5000）
 *
 * 夹具：真实 ForgeStore + mock pi 适配器 + 真实 EventEmitter（断言事件发射）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { ForgeStore } from '../../src/store/index.ts';
import { SessionService } from '../../src/session/sessionService.ts';
import { SessionApi } from '../../src/rpc/sessionMethods.ts';
import type { PiSessionAdapter } from '../../src/session/sessionService.ts';
import type { RpcResult } from '../../src/rpc/projectMethods.ts';

/** pi 适配器 mock（只用到 create/stop/delete） */
class MockPiAdapter implements PiSessionAdapter {
  private counter = 0;

  async createSession(): Promise<string> {
    this.counter += 1;
    return `sess-${this.counter}`;
  }

  async stopSession(): Promise<void> {
    /* no-op */
  }

  async deleteSession(): Promise<void> {
    /* no-op */
  }
}

interface Fixture {
  tmp: string;
  store: ForgeStore;
  api: SessionApi;
  events: Array<{ name: string; payload: unknown }>;
}

/** 临时目录 + store + api；建好 Bot / 群 / 话题夹具 */
function makeFixture(): Fixture {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-session-rpc-p2b-'));
  const botDir = path.join(tmp, 'bot-ws');
  const groupDir = path.join(tmp, 'group-ws');
  fs.mkdirSync(botDir, { recursive: true });
  fs.mkdirSync(groupDir, { recursive: true });
  const store = new ForgeStore(path.join(tmp, 'forge-store.json'));
  const now = new Date().toISOString();
  store.saveBot({
    botId: 'bot-1',
    name: '甲',
    role: 'dev',
    color: 'blue',
    engine: 'pi',
    model: null,
    thinking: null,
    instructions: '',
    workDir: botDir,
    createdAt: now,
    updatedAt: now,
  });
  store.saveGroup({
    groupId: 'grp-1',
    name: '群一',
    notice: '',
    adminBotId: 'bot-1',
    workDir: groupDir,
    createdAt: now,
  });
  store.saveTopic({
    topicId: 'top-1',
    groupId: 'grp-1',
    sessionId: '',
    title: '话题一',
    objective: '',
    participants: [],
    claims: [],
    state: 'open',
    createdAt: now,
    archivedAt: null,
    conclusion: null,
  });
  const events: Array<{ name: string; payload: unknown }> = [];
  const emitter = new EventEmitter();
  const record = (name: string) => (payload: unknown) => events.push({ name, payload });
  for (const name of [
    'session.created',
    'session.updated',
    'session.removed',
    'session.archived',
    'session.unarchived',
  ]) {
    emitter.on(name, record(name));
  }
  const service = new SessionService(store, new MockPiAdapter());
  const api = new SessionApi(service, emitter);
  return { tmp, store, api, events };
}

/** 调用方法并断言信封形状 */
async function invoke(api: SessionApi, method: string, params: unknown): Promise<RpcResult> {
  const handler = api.methods[method];
  assert.ok(handler !== undefined, `方法未注册: ${method}`);
  return await handler(params);
}

test('A-SM-010 createSession 透传 kind/engine/botId/topicId/workDir', async () => {
  const f = makeFixture();
  try {
    const bot = await invoke(f.api, 'session/createSession', { kind: 'bot', botId: 'bot-1' });
    assert.equal(bot.code, 0);
    const botSession = (bot.data as { session: { kind: string; workDir: string; projectPath: null } }).session;
    assert.equal(botSession.kind, 'bot');
    assert.equal(botSession.workDir, path.join(f.tmp, 'bot-ws'));
    assert.equal(botSession.projectPath, null);

    const topic = await invoke(f.api, 'session/createSession', {
      kind: 'group-topic',
      topicId: 'top-1',
    });
    assert.equal(topic.code, 0);
    const topicSession = (topic.data as { session: { kind: string; topicId: string } }).session;
    assert.equal(topicSession.kind, 'group-topic');
    assert.equal(topicSession.topicId, 'top-1');

    // 不传 kind = 现状（自由会话 single）
    const plain = await invoke(f.api, 'session/createSession', {});
    assert.equal(plain.code, 0);
    assert.equal((plain.data as { session: { kind: string } }).session.kind, 'single');
  } finally {
    fs.rmSync(f.tmp, { recursive: true, force: true });
  }
});

test('A-SM-011 querySessionList 返回新字段，并支持 kind 过滤', async () => {
  const f = makeFixture();
  try {
    await invoke(f.api, 'session/createSession', { kind: 'bot', botId: 'bot-1' });
    await invoke(f.api, 'session/createSession', { kind: 'group-topic', topicId: 'top-1' });
    const all = await invoke(f.api, 'session/querySessionList', {});
    assert.equal(all.code, 0);
    const sessions = (all.data as { sessions: Array<Record<string, unknown>> }).sessions;
    assert.equal(sessions.length, 2);
    for (const session of sessions) {
      assert.equal(typeof session.engine, 'string');
      assert.ok('archivedAt' in session);
      assert.ok('kind' in session);
    }
    const filtered = await invoke(f.api, 'session/querySessionList', { kind: 'group-topic' });
    assert.equal(filtered.code, 0);
    const onlyTopics = (filtered.data as { sessions: Array<{ kind: string }> }).sessions;
    assert.equal(onlyTopics.length, 1);
    assert.equal(onlyTopics[0]?.kind, 'group-topic');
    // 非法 kind → 1001（不静默返回空列表，避免"过滤写错了看不出来"）
    const bad = await invoke(f.api, 'session/querySessionList', { kind: 'nope' });
    assert.equal(bad.code, 1001);
  } finally {
    fs.rmSync(f.tmp, { recursive: true, force: true });
  }
});

test('A-SM-012 archiveSession / unarchiveSession：信封 + session.archived 事件', async () => {
  const f = makeFixture();
  try {
    const created = await invoke(f.api, 'session/createSession', { kind: 'bot', botId: 'bot-1' });
    const sessionId = (created.data as { session: { sessionId: string } }).session.sessionId;
    const archived = await invoke(f.api, 'session/archiveSession', { sessionId });
    assert.equal(archived.code, 0);
    const archivedSession = (archived.data as { session: { archivedAt: string | null } }).session;
    assert.equal(typeof archivedSession.archivedAt, 'string');
    assert.equal(f.events.filter((e) => e.name === 'session.archived').length, 1);
    assert.deepEqual(f.events.find((e) => e.name === 'session.archived')?.payload, { sessionId });

    const restored = await invoke(f.api, 'session/unarchiveSession', { sessionId });
    assert.equal(restored.code, 0);
    assert.equal((restored.data as { session: { archivedAt: string | null } }).session.archivedAt, null);
    assert.equal(f.events.filter((e) => e.name === 'session.unarchived').length, 1);

    // 参数 / 不存在
    assert.equal((await invoke(f.api, 'session/archiveSession', {})).code, 1001);
    assert.equal((await invoke(f.api, 'session/archiveSession', { sessionId: 'nope' })).code, 1002);
  } finally {
    fs.rmSync(f.tmp, { recursive: true, force: true });
  }
});

test('A-SM-014 重复 archive/unarchive 是幂等空操作，不再发事件', async () => {
  const f = makeFixture();
  try {
    const created = await invoke(f.api, 'session/createSession', { kind: 'bot', botId: 'bot-1' });
    const sessionId = (created.data as { session: { sessionId: string } }).session.sessionId;
    assert.equal((await invoke(f.api, 'session/archiveSession', { sessionId })).code, 0);
    assert.equal((await invoke(f.api, 'session/archiveSession', { sessionId })).code, 0);
    assert.equal(
      f.events.filter((e) => e.name === 'session.archived').length,
      1,
      '第二次归档不得再发事件',
    );
    assert.equal((await invoke(f.api, 'session/unarchiveSession', { sessionId })).code, 0);
    assert.equal((await invoke(f.api, 'session/unarchiveSession', { sessionId })).code, 0);
    assert.equal(
      f.events.filter((e) => e.name === 'session.unarchived').length,
      1,
      '第二次取消归档不得再发事件',
    );
  } finally {
    fs.rmSync(f.tmp, { recursive: true, force: true });
  }
});

test('A-SM-013 归档会话的改名写操作经 RPC 返回 1007', async () => {
  const f = makeFixture();
  try {
    const created = await invoke(f.api, 'session/createSession', { kind: 'bot', botId: 'bot-1' });
    const sessionId = (created.data as { session: { sessionId: string } }).session.sessionId;
    await invoke(f.api, 'session/archiveSession', { sessionId });
    const renamed = await invoke(f.api, 'session/updateSessionAlias', {
      sessionId,
      alias: '新名字',
    });
    assert.equal(renamed.code, 1007);
  } finally {
    fs.rmSync(f.tmp, { recursive: true, force: true });
  }
});
