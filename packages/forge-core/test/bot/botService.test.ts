/**
 * Bot 服务单测（FORGE-006 / P2a，契约 §1.2 / §2.1）。
 *
 * 覆盖：创建默认值与校验（name 唯一/长度、engine 可用性、workDir 绝对存在）、
 * 更新（重名、换引擎管理员保护、清空 workDir）、删除级联（管理员拒绝、解除成员、
 * Bot 会话归档、私有记忆文件保留）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ForgeStore } from '../../src/store/forgeStore.ts';
import { BotService } from '../../src/bot/botService.ts';
import { GroupService } from '../../src/group/groupService.ts';
import type { SessionRecord } from '../../src/types/forge-store.ts';

function makeEnv(): { root: string; store: ForgeStore; bots: BotService; groups: GroupService; workDir: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-bot-'));
  const workDir = path.join(root, 'work');
  fs.mkdirSync(workDir, { recursive: true });
  const store = new ForgeStore(path.join(root, 'forge-store.json'));
  const bots = new BotService({ store, now: () => new Date('2026-12-21T00:00:00.000Z') });
  const groups = new GroupService({ store, now: () => new Date('2026-12-21T00:00:00.000Z') });
  return { root, store, bots, groups, workDir };
}

function cleanup(root: string): void {
  fs.rmSync(root, { recursive: true, force: true });
}

test('U-BOT-001 create：默认 engine=pi、workDir=null、生成 botId', () => {
  const env = makeEnv();
  try {
    const result = env.bots.create({ name: '开发一号', role: 'dev' });
    assert.ok(result.ok);
    assert.match(result.data.bot.botId, /^bot-[0-9a-f]{8}$/);
    assert.equal(result.data.bot.engine, 'pi');
    assert.equal(result.data.bot.workDir, null);
    assert.equal(result.data.bot.createdAt, '2026-12-21T00:00:00.000Z');
    assert.equal(env.bots.list().length, 1);
  } finally {
    cleanup(env.root);
  }
});

test('U-BOT-002 create：name 空 / 超 60 字 / 重名 → 1001 / 1001 / 1003', () => {
  const env = makeEnv();
  try {
    assert.equal(env.bots.create({ name: '  ' }).ok, false);
    assert.equal((env.bots.create({ name: '  ' }) as { code: number }).code, 1001);
    const long = env.bots.create({ name: '长'.repeat(61) });
    assert.equal(!long.ok && long.code, 1001);
    assert.ok(env.bots.create({ name: '甲' }).ok);
    const dup = env.bots.create({ name: '甲' });
    assert.equal(!dup.ok && dup.code, 1003);
  } finally {
    cleanup(env.root);
  }
});

test('U-BOT-003 create：非 pi 引擎 → 1001；workDir 相对/不存在 → 1001；已存在目录 → 保留', () => {
  const env = makeEnv();
  try {
    const badEngine = env.bots.create({ name: '乙', engine: 'codex' });
    assert.equal(!badEngine.ok && badEngine.code, 1001);
    const relative = env.bots.create({ name: '丙', workDir: 'relative/dir' });
    assert.equal(!relative.ok && relative.code, 1001);
    const missing = env.bots.create({ name: '丁', workDir: path.join(env.root, 'nope') });
    assert.equal(!missing.ok && missing.code, 1001);
    const okBot = env.bots.create({ name: '戊', workDir: env.workDir });
    assert.ok(okBot.ok);
    assert.equal(okBot.data.bot.workDir, env.workDir);
  } finally {
    cleanup(env.root);
  }
});

test('U-BOT-004 update：不存在 1002、重名 1003、显式 null 清空 workDir', () => {
  const env = makeEnv();
  try {
    assert.equal((env.bots.update({ botId: 'bot-x', name: 'x' }) as { code: number }).code, 1002);
    const a = env.bots.create({ name: 'A', workDir: env.workDir });
    const b = env.bots.create({ name: 'B' });
    assert.ok(a.ok && b.ok);
    const dup = env.bots.update({ botId: b.data.bot.botId, name: 'A' });
    assert.equal(!dup.ok && dup.code, 1003);
    const cleared = env.bots.update({ botId: a.data.bot.botId, workDir: null });
    assert.ok(cleared.ok);
    assert.equal(cleared.data.bot.workDir, null);
    assert.equal(cleared.data.bot.name, 'A');
  } finally {
    cleanup(env.root);
  }
});

test('U-BOT-005 update：群管理员换非 pi 引擎 → 1001；非管理员可换（v1 只有 pi 可用）', () => {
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
    const changed = env.bots.update({ botId: admin.data.bot.botId, engine: 'codex' });
    assert.equal(!changed.ok && changed.code, 1001);
    assert.match(!changed.ok ? changed.message : '', /群管理员/);
  } finally {
    cleanup(env.root);
  }
});

test('U-BOT-006 remove：管理员 Bot 拒绝（1002 + 请先移交）；不存在 1002', () => {
  const env = makeEnv();
  try {
    const admin = env.bots.create({ name: '管理员' });
    assert.ok(admin.ok);
    assert.ok(
      env.groups.create({ name: '群一', adminBotId: admin.data.bot.botId, workDir: env.workDir }).ok,
    );
    const refused = env.bots.remove(admin.data.bot.botId);
    assert.equal(!refused.ok && refused.code, 1002);
    assert.match(!refused.ok ? refused.message : '', /移交管理员/);
    assert.equal((env.bots.remove('bot-none') as { code: number }).code, 1002);
  } finally {
    cleanup(env.root);
  }
});

test('U-BOT-007 remove 级联：解除群成员 + Bot 会话归档 + 私有记忆文件保留', () => {
  const env = makeEnv();
  try {
    const admin = env.bots.create({ name: '管理员' });
    const victim = env.bots.create({ name: '待删' });
    assert.ok(admin.ok && victim.ok);
    const victimId = victim.data.bot.botId;
    const group = env.groups.create({
      name: '群一',
      adminBotId: admin.data.bot.botId,
      workDir: env.workDir,
      members: [victimId],
    });
    assert.ok(group.ok);
    const session: SessionRecord = {
      sessionId: 'sess-bot-1',
      projectPath: null,
      alias: '单聊',
      lastActiveAt: '2026-12-20T00:00:00.000Z',
      createdAt: '2026-12-20T00:00:00.000Z',
      modelOverride: null,
      thinkingLevel: null,
      kind: 'bot',
      botId: victimId,
    };
    env.store.saveSession(session);
    // 私有记忆文件（服务层不得删除）
    const memoryDir = path.join(env.root, 'memory', 'bots', victimId);
    fs.mkdirSync(memoryDir, { recursive: true });
    const memoryFile = path.join(memoryDir, 'MEMORY.md');
    fs.writeFileSync(memoryFile, '- 私有记忆 [id: aaaaaaaa; source: user]\n', 'utf8');

    const removed = env.bots.remove(victimId);
    assert.ok(removed.ok);
    assert.deepEqual(removed.data.removedFromGroupIds, [group.ok ? group.data.group.groupId : '']);
    assert.deepEqual(removed.data.archivedSessionIds, ['sess-bot-1']);
    assert.equal(env.store.getBot(victimId), null);
    assert.equal(env.store.getSession('sess-bot-1')?.archivedAt, '2026-12-21T00:00:00.000Z');
    assert.equal(env.store.listGroupMembers(group.ok ? group.data.group.groupId : '').length, 1);
    assert.ok(fs.existsSync(memoryFile), '私有记忆文件必须保留');
  } finally {
    cleanup(env.root);
  }
});

test('U-BOT-008 remove：已归档的 Bot 会话不重复归档', () => {
  const env = makeEnv();
  try {
    const bot = env.bots.create({ name: '甲' });
    assert.ok(bot.ok);
    const botId = bot.data.bot.botId;
    env.store.saveSession({
      sessionId: 'sess-old',
      projectPath: null,
      alias: null,
      lastActiveAt: '2026-12-01T00:00:00.000Z',
      createdAt: '2026-12-01T00:00:00.000Z',
      modelOverride: null,
      thinkingLevel: null,
      kind: 'bot',
      botId,
      archivedAt: '2026-12-02T00:00:00.000Z',
    });
    const removed = env.bots.remove(botId);
    assert.ok(removed.ok);
    assert.deepEqual(removed.data.archivedSessionIds, []);
  } finally {
    cleanup(env.root);
  }
});
