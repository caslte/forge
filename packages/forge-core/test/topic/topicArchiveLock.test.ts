/**
 * P5a 归档一致性与并发（FORGE-019，设计 v2 §5）。
 *
 * 覆盖：记忆单行/元数据、空结论、300 字与 1008 两类、重复归档 1007、
 * 并发串行（记忆恰 1 条）、成员在跑时钩子（真运行时：停成员 + 释放认领）、
 * 记忆满全 pinned、半归档对账重试、空结论保留旧 conclusion、队列条目清理、
 * memoryAppended 幂等口径（空结论但已有 archive 条目）、saveSession 失败补偿、
 * 落盘异常在 RPC 层转 5000 信封。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ForgeStore } from '../../src/store/forgeStore.ts';
import { BotService } from '../../src/bot/botService.ts';
import { GroupService } from '../../src/group/groupService.ts';
import { TopicService, type TopicArchiveHook } from '../../src/topic/topicService.ts';
import { MemoryStore } from '../../src/memory/memoryStore.ts';
import { MemoryService } from '../../src/memory/memoryService.ts';
import { TopicLogService } from '../../src/topic/topicLog.ts';
import { TopicRuntime } from '../../src/topic/topicRuntime.ts';
import { createTopicApi } from '../../src/rpc/topicMethods.ts';

interface Env {
  root: string;
  store: ForgeStore;
  bots: BotService;
  groups: GroupService;
  memoryService: MemoryService;
  topics: TopicService;
  workDir: string;
  groupId: string;
  adminBotId: string;
  memberBotId: string;
  topicId: string;
  sessionId: string;
  archiveHooks: Array<{ topicId: string; sessionId?: string }>;
  /** 真运行时（withRuntime 时才有）：停成员 + 释放认领 */
  runtime?: TopicRuntime;
  runtimeEvents: Array<{ event: string; payload: unknown }>;
  runtimeStops: string[];
}

function makeEnv(opts?: { memoryService?: MemoryService; withRuntime?: boolean }): Env {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-p5-'));
  const workDir = path.join(root, 'work');
  fs.mkdirSync(workDir, { recursive: true });
  const store = new ForgeStore(path.join(root, 'forge-store.json'));
  const now = (): Date => new Date('2026-12-22T00:00:00.000Z');
  const bots = new BotService({ store, now });
  const groups = new GroupService({ store, now });
  const memoryService = opts?.memoryService ?? new MemoryService({ store, memoryStore: new MemoryStore(root) });
  const archiveHooks: Env['archiveHooks'] = [];
  const runtimeEvents: Env['runtimeEvents'] = [];
  const runtimeStops: string[] = [];
  // 钩子先记账，再走真运行时（运行时负责停成员、释放认领）
  let runtimeHook: TopicArchiveHook | undefined;
  const topics = new TopicService({
    store,
    memoryService,
    now,
    beforeArchive: (topicId, sessionId) => {
      archiveHooks.push({ topicId, sessionId });
      runtimeHook?.(topicId, sessionId);
    },
  });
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
  const topic = topics.create({
    groupId: group.data.group.groupId,
    title: 'T',
    objective: '任务',
    participants: [member.data.bot.botId],
  });
  if (!topic.ok) throw new Error('测试准备失败：建话题');
  let runtime: TopicRuntime | undefined;
  if (opts?.withRuntime === true) {
    const log = new TopicLogService({ userDataDir: root });
    runtime = new TopicRuntime({
      store,
      log,
      userDataDir: root,
      spawnMember: async () => ({ ok: true, agentId: 'ag-1' }),
      stopMember: async (_sessionId: string, agentId: string) => {
        runtimeStops.push(agentId);
      },
      injectAdmin: async () => true,
      emit: (event: string, payload: unknown) => {
        runtimeEvents.push({ event, payload });
      },
      context: {
        notice: () => '',
        groupMemory: () => '',
        adminIdentity: () => ({ name: '管理员', role: '管理员' }),
        cwd: () => workDir,
      },
      adminStatus: () => 'idle',
      now: () => 0,
      setTimeout: () => 0,
      clearTimeout: () => undefined,
      warn: () => undefined,
    });
    runtimeHook = (topicId, sessionId) => {
      runtime!.beforeArchive(topicId, sessionId);
    };
  }
  return {
    root,
    store,
    bots,
    groups,
    memoryService,
    topics,
    workDir,
    groupId: group.data.group.groupId,
    adminBotId: admin.data.bot.botId,
    memberBotId: member.data.bot.botId,
    topicId: topic.data.topic.topicId,
    sessionId: topic.data.sessionId,
    archiveHooks,
    runtime,
    runtimeEvents,
    runtimeStops,
  };
}

function cleanup(root: string): void {
  fs.rmSync(root, { recursive: true, force: true });
}

async function groupEntries(env: Env) {
  const read = await env.memoryService.readGroup(env.groupId);
  assert.ok(read.ok, read.ok ? '' : read.message);
  return read.data.entries;
}

function settle(): Promise<void> {
  return new Promise((r) => setImmediate(r));
}

test('P5-INT-001 非空结论：群记忆单行 source/topic，conclusion 存原文，话题与会话归档', async () => {
  const env = makeEnv();
  try {
    const original = '第一行结论\n第二行补充';
    const result = await env.topics.archive(env.topicId, original);
    assert.ok(result.ok, result.ok ? '' : result.message);
    assert.equal(result.data.memoryAppended, true);
    const entries = await groupEntries(env);
    assert.equal(entries.length, 1);
    assert.equal(entries[0]!.text, '第一行结论 第二行补充');
    assert.equal(entries[0]!.source, 'archive');
    assert.equal(entries[0]!.topic, env.topicId);
    const topic = env.store.getTopic(env.topicId)!;
    assert.equal(topic.state, 'archived');
    assert.equal(topic.conclusion, original, 'topics.conclusion 存原文（含换行）');
    assert.equal(env.store.getSession(env.sessionId)!.archivedAt !== null, true);
    assert.equal(env.archiveHooks.length, 1, '归档钩子执行一次');
  } finally {
    cleanup(env.root);
  }
});

test('P5-INT-002 空结论：仍归档、不写记忆、memoryAppended=false', async () => {
  const env = makeEnv();
  try {
    const result = await env.topics.archive(env.topicId, '   ');
    assert.ok(result.ok);
    assert.equal(result.data.memoryAppended, false);
    assert.equal((await groupEntries(env)).length, 0);
    assert.equal(env.store.getTopic(env.topicId)!.state, 'archived');
  } finally {
    cleanup(env.root);
  }
});

test('P5-INT-003 结论 301 字：1008 conclusion-too-long，话题保持 open 不落盘', async () => {
  const env = makeEnv();
  try {
    const result = await env.topics.archive(env.topicId, '字'.repeat(301));
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.code, 1008);
    assert.equal(result.data?.reason, 'conclusion-too-long');
    assert.equal((await groupEntries(env)).length, 0);
    assert.equal(env.store.getTopic(env.topicId)!.state, 'open');
    assert.equal(env.store.getSession(env.sessionId)!.archivedAt, null);
  } finally {
    cleanup(env.root);
  }
});

test('P5-INT-004 已归档再归档：1007，记忆仍 1 条', async () => {
  const env = makeEnv();
  try {
    assert.ok((await env.topics.archive(env.topicId, '结论')).ok);
    const again = await env.topics.archive(env.topicId, '另一条');
    assert.equal(again.ok, false);
    if (!again.ok) assert.equal(again.code, 1007);
    assert.equal((await groupEntries(env)).length, 1);
    assert.equal(env.store.getTopic(env.topicId)!.conclusion, '结论', '不被第二次覆盖');
  } finally {
    cleanup(env.root);
  }
});

test('P5-INT-005 并发归档：按 topic 串行，1 成功 1×1007，记忆恰 1 条，conclusion 不被覆盖', async () => {
  const env = makeEnv();
  try {
    const [a, b] = await Promise.all([
      env.topics.archive(env.topicId, '结论A'),
      env.topics.archive(env.topicId, '结论B'),
    ]);
    const oks = [a, b].filter((r) => r.ok);
    const fails = [a, b].filter((r) => !r.ok);
    assert.equal(oks.length, 1, '只有一次成功');
    assert.equal(fails.length, 1);
    if (!fails[0]!.ok) assert.equal(fails[0]!.code, 1007);
    const entries = await groupEntries(env);
    assert.equal(entries.length, 1, '记忆恰好一条');
    const winner = oks[0]!.ok ? oks[0]!.data.topic.conclusion : '';
    assert.equal(env.store.getTopic(env.topicId)!.conclusion, winner, 'conclusion 是成功那次的原文');
    await settle();
    const queues = (env.topics as unknown as { archiveQueues: Map<string, unknown> }).archiveQueues;
    assert.equal(queues.size, 0, '队列 settle 后删除条目');
  } finally {
    cleanup(env.root);
  }
});

test('P5-INT-006 成员在跑时归档：钩子停成员（stopped）+ 释放认领，话题归档', async () => {
  const env = makeEnv({ withRuntime: true });
  try {
    // 派活让成员真的在跑，并登记一个文件认领
    const dispatched = await env.runtime!.dispatch({
      sessionId: env.sessionId,
      topicId: env.topicId,
      groupId: env.groupId,
      botIds: [env.memberBotId],
      text: '干活',
      claims: [{ botId: env.memberBotId, paths: ['a.ts'] }],
    });
    assert.equal(dispatched.ok, true, dispatched.ok ? '' : dispatched.message);
    assert.equal(env.store.getTopic(env.topicId)!.claims.length, 1, '认领已登记');

    const result = await env.topics.archive(env.topicId, '结论');
    assert.ok(result.ok, result.ok ? '' : result.message);
    assert.deepEqual(env.archiveHooks, [{ topicId: env.topicId, sessionId: env.sessionId }], '归档钩子执行一次');
    const statuses = env.runtimeEvents
      .filter((e) => e.event === 'topic.memberStatus')
      .map((e) => (e.payload as { status: string }).status);
    assert.ok(statuses.includes('stopped'), '在跑成员被停（stopped）');
    assert.deepEqual(env.runtimeStops, ['ag-1'], '真 agent 收到 stop');
    assert.equal(env.store.getTopic(env.topicId)!.claims.length, 0, '认领已释放');
    assert.equal(env.store.getTopic(env.topicId)!.state, 'archived');
  } finally {
    cleanup(env.root);
  }
});

test('P5-INT-007 记忆满且全 pinned：1008 memory-full，话题 open', async () => {
  const env = makeEnv();
  try {
    const stub = {
      readGroup: async () => ({ ok: true, data: { entries: [], text: '', mtime: 0, chars: 0, cap: 12000 } }),
      appendSession: async () => ({
        ok: false,
        code: 1008,
        message: '记忆超出上限且没有可移出的旧条目（其余均已钉扎或为本次写入），上限 12000 字',
      }),
    } as unknown as MemoryService;
    const topics = new TopicService({ store: env.store, memoryService: stub });
    const result = await topics.archive(env.topicId, '结论');
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.code, 1008);
    assert.equal(result.data?.reason, 'memory-full');
    assert.equal(env.store.getTopic(env.topicId)!.state, 'open');
  } finally {
    cleanup(env.root);
  }
});

test('P5-INT-008 半归档：记忆已写、saveTopic 抛错，重试对账不双写并完成归档', async () => {
  const env = makeEnv();
  try {
    const store = env.store as unknown as { saveTopic: (t: unknown) => void };
    const original = store.saveTopic.bind(env.store);
    let failOnce = true;
    store.saveTopic = (topic: unknown) => {
      if (failOnce) {
        failOnce = false;
        throw new Error('disk full');
      }
      original(topic as never);
    };
    await assert.rejects(env.topics.archive(env.topicId, '结论'), /disk full/);
    assert.equal((await groupEntries(env)).length, 1, '第一次已写记忆');
    assert.equal(env.store.getTopic(env.topicId)!.state, 'open');
    store.saveTopic = original;
    const retry = await env.topics.archive(env.topicId, '结论');
    assert.ok(retry.ok, retry.ok ? '' : retry.message);
    assert.equal(retry.data.memoryAppended, true, '对账命中');
    assert.equal((await groupEntries(env)).length, 1, '重试不双写');
    assert.equal(env.store.getTopic(env.topicId)!.state, 'archived');
  } finally {
    cleanup(env.root);
  }
});

test('P5-INT-009 种子旧 conclusion + 空结论归档：保留旧值（既定语义）', async () => {
  const env = makeEnv();
  try {
    const topic = env.store.getTopic(env.topicId)!;
    env.store.saveTopic({ ...topic, conclusion: '旧结论' });
    const result = await env.topics.archive(env.topicId, '');
    assert.ok(result.ok);
    assert.equal(env.store.getTopic(env.topicId)!.conclusion, '旧结论');
    assert.equal((await groupEntries(env)).length, 0);
  } finally {
    cleanup(env.root);
  }
});

test('P5-INT-010 空结论但群记忆已有该话题的 archive 条目：memoryAppended=true、不重复写', async () => {
  const env = makeEnv();
  try {
    // 模拟上次失败尝试已写入记忆、话题仍 open
    await env.memoryService.appendSession(env.sessionId, {
      text: '上次的结论',
      source: 'archive',
      topic: env.topicId,
    });
    assert.equal((await groupEntries(env)).length, 1);
    const result = await env.topics.archive(env.topicId, '');
    assert.ok(result.ok, result.ok ? '' : result.message);
    assert.equal(result.data.memoryAppended, true, '幂等口径：群记忆里已有该话题的 archive 条目');
    assert.equal((await groupEntries(env)).length, 1, '不重复写');
    assert.equal(env.store.getTopic(env.topicId)!.state, 'archived');
  } finally {
    cleanup(env.root);
  }
});

test('P5-INT-011 saveSession 失败：归档抛错；重试走 1007 分支并 best-effort 补会话归档时间', async () => {
  const env = makeEnv();
  try {
    const store = env.store as unknown as { saveSession: (s: unknown) => void };
    const original = store.saveSession.bind(env.store);
    let failOnce = true;
    store.saveSession = (session: unknown) => {
      if (failOnce) {
        failOnce = false;
        throw new Error('session write failed');
      }
      original(session as never);
    };
    await assert.rejects(env.topics.archive(env.topicId, '结论'), /session write failed/);
    assert.equal(env.store.getTopic(env.topicId)!.state, 'archived', '话题已落盘');
    assert.equal(env.store.getSession(env.sessionId)!.archivedAt, null, '会话没写上归档时间（半状态）');
    const again = await env.topics.archive(env.topicId, '结论');
    assert.equal(again.ok, false);
    if (!again.ok) assert.equal(again.code, 1007, '已归档走 1007');
    assert.equal(env.store.getSession(env.sessionId)!.archivedAt !== null, true, '1007 分支 best-effort 补齐会话归档时间');
    assert.equal((await groupEntries(env)).length, 1, '不重复写记忆');
  } finally {
    cleanup(env.root);
  }
});

test('P5-INT-012 落盘异常：RPC 层转 5000 信封（不 reject），话题仍 open', async () => {
  const env = makeEnv();
  try {
    const store = env.store as unknown as { saveTopic: (t: unknown) => void };
    const original = store.saveTopic.bind(env.store);
    store.saveTopic = () => {
      throw new Error('disk full');
    };
    const api = createTopicApi(env.topics);
    const out = (await api.methods['topic/archiveTopic']!({
      topicId: env.topicId,
      conclusion: '结论',
    })) as { code: number; message: string };
    store.saveTopic = original;
    assert.equal(out.code, 5000, '落盘异常必须是 5000 信封，不能 reject');
    assert.match(out.message, /disk full/);
    assert.equal(env.store.getTopic(env.topicId)!.state, 'open');
  } finally {
    cleanup(env.root);
  }
});
