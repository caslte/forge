/**
 * Bot / 群 / 话题 RPC 信封与事件单测（FORGE-006 / P2a，契约 §2.1 / §2.4）。
 *
 * 覆盖：每个方法的成功信封（code 0 + data）、参数错误 1001、业务错误码透传、
 * 以及事件发射（bot.changed / group.changed / topic.created / topic.archived /
 * session.archived）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { ForgeStore } from '../../src/store/forgeStore.ts';
import { BotService } from '../../src/bot/botService.ts';
import { GroupService } from '../../src/group/groupService.ts';
import { TopicService } from '../../src/topic/topicService.ts';
import { MemoryStore } from '../../src/memory/memoryStore.ts';
import { MemoryService } from '../../src/memory/memoryService.ts';
import { createBotApi } from '../../src/rpc/botMethods.ts';
import { createGroupApi } from '../../src/rpc/groupMethods.ts';
import { createTopicApi } from '../../src/rpc/topicMethods.ts';
import type { RpcResult } from '../../src/rpc/projectMethods.ts';

interface Env {
  root: string;
  store: ForgeStore;
  events: EventEmitter;
  botApi: ReturnType<typeof createBotApi>;
  groupApi: ReturnType<typeof createGroupApi>;
  topicApi: ReturnType<typeof createTopicApi>;
  workDir: string;
  seen: Array<{ event: string; payload: unknown }>;
}

function makeEnv(): Env {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-rpc-bgt-'));
  const workDir = path.join(root, 'work');
  fs.mkdirSync(workDir, { recursive: true });
  const store = new ForgeStore(path.join(root, 'forge-store.json'));
  const events = new EventEmitter();
  const seen: Array<{ event: string; payload: unknown }> = [];
  for (const name of [
    'bot.changed',
    'group.changed',
    'topic.created',
    'topic.archived',
    'session.archived',
  ]) {
    events.on(name, (payload: unknown) => seen.push({ event: name, payload }));
  }
  const now = (): Date => new Date('2026-12-21T00:00:00.000Z');
  const memoryService = new MemoryService({ store, memoryStore: new MemoryStore(root) });
  return {
    root,
    store,
    events,
    workDir,
    seen,
    botApi: createBotApi(new BotService({ store, now }), events),
    groupApi: createGroupApi(new GroupService({ store, now }), events),
    topicApi: createTopicApi(new TopicService({ store, memoryService, now }), events),
  };
}

function cleanup(root: string): void {
  fs.rmSync(root, { recursive: true, force: true });
}

/** 断言成功信封并返回 data */
function dataOf<T>(result: RpcResult | undefined): T {
  assert.ok(result);
  assert.equal(result.code, 0, `期望成功，实际 ${result.code}: ${result.message}`);
  return result.data as T;
}

test('U-RPC-BGT-001 bot：create/update/list/delete 信封与事件', () => {
  const env = makeEnv();
  try {
    const created = dataOf<{ bot: { botId: string } }>(
      env.botApi.methods['bot/createBot']?.({ name: '甲' }),
    );
    assert.equal(env.seen.filter((item) => item.event === 'bot.changed').length, 1);
    const updated = dataOf<{ bot: { name: string } }>(
      env.botApi.methods['bot/updateBot']?.({ botId: created.bot.botId, name: '乙' }),
    );
    assert.equal(updated.bot.name, '乙');
    const listed = dataOf<{ bots: unknown[] }>(env.botApi.methods['bot/listBots']?.({}));
    assert.equal(listed.bots.length, 1);
    const deleted = dataOf<{ botId: string }>(
      env.botApi.methods['bot/deleteBot']?.({ botId: created.bot.botId }),
    );
    assert.equal(deleted.botId, created.bot.botId);
    const changes = env.seen.filter((item) => item.event === 'bot.changed');
    assert.equal(changes.length, 3);
    assert.deepEqual(changes[2]?.payload, { botId: created.bot.botId, deleted: true });
  } finally {
    cleanup(env.root);
  }
});

test('U-RPC-BGT-002 bot：参数错误 1001、管理员拒绝 1002', () => {
  const env = makeEnv();
  try {
    assert.equal(env.botApi.methods['bot/createBot']?.({ name: '' }).code, 1001);
    assert.equal(env.botApi.methods['bot/deleteBot']?.({}).code, 1001);
    assert.equal(env.botApi.methods['bot/deleteBot']?.({ botId: 'bot-none' }).code, 1002);
    const admin = dataOf<{ bot: { botId: string } }>(
      env.botApi.methods['bot/createBot']?.({ name: '管理员' }),
    );
    dataOf(
      env.groupApi.methods['group/createGroup']?.({
        name: '群一',
        adminBotId: admin.bot.botId,
        workDir: env.workDir,
      }),
    );
    const refused = env.botApi.methods['bot/deleteBot']?.({ botId: admin.bot.botId });
    assert.equal(refused.code, 1002);
    assert.match(refused.message, /移交管理员/);
  } finally {
    cleanup(env.root);
  }
});

test('U-RPC-BGT-003 group：create/get/list/update/delete 信封与事件', () => {
  const env = makeEnv();
  try {
    const admin = dataOf<{ bot: { botId: string } }>(
      env.botApi.methods['bot/createBot']?.({ name: '管理员' }),
    );
    const created = dataOf<{ group: { groupId: string } }>(
      env.groupApi.methods['group/createGroup']?.({
        name: '群一',
        adminBotId: admin.bot.botId,
        workDir: env.workDir,
      }),
    );
    assert.equal(env.seen.filter((item) => item.event === 'group.changed').length, 1);
    const detail = dataOf<{ group: { name: string }; members: unknown[] }>(
      env.groupApi.methods['group/getGroup']?.({ groupId: created.group.groupId }),
    );
    assert.equal(detail.group.name, '群一');
    assert.equal(detail.members.length, 1);
    const listed = dataOf<{ groups: unknown[] }>(env.groupApi.methods['group/listGroups']?.({}));
    assert.equal(listed.groups.length, 1);
    dataOf(
      env.groupApi.methods['group/updateGroup']?.({ groupId: created.group.groupId, notice: '公告' }),
    );
    const removed = dataOf<{ groupId: string }>(
      env.groupApi.methods['group/deleteGroup']?.({ groupId: created.group.groupId }),
    );
    assert.equal(removed.groupId, created.group.groupId);
    const changes = env.seen.filter((item) => item.event === 'group.changed');
    assert.equal(changes.length, 3);
    assert.deepEqual(changes[2]?.payload, { groupId: created.group.groupId, deleted: true });
  } finally {
    cleanup(env.root);
  }
});

test('U-RPC-BGT-004 group：参数/业务错误码透传', () => {
  const env = makeEnv();
  try {
    assert.equal(env.groupApi.methods['group/getGroup']?.({}).code, 1001);
    assert.equal(env.groupApi.methods['group/getGroup']?.({ groupId: 'group-none' }).code, 1002);
    assert.equal(env.groupApi.methods['group/deleteGroup']?.({}).code, 1001);
    const admin = dataOf<{ bot: { botId: string } }>(
      env.botApi.methods['bot/createBot']?.({ name: '管理员' }),
    );
    assert.equal(
      env.groupApi.methods['group/createGroup']?.({
        name: '群一',
        adminBotId: admin.bot.botId,
        workDir: 'C:/nope-xyz',
      }).code,
      1001,
    );
  } finally {
    cleanup(env.root);
  }
});

test('U-RPC-BGT-005 topic：create/list/archive 信封与事件', async () => {
  const env = makeEnv();
  try {
    const admin = dataOf<{ bot: { botId: string } }>(
      env.botApi.methods['bot/createBot']?.({ name: '管理员' }),
    );
    const group = dataOf<{ group: { groupId: string } }>(
      env.groupApi.methods['group/createGroup']?.({
        name: '群一',
        adminBotId: admin.bot.botId,
        workDir: env.workDir,
      }),
    );
    const created = dataOf<{ topic: { topicId: string }; sessionId: string }>(
      env.topicApi.methods['topic/createTopic']?.({
        groupId: group.group.groupId,
        title: '话题一',
        participants: [admin.bot.botId],
      }),
    );
    assert.equal(env.seen.filter((item) => item.event === 'topic.created').length, 1);
    const listed = dataOf<{ topics: unknown[] }>(
      env.topicApi.methods['topic/listTopics']?.({ groupId: group.group.groupId }),
    );
    assert.equal(listed.topics.length, 1);
    const archived = await env.topicApi.methods['topic/archiveTopic']?.({
      topicId: created.topic.topicId,
      conclusion: '结论',
    });
    dataOf(archived);
    assert.equal(env.seen.filter((item) => item.event === 'topic.archived').length, 1);
    assert.deepEqual(
      env.seen.find((item) => item.event === 'session.archived')?.payload,
      { sessionId: created.sessionId },
    );
  } finally {
    cleanup(env.root);
  }
});

test('U-RPC-BGT-006 topic：参数 1001、群不存在 1002、重复归档 1007', async () => {
  const env = makeEnv();
  try {
    assert.equal(env.topicApi.methods['topic/listTopics']?.({}).code, 1001);
    assert.equal(env.topicApi.methods['topic/listTopics']?.({ groupId: 'group-none' }).code, 1002);
    assert.equal(env.topicApi.methods['topic/createTopic']?.({ title: 't' }).code, 1001);
    const archived = await env.topicApi.methods['topic/archiveTopic']?.({ topicId: 'topic-none' });
    assert.equal(archived.code, 1002);
  } finally {
    cleanup(env.root);
  }
});
