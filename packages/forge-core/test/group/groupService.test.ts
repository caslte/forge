/**
 * 群服务单测（FORGE-006 / P2a，契约 §1.2 / §2.1 / §3.5）。
 *
 * 覆盖：创建校验（群名唯一/长度、公告上限、管理员必须 pi、workDir 必填存在、
 * 成员 ≤12 且必须存在、管理员自动计入）、更新（重名/换成员/公告）、详情、
 * 删除级联（话题归档、会话归档、成员解除、群记录删除、群记忆文件保留）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ForgeStore } from '../../src/store/forgeStore.ts';
import { BotService } from '../../src/bot/botService.ts';
import { GroupService } from '../../src/group/groupService.ts';
import { MemoryStore } from '../../src/memory/memoryStore.ts';
import { MemoryService } from '../../src/memory/memoryService.ts';
import { TopicService } from '../../src/topic/topicService.ts';

interface Env {
  root: string;
  store: ForgeStore;
  bots: BotService;
  groups: GroupService;
  topics: TopicService;
  workDir: string;
  now: () => Date;
}

function makeEnv(): Env {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-group-'));
  const workDir = path.join(root, 'work');
  fs.mkdirSync(workDir, { recursive: true });
  const store = new ForgeStore(path.join(root, 'forge-store.json'));
  const now = (): Date => new Date('2026-12-21T00:00:00.000Z');
  const memoryStore = new MemoryStore(root);
  const memoryService = new MemoryService({ store, memoryStore });
  return {
    root,
    store,
    workDir,
    now,
    bots: new BotService({ store, now }),
    groups: new GroupService({ store, now }),
    topics: new TopicService({ store, memoryService, now }),
  };
}

function cleanup(root: string): void {
  fs.rmSync(root, { recursive: true, force: true });
}

test('U-GRP-001 create：管理员自动计入成员、notice 缺省空串、workDir 保留', () => {
  const env = makeEnv();
  try {
    const admin = env.bots.create({ name: '管理员' });
    const member = env.bots.create({ name: '成员' });
    assert.ok(admin.ok && member.ok);
    const group = env.groups.create({
      name: '开发群',
      adminBotId: admin.data.bot.botId,
      workDir: env.workDir,
      members: [member.data.bot.botId],
    });
    assert.ok(group.ok);
    assert.equal(group.data.group.notice, '');
    assert.equal(group.data.group.workDir, env.workDir);
    assert.equal(group.data.members.length, 2, '管理员自动计入成员');
    assert.equal(env.groups.list().length, 1);
  } finally {
    cleanup(env.root);
  }
});

test('U-GRP-002 create：群名空/超 60/重名 → 1001/1001/1003；公告超 2000 → 1001', () => {
  const env = makeEnv();
  try {
    const admin = env.bots.create({ name: '管理员' });
    assert.ok(admin.ok);
    const adminId = admin.data.bot.botId;
    const base = { adminBotId: adminId, workDir: env.workDir };
    assert.equal((env.groups.create({ ...base, name: ' ' }) as { code: number }).code, 1001);
    assert.equal((env.groups.create({ ...base, name: '长'.repeat(61) }) as { code: number }).code, 1001);
    assert.ok(env.groups.create({ ...base, name: '甲' }).ok);
    assert.equal((env.groups.create({ ...base, name: '甲' }) as { code: number }).code, 1003);
    assert.equal(
      (env.groups.create({ ...base, name: '乙', notice: '字'.repeat(2001) }) as { code: number }).code,
      1001,
    );
    assert.ok(env.groups.create({ ...base, name: '乙', notice: '字'.repeat(2000) }).ok);
  } finally {
    cleanup(env.root);
  }
});

test('U-GRP-003 create：管理员不存在 1002 / 非 pi 1001 / workDir 无效 1001', () => {
  const env = makeEnv();
  try {
    const admin = env.bots.create({ name: '管理员' });
    assert.ok(admin.ok);
    assert.equal(
      (env.groups.create({ name: '甲', adminBotId: 'bot-none', workDir: env.workDir }) as { code: number }).code,
      1002,
    );
    env.store.saveBot({
      botId: 'bot-cli',
      name: 'CLI',
      role: '',
      color: '',
      engine: 'codex',
      model: null,
      thinking: null,
      instructions: '',
      workDir: null,
      createdAt: '2026-12-21T00:00:00.000Z',
      updatedAt: '2026-12-21T00:00:00.000Z',
    });
    assert.equal(
      (env.groups.create({ name: '甲', adminBotId: 'bot-cli', workDir: env.workDir }) as { code: number }).code,
      1001,
    );
    assert.equal(
      (env.groups.create({ name: '甲', adminBotId: admin.data.bot.botId, workDir: 'C:/nope-xyz' }) as { code: number })
        .code,
      1001,
    );
    assert.equal(
      (env.groups.create({ name: '甲', adminBotId: admin.data.bot.botId, workDir: 'rel/dir' }) as { code: number }).code,
      1001,
    );
  } finally {
    cleanup(env.root);
  }
});

test('U-GRP-004 create：成员超 12 → 1011；成员不存在 → 1001', () => {
  const env = makeEnv();
  try {
    const admin = env.bots.create({ name: '管理员' });
    assert.ok(admin.ok);
    const ids: string[] = [];
    for (let i = 0; i < 12; i += 1) {
      const bot = env.bots.create({ name: `成员${i}` });
      assert.ok(bot.ok);
      ids.push(bot.data.bot.botId);
    }
    // 12 个成员 + 管理员 = 13 > 12
    const tooMany = env.groups.create({
      name: '大群',
      adminBotId: admin.data.bot.botId,
      workDir: env.workDir,
      members: ids,
    });
    assert.equal(!tooMany.ok && tooMany.code, 1011);
    const badMember = env.groups.create({
      name: '小群',
      adminBotId: admin.data.bot.botId,
      workDir: env.workDir,
      members: ['bot-none'],
    });
    assert.equal(!badMember.ok && badMember.code, 1001);
  } finally {
    cleanup(env.root);
  }
});

test('U-GRP-005 update：重名 1003、替换成员、公告更新、不存在 1002', () => {
  const env = makeEnv();
  try {
    const admin = env.bots.create({ name: '管理员' });
    const a = env.bots.create({ name: 'A' });
    const b = env.bots.create({ name: 'B' });
    assert.ok(admin.ok && a.ok && b.ok);
    const g1 = env.groups.create({
      name: '群一',
      adminBotId: admin.data.bot.botId,
      workDir: env.workDir,
      members: [a.data.bot.botId],
    });
    assert.ok(g1.ok);
    const g2 = env.groups.create({ name: '群二', adminBotId: admin.data.bot.botId, workDir: env.workDir });
    assert.ok(g2.ok);
    const groupId = g1.data.group.groupId;
    assert.equal((env.groups.update({ groupId, name: '群二' }) as { code: number }).code, 1003);
    const updated = env.groups.update({
      groupId,
      notice: '新公告',
      members: [b.data.bot.botId],
    });
    assert.ok(updated.ok);
    assert.equal(updated.data.group.notice, '新公告');
    assert.deepEqual(
      updated.data.members.map((bot) => bot.name).sort(),
      ['B', '管理员'].sort(),
    );
    assert.equal((env.groups.update({ groupId: 'group-none', name: 'x' }) as { code: number }).code, 1002);
  } finally {
    cleanup(env.root);
  }
});

test('U-GRP-009 update：换管理员时新管理员自动进入成员', () => {
  const env = makeEnv();
  try {
    const admin = env.bots.create({ name: '管理员' });
    const other = env.bots.create({ name: '接手人' });
    assert.ok(admin.ok && other.ok);
    const group = env.groups.create({
      name: '群一',
      adminBotId: admin.data.bot.botId,
      workDir: env.workDir,
    });
    assert.ok(group.ok);
    const switched = env.groups.update({
      groupId: group.data.group.groupId,
      adminBotId: other.data.bot.botId,
    });
    assert.ok(switched.ok);
    assert.ok(
      switched.data.members.some((bot) => bot.botId === other.data.bot.botId),
      '新管理员必须自动成为成员',
    );
  } finally {
    cleanup(env.root);
  }
});

test('U-GRP-010 update：满 12 人换管理员（新管理员不在群）→ 1011 且成员不变', () => {
  const env = makeEnv();
  try {
    const admin = env.bots.create({ name: '管理员' });
    assert.ok(admin.ok);
    // 管理员 + 11 成员 = 12 人（满员）
    const ids: string[] = [];
    for (let i = 0; i < 11; i += 1) {
      const bot = env.bots.create({ name: `成员${i}` });
      assert.ok(bot.ok);
      ids.push(bot.data.bot.botId);
    }
    const group = env.groups.create({
      name: '满员群',
      adminBotId: admin.data.bot.botId,
      workDir: env.workDir,
      members: ids,
    });
    assert.ok(group.ok);
    assert.equal(group.data.members.length, 12);
    const groupId = group.data.group.groupId;

    // 新管理员不在群里，自动入群会变成 13 人 → 拒绝且成员不变
    const outsider = env.bots.create({ name: '接手人' });
    assert.ok(outsider.ok);
    const switched = env.groups.update({
      groupId,
      adminBotId: outsider.data.bot.botId,
    });
    assert.equal(!switched.ok && switched.code, 1011);
    const detail = env.groups.get(groupId);
    assert.ok(detail.ok);
    assert.equal(detail.data.members.length, 12, '拒绝后成员数必须不变');
    assert.equal(detail.data.group.adminBotId, admin.data.bot.botId, '拒绝后管理员不变');
    assert.ok(!detail.data.members.some((bot) => bot.botId === outsider.data.bot.botId));
  } finally {
    cleanup(env.root);
  }
});

test('U-GRP-006 get：返回群 + 解析后的成员；不存在 1002', () => {
  const env = makeEnv();
  try {
    const admin = env.bots.create({ name: '管理员' });
    assert.ok(admin.ok);
    const group = env.groups.create({
      name: '群一',
      adminBotId: admin.data.bot.botId,
      workDir: env.workDir,
    });
    assert.ok(group.ok);
    const detail = env.groups.get(group.data.group.groupId);
    assert.ok(detail.ok);
    assert.equal(detail.data.group.name, '群一');
    assert.deepEqual(detail.data.members.map((bot) => bot.name), ['管理员']);
    assert.equal((env.groups.get('group-none') as { code: number }).code, 1002);
  } finally {
    cleanup(env.root);
  }
});

test('U-GRP-007 remove 级联：话题归档、会话归档、成员解除、群删除、群记忆保留', () => {
  const env = makeEnv();
  try {
    const admin = env.bots.create({ name: '管理员' });
    const member = env.bots.create({ name: '成员' });
    assert.ok(admin.ok && member.ok);
    const group = env.groups.create({
      name: '群一',
      adminBotId: admin.data.bot.botId,
      workDir: env.workDir,
      members: [member.data.bot.botId],
    });
    assert.ok(group.ok);
    const groupId = group.data.group.groupId;
    const topic = env.topics.create({ groupId, title: '话题一', participants: [member.data.bot.botId] });
    assert.ok(topic.ok);
    const sessionId = topic.data.sessionId;
    // 群记忆文件（删除群不得删除）
    const memoryDir = path.join(env.root, 'memory', 'groups', groupId);
    fs.mkdirSync(memoryDir, { recursive: true });
    const memoryFile = path.join(memoryDir, 'MEMORY.md');
    fs.writeFileSync(memoryFile, '- 群记忆 [id: bbbbbbbb; source: user]\n', 'utf8');

    const removed = env.groups.remove(groupId);
    assert.ok(removed.ok);
    assert.equal(removed.data.archivedTopics.length, 1);
    assert.equal(removed.data.archivedTopics[0]?.state, 'archived');
    assert.equal(removed.data.archivedSessions.length, 1);
    assert.equal(env.store.getSession(sessionId)?.archivedAt, '2026-12-21T00:00:00.000Z');
    assert.equal(env.store.getGroup(groupId), null);
    assert.equal(env.store.listGroupMembers(groupId).length, 0);
    assert.ok(fs.existsSync(memoryFile), '群记忆文件必须保留');
    assert.equal((env.groups.remove(groupId) as { code: number }).code, 1002);
  } finally {
    cleanup(env.root);
  }
});

test('U-GRP-008 remove：已归档话题不重复计入级联结果', async () => {
  const env = makeEnv();
  try {
    const admin = env.bots.create({ name: '管理员' });
    assert.ok(admin.ok);
    const group = env.groups.create({
      name: '群一',
      adminBotId: admin.data.bot.botId,
      workDir: env.workDir,
    });
    assert.ok(group.ok);
    const groupId = group.data.group.groupId;
    const topic = env.topics.create({ groupId, title: '话题一' });
    assert.ok(topic.ok);
    const archived = await env.topics.archive(topic.data.topic.topicId, '结论');
    assert.ok(archived.ok);
    const removed = env.groups.remove(groupId);
    assert.ok(removed.ok);
    assert.deepEqual(removed.data.archivedTopics, []);
  } finally {
    cleanup(env.root);
  }
});

test('U-GRP-011 defaultWorkDir：省略/空串回落自由工作区；显式 null 或非法路径仍 1001', () => {
  const env = makeEnv();
  try {
    const admin = env.bots.create({ name: '管理员' });
    assert.ok(admin.ok);
    const freeDir = path.join(env.root, 'free-workspace');
    fs.mkdirSync(freeDir, { recursive: true });
    const groups = new GroupService({ store: env.store, now: env.now, defaultWorkDir: () => freeDir });

    const omitted = groups.create({ name: '省略目录群', adminBotId: admin.data.bot.botId });
    assert.ok(omitted.ok);
    assert.equal(omitted.data.group.workDir, freeDir);

    const empty = groups.create({ name: '空串目录群', adminBotId: admin.data.bot.botId, workDir: '  ' });
    assert.ok(empty.ok);
    assert.equal(empty.data.group.workDir, freeDir);

    const explicitNull = groups.create({
      name: '显式空群',
      adminBotId: admin.data.bot.botId,
      workDir: null as unknown as string,
    });
    assert.equal(explicitNull.ok, false);
    if (!explicitNull.ok) assert.equal(explicitNull.code, 1001);

    const invalid = groups.create({
      name: '非法目录群',
      adminBotId: admin.data.bot.botId,
      workDir: 'C:/nope-xyz',
    });
    assert.equal(invalid.ok, false);
    if (!invalid.ok) assert.equal(invalid.code, 1001);
  } finally {
    cleanup(env.root);
  }
});
