/**
 * 群话题派活的桌面集成测试（FORGE-016 / P4a，假总线，不起真实 pi）。
 *
 * 覆盖设计稿 §9 要求的 4 项：
 * 1. 两话题不串（各有各的 lease / 总线）；
 * 2. spawn requestId 唯一；
 * 3. spawn options 正确（isBackground / cwd / inheritContext:false / model 缺省不带）；
 * 4. 首条消息与 @ 2 人并发时：只建 1 个管理员 lease、只订阅 1 次、事件不丢。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PiConversationAdapter, type MinimalPiSession } from '../src/pi/piConversationAdapter.ts';
import type { SubagentEventBus } from '../src/pi/createPiAgentSessionFactory.ts';

/** 极简事件总线 */
class FakeBus implements SubagentEventBus {
  private readonly handlers = new Map<string, Array<(payload: unknown) => void>>();
  readonly emitted: Array<{ channel: string; payload: unknown }> = [];
  /** 自动回 spawn 回执（模拟 pi-subagents） */
  autoReply = true;
  private nextId = 1;
  readonly spawnedIds: string[] = [];

  on(channel: string, handler: (payload: unknown) => void): () => void {
    const list = this.handlers.get(channel) ?? [];
    list.push(handler);
    this.handlers.set(channel, list);
    return () => {
      this.handlers.set(
        channel,
        (this.handlers.get(channel) ?? []).filter((h) => h !== handler),
      );
    };
  }

  emit(channel: string, payload: unknown): void {
    this.emitted.push({ channel, payload });
    if (this.autoReply && channel === 'subagents:rpc:spawn') {
      const requestId = (payload as { requestId: string }).requestId;
      const id = `ag-${this.nextId++}`;
      this.spawnedIds.push(id);
      queueMicrotask(() => {
        this.emit(`subagents:rpc:spawn:reply:${requestId}`, { success: true, data: { id } });
      });
    }
    for (const handler of [...(this.handlers.get(channel) ?? [])]) handler(payload);
  }

  listenerCount(channel: string): number {
    return (this.handlers.get(channel) ?? []).length;
  }
}

interface Harness {
  adapter: PiConversationAdapter;
  buses: Map<string, FakeBus>;
  factoryCalls: Array<{ sessionId?: string; options: Record<string, unknown> }>;
  subscribes: number;
  ingests: Array<{ sessionId: string; agentId: string; status: string }>;
  activities: Array<{ sessionId: string; agentId: string }>;
  mainTurnEnds: string[];
  emitTo: (sid: string, event: unknown) => void;
  setStreaming: (value: boolean) => void;
  setCustomGate: (gate: Promise<void>) => void;
}

function makeHarness(): Harness {
  const buses = new Map<string, FakeBus>();
  const factoryCalls: Array<{ sessionId?: string; options: Record<string, unknown> }> = [];
  const ingests: Array<{ sessionId: string; agentId: string; status: string }> = [];
  const activities: Array<{ sessionId: string; agentId: string }> = [];
  const state = { subscribes: 0 };
  const sessionListeners = new Map<string, (event: unknown) => void>();
  const mainTurnEnds: string[] = [];
  const streaming = { value: false };
  const customGate: { value: Promise<void> | null } = { value: null };

  const factory = async (options: { sessionId?: string }) => {
    factoryCalls.push({ sessionId: options.sessionId, options: options as unknown as Record<string, unknown> });
    const sid = options.sessionId ?? 'unknown';
    const bus = new FakeBus();
    buses.set(sid, bus);
    const session: MinimalPiSession = {
      subscribe: (listener: (event: unknown) => void) => {
        state.subscribes += 1;
        sessionListeners.set(sid, listener);
        return () => undefined;
      },
      prompt: async () => undefined,
      abort: async () => undefined,
      sendCustomMessage: async () => {
        const gate = customGate.value;
        customGate.value = null;
        if (gate) await gate;
      },
      get isStreaming() {
        return streaming.value;
      },
    };
    return {
      session,
      dispose: () => undefined,
      events: bus,
      handle: {
        sessionFile: `C:/tmp/forge-${sid}.jsonl`,
        stopSubagent: async () => undefined,
      },
    };
  };

  const adapter = new PiConversationAdapter(factory as never, {
    subagentService: {
      ingest: (sessionId: string, event: { agentId: string; status: string }) => {
        ingests.push({ sessionId, agentId: event.agentId, status: event.status });
      },
      notifyMainTurnEnd: () => undefined,
      disposeSession: () => undefined,
    },
    onMainTurnEnd: (sid: string) => mainTurnEnds.push(sid),
  });
  adapter.setEventHandlers({
    onDelta: () => undefined,
    onMessage: () => undefined,
    onSubagentActivity: (sessionId, agentId) => {
      activities.push({ sessionId, agentId });
    },
  });

  return {
    adapter,
    buses,
    factoryCalls,
    get subscribes() {
      return state.subscribes;
    },
    ingests,
    activities,
    mainTurnEnds,
    emitTo: (sid: string, event: unknown) => sessionListeners.get(sid)?.(event),
    setStreaming: (value: boolean) => {
      streaming.value = value;
    },
    setCustomGate: (gate: Promise<void>) => {
      customGate.value = gate;
    },
    setCustomGate: (gate: Promise<void>) => {
      customGate.value = gate;
    },
  } as Harness;
}

test('P4-INT-001 两话题不串：事件只进各自会话', async () => {
  const h = makeHarness();
  await h.adapter.sendMessage('s1', 'hi', { sessionId: 's1' });
  await h.adapter.sendMessage('s2', 'hi', { sessionId: 's2' });
  h.buses.get('s1')!.emit('subagents:started', { id: 'ag-a', type: 'bot-1' });
  h.buses.get('s2')!.emit('subagents:started', { id: 'ag-b', type: 'bot-2' });
  assert.deepEqual(
    h.ingests.map((i) => `${i.sessionId}:${i.agentId}`),
    ['s1:ag-a', 's2:ag-b'],
  );
});

test('P4-INT-002 requestId 唯一：两次 spawn 不撞', async () => {
  const h = makeHarness();
  await h.adapter.sendMessage('s1', 'hi', { sessionId: 's1' });
  const r1 = await h.adapter.spawnSubagent('s1', { type: 'bot-1', prompt: 'a', options: {} });
  const r2 = await h.adapter.spawnSubagent('s1', { type: 'bot-2', prompt: 'b', options: {} });
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  const ids = h.buses
    .get('s1')!
    .emitted.filter((e) => e.channel === 'subagents:rpc:spawn')
    .map((e) => (e.payload as { requestId: string }).requestId);
  assert.equal(ids.length, 2);
  assert.notEqual(ids[0], ids[1]);
});

test('P4-INT-003 spawn options：isBackground/cwd/inheritContext:false，未指定 model 就不带', async () => {
  const h = makeHarness();
  await h.adapter.sendMessage('s1', 'hi', { sessionId: 's1' });
  await h.adapter.spawnSubagent('s1', {
    type: 'bot-1',
    prompt: 'a',
    options: { isBackground: true, cwd: 'C:/work', inheritContext: false, description: 'd' },
  });
  const payload = h.buses
    .get('s1')!
    .emitted.find((e) => e.channel === 'subagents:rpc:spawn')!.payload as {
    options: Record<string, unknown>;
  };
  assert.equal(payload.options.isBackground, true);
  assert.equal(payload.options.cwd, 'C:/work');
  assert.equal(payload.options.inheritContext, false);
  assert.equal('model' in payload.options, false);
});

test('P4-INT-004 首条消息 + @2 人并发：1 个 lease、1 次订阅、事件不丢', async () => {
  const h = makeHarness();
  const [send1, spawn1, spawn2] = await Promise.all([
    h.adapter.sendMessage('s1', 'hi', { sessionId: 's1' }),
    h.adapter.spawnSubagent('s1', { type: 'bot-1', prompt: 'a', options: {} }),
    h.adapter.spawnSubagent('s1', { type: 'bot-2', prompt: 'b', options: {} }),
  ]);
  assert.equal(send1, undefined);
  assert.equal(spawn1.ok, true);
  assert.equal(spawn2.ok, true);
  assert.equal(h.factoryCalls.length, 1, '只建一个管理员 lease');
  assert.equal(h.subscribes, 1, '只订阅一次');
  // 派活后的事件都能收到（订阅先于 spawn）
  const id = h.buses.get('s1')!.spawnedIds[0]!;
  h.buses.get('s1')!.emit('subagents:completed', { id, type: 'bot-1', result: 'ok' });
  assert.ok(h.ingests.some((i) => i.agentId === id && i.status === 'completed'));
});

test('P4-INT-005 活动事件（usage/steered/compacted）透传到 onSubagentActivity', async () => {
  const h = makeHarness();
  await h.adapter.sendMessage('s1', 'hi', { sessionId: 's1' });
  for (const channel of ['subagents:usage', 'subagents:steered', 'subagents:compacted']) {
    h.buses.get('s1')!.emit(channel, { id: 'ag-9', type: 'bot-1' });
  }
  assert.deepEqual(
    h.activities.map((a) => a.agentId),
    ['ag-9', 'ag-9', 'ag-9'],
  );
});

test('P4-INT-006 无 agentId 的活动事件忽略（不能瞎重置）', async () => {
  const h = makeHarness();
  await h.adapter.sendMessage('s1', 'hi', { sessionId: 's1' });
  h.buses.get('s1')!.emit('subagents:usage', { tokens: 1 });
  assert.equal(h.activities.length, 0);
});

test('P4-INT-007 回灌轮（空闲）在 await 返回时即完成：mainTurnEnd 一次', async () => {
  const h = makeHarness();
  await h.adapter.sendMessage('s1', 'hi', { sessionId: 's1' });
  const ok = await h.adapter.sendCustomMessage(
    's1',
    { customType: 'forge-topic-summary', content: '汇总', display: true },
    { triggerTurn: true },
  );
  assert.equal(ok, true);
  // 真实 pi：agent_end 在 sendCustomMessage resolve 之前；await 返回即本轮结束
  assert.deepEqual(h.mainTurnEnds, ['s1', 's1'], '回灌轮收尾必须补发主轮完成');
  // 迟到的 agent_end 不重复
  h.emitTo('s1', { type: 'agent_end' });
  assert.deepEqual(h.mainTurnEnds, ['s1', 's1']);
});

test('P4-INT-008 triggerTurn:false 不登记轮次', async () => {
  const h = makeHarness();
  await h.adapter.sendMessage('s1', 'hi', { sessionId: 's1' });
  await h.adapter.sendCustomMessage(
    's1',
    { customType: 'forge-note', content: '只记录', display: true },
    { triggerTurn: false },
  );
  assert.deepEqual(h.mainTurnEnds, ['s1'], '只有 sendMessage 那一轮，回灌不登记');
});

test('P4-INT-009 调用时已在 streaming：pi 走 steer 不产生新轮，不补发 mainTurnEnd', async () => {
  const h = makeHarness();
  await h.adapter.sendMessage('s1', 'hi', { sessionId: 's1' });
  h.setStreaming(true);
  const ok = await h.adapter.sendCustomMessage(
    's1',
    { customType: 'forge-topic-summary', content: '汇总', display: true },
    { triggerTurn: true },
  );
  assert.equal(ok, true);
  assert.deepEqual(h.mainTurnEnds, ['s1'], 'steer 不产生新轮，不得补发完成');
});

test('P4-INT-010 回灌轮终态 error 不被 done 覆盖：不补发 mainTurnEnd', async () => {
  const h = makeHarness();
  await h.adapter.sendMessage('s1', 'hi', { sessionId: 's1' });
  let release!: () => void;
  h.setCustomGate(new Promise<void>((resolve) => { release = resolve; }));
  const pending = h.adapter.sendCustomMessage(
    's1',
    { customType: 'forge-topic-summary', content: '汇总', display: true },
    { triggerTurn: true },
  );
  // 轮中模型终态错误（真实 pi 的 agent.prompt 仍正常 resolve）
  h.emitTo('s1', { type: 'message_end', message: { role: 'assistant', stopReason: 'error', errorMessage: '模型调用失败' } });
  release();
  assert.equal(await pending, true);
  assert.deepEqual(h.mainTurnEnds, ['s1'], 'error 轮不补发完成，error 状态保留');
});
