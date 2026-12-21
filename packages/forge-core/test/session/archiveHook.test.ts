/**
 * 归档前钩子单测（P4a，QA P1-6）：`session/archiveSession` 这一入口也必须触发
 * 群话题的停成员/清队列钩子（四入口之一）。
 *
 * 反向验证：去掉 SessionService.archiveSession 里的 beforeArchive 调用 → 本用例红。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ForgeStore } from '../../src/store/forgeStore.ts';
import { SessionService } from '../../src/session/sessionService.ts';

function makeStore(): ForgeStore {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-archive-hook-'));
  return new ForgeStore(path.join(tmp, 'forge-store.json'));
}

test('U-P4-GATE-004 session/archiveSession 触发 beforeArchive（群话题入口）', async () => {
  const store = makeStore();
  store.saveSession({
    sessionId: 'sess-topic',
    projectPath: null,
    alias: '话题',
    lastActiveAt: '2026-01-01T00:00:00.000Z',
    createdAt: '2026-01-01T00:00:00.000Z',
    modelOverride: null,
    thinkingLevel: null,
    kind: 'group-topic',
    botId: null,
    topicId: 'topic-1',
    workDir: null,
    engine: 'pi',
    archivedAt: null,
  });
  const seen: string[] = [];
  const service = new SessionService(
    store,
    {
      createSession: async () => ({ piSessionId: 'pi-1', cwd: 'C:/w' }),
      stopSession: async () => undefined,
      deleteSession: async () => undefined,
    },
    {
      beforeArchive: (sessionId: string) => {
        seen.push(sessionId);
      },
    },
  );
  const res = await service.archiveSession('sess-topic');
  assert.equal(res.ok, true);
  assert.deepEqual(seen, ['sess-topic'], '归档前钩子必须被调用');
});

test('U-P4-GATE-005 非群话题不触发（钩子由宿主按 topicId 判定，服务层只透传）', async () => {
  const store = makeStore();
  store.saveSession({
    sessionId: 'sess-plain',
    projectPath: null,
    alias: '普通',
    lastActiveAt: '2026-01-01T00:00:00.000Z',
    createdAt: '2026-01-01T00:00:00.000Z',
    modelOverride: null,
    thinkingLevel: null,
    kind: 'single',
    engine: 'pi',
    archivedAt: null,
  });
  const seen: string[] = [];
  const service = new SessionService(
    store,
    {
      createSession: async () => ({ piSessionId: 'pi-1', cwd: 'C:/w' }),
      stopSession: async () => undefined,
      deleteSession: async () => undefined,
    },
    { beforeArchive: (sessionId: string) => seen.push(sessionId) },
  );
  await service.archiveSession('sess-plain');
  // 服务层不判断 kind，钩子照样触发；宿主侧按 topicId 决定是否停成员。
  assert.deepEqual(seen, ['sess-plain']);
});
