/**
 * CV-S15 A-CV-021 / A-CV-022：conversation/getTodoSnapshot 的 service + RPC 契约。
 *
 * 守护：参数错 1001、会话不存在 1002、转录缺失/损坏 → {snapshot:null} 不抛、
 * adapter 未实现降级、adapter 抛错 5000、多条 rpiv-todo-state 取最后一条（last-write-wins 由
 * desktop 读盘侧负责，这里钉 service/RPC 层守门与信封形状）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';

import { ConversationService } from '../../src/conversation/conversationService.ts';
import { ConversationApi } from '../../src/rpc/conversationMethods.ts';
import type {
  ConversationMessage,
  PiConversationAdapter,
  TodoSnapshot,
} from '../../src/conversation/conversationService.ts';

function fullSnapshot(): TodoSnapshot {
  return {
    tasks: [
      { id: 1, subject: '复现崩溃', status: 'completed' },
      { id: 2, subject: '修复 parseField', status: 'in_progress', activeForm: '改类型判断' },
      { id: 3, subject: '跑回归', status: 'pending' },
    ],
    nextId: 4,
  };
}

class TodoAdapter implements PiConversationAdapter {
  snapshot: TodoSnapshot | null = null;
  calls: string[] = [];
  failNext: Error | null = null;

  async sendMessage(_sessionId: string, _content: string): Promise<void> {}
  async loadHistory(_sessionId: string): Promise<ConversationMessage[]> { return []; }
  async cancelStream(_sessionId: string): Promise<string[]> { return []; }

  getTodoSnapshot(sessionId: string): TodoSnapshot | null {
    this.calls.push(sessionId);
    if (this.failNext !== null) throw this.failNext;
    return this.snapshot;
  }
}

const noMethodAdapter: PiConversationAdapter = {
  sendMessage: async () => {},
  loadHistory: async () => [],
  cancelStream: async () => [],
};

// ===== service 层 =====

test('A-CV-021：getTodoSnapshot 原样透传完整快照，不重新解释 todo 语义', async () => {
  const adapter = new TodoAdapter();
  adapter.snapshot = fullSnapshot();
  const service = new ConversationService(adapter, { sessionExists: () => true });
  const result = await service.getTodoSnapshot({ sessionId: 'sess-1' });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.deepEqual(result.data.snapshot, adapter.snapshot);
    assert.equal(result.data.snapshot?.tasks.length, 3);
  }
  assert.deepEqual(adapter.calls, ['sess-1']);
});

test('S-TODO-002：无快照 / adapter 未实现 → { ok:true, snapshot:null } 降级不抛', async () => {
  assert.deepEqual(
    await new ConversationService(new TodoAdapter()).getTodoSnapshot({ sessionId: 's1' }),
    { ok: true, data: { snapshot: null } },
  );
  assert.deepEqual(
    await new ConversationService(noMethodAdapter).getTodoSnapshot({ sessionId: 's1' }),
    { ok: true, data: { snapshot: null } },
  );
});

test('A-CV-022：sessionId 非法（缺失/空/非字符串）→ 1001，不碰 adapter', async () => {
  const adapter = new TodoAdapter();
  const service = new ConversationService(adapter);
  for (const bad of [undefined, null, '', '   ', 42, {}, true]) {
    const result = await service.getTodoSnapshot({ sessionId: bad });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, 1001);
  }
  assert.equal(adapter.calls.length, 0);
});

test('A-CV-022：会话不存在 → 1002，不读盘', async () => {
  const service = new ConversationService(new TodoAdapter(), { sessionExists: () => false });
  const result = await service.getTodoSnapshot({ sessionId: 'gone' });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, 1002);
});

test('A-CV-022：adapter 抛错 → 5000，不抛穿', async () => {
  const adapter = new TodoAdapter();
  adapter.failNext = new Error('transcript corrupt');
  const service = new ConversationService(adapter);
  const result = await service.getTodoSnapshot({ sessionId: 'sess-1' });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, 5000);
});

// ===================== RPC 层（conversation/getTodoSnapshot 方法） =====================

test('A-CV-022：RPC 正常 → code 0，data.snapshot 完整透传；转录缺失 → snapshot:null', async () => {
  const adapter = new TodoAdapter();
  adapter.snapshot = { tasks: [{ id: 1, subject: 's', status: 'completed' }], nextId: 2 };
  const api = new ConversationApi(new ConversationService(adapter));
  const ok = await api.methods['conversation/getTodoSnapshot']({ sessionId: 'sess-1' });
  assert.equal(ok.code, 0);
  assert.deepEqual(ok.data?.snapshot, adapter.snapshot);

  adapter.snapshot = null;
  const none = await api.methods['conversation/getTodoSnapshot']({ sessionId: 'sess-1' });
  assert.equal(none.code, 0);
  assert.equal(none.data?.snapshot, null);
});

test('A-CV-022：RPC 缺 sessionId → 1001；会话不存在 → 1002（信封恒为 {code,message,data}）', async () => {
  const api = new ConversationApi(
    new ConversationService(new TodoAdapter(), { sessionExists: (s) => s === 'exists' }),
  );
  const bad = await api.methods['conversation/getTodoSnapshot']({});
  assert.equal(bad.code, 1001);
  const gone = await api.methods['conversation/getTodoSnapshot']({ sessionId: 'gone' });
  assert.equal(gone.code, 1002);
});
