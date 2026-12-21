/**
 * 群话题运行时单测（U-P4-DSP / BATCH / RESTART，FORGE-016 / P4a，设计稿 §6 / §7）。
 *
 * 用假时钟 + 假端口（spawn / stop / 注入 / 事件）驱动，不碰真实 pi。
 * 反向用例见文件内注释：改坏对应实现（并发闸、批次去重、单调状态、重启清理）即红。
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
import { TopicLogService } from '../../src/topic/topicLog.ts';
import {
  TopicRuntime,
  type MemberLifecycleEvent,
  type MemberSpawnRequest,
  type TopicRuntimePorts,
} from '../../src/topic/topicRuntime.ts';

/** 手动手假时钟 */
function makeClock(): {
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (h: unknown) => void;
  tick: (ms: number) => void;
} {
  let current = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => current,
    setTimeout: (fn, ms) => {
      const id = nextId++;
      timers.set(id, { at: current + ms, fn });
      return id;
    },
    clearTimeout: (h) => {
      if (typeof h === 'number') timers.delete(h);
    },
    tick: (ms) => {
      current += ms;
      for (const [id, timer] of [...timers]) {
        if (timer.at <= current) {
          timers.delete(id);
          timer.fn();
        }
      }
    },
  };
}

interface Env {
  root: string;
  store: ForgeStore;
  log: TopicLogService;
  runtime: TopicRuntime;
  clock: ReturnType<typeof makeClock>;
  spawns: MemberSpawnRequest[];
  stops: string[];
  injected: Array<{ sessionId: string; content: string; customType: string }>;
  events: Array<{ event: string; payload: unknown }>;
  adminStatus: { value: 'idle' | 'streaming' | 'done' | 'error' | 'canceled' };
  spawnImpl: (req: MemberSpawnRequest) => Promise<{ ok: true; agentId: string } | { ok: false; message: string }>;
  topicId: string;
  sessionId: string;
  groupId: string;
  botIds: string[];
}

function makeEnv(): Env {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-p4-'));
  const workDir = path.join(root, 'work');
  fs.mkdirSync(workDir, { recursive: true });
  const store = new ForgeStore(path.join(root, 'forge-store.json'));
  const bots = new BotService({ store });
  const groups = new GroupService({ store });
  const memoryStore = new MemoryStore(root);
  const memory = new MemoryService({ store, memoryStore });
  const topics = new TopicService({ store, memoryService: memory });
  const botIds: string[] = [];
  for (let i = 1; i <= 5; i += 1) {
    const res = bots.create({ name: `成员${i}`, engine: 'pi' });
    assert.equal(res.ok, true);
    if (res.ok) botIds.push(res.data.bot.botId);
  }
  const admin = bots.create({ name: '管理员', engine: 'pi' });
  assert.equal(admin.ok, true);
  const adminId = admin.ok ? admin.data.bot.botId : '';
  const group = groups.create({
    name: 'G',
    adminBotId: adminId,
    workDir,
    members: [adminId, ...botIds],
  });
  assert.equal(group.ok, true);
  const groupId = group.ok ? group.data.group.groupId : '';
  const topic = topics.create({ groupId, title: 'T', objective: '任务正文', participants: botIds });
  assert.equal(topic.ok, true);
  const topicId = topic.ok ? topic.data.topic.topicId : '';
  const sessionId = topic.ok ? topic.data.sessionId : '';

  const clock = makeClock();
  const spawns: MemberSpawnRequest[] = [];
  const stops: string[] = [];
  const injected: Array<{ sessionId: string; content: string; customType: string }> = [];
  const events: Array<{ event: string; payload: unknown }> = [];
  const adminStatus: { value: 'idle' | 'streaming' | 'done' | 'error' | 'canceled' } = { value: 'idle' };
  const log = new TopicLogService({ userDataDir: root });
  let spawnCount = 0;
  const env = {
    root,
    store,
    log,
    clock,
    spawns,
    stops,
    injected,
    events,
    adminStatus,
    spawnImpl: async () => ({ ok: true, agentId: `ag-${spawnCount++}` }),
  } as unknown as Env;

  const ports: TopicRuntimePorts & { userDataDir: string } = {
    store,
    log,
    userDataDir: root,
    spawnMember: async (req) => {
      spawns.push(req);
      return env.spawnImpl(req);
    },
    stopMember: async (_sid, agentId) => {
      stops.push(agentId);
    },
    injectAdmin: async (sessionId, req) => {
      injected.push({ sessionId, content: req.content, customType: req.customType });
      return true;
    },
    emit: (event, payload) => events.push({ event, payload }),
    context: {
      notice: () => '本周升级',
      groupMemory: () => '- 群共享记忆',
      adminIdentity: () => ({ name: '管理员', role: '管理员' }),
      cwd: () => workDir,
    },
    adminStatus: () => adminStatus.value,
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    warn: () => undefined,
  };
  env.runtime = new TopicRuntime(ports);
  env.topicId = topicId;
  env.sessionId = sessionId;
  env.groupId = groupId;
  env.botIds = botIds;
  return env;
}

test('U-P4-DSP-001 归档话题派活 → 1007，不 spawn', async () => {
  const env = makeEnv();
  env.runtime.beforeArchive(env.topicId);
  const out = await env.runtime.dispatch({
    sessionId: env.sessionId,
    topicId: env.topicId,
    groupId: env.groupId,
    botIds: [env.botIds[0]!],
    text: 'x',
  });
  assert.equal(out.ok, false);
  assert.equal(out.code, 1007);
  assert.equal(env.spawns.length, 0);
});

test('U-P4-DSP-002 非群话题会话 → dispatchForSession 1002', async () => {
  const env = makeEnv();
  const out = await env.runtime.dispatchForSession({ sessionId: 'not-a-topic', botIds: ['b'], text: 'x' });
  assert.equal(out.ok, false);
  assert.equal(out.code, 1002);
});

test('U-P4-DSP-003 并发闸：一次点名 5 人只跑 3 个，终态后补位', async () => {
  const env = makeEnv();
  const out = await env.runtime.dispatch({
    sessionId: env.sessionId,
    topicId: env.topicId,
    groupId: env.groupId,
    botIds: env.botIds,
    text: 'x',
  });
  assert.equal(out.ok, true);
  assert.equal(env.spawns.length, 3, '最多同时 3 个');
  // 第一个成员终态 → 第 4 个补位
  const first = env.spawns[0]!;
  env.runtime.onMemberEvent(env.sessionId, {
    agentId: 'ag-0',
    agentType: `bot-${first.botId}`,
    status: 'completed',
    result: 'done',
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(env.spawns.length, 4, '补位一个');
});

test('U-P4-DSP-004 认领冲突 → 1010 带 conflicts，不 spawn 不改表', async () => {
  const env = makeEnv();
  const topic = env.store.getTopic(env.topicId)!;
  env.store.saveTopic({
    ...topic,
    claims: [{ path: 'src/a.ts', botId: env.botIds[1]!, claimedAt: 'x' }],
  });
  const out = await env.runtime.dispatch({
    sessionId: env.sessionId,
    topicId: env.topicId,
    groupId: env.groupId,
    botIds: [env.botIds[0]!],
    text: 'x',
    claims: [{ botId: env.botIds[0]!, paths: ['src\\A.TS'] }],
  });
  assert.equal(out.ok, false);
  assert.equal(out.code, 1010);
  assert.equal(out.conflicts?.length, 1);
  assert.equal(env.spawns.length, 0);
  assert.equal(env.store.getTopic(env.topicId)!.claims.length, 1);
});

test('U-P4-DSP-005 认领合并：无冲突时写入返回', async () => {
  const env = makeEnv();
  const out = await env.runtime.dispatch({
    sessionId: env.sessionId,
    topicId: env.topicId,
    groupId: env.groupId,
    botIds: [env.botIds[0]!],
    text: 'x',
    claims: [{ botId: env.botIds[0]!, paths: ['src/a.ts'] }],
  });
  assert.equal(out.ok, true);
  assert.equal(out.claims.length, 1);
  assert.equal(env.store.getTopic(env.topicId)!.claims.length, 1);
});

test('U-P4-DSP-006 spawn 失败 → 该 run failed 并计入批次', async () => {
  const env = makeEnv();
  env.spawnImpl = async () => ({ ok: false, message: '派活失败' });
  await env.runtime.dispatch({
    sessionId: env.sessionId,
    topicId: env.topicId,
    groupId: env.groupId,
    botIds: [env.botIds[0]!],
    text: 'x',
  });
  await new Promise((r) => setImmediate(r));
  const entries = env.log.read(env.topicId).entries;
  assert.ok(entries.some((e) => e.role === 'member' && e.text.includes('派活失败')));
});

test('U-P4-DSP-007 回执窗口内的 started/completed 不丢：不覆盖真 id、不补发 queued、批次照常汇总', async () => {
  const env = makeEnv();
  let release!: (v: { ok: true; agentId: string }) => void;
  env.spawnImpl = () => new Promise((resolve) => { release = resolve; });
  const pending = env.runtime.dispatch({
    sessionId: env.sessionId,
    topicId: env.topicId,
    groupId: env.groupId,
    botIds: [env.botIds[0]!],
    text: 'x',
  });
  await new Promise((r) => setImmediate(r));
  // 回执未到，先来 started + completed
  env.runtime.onMemberEvent(env.sessionId, {
    agentId: 'ag-early',
    agentType: `bot-${env.botIds[0]!}`,
    status: 'running',
  });
  env.runtime.onMemberEvent(env.sessionId, {
    agentId: 'ag-early',
    agentType: `bot-${env.botIds[0]!}`,
    status: 'completed',
    result: '早到结果\n未决项：无',
  });
  release({ ok: true, agentId: 'ag-early' });
  await pending;
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(env.runtime.activeRunCount(env.topicId), 0, 'run 必须已终态，不能卡 queued');
  assert.equal(env.injected.length, 1, 'completed 没丢 → 批次汇总');
  // 回执后不得再补发 queued
  const statuses = env.events
    .filter((e) => e.event === 'topic.memberStatus')
    .map((e) => (e.payload as { status: string }).status);
  assert.equal(statuses.at(-1), 'completed');
  assert.equal(statuses.filter((s) => s === 'queued').length, 1, '只有入队那一次 queued');
});

test('U-P4-BATCH-001 本轮成员全部终态 → 恰好一次汇总注入', async () => {
  const env = makeEnv();
  await env.runtime.dispatch({
    sessionId: env.sessionId,
    topicId: env.topicId,
    groupId: env.groupId,
    botIds: [env.botIds[0]!, env.botIds[1]!],
    text: 'x',
  });
  for (const [i, botId] of [env.botIds[0]!, env.botIds[1]!].entries()) {
    env.runtime.onMemberEvent(env.sessionId, {
      agentId: `ag-${i}`,
      agentType: `bot-${botId}`,
      status: 'running',
    });
    env.runtime.onMemberEvent(env.sessionId, {
      agentId: `ag-${i}`,
      agentType: `bot-${botId}`,
      status: 'completed',
      result: `结果${i}\n未决项：无`,
    });
  }
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(env.injected.length, 1, '只注入一次');
  assert.match(env.injected[0]!.content, /成员1|成员2/);
  // 注入后写一条 injected 日志
  assert.ok(env.log.read(env.topicId).entries.some((e) => e.injected === true));
});

test('U-P4-BATCH-002 失败成员也计入本轮：不因失败而永不汇总', async () => {
  const env = makeEnv();
  await env.runtime.dispatch({
    sessionId: env.sessionId,
    topicId: env.topicId,
    groupId: env.groupId,
    botIds: [env.botIds[0]!],
    text: 'x',
  });
  env.runtime.onMemberEvent(env.sessionId, {
    agentId: 'ag-0',
    agentType: `bot-${env.botIds[0]!}`,
    status: 'failed',
    error: '模型调用失败',
  });
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(env.injected.length, 1);
});

test('U-P4-BATCH-003 重复终态事件 → 不重复汇总', async () => {
  const env = makeEnv();
  await env.runtime.dispatch({
    sessionId: env.sessionId,
    topicId: env.topicId,
    groupId: env.groupId,
    botIds: [env.botIds[0]!],
    text: 'x',
  });
  const ev: MemberLifecycleEvent = {
    agentId: 'ag-0',
    agentType: `bot-${env.botIds[0]!}`,
    status: 'completed',
    result: 'ok',
  };
  env.runtime.onMemberEvent(env.sessionId, ev);
  env.runtime.onMemberEvent(env.sessionId, ev);
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(env.injected.length, 1);
});

test('U-P4-BATCH-004 管理员 streaming 时挂起，done 后冲刷一次', async () => {
  const env = makeEnv();
  env.adminStatus.value = 'streaming';
  await env.runtime.dispatch({
    sessionId: env.sessionId,
    topicId: env.topicId,
    groupId: env.groupId,
    botIds: [env.botIds[0]!],
    text: 'x',
  });
  env.runtime.onMemberEvent(env.sessionId, {
    agentId: 'ag-0',
    agentType: `bot-${env.botIds[0]!}`,
    status: 'completed',
    result: 'ok',
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(env.injected.length, 0, 'streaming 中不注入');
  env.adminStatus.value = 'done';
  env.runtime.onAdminStatus(env.sessionId, 'done');
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(env.injected.length, 1);
});

test('U-P4-BATCH-005 用户消息优先：待起轮时成员瞬完不注入，轮次结束后才注入', async () => {
  const env = makeEnv();
  await env.runtime.dispatch({
    sessionId: env.sessionId,
    topicId: env.topicId,
    groupId: env.groupId,
    botIds: [env.botIds[0]!],
    text: 'x',
    fromUserMessage: true,
  });
  env.runtime.onMemberEvent(env.sessionId, {
    agentId: 'ag-0',
    agentType: `bot-${env.botIds[0]!}`,
    status: 'completed',
    result: 'ok',
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(env.injected.length, 0, '用户轮次未起，摘要不得抢先');
  // 管理员轮次开始 → 结束
  env.runtime.onAdminStatus(env.sessionId, 'streaming');
  env.runtime.onAdminStatus(env.sessionId, 'done');
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(env.injected.length, 1);
});

test('U-P4-BATCH-006 两批独立：各汇总一次，注入串行', async () => {
  const env = makeEnv();
  for (const i of [0, 1]) {
    await env.runtime.dispatch({
      sessionId: env.sessionId,
      topicId: env.topicId,
      groupId: env.groupId,
      botIds: [env.botIds[i]!],
      text: `x${i}`,
    });
    env.runtime.onMemberEvent(env.sessionId, {
      agentId: `ag-${i}`,
      agentType: `bot-${env.botIds[i]!}`,
      status: 'completed',
      result: `r${i}`,
    });
    await new Promise((r) => setImmediate(r));
  }
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(env.injected.length, 2);
});

test('U-P4-DSP-008 计时：queued 不计时；started 后无事件 4 分钟 → failed「未回应」', async () => {
  const env = makeEnv();
  await env.runtime.dispatch({
    sessionId: env.sessionId,
    topicId: env.topicId,
    groupId: env.groupId,
    botIds: [env.botIds[0]!],
    text: 'x',
  });
  // queued 阶段走 10 分钟也不超时
  env.clock.tick(10 * 60 * 1000);
  await new Promise((r) => setImmediate(r));
  assert.ok(!env.log.read(env.topicId).entries.some((e) => e.role === 'member' && e.text.includes('未回应')));
  // started 后 4 分钟无事件 → failed
  env.runtime.onMemberEvent(env.sessionId, {
    agentId: 'ag-0',
    agentType: `bot-${env.botIds[0]!}`,
    status: 'running',
  });
  env.clock.tick(4 * 60 * 1000 + 1);
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.ok(env.log.read(env.topicId).entries.some((e) => e.role === 'member' && e.text.includes('未回应')));
});

test('U-P4-DSP-009 计时：活动事件重置该成员的 4 分钟', async () => {
  const env = makeEnv();
  await env.runtime.dispatch({
    sessionId: env.sessionId,
    topicId: env.topicId,
    groupId: env.groupId,
    botIds: [env.botIds[0]!],
    text: 'x',
  });
  env.runtime.onMemberEvent(env.sessionId, {
    agentId: 'ag-0',
    agentType: `bot-${env.botIds[0]!}`,
    status: 'running',
  });
  env.clock.tick(3 * 60 * 1000);
  env.runtime.onMemberActivity(env.sessionId, 'ag-0');
  env.clock.tick(3 * 60 * 1000);
  await new Promise((r) => setImmediate(r));
  assert.ok(!env.log.read(env.topicId).entries.some((e) => e.text.includes('未回应')), '活动后重新计时');
  env.clock.tick(2 * 60 * 1000);
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.ok(env.log.read(env.topicId).entries.some((e) => e.text.includes('未回应')));
});

test('U-P4-DSP-010 归档清计时：归档后不再触发超时日志', async () => {
  const env = makeEnv();
  await env.runtime.dispatch({
    sessionId: env.sessionId,
    topicId: env.topicId,
    groupId: env.groupId,
    botIds: [env.botIds[0]!],
    text: 'x',
  });
  env.runtime.onMemberEvent(env.sessionId, {
    agentId: 'ag-0',
    agentType: `bot-${env.botIds[0]!}`,
    status: 'running',
  });
  env.runtime.beforeArchive(env.topicId);
  const before = env.log.read(env.topicId).entries.length;
  env.clock.tick(10 * 60 * 1000);
  await new Promise((r) => setImmediate(r));
  assert.equal(env.log.read(env.topicId).entries.length, before);
});

test('U-P4-RESTART-001 重启恢复：queued/running → failed 日志，释放认领，删 runtime，不注入', async () => {
  const env = makeEnv();
  const topic = env.store.getTopic(env.topicId)!;
  env.store.saveTopic({ ...topic, claims: [{ path: 'a.ts', botId: env.botIds[0]!, claimedAt: 'x' }] });
  const runtimeDir = path.join(env.root, 'topics');
  fs.mkdirSync(runtimeDir, { recursive: true });
  fs.writeFileSync(
    path.join(runtimeDir, `${env.topicId}.runtime.json`),
    JSON.stringify({
      topicId: env.topicId,
      batches: [{ batchId: 'b1', sessionId: env.sessionId, runIds: ['r1'], finished: [], summarized: false }],
      runs: [{ runId: 'r1', botId: env.botIds[0], agentId: 'ag-1', status: 'running', batchId: 'b1', spawnedAt: 1 }],
      updatedAt: 'x',
    }),
  );
  await env.runtime.recoverOnStartup();
  const entries = env.log.read(env.topicId).entries;
  assert.ok(entries.some((e) => e.text.includes('应用重启，任务中断')));
  assert.equal(env.store.getTopic(env.topicId)!.claims.length, 0);
  assert.equal(fs.existsSync(path.join(runtimeDir, `${env.topicId}.runtime.json`)), false);
  assert.equal(env.injected.length, 0, '不自动起轮');
});

test('U-P4-RESTART-002 重启恢复：已归档话题的 runtime 直接删，不写日志', async () => {
  const env = makeEnv();
  env.runtime.beforeArchive(env.topicId);
  const runtimeDir = path.join(env.root, 'topics');
  fs.mkdirSync(runtimeDir, { recursive: true });
  fs.writeFileSync(
    path.join(runtimeDir, `${env.topicId}.runtime.json`),
    JSON.stringify({ topicId: env.topicId, batches: [], runs: [], updatedAt: 'x' }),
  );
  const before = env.log.read(env.topicId).entries.length;
  await env.runtime.recoverOnStartup();
  assert.equal(fs.existsSync(path.join(runtimeDir, `${env.topicId}.runtime.json`)), false);
  assert.equal(env.log.read(env.topicId).entries.length, before);
});

test('U-P4-RESTART-003 重启恢复：坏 runtime 文件与遗留 tmp 直接清理', async () => {
  const env = makeEnv();
  const runtimeDir = path.join(env.root, 'topics');
  fs.mkdirSync(runtimeDir, { recursive: true });
  fs.writeFileSync(path.join(runtimeDir, `${env.topicId}.runtime.json`), '{bad json');
  fs.writeFileSync(path.join(runtimeDir, 'x.runtime.json.tmp'), 'tmp');
  await env.runtime.recoverOnStartup();
  assert.equal(fs.existsSync(path.join(runtimeDir, `${env.topicId}.runtime.json`)), false);
  assert.equal(fs.existsSync(path.join(runtimeDir, 'x.runtime.json.tmp')), false);
});

test('U-P4-DSP-011 归档与在途 spawn 竞态：丢弃回执、用真 id 停、不补发 queued', async () => {
  const env = makeEnv();
  let release!: (v: { ok: true; agentId: string }) => void;
  env.spawnImpl = () => new Promise((resolve) => { release = resolve; });
  const pending = env.runtime.dispatch({
    sessionId: env.sessionId,
    topicId: env.topicId,
    groupId: env.groupId,
    botIds: [env.botIds[0]!],
    text: 'x',
  });
  await new Promise((r) => setImmediate(r));
  // spawn 在途时归档
  env.runtime.beforeArchive(env.topicId);
  release({ ok: true, agentId: 'ag-real' });
  await pending;
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(env.stops, ['ag-real'], '停的是真 agent，不是 pending 占位');
  const statuses = env.events
    .filter((e) => e.event === 'topic.memberStatus')
    .map((e) => (e.payload as { status: string }).status);
  const firstStopped = statuses.indexOf('stopped');
  assert.ok(firstStopped >= 0, '必须有 stopped');
  assert.equal(statuses.slice(firstStopped).includes('queued'), false, '归档后不得再补发 queued');
  assert.equal(env.runtime.activeRunCount(env.topicId), 0);
});

test('U-P4-DSP-012 重启后已归档话题仍可派活？不：dispatchForSession 查 store 返 1007', async () => {
  const env = makeEnv();
  env.runtime.beforeArchive(env.topicId);
  // 归档落盘（真实路径由 TopicService.archive 完成，这里直接改 store 模拟）
  const archivedTopic = env.store.getTopic(env.topicId)!;
  env.store.saveTopic({ ...archivedTopic, state: 'archived', archivedAt: 'now' });
  const archivedSession = env.store.getSession(env.sessionId)!;
  env.store.saveSession({ ...archivedSession, archivedAt: 'now' });
  // 模拟重启：全新的 runtime，内存 state 为空
  const restarted = new TopicRuntime({
    store: env.store,
    log: env.log,
    userDataDir: env.root,
    spawnMember: async () => ({ ok: true, agentId: 'ag-x' }),
    stopMember: async () => undefined,
    injectAdmin: async () => true,
    emit: () => undefined,
    context: {
      notice: () => '',
      groupMemory: () => '',
      adminIdentity: () => ({ name: '管理员', role: '' }),
      cwd: () => env.root,
    },
    adminStatus: () => 'idle',
    now: () => 0,
    setTimeout: () => 0,
    clearTimeout: () => undefined,
    warn: () => undefined,
  });
  const out = await restarted.dispatchForSession({ sessionId: env.sessionId, botIds: [env.botIds[0]!], text: 'x' });
  assert.equal(out.ok, false);
  assert.equal(out.code, 1007);
});

test('U-P4-DSP-013 派活对象必须是话题参与者：非参与者 1001 不 spawn', async () => {
  const env = makeEnv();
  const outsider = env.botIds[0]!;
  const topic = env.store.getTopic(env.topicId)!;
  env.store.saveTopic({ ...topic, participants: [env.botIds[1]!] });
  const out = await env.runtime.dispatch({
    sessionId: env.sessionId,
    topicId: env.topicId,
    groupId: env.groupId,
    botIds: [outsider],
    text: 'x',
  });
  assert.equal(out.ok, false);
  assert.equal(out.code, 1001);
  assert.equal(env.spawns.length, 0);
});

test('U-P4-BATCH-007 摘要总长 ≤6000（含截断标注）', async () => {
  const env = makeEnv();
  await env.runtime.dispatch({
    sessionId: env.sessionId,
    topicId: env.topicId,
    groupId: env.groupId,
    botIds: env.botIds,
    text: 'x',
  });
  for (let i = 0; i < env.botIds.length; i += 1) {
    env.runtime.onMemberEvent(env.sessionId, {
      agentId: `ag-${i}`,
      agentType: `bot-${env.botIds[i]!}`,
      status: 'completed',
      result: `${'y'.repeat(3000)}\n未决项：无`,
    });
  }
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.ok(env.injected.length >= 1);
  assert.ok(env.injected[0]!.content.length <= 6000, `实际 ${env.injected[0]!.content.length}`);
});

test('U-P4-BOT-001 删 Bot 只停该 Bot 的 run，不置归档锁、不动别人的批次', async () => {
  const env = makeEnv();
  await env.runtime.dispatch({
    sessionId: env.sessionId,
    topicId: env.topicId,
    groupId: env.groupId,
    botIds: [env.botIds[0]!, env.botIds[1]!],
    text: 'x',
  });
  env.runtime.stopBotRuns(env.botIds[0]!);
  await new Promise((r) => setImmediate(r));
  assert.equal(env.stops.length, 1, '只停一个');
  assert.equal(env.runtime.isLocked(env.topicId), false, '不置归档锁');
  // 另一个成员仍可继续并被汇总
  env.runtime.onMemberEvent(env.sessionId, {
    agentId: 'ag-1',
    agentType: `bot-${env.botIds[1]!}`,
    status: 'completed',
    result: 'ok',
  });
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.ok(env.injected.length >= 1, '其余批次照常汇总');
});

test('U-P4-MSG-001 成员日志写入后发 topic.message（与 jsonl 同步）', async () => {
  const env = makeEnv();
  await env.runtime.dispatch({
    sessionId: env.sessionId,
    topicId: env.topicId,
    groupId: env.groupId,
    botIds: [env.botIds[0]!],
    text: 'x',
  });
  env.runtime.onMemberEvent(env.sessionId, {
    agentId: 'ag-0',
    agentType: `bot-${env.botIds[0]!}`,
    status: 'completed',
    result: 'ok',
  });
  await new Promise((r) => setImmediate(r));
  const msgs = env.events.filter((e) => e.event === 'topic.message');
  assert.ok(msgs.length >= 1, 'topic.message 必须发');
  const payload = msgs[0]!.payload as { topicId: string; sessionId: string; role: string; seq: number };
  assert.equal(payload.topicId, env.topicId);
  assert.equal(payload.sessionId, env.sessionId);
  assert.equal(payload.role, 'member');
  assert.ok(payload.seq >= 1);
});

test('U-P4-BOT-002 删 Bot 撞上 spawn 回执窗口：回执回来后用真 id 停，不成孤儿', async () => {
  const env = makeEnv();
  let release!: (v: { ok: true; agentId: string }) => void;
  env.spawnImpl = () => new Promise((resolve) => { release = resolve; });
  const pending = env.runtime.dispatch({
    sessionId: env.sessionId,
    topicId: env.topicId,
    groupId: env.groupId,
    botIds: [env.botIds[0]!],
    text: 'x',
  });
  await new Promise((r) => setImmediate(r));
  env.runtime.stopBotRuns(env.botIds[0]!);
  release({ ok: true, agentId: 'ag-real' });
  await pending;
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(env.stops, ['ag-real'], '占位期间被停，回执后必须停真成员');
});
