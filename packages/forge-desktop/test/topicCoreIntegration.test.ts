/**
 * 穿过 `createForgeCore` 的群话题装配层集成（P4a 返工，QA P1/P2）。
 *
 * 与 `topicDispatch.test.ts`（adapter 层）互补：这里用真 Service/Runtime 装配 +
 * 假 pi lease/总线，覆盖
 * ① topic.message 四条写入路径（user / member / admin / injected）与 payload；
 * ② 回灌轮状态机 + 两批串行（第二批等第一批的 agent_end）；
 * ③ onMessage 去重（一轮多条 assistant 只写最终一条）；
 * ④ session/archiveSession 归档：停成员 → stopped 事件 → 认领释放 → runtime 删除。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createForgeCore, invoke } from '../src/createForgeCore.ts';
import type { MethodTable } from '../src/createForgeCore.ts';
import { MockModelsFileAdapter, MockKeychainAdapter } from '../src/mock/modelAdapters.ts';
import type { MinimalPiSession } from '../src/pi/piConversationAdapter.ts';
import type { SubagentEventBus } from '../src/pi/createPiAgentSessionFactory.ts';

/** 假总线：记录 emit，自动回 spawn 回执，可手动发子代理事件 */
class FakeBus implements SubagentEventBus {
  private handlers = new Map<string, Array<(p: unknown) => void>>();
  emitted: Array<{ channel: string; payload: unknown }> = [];
  private nextId = 1;
  spawnedIds: string[] = [];

  on(channel: string, handler: (payload: unknown) => void): () => void {
    const list = this.handlers.get(channel) ?? [];
    list.push(handler);
    this.handlers.set(channel, list);
    return () => this.handlers.set(channel, (this.handlers.get(channel) ?? []).filter((h) => h !== handler));
  }

  emit(channel: string, payload: unknown): void {
    this.emitted.push({ channel, payload });
    if (channel === 'subagents:rpc:spawn') {
      const requestId = (payload as { requestId: string }).requestId;
      const id = `ag-${this.nextId++}`;
      this.spawnedIds.push(id);
      queueMicrotask(() => this.emit(`subagents:rpc:spawn:reply:${requestId}`, { success: true, data: { id } }));
    }
    for (const h of [...(this.handlers.get(channel) ?? [])]) h(payload);
  }
}

interface Harness {
  root: string;
  storeFile: string;
  workDir: string;
  methodTable: MethodTable;
  eventBus: { on: (e: string, cb: (p: unknown) => void) => () => void; emit: (e: string, p: unknown) => void };
  bus: FakeBus;
  session: FakeSession;
  adminBotId: string;
  memberBotId: string;
  memberName: string;
  topicId: string;
  topicSessionId: string;
  groupId: string;
  topicEvents: Array<Record<string, unknown>>;
  memberStatuses: Array<Record<string, unknown>>;
}

class FakeSession implements MinimalPiSession {
  listeners = new Set<(e: unknown) => void>();
  promptCalls: string[] = [];
  custom: Array<{ payload: Record<string, unknown>; options?: Record<string, unknown> }> = [];
  stopCalls: string[] = [];
  abortCalls = 0;
  isStreaming = false;
  /** 可选的 prompt 阻塞门：模拟管理员轮次进行中 */
  promptGate: Promise<void> | null = null;
  subscribe(listener: (e: unknown) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  async prompt(text: string, options?: { preflightResult?: () => void }): Promise<void> {
    this.promptCalls.push(text);
    // 真实 pi 在提交轮次时回调 preflightResult（释放发送串行门）
    options?.preflightResult?.();
    // 流式中再次 prompt = followUp 入队：真实 pi 先 queue_update（入队），
    // 派发时再 queue_update（离队）+ message_start(user)。适配器只在
    // pendingDelivery 非空（由离队填充）时把 message_start 转成 onMessage。
    if (this.isStreaming) {
      for (const listener of this.listeners) {
        listener({ type: 'queue_update', followUp: [text] });
        listener({ type: 'queue_update', followUp: [] });
        listener({ type: 'message_start', message: { role: 'user', content: text } });
      }
      return;
    }
    this.isStreaming = true;
    const gate = this.promptGate;
    this.promptGate = null;
    if (gate) await gate;
    // 一轮里两条 assistant 消息（工具中间文本 + 最终回答）+ 用户排队消息的 message_start
    for (const listener of this.listeners) {
      listener({ type: 'message_start', message: { role: 'user' } });
      listener({ type: 'message_end', message: { role: 'assistant', content: '工具中间文本' } });
      listener({ type: 'message_end', message: { role: 'assistant', content: '最终回答' } });
    }
    this.isStreaming = false;
  }
  async abort(): Promise<void> {
    this.abortCalls += 1;
  }
  /** 可选的注入阻塞门：模拟真实 pi「sendCustomMessage 在整轮结束后才 resolve」 */
  customDelay: Promise<void> | null = null;
  async sendCustomMessage(payload: Record<string, unknown>, options?: Record<string, unknown>): Promise<void> {
    this.custom.push({ payload, options });
    const wasStreaming = this.isStreaming;
    if (!wasStreaming) this.isStreaming = true;
    const delay = this.customDelay;
    this.customDelay = null;
    if (delay) await delay;
    if (!wasStreaming) {
      // 真实 pi：本轮先产出 assistant 消息，agent_end 在 promise resolve 之前发给订阅者
      for (const listener of this.listeners) {
        listener({ type: 'message_end', message: { role: 'assistant', content: '汇总回答' } });
        listener({ type: 'agent_end' });
      }
      this.isStreaming = false;
    }
  }
  emit(event: unknown): void {
    if ((event as { type?: string }).type === 'agent_end') this.isStreaming = false;
    for (const listener of this.listeners) listener(event);
  }
}

async function makeHarness(deps: Partial<Parameters<typeof createForgeCore>[1]> = {}): Promise<Harness> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-p4-core-'));
  const storeFile = path.join(root, 'forge-store.json');
  const piAgentDir = path.join(root, 'agent');
  fs.mkdirSync(piAgentDir, { recursive: true });
  const workDir = path.join(root, 'work');
  fs.mkdirSync(workDir, { recursive: true });

  const bus = new FakeBus();
  const session = new FakeSession();
  const modelsFile = new MockModelsFileAdapter();
  await modelsFile.writeProviders([
    {
      id: 'openai',
      name: 'OpenAI',
      type: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      models: ['gpt-4o-mini'],
      lastError: null,
    },
  ]);
  const { methodTable, eventBus } = createForgeCore(storeFile, {
    modelsFile,
    keychain: new MockKeychainAdapter(),
    trustStore: { hasTrustRequiringResources: () => false, getDecision: () => null, setDecision: () => undefined },
    piAgentDir,
    piAgentSessionFactory: async () => ({
      session: session as never,
      dispose: () => undefined,
      events: bus,
      handle: {
        sessionFile: path.join(root, 'forge-session.jsonl'),
        stopSubagent: async (agentId: string) => {
          session.stopCalls.push(agentId);
        },
      },
    }),
    ...deps,
  });

  const admin = await invoke(methodTable, 'bot/createBot', { name: '管理员', engine: 'pi' });
  assert.equal(admin.code, 0, admin.message);
  const adminBotId = (admin.data as { bot: { botId: string } }).bot.botId;
  const member = await invoke(methodTable, 'bot/createBot', { name: '成员甲', engine: 'pi' });
  assert.equal(member.code, 0, member.message);
  const memberBotId = (member.data as { bot: { botId: string } }).bot.botId;
  const group = await invoke(methodTable, 'group/createGroup', {
    name: '测试群',
    adminBotId,
    workDir,
    members: [memberBotId],
  });
  assert.equal(group.code, 0, group.message);
  const groupId = (group.data as { group: { groupId: string } }).group.groupId;
  const topic = await invoke(methodTable, 'topic/createTopic', {
    groupId,
    title: '话题一',
    objective: '做任务',
    participants: [memberBotId],
  });
  assert.equal(topic.code, 0, topic.message);
  const topicId = (topic.data as { topic: { topicId: string } }).topic.topicId;
  const topicSessionId = (topic.data as { sessionId: string }).sessionId;

  const topicEvents: Array<Record<string, unknown>> = [];
  eventBus.on('topic.message', (p: unknown) => {
    topicEvents.push(p as Record<string, unknown>);
  });
  const memberStatuses: Array<Record<string, unknown>> = [];
  eventBus.on('topic.memberStatus', (p: unknown) => {
    memberStatuses.push(p as Record<string, unknown>);
  });

  return {
    root,
    storeFile,
    workDir,
    methodTable,
    eventBus: eventBus as never,
    bus,
    session,
    adminBotId,
    memberBotId,
    memberName: '成员甲',
    topicId,
    topicSessionId,
    groupId,
    topicEvents,
    memberStatuses,
  };
}

/** 等运行时异步链走完（fire-and-forget 派活 + spawn 回执 + 日志） */
async function settle(times = 6): Promise<void> {
  for (let i = 0; i < times; i += 1) await new Promise((r) => setImmediate(r));
}

test('P4-CORE-001 user/member/admin/injected 四条路径都发 topic.message，payload 与冻结设计一致', async () => {
  const h = await makeHarness();
  const send = await invoke(h.methodTable, 'conversation/sendMessage', {
    sessionId: h.topicSessionId,
    content: `@${h.memberName} 请核对`,
  });
  assert.equal(send.code, 0, send.message);
  await settle();
  // 成员终态
  const agentId = h.bus.spawnedIds[0]!;
  h.bus.emit('subagents:started', { id: agentId, type: `bot-${h.memberBotId}` });
  h.bus.emit('subagents:completed', { id: agentId, type: `bot-${h.memberBotId}`, result: '成员结果\n未决项：无' });
  await settle();
  // 回灌轮的 assistant 文本 + 轮次结束都在 sendCustomMessage 内部按真实时序发生，无需手动 emit

  const roles = h.topicEvents.map((e) => e.role);
  assert.ok(roles.includes('user'), 'user 行');
  assert.ok(roles.includes('member'), 'member 行');
  assert.ok(roles.includes('admin'), 'admin 行');
  assert.ok(h.topicEvents.some((e) => e.injected === true), 'injected 标记');
  assert.ok(
    h.topicEvents.some((e) => e.role === 'admin' && e.text === '汇总回答'),
    '回灌轮的 assistant 回答落日志',
  );
  const first = h.topicEvents[0]!;
  for (const key of ['topicId', 'sessionId', 'seq', 'role', 'text']) {
    assert.ok(key in first, `payload 缺 ${key}`);
  }
});

test('P4-CORE-002 onMessage 去重：一轮两条 assistant 只写最终一条；流式中排队 user 不写进管理员日志', async () => {
  const h = await makeHarness();
  let release!: () => void;
  h.session.promptGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  // 第一轮阻塞在 prompt 里（管理员轮次进行中）
  const first = invoke(h.methodTable, 'conversation/sendMessage', { sessionId: h.topicSessionId, content: '第一问' });
  await settle();
  // 流式中发第二条：pi 走 followUp，落 user 条目但不产出 assistant 回答
  await invoke(h.methodTable, 'conversation/sendMessage', { sessionId: h.topicSessionId, content: '排队的问题' });
  await settle();
  const adminTexts = h.topicEvents.filter((e) => e.role === 'admin').map((e) => e.text);
  assert.equal(adminTexts.includes('排队的问题'), false, '排队 user 消息不进管理员日志');
  const queuedUserRows = h.topicEvents.filter((e) => e.role === 'user' && e.text === '排队的问题');
  assert.equal(queuedUserRows.length, 1, '排队 user 消息在话题日志恰好 1 条');
  release();
  await first;
  await settle();
  assert.deepEqual(
    h.topicEvents.filter((e) => e.role === 'admin').map((e) => e.text),
    ['最终回答'],
    '工具中间文本不写',
  );
});

test('P4-CORE-003 两批串行：第二批的汇总注入等第一批轮次结束', async () => {
  const h = await makeHarness();
  let release!: () => void;
  // 第一批的注入会挂在门上（模拟真实 pi：整轮结束前 sendCustomMessage 不 resolve）
  h.session.customDelay = new Promise<void>((resolve) => {
    release = resolve;
  });
  // 第一批
  await invoke(h.methodTable, 'conversation/sendMessage', { sessionId: h.topicSessionId, content: `@${h.memberName} 一` });
  await settle();
  const ag1 = h.bus.spawnedIds[0]!;
  h.bus.emit('subagents:started', { id: ag1, type: `bot-${h.memberBotId}` });
  h.bus.emit('subagents:completed', { id: ag1, type: `bot-${h.memberBotId}`, result: '一结果\n未决项：无' });
  await settle();
  assert.equal(h.session.custom.length, 1, '第一批注入已发出（等待轮次结束）');
  // 第一批回灌轮还没结束，第二批完成
  await invoke(h.methodTable, 'conversation/sendMessage', { sessionId: h.topicSessionId, content: `@${h.memberName} 二` });
  await settle();
  const ag2 = h.bus.spawnedIds[1]!;
  h.bus.emit('subagents:started', { id: ag2, type: `bot-${h.memberBotId}` });
  h.bus.emit('subagents:completed', { id: ag2, type: `bot-${h.memberBotId}`, result: '二结果\n未决项：无' });
  await settle();
  assert.equal(h.session.custom.length, 1, '第二批必须等第一批轮次结束');
  release();
  await settle(10);
  assert.equal(h.session.custom.length, 2, '第一批结束后第二批注入');
});

test('P4-CORE-006 注入轮看门狗：回灌 custom 轮挂起 → 超时 canceled 恰一次 + abort 真中断 + 话题流可见提示行', async () => {
  const h = await makeHarness({ subagentMainTurnTimeoutMs: 120 });
  try {
    const statuses: Array<{ sessionId: string; status: string }> = [];
    h.eventBus.on('conversation.statusChanged', (p: unknown) =>
      statuses.push(p as { sessionId: string; status: string }),
    );
    // 回灌轮挂起：sendCustomMessage 永不 resolve（模拟 pi 侧 triggerTurn 轮信号丢失）
    h.session.customDelay = new Promise<void>(() => undefined);
    // 触发一批成员结果完成 → 批次汇总注入（injectAdmin → sendCustomMessage 挂起）
    await invoke(h.methodTable, 'conversation/sendMessage', {
      sessionId: h.topicSessionId,
      content: `@${h.memberName} 干活`,
    });
    await settle();
    const ag = h.bus.spawnedIds[0]!;
    h.bus.emit('subagents:started', { id: ag, type: `bot-${h.memberBotId}` });
    h.bus.emit('subagents:completed', { id: ag, type: `bot-${h.memberBotId}`, result: '成员结果\n未决项：无' });
    await settle();
    assert.ok(h.session.custom.length >= 1, '回灌注入已发出并挂起');

    // 等看门狗窗口（120ms 布防 + tick）：期间无任何会话事件活动
    await new Promise((r) => setTimeout(r, 600));
    const cancelEvents = statuses.filter((e) => e.sessionId === h.topicSessionId && e.status === 'canceled');
    assert.equal(cancelEvents.length, 1, `看门狗应真中断恰好一次，实际: ${JSON.stringify(statuses)}`);
    assert.ok(h.session.abortCalls >= 1, '看门狗必须真 abort pi 侧 run（不留僵尸轮）');
    const hint = h.topicEvents.find((e) => e.injected === true && /看门狗|无响应|自动停止/.test(String(e.text)));
    assert.ok(hint, `话题流应有可见的超时提示行，实际: ${JSON.stringify(h.topicEvents)}`);

    // 迟到的 sendCustomMessage 返回也不得重复 canceled
    assert.equal(
      statuses.filter((e) => e.sessionId === h.topicSessionId && e.status === 'canceled').length,
      1,
      '迟到返回不得重复置 canceled',
    );
  } finally {
    fs.rmSync(h.root, { recursive: true, force: true });
  }
});

test('P4-CORE-004 session/archiveSession（群话题）：停成员 → stopped → 认领释放 → runtime 删除', async () => {
  const h = await makeHarness();
  await invoke(h.methodTable, 'conversation/sendMessage', { sessionId: h.topicSessionId, content: `@${h.memberName} 干活` });
  await settle();
  const agentId = h.bus.spawnedIds[0]!;
  h.bus.emit('subagents:started', { id: agentId, type: `bot-${h.memberBotId}` });
  await settle();
  // 先经 topic/dispatch 带 claims 种一条真实认领（否则归档后断言 claims=[] 是恒真）
  const dispatched = await invoke(h.methodTable, 'topic/dispatch', {
    sessionId: h.topicSessionId,
    botIds: [h.memberBotId],
    text: '认领一个文件',
    claims: [{ botId: h.memberBotId, paths: ['src/a.ts'] }],
  });
  assert.equal(dispatched.code, 0, dispatched.message);
  const beforeTopics = await invoke(h.methodTable, 'topic/listTopics', { groupId: h.groupId });
  const beforeTopic = (beforeTopics.data as { topics: Array<{ topicId: string; claims: unknown[] }> }).topics.find(
    (t) => t.topicId === h.topicId,
  )!;
  assert.equal(beforeTopic.claims.length, 1, '归档前确有认领');
  const runtimeDir = path.join(h.root, 'topics');
  const runtimeFiles = fs.existsSync(runtimeDir) ? fs.readdirSync(runtimeDir).filter((f) => f.endsWith('.runtime.json')) : [];
  assert.ok(runtimeFiles.length >= 1, '运行中应有 runtime 文件');

  const archived = await invoke(h.methodTable, 'session/archiveSession', { sessionId: h.topicSessionId });
  assert.equal(archived.code, 0, archived.message);
  await settle();
  assert.ok(h.session.stopCalls.includes(agentId), '停的是真成员');
  assert.ok(
    h.memberStatuses.some((e) => e.status === 'stopped'),
    'memberStatus(stopped) 必须发出',
  );
  const topics = await invoke(h.methodTable, 'topic/listTopics', { groupId: h.groupId });
  assert.equal(topics.code, 0);
  const archivedTopic = (topics.data as { topics: Array<{ topicId: string; claims: unknown[]; state: string }> }).topics.find(
    (t) => t.topicId === h.topicId,
  )!;
  assert.deepEqual(archivedTopic.claims, [], '认领已释放');
  const remaining = fs.existsSync(runtimeDir) ? fs.readdirSync(runtimeDir).filter((f) => f.endsWith('.runtime.json')) : [];
  assert.deepEqual(remaining, [], '归档后 runtime.json 删除');
});

test('P4-CORE-005 归档时批次标 summarized：管理员轮结束后不得再注入', async () => {
  const h = await makeHarness();
  let release!: () => void;
  // 卡住管理员轮：tryFlushBatch 因 streaming 不冲，批次停「已完成未汇总」
  h.session.promptGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const turn = invoke(h.methodTable, 'conversation/sendMessage', { sessionId: h.topicSessionId, content: '@' + h.memberName + ' 干活'});
  await settle();
  assert.ok(h.bus.spawnedIds.length >= 1, '成员已 spawn');
  const agentId = h.bus.spawnedIds[0]!;
  h.bus.emit('subagents:started', { id: agentId, type: 'bot-' + h.memberBotId });
  h.bus.emit('subagents:completed', { id: agentId, type: 'bot-' + h.memberBotId, result: '成员结果\n未决项：无' });
  await settle();
  assert.equal(h.session.custom.length, 0, '管理员轮进行中，汇总被 streaming 挡住');

  // 走 topic/archiveTopic：不释放会话 lease，管理员轮结束后 flushPending 仍可达（真风险路径）
  const archived = await invoke(h.methodTable, 'topic/archiveTopic', { topicId: h.topicId, conclusion: '结论' });
  assert.equal(archived.code, 0, archived.message);
  await settle();
  // 释放轮次：done → onAdminStatus → flushPending；批次若未在归档时标 summarized，这里会注入
  release();
  await turn;
  await settle(10);
  assert.equal(h.session.custom.length, 0, '归档后管理员轮结束也不得再注入');
});