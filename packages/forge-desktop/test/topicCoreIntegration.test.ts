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
  isStreaming = false;
  subscribe(listener: (e: unknown) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  async prompt(text: string): Promise<void> {
    this.promptCalls.push(text);
    // 流式中再次 prompt = followUp 入队：真实 pi 不会立刻产出 assistant 消息
    if (this.isStreaming) return;
    // 一轮里两条 assistant 消息（工具中间文本 + 最终回答）+ 用户排队消息的 message_start
    for (const listener of this.listeners) {
      listener({ type: 'message_start', message: { role: 'user' } });
      listener({ type: 'message_end', message: { role: 'assistant', content: '工具中间文本' } });
      listener({ type: 'message_end', message: { role: 'assistant', content: '最终回答' } });
    }
  }
  async abort(): Promise<void> {}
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
      // 真实 pi：agent_end 在 promise resolve 之前发给订阅者
      this.isStreaming = false;
      for (const listener of this.listeners) listener({ type: 'agent_end' });
    }
  }
  emit(event: unknown): void {
    if ((event as { type?: string }).type === 'agent_end') this.isStreaming = false;
    for (const listener of this.listeners) listener(event);
  }
}

async function makeHarness(): Promise<Harness> {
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
  // 回灌轮收尾 → admin 最终回答落日志
  h.session.emit({ type: 'agent_end' });
  await settle();

  const roles = h.topicEvents.map((e) => e.role);
  assert.ok(roles.includes('user'), 'user 行');
  assert.ok(roles.includes('member'), 'member 行');
  assert.ok(roles.includes('admin'), 'admin 行');
  assert.ok(h.topicEvents.some((e) => e.injected === true), 'injected 标记');
  const first = h.topicEvents[0]!;
  for (const key of ['topicId', 'sessionId', 'seq', 'role', 'text']) {
    assert.ok(key in first, `payload 缺 ${key}`);
  }
});

test('P4-CORE-002 onMessage 去重：一轮两条 assistant 只写最终一条，排队 user 不写', async () => {
  const h = await makeHarness();
  await invoke(h.methodTable, 'conversation/sendMessage', { sessionId: h.topicSessionId, content: '普通问题' });
  await settle();
  const adminTexts = h.topicEvents.filter((e) => e.role === 'admin').map((e) => e.text);
  assert.deepEqual(adminTexts, ['最终回答'], '工具中间文本不写');
  assert.equal(adminTexts.includes('普通问题'), false, '排队 user 消息不进管理员日志');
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

test('P4-CORE-004 session/archiveSession（群话题）：停成员 → stopped → 认领释放 → runtime 删除', async () => {
  const h = await makeHarness();
  await invoke(h.methodTable, 'conversation/sendMessage', { sessionId: h.topicSessionId, content: `@${h.memberName} 干活` });
  await settle();
  const agentId = h.bus.spawnedIds[0]!;
  h.bus.emit('subagents:started', { id: agentId, type: `bot-${h.memberBotId}` });
  await settle();
  const runtimeDir = path.join(h.root, 'topics');
  const runtimeFiles = fs.existsSync(runtimeDir) ? fs.readdirSync(runtimeDir).filter((f) => f.endsWith('.runtime.json')) : [];
  assert.ok(runtimeFiles.length >= 1, '运行中应有 runtime 文件');

  const archived = await invoke(h.methodTable, 'session/archiveSession', { sessionId: h.topicSessionId });
  assert.equal(archived.code, 0, archived.message);
  await settle();
  assert.deepEqual(h.session.stopCalls, [agentId], '停的是真成员');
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
  assert.deepEqual(remaining, [], '归档后 runtime.json 删除（批次已 summarized 才会删）');
});
