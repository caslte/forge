/**
 * forge-store v1→v2 迁移与新表单测（契约 §1.1 / §1.2 / §8.2 / §8.9）。
 *
 * 覆盖：迁移回填默认值、保留未知键、迁移前备份、迁移失败还原、kind 兜底断言、
 * bots/groups/groupMembers/topics 表 CRUD 与 sessionId 唯一性。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CURRENT_SCHEMA_VERSION,
  ForgeStore,
  ForgeStoreError,
  PRE_V2_BACKUP_PREFIX,
  migrateV1ToV2,
} from '../../src/store/forgeStore.ts';
import type { ForgeStoreData, SessionRecord } from '../../src/types/forge-store.ts';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'forge-store-migrate-'));
}

/** 构造一份 v1 存储（含 2 个会话 + 未知键） */
function v1Data(): Record<string, unknown> {
  return {
    schemaVersion: 1,
    projects: [
      {
        path: 'C:/proj-a',
        alias: 'proj-a',
        createdAt: '2026-01-01T00:00:00.000Z',
        lastOpenedAt: null,
        trustState: 'trusted',
      },
    ],
    sessions: [
      {
        sessionId: 'sess-1',
        projectPath: 'C:/proj-a',
        alias: 'first',
        lastActiveAt: '2026-03-01T00:00:00.000Z',
        createdAt: '2026-01-01T00:00:00.000Z',
        modelOverride: null,
        thinkingLevel: 'off',
      },
      {
        sessionId: 'sess-2',
        projectPath: null,
        alias: null,
        lastActiveAt: '2026-02-01T00:00:00.000Z',
        createdAt: '2026-01-02T00:00:00.000Z',
        modelOverride: 'free/x',
        thinkingLevel: null,
        doneReadAt: null,
      },
    ],
    settings: [
      { key: 'defaultModel', value: null },
      { key: 'thinkingLevel', value: 'off' },
      { key: 'schemaVersion', value: 1 },
    ],
    futureFlag: { enabled: true },
  };
}

/** 备份文件列表 */
function backupsIn(dir: string): string[] {
  return fs
    .readdirSync(dir)
    .filter((name) => name.includes(PRE_V2_BACKUP_PREFIX))
    .map((name) => path.join(dir, name));
}

test('U-STORE-201 v1→v2：回填默认字段、保留未知键、迁移前备份', () => {
  const tmp = makeTempDir();
  try {
    const storePath = path.join(tmp, 'forge-store.json');
    const original = JSON.stringify(v1Data(), null, 2);
    fs.writeFileSync(storePath, original, 'utf8');

    const store = new ForgeStore(storePath);

    // 迁移后版本与默认字段
    assert.equal(store.getSetting('schemaVersion'), CURRENT_SCHEMA_VERSION);
    const sessions = store.listSessions();
    assert.equal(sessions.length, 2);
    const first = sessions.find((s) => s.sessionId === 'sess-1');
    assert.ok(first);
    assert.equal(first.kind, 'single');
    assert.equal(first.botId, null);
    assert.equal(first.topicId, null);
    assert.equal(first.workDir, null);
    assert.equal(first.engine, 'pi');
    assert.equal(first.archivedAt, null);
    assert.equal(first.alias, 'first');
    // 未知键保留
    const onDisk = JSON.parse(fs.readFileSync(storePath, 'utf8')) as Record<string, unknown>;
    assert.equal(onDisk.schemaVersion, CURRENT_SCHEMA_VERSION);
    assert.deepEqual(onDisk.futureFlag, { enabled: true });
    // 新表初始化为空数组
    assert.deepEqual(onDisk.bots, []);
    assert.deepEqual(onDisk.groups, []);
    assert.deepEqual(onDisk.groupMembers, []);
    assert.deepEqual(onDisk.topics, []);
    // 备份存在且内容为迁移前原文
    const backups = backupsIn(tmp);
    assert.equal(backups.length, 1, '应生成且只生成一个备份');
    assert.equal(fs.readFileSync(backups[0] ?? '', 'utf8'), original);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('U-STORE-202 v1→v2 迁移失败：还原备份并抛 MIGRATION_FAILED', () => {
  const tmp = makeTempDir();
  try {
    const storePath = path.join(tmp, 'forge-store.json');
    const original = JSON.stringify(v1Data(), null, 2);
    fs.writeFileSync(storePath, original, 'utf8');
    // 让落盘必然失败：原子写的 tmp 路径被目录占用（writeFileSync → EISDIR）
    fs.mkdirSync(`${storePath}.tmp`);

    assert.throws(
      () => new ForgeStore(storePath),
      (err: unknown) => err instanceof ForgeStoreError && err.code === 'MIGRATION_FAILED',
    );
    // 还原：原文件内容与迁移前逐字节一致
    assert.equal(fs.readFileSync(storePath, 'utf8'), original);
    assert.equal(backupsIn(tmp).length, 1, '备份应保留供手工恢复');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('U-STORE-203 migrateV1ToV2 纯函数：不改入参、未知键保留、settings 版本同步', () => {
  const input = v1Data() as unknown as ForgeStoreData;
  const snapshot = JSON.stringify(input);
  const migrated = migrateV1ToV2(input);
  assert.equal(JSON.stringify(input), snapshot, '入参不得被修改');
  assert.equal(migrated.schemaVersion, CURRENT_SCHEMA_VERSION);
  assert.deepEqual(
    migrated.settings.map((record) => record.value),
    [null, 'off', CURRENT_SCHEMA_VERSION],
  );
  assert.deepEqual((migrated as unknown as Record<string, unknown>).futureFlag, { enabled: true });
});

test('U-STORE-204 kind 兜底断言：项目级联候选出现非 single 会话时抛 CASCADE_KIND_VIOLATION', () => {
  const tmp = makeTempDir();
  try {
    const store = new ForgeStore(path.join(tmp, 'forge-store.json'));
    store.saveSession({
      sessionId: 'sess-bot',
      projectPath: 'C:/proj-a',
      alias: null,
      lastActiveAt: '2026-03-01T00:00:00.000Z',
      createdAt: '2026-03-01T00:00:00.000Z',
      modelOverride: null,
      thinkingLevel: null,
      kind: 'bot',
      botId: 'bot-1',
    } as SessionRecord);
    assert.throws(
      () => store.listSessions('C:/proj-a'),
      (err: unknown) => err instanceof ForgeStoreError && err.code === 'CASCADE_KIND_VIOLATION',
    );
    // 全量列表不受影响（侧栏任务视角仍需列出它）
    assert.equal(store.listSessions().length, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('U-STORE-205 saveSession 补齐 v2 默认值（调用方只传 v1 字段）', () => {
  const tmp = makeTempDir();
  try {
    const store = new ForgeStore(path.join(tmp, 'forge-store.json'));
    store.saveSession({
      sessionId: 'sess-plain',
      projectPath: null,
      alias: null,
      lastActiveAt: '2026-03-01T00:00:00.000Z',
      createdAt: '2026-03-01T00:00:00.000Z',
      modelOverride: null,
      thinkingLevel: null,
    });
    const record = store.getSession('sess-plain');
    assert.ok(record);
    assert.equal(record.kind, 'single');
    assert.equal(record.engine, 'pi');
    assert.equal(record.botId, null);
    assert.equal(record.workDir, null);
    assert.equal(record.archivedAt, null);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('U-STORE-206 新表 CRUD：bot / group / member / topic（sessionId 唯一）', () => {
  const tmp = makeTempDir();
  try {
    const store = new ForgeStore(path.join(tmp, 'forge-store.json'));
    store.saveBot({
      botId: 'bot-1',
      name: '开发一号',
      role: 'dev',
      color: 'blue',
      engine: 'pi',
      model: null,
      thinking: null,
      instructions: '先看代码',
      createdAt: '2026-12-21T00:00:00.000Z',
      updatedAt: '2026-12-21T00:00:00.000Z',
    });
    assert.equal(store.getBot('bot-1')?.workDir, null);
    assert.equal(store.getBot('bot-x'), null);

    store.saveGroup({
      groupId: 'group-1',
      name: 'Forge 群',
      notice: '公告',
      adminBotId: 'bot-1',
      workDir: 'C:/proj/group',
      createdAt: '2026-12-21T00:00:00.000Z',
    });
    assert.equal(store.getGroup('group-1')?.workDir, 'C:/proj/group');

    store.saveGroupMember({ groupId: 'group-1', botId: 'bot-1', joinedAt: '2026-12-21T00:00:00.000Z' });
    assert.equal(store.listGroupMembers('group-1').length, 1);
    assert.equal(store.removeGroupMember('group-1', 'bot-1'), true);
    assert.equal(store.listGroupMembers('group-1').length, 0);

    store.saveTopic({
      topicId: 'topic-1',
      groupId: 'group-1',
      sessionId: 'sess-topic',
      title: '话题一',
      objective: '',
      participants: ['bot-1'],
      claims: [],
      state: 'open',
      createdAt: '2026-12-21T00:00:00.000Z',
      archivedAt: null,
      conclusion: null,
    });
    assert.equal(store.getTopicBySession('sess-topic')?.topicId, 'topic-1');
    assert.deepEqual(store.getTopic('topic-1')?.claims, []);

    // sessionId 唯一：另一个话题不能占用同一会话
    assert.throws(
      () =>
        store.saveTopic({
          topicId: 'topic-2',
          groupId: 'group-1',
          sessionId: 'sess-topic',
          title: '话题二',
          objective: '',
          participants: [],
          claims: [],
          state: 'open',
          createdAt: '2026-12-21T00:00:01.000Z',
          archivedAt: null,
          conclusion: null,
        }),
      (err: unknown) => err instanceof ForgeStoreError && err.code === 'TOPIC_SESSION_CONFLICT',
    );
    assert.equal(store.listTopics('group-1').length, 1);
    assert.equal(store.removeTopic('topic-1'), true);
    assert.equal(store.getTopic('topic-1'), null);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
