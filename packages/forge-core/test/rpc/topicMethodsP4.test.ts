/**
 * 话题 RPC 层单测（P4a，QA P2-1 / P2-2）：
 * - `topic/dispatch` 的 1010 信封是 `data.conflicts`（不是 data 直接等于数组）；
 * - `topic/getMessages`：非法 id 1001、话题不存在 1002、已归档话题仍可回看（0）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ForgeStore } from '../../src/store/forgeStore.ts';
import { MemoryStore } from '../../src/memory/memoryStore.ts';
import { MemoryService } from '../../src/memory/memoryService.ts';
import { TopicService } from '../../src/topic/topicService.ts';
import { TopicLogService } from '../../src/topic/topicLog.ts';
import { createTopicApi } from '../../src/rpc/topicMethods.ts';

function makeApi(): { api: ReturnType<typeof createTopicApi>; log: TopicLogService; store: ForgeStore } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-topic-rpc-'));
  const store = new ForgeStore(path.join(root, 'forge-store.json'));
  const memoryStore = new MemoryStore(root);
  const service = new TopicService({ store, memoryService: new MemoryService({ store, memoryStore }) });
  const log = new TopicLogService({ userDataDir: root });
  const runtime = {
    dispatchForSession: async () => ({
      ok: false,
      agentIds: [],
      claims: [],
      code: 1010,
      message: '文件认领冲突',
      conflicts: [{ path: 'a.ts', botId: 'bot-1', requestedBy: 'bot-2' }],
    }),
  };
  const api = createTopicApi(service, undefined, { log, runtime: runtime as never });
  return { api, log, store };
}

test('U-P4-RPC-001 1010 信封：data.conflicts（含 requestedBy），不是数组', async () => {
  const { api } = makeApi();
  const out = (await api.methods['topic/dispatch']!({
    sessionId: 's1',
    botIds: ['bot-2'],
    text: 'x',
  })) as { code: number; data: { conflicts: Array<{ path: string; botId: string; requestedBy: string }> } };
  assert.equal(out.code, 1010);
  assert.equal(Array.isArray(out.data), false);
  assert.equal(out.data.conflicts[0]!.path, 'a.ts');
  assert.equal(out.data.conflicts[0]!.requestedBy, 'bot-2');
});

test('U-P4-RPC-002 getMessages：非法 id 1001 / 不存在 1002 / 归档可回看', async () => {
  const { api, log, store } = makeApi();
  const bad = api.methods['topic/getMessages']!({ topicId: '..' }) as { code: number };
  assert.equal(bad.code, 1001);
  const missing = api.methods['topic/getMessages']!({ topicId: 'no-such-topic' }) as { code: number };
  assert.equal(missing.code, 1002);

  store.saveTopic({
    topicId: 't-1',
    groupId: 'g-1',
    sessionId: 'sess-1',
    title: 'T',
    objective: '',
    participants: [],
    claims: [],
    state: 'archived',
    createdAt: '2026-01-01T00:00:00.000Z',
    archivedAt: '2026-01-02T00:00:00.000Z',
    conclusion: null,
  });
  await log.append('t-1', { role: 'user', text: '归档前的话' });
  const ok = api.methods['topic/getMessages']!({ topicId: 't-1' }) as {
    code: number;
    data: { entries: Array<{ text: string }> };
  };
  assert.equal(ok.code, 0, '归档话题只读可回看，不返 1007');
  assert.equal(ok.data.entries[0]!.text, '归档前的话');
});
