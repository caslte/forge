/**
 * 归档只读门禁（FORGE-007 / P2b，契约 §8.5）。
 *
 * 覆盖 docs/test/02_session/coverage-matrix-p2b.md：
 * - U-SM-026 `assertWritable` 公共函数：未归档放行 / 归档 1007 / 会话不存在放行（1002 由调用方先判）
 * - U-CV-101~106 ConversationService 六个写方法在归档会话上返回 1007，且不触碰适配器
 * - U-CV-107 只读方法（queryHistory / getContextUsage / getGoalStatus / getTodoSnapshot /
 *   getSlashCommands）在归档会话上照常放行
 * - U-MP-101/102 ModelService.setSessionModel / setSessionThinkingLevel 返回 1007
 *
 * 夹具口径：门禁由注入的 `assertWritable` 提供（生产由 createForgeCore 用 store 装配），
 * 这里用真实 ForgeStore + 真实 `assertWritable` 串起来，避免"假 guard 测假 guard"。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ForgeStore } from '../../src/store/index.ts';
import { assertWritable } from '../../src/session/writableGuard.ts';
import { ConversationService } from '../../src/conversation/conversationService.ts';
import type {
  ConversationMessage,
  PiConversationAdapter,
} from '../../src/conversation/conversationService.ts';
import { ModelService } from '../../src/model/modelService.ts';

/** 极简对话适配器：只实现必需端口，写方法都记调用（用于断言"门禁挡在适配器之前"） */
class StubConversationAdapter implements PiConversationAdapter {
  calls: string[] = [];

  async sendMessage(): Promise<void> {
    this.calls.push('sendMessage');
  }

  async loadHistory(): Promise<ConversationMessage[]> {
    this.calls.push('loadHistory');
    return [];
  }

  async cancelStream(): Promise<string[]> {
    this.calls.push('cancelStream');
    return [];
  }

  async removeQueuedMessage(): Promise<string[]> {
    this.calls.push('removeQueuedMessage');
    return [];
  }

  async sendQueuedMessageNow(): Promise<string[]> {
    this.calls.push('sendQueuedMessageNow');
    return [];
  }
}

/** 造一个会话记录（archivedAt 可控） */
function seedSession(store: ForgeStore, sessionId: string, archivedAt: string | null): void {
  const now = new Date().toISOString();
  store.saveSession({
    sessionId,
    projectPath: null,
    alias: null,
    lastActiveAt: now,
    createdAt: now,
    modelOverride: null,
    thinkingLevel: null,
    doneReadAt: null,
    kind: 'single',
    archivedAt,
  });
}

test('U-SM-026 assertWritable：未归档放行、归档返回 1007、会话不存在放行', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-guard-'));
  try {
    const store = new ForgeStore(path.join(tmp, 'forge-store.json'));
    seedSession(store, 'sess-open', null);
    seedSession(store, 'sess-archived', '2026-12-21T10:00:00.000Z');
    assert.deepEqual(assertWritable(store, 'sess-open'), { ok: true });
    const blocked = assertWritable(store, 'sess-archived');
    assert.equal(blocked.ok, false);
    assert.equal(blocked.ok === false && blocked.code, 1007);
    assert.match(blocked.ok === false ? blocked.message : '', /归档/);
    // 会话不存在交给调用方先报 1002：门禁本身放行，不越权造第二个错误口径
    assert.deepEqual(assertWritable(store, 'sess-missing'), { ok: true });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('U-CV-101 sendMessage：归档会话返回 1007，适配器不被调用', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-guard-cv-'));
  try {
    const store = new ForgeStore(path.join(tmp, 'forge-store.json'));
    seedSession(store, 'sess-archived', '2026-12-21T10:00:00.000Z');
    const adapter = new StubConversationAdapter();
    const service = new ConversationService(adapter, {
      sessionExists: (id) => store.getSession(id) !== undefined,
      assertWritable: (id) => assertWritable(store, id),
    });
    const result = await service.sendMessage('sess-archived', 'hi');
    assert.equal(result.ok, false);
    assert.equal(result.ok === false && result.code, 1007);
    assert.deepEqual(adapter.calls, []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('U-CV-102 compact：归档会话返回 1007，适配器不被调用', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-guard-cv-'));
  try {
    const store = new ForgeStore(path.join(tmp, 'forge-store.json'));
    seedSession(store, 'sess-archived', '2026-12-21T10:00:00.000Z');
    const adapter = new StubConversationAdapter();
    const service = new ConversationService(adapter, {
      sessionExists: (id) => store.getSession(id) !== undefined,
      assertWritable: (id) => assertWritable(store, id),
    });
    const result = await service.compact('sess-archived');
    assert.equal(result.ok, false);
    assert.equal(result.ok === false && result.code, 1007);
    assert.deepEqual(adapter.calls, []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('U-CV-103/104 回填（问卷 / goal UI）：归档会话返回 1007', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-guard-cv-'));
  try {
    const store = new ForgeStore(path.join(tmp, 'forge-store.json'));
    seedSession(store, 'sess-archived', '2026-12-21T10:00:00.000Z');
    const adapter = new StubConversationAdapter();
    const service = new ConversationService(adapter, {
      sessionExists: (id) => store.getSession(id) !== undefined,
      assertWritable: (id) => assertWritable(store, id),
    });
    const ask = await service.replyAskUserQuestion({
      sessionId: 'sess-archived',
      requestId: 'req-1',
      answers: [],
      cancelled: false,
    });
    assert.equal(ask.ok === false && ask.code, 1007);
    const goal = await service.replyGoalUi({
      sessionId: 'sess-archived',
      requestId: 'req-1',
      cancelled: true,
      value: null,
    });
    assert.equal(goal.ok === false && goal.code, 1007);
    assert.deepEqual(adapter.calls, []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('U-CV-105/106 队列编辑（删除 / 立即发送）：归档会话返回 1007', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-guard-cv-'));
  try {
    const store = new ForgeStore(path.join(tmp, 'forge-store.json'));
    seedSession(store, 'sess-archived', '2026-12-21T10:00:00.000Z');
    const adapter = new StubConversationAdapter();
    const service = new ConversationService(adapter, {
      sessionExists: (id) => store.getSession(id) !== undefined,
      assertWritable: (id) => assertWritable(store, id),
    });
    const removed = await service.removeQueuedMessage('sess-archived', 0);
    assert.equal(removed.ok === false && removed.code, 1007);
    const sent = await service.sendQueuedMessageNow('sess-archived', 0);
    assert.equal(sent.ok === false && sent.code, 1007);
    assert.deepEqual(adapter.calls, []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('U-CV-107 只读方法在归档会话上放行（历史 / 用量 / 目标 / 步骤 / 斜杠命令）', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-guard-cv-'));
  try {
    const store = new ForgeStore(path.join(tmp, 'forge-store.json'));
    seedSession(store, 'sess-archived', '2026-12-21T10:00:00.000Z');
    const adapter = new StubConversationAdapter();
    const service = new ConversationService(adapter, {
      sessionExists: (id) => store.getSession(id) !== undefined,
      assertWritable: (id) => assertWritable(store, id),
    });
    assert.ok((await service.queryHistory('sess-archived')).ok);
    assert.ok((await service.getContextUsage('sess-archived')).ok);
    assert.ok((await service.getGoalStatus({ sessionId: 'sess-archived' })).ok);
    assert.ok((await service.getTodoSnapshot({ sessionId: 'sess-archived' })).ok);
    assert.ok((await service.getSlashCommands({ sessionId: 'sess-archived' })).ok);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('U-MP-101/102 会话级模型写入：归档会话返回 1007，未归档照常', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-guard-mp-'));
  try {
    const store = new ForgeStore(path.join(tmp, 'forge-store.json'));
    seedSession(store, 'sess-archived', '2026-12-21T10:00:00.000Z');
    seedSession(store, 'sess-open', null);
    const service = new ModelService({
      modelsFile: {
        read: () => Promise.resolve([]),
        write: () => Promise.resolve(),
      },
      keychain: {
        getKey: () => Promise.resolve(null),
        setKey: () => Promise.resolve(),
        deleteKey: () => Promise.resolve(),
      },
      store,
    });
    const model = await service.setSessionModel('sess-archived', 'alias-a');
    assert.equal(model.ok === false && model.code, 1007);
    const thinking = await service.setSessionThinkingLevel('sess-archived', 'high');
    assert.equal(thinking.ok === false && thinking.code, 1007);
    assert.ok((await service.setSessionModel('sess-open', 'alias-a')).ok);
    assert.ok((await service.setSessionThinkingLevel('sess-open', 'high')).ok);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
