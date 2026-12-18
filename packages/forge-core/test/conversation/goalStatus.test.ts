/**
 * getGoalStatus 的 service 层 + RPC 层单元测试（阶段3 补自动化）。
 *
 * 对应 docs/test/03_conversation/coverage-matrix.md CV-S14：
 * - A-CV-017：goal/status 事件/读路径 → 状态位（AC-CV-058）
 * - 验证关系网 BC-CV-005（pi-goal 状态快照字段透传）
 *
 * 背景：QA 只读评审指出 goal/status 的 service/RPC 层「全仓零命中」，
 * 只有 readLatestGoalState 纯函数测试（desktop/test/pi/），读盘之上的
 * 参数校验、会话存在性、adapter 未实现降级、异常映射、信封码均未覆盖。
 * 本文件补齐这一层，不重新解释 pi-goal 语义，只钉住 forge 的守门行为。
 *
 * node:test + Node 原生 TS 类型剥离；注入 mock adapter，不 import pi。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { ConversationService } from '../../src/conversation/conversationService.ts';
import { ConversationApi } from '../../src/rpc/conversationMethods.ts';
import type {
  ConversationMessage,
  PiConversationAdapter,
  GoalStatusSnapshot,
} from '../../src/conversation/conversationService.ts';

/** 完整快照 fixture（字段名与 pi-goal ActiveGoal 一致） */
function fullGoal(): GoalStatusSnapshot {
  return {
    text: '把登录 bug 修好',
    status: 'active',
    id: 'goal-123',
    iteration: 7,
    automaticModelTurns: 12,
    tokenBudget: 100000,
    tokensUsed: 45000,
    timeUsedSeconds: 183,
    toolFreeRepeatCount: 2,
    waiting: { reason: 'review monitor', resumeAt: 1700000000000 },
  };
}

/** 带 getGoalStatus 的 mock adapter */
class GoalStatusAdapter implements PiConversationAdapter {
  goal: GoalStatusSnapshot | null = null;
  getCalls: string[] = [];
  failNext: Error | null = null;

  async sendMessage(_sessionId: string, _content: string): Promise<void> {}
  async loadHistory(_sessionId: string): Promise<ConversationMessage[]> { return []; }
  async cancelStream(_sessionId: string): Promise<string[]> { return []; }

  getGoalStatus(sessionId: string): GoalStatusSnapshot | null {
    this.getCalls.push(sessionId);
    if (this.failNext !== null) throw this.failNext;
    return this.goal;
  }
}

/** 未实现 getGoalStatus 的 adapter（老适配器 / 精简注入） */
const noMethodAdapter: PiConversationAdapter = {
  sendMessage: async () => {},
  loadHistory: async () => [],
  cancelStream: async () => [],
};

// ===================== service 层 =====================

test('S-GOAL-001：getGoalStatus 原样透传完整快照，不重新解释 pi-goal 语义', async () => {
  const adapter = new GoalStatusAdapter();
  adapter.goal = fullGoal();
  const service = new ConversationService(adapter);

  const result = await service.getGoalStatus({ sessionId: 'sess-1' });

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.deepEqual(result.data.goal, adapter.goal);
    assert.equal(result.data.goal?.status, 'active');
    assert.equal(result.data.goal?.automaticModelTurns, 12);
    assert.equal(result.data.goal?.tokensUsed, 45000);
    assert.equal(result.data.goal?.timeUsedSeconds, 183);
    assert.equal(result.data.goal?.toolFreeRepeatCount, 2);
    assert.equal(result.data.goal?.waiting?.reason, 'review monitor');
  }
  assert.deepEqual(adapter.getCalls, ['sess-1']);
});

test('S-GOAL-002：adapter 返回 null → { ok:true, goal:null }（无目标是常态，不是错误）', async () => {
  const adapter = new GoalStatusAdapter();
  adapter.goal = null;
  const service = new ConversationService(adapter);

  const result = await service.getGoalStatus({ sessionId: 'sess-1' });

  assert.deepEqual(result, { ok: true, data: { goal: null } });
});

test('S-GOAL-003：adapter 未实现 getGoalStatus → { ok:true, goal:null } 降级，不抛', async () => {
  const service = new ConversationService(noMethodAdapter);

  const result = await service.getGoalStatus({ sessionId: 'sess-1' });

  assert.deepEqual(result, { ok: true, data: { goal: null } });
});

test('S-GOAL-004：sessionId 非法（缺失/空/空白/非字符串）→ 1001，不碰 adapter', async () => {
  const adapter = new GoalStatusAdapter();
  const service = new ConversationService(adapter);

  for (const bad of [undefined, null, '', '   ', 42, {}, true]) {
    const result = await service.getGoalStatus({ sessionId: bad });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, 1001);
  }
  assert.equal(adapter.getCalls.length, 0, '参数非法不应触发 adapter');
});

test('S-GOAL-005：会话不存在 → 1002，不读盘', async () => {
  const adapter = new GoalStatusAdapter();
  adapter.goal = fullGoal();
  const service = new ConversationService(adapter, {
    sessionExists: (id) => id === 'exists',
  });

  const result = await service.getGoalStatus({ sessionId: 'gone' });

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.code, 1002);
    assert.match(result.message, /会话不存在/);
  }
  assert.equal(adapter.getCalls.length, 0);
});

test('S-GOAL-006：adapter 抛错 → 5000，消息含「读取目标失败」', async () => {
  const adapter = new GoalStatusAdapter();
  adapter.failNext = new Error('转录不可读');
  const service = new ConversationService(adapter);

  const result = await service.getGoalStatus({ sessionId: 'sess-1' });

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.code, 5000);
    assert.match(result.message, /读取目标失败/);
    assert.match(result.message, /转录不可读/);
  }
});

// ===================== RPC 层（goal/status 方法） =====================

function makeApi(adapter: PiConversationAdapter = new GoalStatusAdapter(), sessionExists?: (id: string) => boolean) {
  const service = new ConversationService(adapter, sessionExists ? { sessionExists } : {});
  const events = new EventEmitter();
  const api = new ConversationApi(service, events);
  return { api, events, service };
}

test('R-GOAL-001：goal/status 正常 → code 0，data.goal 完整透传', async () => {
  const adapter = new GoalStatusAdapter();
  adapter.goal = fullGoal();
  const { api } = makeApi(adapter);

  const result = await api.methods['goal/status']({ sessionId: 'sess-1' });

  assert.equal(result.code, 0);
  assert.deepEqual(result.data, { goal: adapter.goal });
  assert.deepEqual(adapter.getCalls, ['sess-1']);
});

test('R-GOAL-002：goal/status 缺 sessionId → code 1001（信封恒为 {code,message,data}）', async () => {
  const { api } = makeApi();

  const result = await api.methods['goal/status']({});

  assert.equal(result.code, 1001);
  assert.ok('message' in result && 'data' in result, '信封必须含 message 与 data 字段');
});

test('R-GOAL-003：goal/status 会话不存在 → code 1002', async () => {
  const { api } = makeApi(new GoalStatusAdapter(), () => false);

  const result = await api.methods['goal/status']({ sessionId: 'gone' });

  assert.equal(result.code, 1002);
});

test('R-GOAL-004：goal/status adapter 抛错 → code 5000，服务层捕获为结构化错误联合（不抛穿）', async () => {
  const adapter = new GoalStatusAdapter();
  adapter.failNext = new Error('转录不可读');
  const { api } = makeApi(adapter);

  const result = await api.methods['goal/status']({ sessionId: 'sess-1' });

  // 与 getContextUsage/compact 同款约定：服务层 catch → {ok:false, code:5000, message:`<动作>失败: ${err}`}
  // rpc call() 只透传这个结构化结果，不会走到它自己的 `internal error` 兜底。
  assert.equal(result.code, 5000);
  assert.match(result.message, /读取目标失败/);
  assert.match(result.message, /转录不可读/);
  assert.ok('data' in result);
});

test('R-GOAL-005：goal/status 无目标 → code 0，goal 为 null（不把常态当错误）', async () => {
  const { api } = makeApi(new GoalStatusAdapter());

  const result = await api.methods['goal/status']({ sessionId: 'sess-1' });

  assert.equal(result.code, 0);
  assert.deepEqual(result.data, { goal: null });
});
