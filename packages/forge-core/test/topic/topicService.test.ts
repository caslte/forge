/**
 * 话题服务单测（FORGE-006 / P2a，契约 §1.2 / §2.1 / §3.5）。
 *
 * 覆盖：建话题（话题行 + 话题会话一次落库、字段口径、sessionId 唯一、参与者校验）、
 * 列表、归档（结论写群记忆 `source: archive` + `topic`、话题与会话归档、重复归档 1007）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ForgeStore } from '../../src/store/forgeStore.ts';
import { BotService } from '../../src/bot/botService.ts';
import { GroupService } from '../../src/group/groupService.ts';
import { TopicService } from '../../src/topic/topicService.ts';
import { MemoryStore } from '../../src/memory/memoryStore.ts';
import { MemoryService } from '../../src/memory/memoryService.ts';
import { parseMemoryFile } from '../../src/memory/memoryFormat.ts';

interface Env {
  root: string;
  store: ForgeStore;
  bots: BotService;
  groups: GroupService;
  topics: TopicService;
  workDir: string;
  groupId: string;
  adminBotId: string;
  memberBotId: string;
}

function makeEnv(): Env {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-topic-'));
  const workDir = path.join(root, 'work');
  fs.mkdirSync(workDir, { recursive: true });
  const store = new ForgeStore(path.join(root, 'forge-store.json'));
  const now = (): Date => new Date('2026-12-21T00:00:00.000Z');
  const bots = new BotService({ store, now });
  const groups = new GroupService({ store, now });
  const memoryService = new MemoryService({ store, memoryStore: new MemoryStore(root) });
  const topics = new TopicService({ store, memoryService, now });
  const admin = bots.create({ name: '管理员' });
  const member = bots.create({ name: '成员' });
  if (!admin.ok || !member.ok) throw new Error('测试准备失败');
  const group = groups.create({
    name: '开发群',
    adminBotId: admin.data.bot.botId,
    workDir,
    members: [member.data.bot.botId],
  });
  if (!group.ok) throw new Error('测试准备失败：建群');
  return {
    root,
    store,
    bots,
    groups,
    topics,
    workDir,
    groupId: group.data.group.groupId,
    adminBotId: admin.data.bot.botId,
    memberBotId: member.data.bot.botId,
  };
}

function cleanup(root: string): void {
  fs.rmSync(root, { recursive: true, force: true });
}

test('U-TOP-001 create：话题行 + 话题会话一次落库，字段按契约 §1.1/§1.2', () => {
  const env = makeEnv();
  try {
    const result = env.topics.create({
      groupId: env.groupId,
      title: '重构扫描器',
      objective: '拆分引擎',
      participants: [env.memberBotId],
    });
    assert.ok(result.ok);
    const { topic, sessionId } = result.data;
    assert.match(topic.topicId, /^topic-[0-9a-f]{8}$/);
    assert.equal(topic.state, 'open');
    assert.deepEqual(topic.claims, []);
    assert.deepEqual(topic.participants, [env.memberBotId]);
    assert.equal(topic.archivedAt, null);
    assert.equal(topic.conclusion, null);
    assert.equal(sessionId, topic.sessionId);

    const session = env.store.getSession(sessionId);
    assert.ok(session);
    assert.equal(session.kind, 'group-topic');
    assert.equal(session.botId, null);
    assert.equal(session.topicId, topic.topicId);
    assert.equal(session.workDir, env.workDir);
    assert.equal(session.engine, 'pi');
    assert.equal(session.projectPath, null);
    assert.equal(session.archivedAt, null);
    assert.equal(session.alias, '重构扫描器');
  } finally {
    cleanup(env.root);
  }
});

test('U-TOP-002 create：群不存在 1002、标题空/超长 1001、非成员参与者 1001', () => {
  const env = makeEnv();
  try {
    assert.equal(
      (env.topics.create({ groupId: 'group-none', title: 't' }) as { code: number }).code,
      1002,
    );
    assert.equal((env.topics.create({ groupId: env.groupId, title: '  ' }) as { code: number }).code, 1001);
    assert.equal(
      (env.topics.create({ groupId: env.groupId, title: '长'.repeat(121) }) as { code: number }).code,
      1001,
    );
    const outsider = env.bots.create({ name: '外人' });
    assert.ok(outsider.ok);
    const result = env.topics.create({
      groupId: env.groupId,
      title: 't',
      participants: [outsider.data.bot.botId],
    });
    assert.equal(!result.ok && result.code, 1001);
    assert.match(!result.ok ? result.message : '', /不是该群成员/);
  } finally {
    cleanup(env.root);
  }
});

test('U-TOP-003 create：会话 ID 冲突 1001、话题 ID 冲突 1002', () => {
  const env = makeEnv();
  try {
    const first = env.topics.create({ groupId: env.groupId, title: 't1', sessionId: 'sess-fixed' });
    assert.ok(first.ok);
    const dupSession = env.topics.create({
      groupId: env.groupId,
      title: 't2',
      sessionId: 'sess-fixed',
    });
    assert.equal(!dupSession.ok && dupSession.code, 1001);
    const dupTopic = env.topics.create({
      groupId: env.groupId,
      title: 't3',
      topicId: first.data.topic.topicId,
    });
    assert.equal(!dupTopic.ok && dupTopic.code, 1002);
  } finally {
    cleanup(env.root);
  }
});

test('U-TOP-004 list：按群返回话题；群不存在 1002', () => {
  const env = makeEnv();
  try {
    const a = env.topics.create({ groupId: env.groupId, title: 't1' });
    const b = env.topics.create({ groupId: env.groupId, title: 't2' });
    assert.ok(a.ok && b.ok);
    const listed = env.topics.list(env.groupId);
    assert.ok(listed.ok);
    assert.deepEqual(
      listed.data.topics.map((topic) => topic.title),
      ['t1', 't2'],
    );
    assert.equal((env.topics.list('group-none') as { code: number }).code, 1002);
  } finally {
    cleanup(env.root);
  }
});

test('U-TOP-005 archive：结论写群记忆（source=archive + topic）、话题与会话归档', async () => {
  const env = makeEnv();
  try {
    const created = env.topics.create({ groupId: env.groupId, title: 't1' });
    assert.ok(created.ok);
    const result = await env.topics.archive(created.data.topic.topicId, '结论：先定接口再写实现');
    assert.ok(result.ok);
    assert.equal(result.data.memoryAppended, true);
    assert.equal(result.data.topic.state, 'archived');
    assert.equal(result.data.topic.conclusion, '结论：先定接口再写实现');
    assert.equal(result.data.topic.archivedAt, '2026-12-21T00:00:00.000Z');
    assert.equal(
      env.store.getSession(created.data.sessionId)?.archivedAt,
      '2026-12-21T00:00:00.000Z',
    );

    const memoryFile = path.join(env.root, 'memory', 'groups', env.groupId, 'MEMORY.md');
    assert.ok(fs.existsSync(memoryFile), '结论必须落群记忆文件');
    const entries = parseMemoryFile(fs.readFileSync(memoryFile, 'utf8'));
    assert.equal(entries.length, 1);
    assert.equal(entries[0]?.text, '结论：先定接口再写实现');
    assert.equal(entries[0]?.source, 'archive');
    assert.equal(entries[0]?.topic, created.data.topic.topicId);
  } finally {
    cleanup(env.root);
  }
});

test('U-TOP-006 archive：空结论不写记忆；重复归档 1007；不存在 1002', async () => {
  const env = makeEnv();
  try {
    const created = env.topics.create({ groupId: env.groupId, title: 't1' });
    assert.ok(created.ok);
    const empty = await env.topics.archive(created.data.topic.topicId, '   ');
    assert.ok(empty.ok);
    assert.equal(empty.data.memoryAppended, false);
    const memoryFile = path.join(env.root, 'memory', 'groups', env.groupId, 'MEMORY.md');
    assert.equal(fs.existsSync(memoryFile), false, '空结论不落记忆文件');
    const again = await env.topics.archive(created.data.topic.topicId, '再来一次');
    assert.equal(!again.ok && again.code, 1007);
    const missing = await env.topics.archive('topic-none', 'x');
    assert.equal(!missing.ok && missing.code, 1002);
  } finally {
    cleanup(env.root);
  }
});
