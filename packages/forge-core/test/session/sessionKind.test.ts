/**
 * 会话种类与归档（FORGE-007 / P2b）。
 *
 * 覆盖 docs/test/02_session/coverage-matrix-p2b.md：
 * - U-SM-010 建会话默认 kind='single'，v2 字段落库为默认值
 * - U-SM-011 kind='bot'：botId 存在 → projectPath=null、workDir=bot.workDir
 * - U-SM-012 kind='bot'：缺 botId → 1001
 * - U-SM-013 kind='bot'：botId 不存在 → 1002
 * - U-SM-014 kind='group-topic'：topicId 存在 → workDir=群 workDir（群目录优先）
 * - U-SM-015 kind='group-topic'：缺 topicId → 1001；topicId 不存在 → 1002
 * - U-SM-016 engine 未接入（非 available）→ 1001
 * - U-SM-017 workDir 非空但不是已存在目录 → 1001
 * - U-SM-018 kind 非法 → 1001
 * - U-SM-019 querySessionList 返回 kind/botId/topicId/engine/archivedAt
 * - U-SM-020 querySessionList 按 kind 过滤
 * - U-SM-021 archiveSession 置 archivedAt、返回 session、通知释放运行时端口
 * - U-SM-022 重复归档幂等（archivedAt 不被改写）
 * - U-SM-023 archiveSession 空 id → 1001；会话不存在 → 1002
 * - U-SM-024 unarchiveSession 清 archivedAt；未归档会话幂等
 * - U-SM-025 归档后 updateSessionAlias 被只读门禁拦截（1007）
 *
 * 夹具口径：真实 ForgeStore（临时目录）+ mock pi 适配器；bot/群/话题直接用 store 写入，
 * 不走 P2a 的 bot/* group/* topic/* RPC（那部分不在本卡）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ForgeStore } from '../../src/store/index.ts';
import { SessionService } from '../../src/session/sessionService.ts';
import type { PiSessionAdapter } from '../../src/session/sessionService.ts';

/** pi 会话适配器 mock：记录调用；deleteSession 记下 workDir 透传值 */
class MockPiAdapter implements PiSessionAdapter {
  createCalls: Array<string | null> = [];
  deleteCalls: Array<{ sessionId: string; projectPath: string | null; workDir?: string | null }> = [];
  private counter = 0;

  async createSession(projectPath: string | null): Promise<string> {
    this.createCalls.push(projectPath);
    this.counter += 1;
    return `sess-${this.counter}`;
  }

  async stopSession(_sessionId: string): Promise<void> {
    /* no-op */
  }

  async deleteSession(
    sessionId: string,
    projectPath: string | null,
    workDir?: string | null,
  ): Promise<void> {
    this.deleteCalls.push({ sessionId, projectPath, workDir });
  }
}

interface Fixture {
  tmp: string;
  service: SessionService;
  store: ForgeStore;
  adapter: MockPiAdapter;
  released: string[];
  projectDir: string;
  botDir: string;
  groupDir: string;
}

/** 临时目录 + 真实 store + mock 适配器；建好一个项目 / Bot / 群 / 话题 */
function makeFixture(): Fixture {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-session-kind-'));
  const projectDir = path.join(tmp, 'proj');
  const botDir = path.join(tmp, 'bot-workspace');
  const groupDir = path.join(tmp, 'group-workspace');
  for (const dir of [projectDir, botDir, groupDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const store = new ForgeStore(path.join(tmp, 'forge-store.json'));
  const added = store.addProject({
    path: projectDir,
    alias: 'proj',
    createdAt: new Date().toISOString(),
    lastOpenedAt: null,
    trustState: 'untrusted',
  });
  assert.ok(added.ok);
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
    objective: '目标',
    participants: [],
    claims: [],
    state: 'open',
    createdAt: now,
    archivedAt: null,
    conclusion: null,
  });
  const adapter = new MockPiAdapter();
  const released: string[] = [];
  const service = new SessionService(store, adapter, {
    onArchived: (sessionId) => {
      released.push(sessionId);
    },
  });
  return { tmp, service, store, adapter, released, projectDir, botDir, groupDir };
}

/** 清理临时目录 */
function cleanup(tmp: string): void {
  fs.rmSync(tmp, { recursive: true, force: true });
}

test('U-SM-010 默认建会话：kind=single、engine=pi，botId/topicId/workDir/archivedAt 为 null', async () => {
  const f = makeFixture();
  try {
    const result = await f.service.createSession(f.projectDir);
    assert.ok(result.ok);
    const session = result.data.session;
    assert.equal(session.kind, 'single');
    assert.equal(session.engine, 'pi');
    assert.equal(session.botId, null);
    assert.equal(session.topicId, null);
    assert.equal(session.workDir, null);
    assert.equal(session.archivedAt, null);
    // 旧调用（只传 projectPath）行为不变：项目已注册 → 落库并归属该项目
    assert.equal(f.store.getSession(session.sessionId)?.projectPath, f.store.listSessions()[0]?.projectPath);
  } finally {
    cleanup(f.tmp);
  }
});

test('U-SM-011 kind=bot：botId 存在 → projectPath=null、workDir=Bot 工作目录', async () => {
  const f = makeFixture();
  try {
    const result = await f.service.createSession(null, { kind: 'bot', botId: 'bot-1' });
    assert.ok(result.ok);
    const session = result.data.session;
    assert.equal(session.kind, 'bot');
    assert.equal(session.botId, 'bot-1');
    assert.equal(session.projectPath, null);
    assert.equal(session.workDir, f.botDir);
    assert.equal(session.engine, 'pi');
  } finally {
    cleanup(f.tmp);
  }
});

test('U-SM-012 kind=bot 缺 botId → 1001', async () => {
  const f = makeFixture();
  try {
    const result = await f.service.createSession(null, { kind: 'bot' });
    assert.equal(result.ok, false);
    assert.equal(result.ok === false && result.code, 1001);
  } finally {
    cleanup(f.tmp);
  }
});

test('U-SM-013 kind=bot botId 不存在 → 1002', async () => {
  const f = makeFixture();
  try {
    const result = await f.service.createSession(null, { kind: 'bot', botId: 'bot-missing' });
    assert.equal(result.ok, false);
    assert.equal(result.ok === false && result.code, 1002);
  } finally {
    cleanup(f.tmp);
  }
});

test('U-SM-014 kind=group-topic：workDir 取群目录（优先于管理员 Bot 目录）', async () => {
  const f = makeFixture();
  try {
    const result = await f.service.createSession(null, {
      kind: 'group-topic',
      topicId: 'top-1',
    });
    assert.ok(result.ok);
    const session = result.data.session;
    assert.equal(session.kind, 'group-topic');
    assert.equal(session.topicId, 'top-1');
    assert.equal(session.projectPath, null);
    assert.equal(session.workDir, f.groupDir);
    assert.notEqual(session.workDir, f.botDir);
  } finally {
    cleanup(f.tmp);
  }
});

test('U-SM-015 kind=group-topic：缺 topicId → 1001；topicId 不存在 → 1002', async () => {
  const f = makeFixture();
  try {
    const missing = await f.service.createSession(null, { kind: 'group-topic' });
    assert.equal(missing.ok, false);
    assert.equal(missing.ok === false && missing.code, 1001);
    const unknown = await f.service.createSession(null, { kind: 'group-topic', topicId: 'top-missing' });
    assert.equal(unknown.ok, false);
    assert.equal(unknown.ok === false && unknown.code, 1002);
  } finally {
    cleanup(f.tmp);
  }
});

test('U-SM-016 engine 未接入（能力表 available=false 或未知）→ 1001', async () => {
  const f = makeFixture();
  try {
    const unknown = await f.service.createSession(null, { engine: 'claude-code' });
    assert.equal(unknown.ok, false);
    assert.equal(unknown.ok === false && unknown.code, 1001);
    const empty = await f.service.createSession(null, { engine: '  ' });
    assert.equal(empty.ok, false);
    assert.equal(empty.ok === false && empty.code, 1001);
  } finally {
    cleanup(f.tmp);
  }
});

test('U-SM-017 workDir 非空但不是已存在目录 → 1001（不静默回退 free-workspace）', async () => {
  const f = makeFixture();
  try {
    const missing = await f.service.createSession(null, {
      workDir: path.join(f.tmp, 'not-exist'),
    });
    assert.equal(missing.ok, false);
    assert.equal(missing.ok === false && missing.code, 1001);
    // 已存在目录放行（single 会话的显式 workDir 覆盖）
    const ok = await f.service.createSession(null, { workDir: f.botDir });
    assert.ok(ok.ok);
    assert.equal(ok.data.session.workDir, f.botDir);
  } finally {
    cleanup(f.tmp);
  }
});

test('U-SM-018 kind 非法 → 1001', async () => {
  const f = makeFixture();
  try {
    const result = await f.service.createSession(null, { kind: 'group' as never });
    assert.equal(result.ok, false);
    assert.equal(result.ok === false && result.code, 1001);
  } finally {
    cleanup(f.tmp);
  }
});

test('U-SM-019/020 querySessionList 带 kind 等新字段，且可按 kind 过滤', async () => {
  const f = makeFixture();
  try {
    await f.service.createSession(f.projectDir);
    await f.service.createSession(null, { kind: 'bot', botId: 'bot-1' });
    await f.service.createSession(null, { kind: 'group-topic', topicId: 'top-1' });
    const all = f.service.querySessionList();
    assert.ok(all.ok);
    assert.equal(all.data.sessions.length, 3);
    for (const session of all.data.sessions) {
      assert.equal(typeof session.engine, 'string');
      assert.ok('kind' in session);
      assert.ok('botId' in session);
      assert.ok('topicId' in session);
      assert.ok('archivedAt' in session);
    }
    const bots = f.service.querySessionList(undefined, 'bot');
    assert.ok(bots.ok);
    assert.equal(bots.data.sessions.length, 1);
    assert.equal(bots.data.sessions[0]?.botId, 'bot-1');
    const topics = f.service.querySessionList(undefined, 'group-topic');
    assert.ok(topics.ok);
    assert.equal(topics.data.sessions.length, 1);
    assert.equal(topics.data.sessions[0]?.topicId, 'top-1');
  } finally {
    cleanup(f.tmp);
  }
});

test('U-SM-021 archiveSession 置 archivedAt 并通知释放运行时端口', async () => {
  const f = makeFixture();
  try {
    const created = await f.service.createSession(null, { kind: 'bot', botId: 'bot-1' });
    assert.ok(created.ok);
    const sessionId = created.data.session.sessionId;
    const result = await f.service.archiveSession(sessionId);
    assert.ok(result.ok);
    assert.equal(typeof result.data.session.archivedAt, 'string');
    assert.deepEqual(f.released, [sessionId]);
    assert.equal(f.store.getSession(sessionId)?.archivedAt, result.data.session.archivedAt);
  } finally {
    cleanup(f.tmp);
  }
});

test('U-SM-022 重复归档幂等：archivedAt 不被改写，也不重复通知释放', async () => {
  const f = makeFixture();
  try {
    const created = await f.service.createSession(f.projectDir);
    assert.ok(created.ok);
    const sessionId = created.data.session.sessionId;
    const first = await f.service.archiveSession(sessionId);
    assert.ok(first.ok);
    const stamp = first.data.session.archivedAt;
    const second = await f.service.archiveSession(sessionId);
    assert.ok(second.ok);
    assert.equal(second.data.session.archivedAt, stamp);
    assert.equal(f.released.length, 1);
  } finally {
    cleanup(f.tmp);
  }
});

test('U-SM-023 archiveSession 空 id → 1001；会话不存在 → 1002', async () => {
  const f = makeFixture();
  try {
    const empty = await f.service.archiveSession('');
    assert.equal(empty.ok, false);
    assert.equal(empty.ok === false && empty.code, 1001);
    const missing = await f.service.archiveSession('sess-missing');
    assert.equal(missing.ok, false);
    assert.equal(missing.ok === false && missing.code, 1002);
  } finally {
    cleanup(f.tmp);
  }
});

test('U-SM-024 unarchiveSession 清 archivedAt；未归档会话幂等', async () => {
  const f = makeFixture();
  try {
    const created = await f.service.createSession(f.projectDir);
    assert.ok(created.ok);
    const sessionId = created.data.session.sessionId;
    await f.service.archiveSession(sessionId);
    const restored = f.service.unarchiveSession(sessionId);
    assert.ok(restored.ok);
    assert.equal(restored.data.session.archivedAt, null);
    const again = f.service.unarchiveSession(sessionId);
    assert.ok(again.ok);
    assert.equal(again.data.session.archivedAt, null);
  } finally {
    cleanup(f.tmp);
  }
});

test('U-SM-025 归档后 updateSessionAlias 返回 1007（只读门禁）', async () => {
  const f = makeFixture();
  try {
    const created = await f.service.createSession(f.projectDir);
    assert.ok(created.ok);
    const sessionId = created.data.session.sessionId;
    await f.service.archiveSession(sessionId);
    const result = f.service.updateSessionAlias(sessionId, '新名字');
    assert.equal(result.ok, false);
    assert.equal(result.ok === false && result.code, 1007);
    // 未归档会话照常可改
    await f.service.unarchiveSession(sessionId);
    const ok = f.service.updateSessionAlias(sessionId, '新名字');
    assert.ok(ok.ok);
  } finally {
    cleanup(f.tmp);
  }
});

test('U-SM-026 group-topic：话题已归档 → 1007，不建会话', async () => {
  const f = makeFixture();
  try {
    const topic = f.store.getTopic('top-1')!;
    f.store.saveTopic({ ...topic, state: 'archived', archivedAt: new Date().toISOString() });
    const before = f.store.listSessions().length;
    const result = await f.service.createSession(null, { kind: 'group-topic', topicId: 'top-1' });
    assert.equal(result.ok, false);
    assert.equal(result.ok === false && result.code, 1007);
    assert.equal(f.store.listSessions().length, before, '不得建会话');
  } finally {
    cleanup(f.tmp);
  }
});

test('U-SM-027 group-topic：话题已绑定会话 → 1003；未绑定 open 话题成功', async () => {
  const f = makeFixture();
  try {
    const topic = f.store.getTopic('top-1')!;
    f.store.saveTopic({ ...topic, sessionId: 'sess-bound' });
    const conflict = await f.service.createSession(null, { kind: 'group-topic', topicId: 'top-1' });
    assert.equal(conflict.ok, false);
    assert.equal(conflict.ok === false && conflict.code, 1003);

    f.store.saveTopic({ ...topic, sessionId: '' });
    const okResult = await f.service.createSession(null, { kind: 'group-topic', topicId: 'top-1' });
    assert.ok(okResult.ok, 'open 且未绑定应成功');
    assert.equal(okResult.data.session.kind, 'group-topic');
    assert.equal(okResult.data.session.topicId, 'top-1');
  } finally {
    cleanup(f.tmp);
  }
});

test('U-SM-028 archive/unarchive 返回 changed：仅实际切换为 true', async () => {
  const f = makeFixture();
  try {
    const created = await f.service.createSession(f.projectDir);
    assert.ok(created.ok);
    const sessionId = created.data.session.sessionId;
    const first = await f.service.archiveSession(sessionId);
    assert.ok(first.ok && first.data.changed === true);
    const again = await f.service.archiveSession(sessionId);
    assert.ok(again.ok && again.data.changed === false, '重复归档是幂等空操作');
    const restored = f.service.unarchiveSession(sessionId);
    assert.ok(restored.ok && restored.data.changed === true);
    const againRestored = f.service.unarchiveSession(sessionId);
    assert.ok(againRestored.ok && againRestored.data.changed === false);
    assert.equal(f.released.length, 1, '释放运行时只发生一次');
  } finally {
    cleanup(f.tmp);
  }
});

test('U-SM-029 unarchiveSession：群话题 1007（终态），普通/Bot 会话仍可取消归档', async () => {
  const f = makeFixture();
  try {
    // 群话题：先建再归档，取消归档被拒
    const topicSession = await f.service.createSession(null, { kind: 'group-topic', topicId: 'top-1' });
    assert.ok(topicSession.ok);
    const topicSessionId = topicSession.data.session.sessionId;
    await f.service.archiveSession(topicSessionId);
    const topicUnarchive = f.service.unarchiveSession(topicSessionId);
    assert.equal(topicUnarchive.ok, false);
    assert.equal(topicUnarchive.ok === false && topicUnarchive.code, 1007);
    assert.equal(
      topicUnarchive.ok === false && topicUnarchive.message,
      '群话题归档后不可取消归档',
    );
    assert.equal(f.store.getSession(topicSessionId)?.archivedAt !== null, true, '仍保持归档');

    // 普通会话：可取消归档
    const plain = await f.service.createSession(f.projectDir);
    assert.ok(plain.ok);
    const plainId = plain.data.session.sessionId;
    await f.service.archiveSession(plainId);
    const plainRestored = f.service.unarchiveSession(plainId);
    assert.ok(plainRestored.ok && plainRestored.data.changed === true);

    // Bot 会话：可取消归档
    const botSession = await f.service.createSession(null, { kind: 'bot', botId: 'bot-1' });
    assert.ok(botSession.ok);
    const botId = botSession.data.session.sessionId;
    await f.service.archiveSession(botId);
    const botRestored = f.service.unarchiveSession(botId);
    assert.ok(botRestored.ok && botRestored.data.changed === true);
  } finally {
    cleanup(f.tmp);
  }
});
