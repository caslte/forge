/**
 * FORGE-017 / P4b E2E：群话题 UI 接入（mock-backend）。
 *
 * 覆盖 P4b 六条操作路径：
 * - P4B-E2E-001 话题流历史 + 实时合并、按 seq 去重、injected 行标「系统汇总」
 * - P4B-E2E-002 @ 候选只列 participants ∩ 群成员且不含管理员；发送只走 sendMessage、不调 topic/dispatch
 * - P4B-E2E-003 topic.memberStatus 驱动右栏成员状态（queued(agentId:null) → running → 终态；旧 run 不覆盖新 run）
 * - P4B-E2E-004 岛任务行 owner = 最新 running 成员 → 全部终态立即回退管理员
 * - P4B-E2E-005 切回话题后 topic/getMessages 按 afterSeq 增量恢复且无重复行
 * - P4B-E2E-006 已归档话题：话题流只读可回看、输入禁用
 *
 * 端口：FORGE_E2E_PORT（默认 51731 常被占，跑时另起，如 51735）。
 */
import { test, expect, type Page } from '@playwright/test';
import { attachHealthGuards, waitForMock, seedSessions, seedProjects } from './helpers/index';

const PROJECT = 'C:/works/demo/forge-e2e';

const ADMIN = { botId: 'bot-admin', name: '管理员', role: '管理员', color: '#2563eb', engine: 'pi', model: '', instructions: '' };
const M1 = { botId: 'bot-m1', name: '阿岚', role: '开发', color: '#14b8a6', engine: 'pi', model: '', instructions: '' };
const M2 = { botId: 'bot-m2', name: '小墨', role: '测试', color: '#f59e0b', engine: 'pi', model: '', instructions: '' };
const M3 = { botId: 'bot-m3', name: '阿青', role: '设计', color: '#8b5cf6', engine: 'pi', model: '', instructions: '' };
const OUTSIDER = { botId: 'bot-out', name: '路人', role: '闲人', color: '#64748b', engine: 'pi', model: '', instructions: '' };
const BOTS = [ADMIN, M1, M2, M3, OUTSIDER];

const GROUP = {
  groupId: 'grp-p4b',
  name: '玩法群',
  notice: '本群公告',
  adminBotId: ADMIN.botId,
  workDir: 'C:/works/demo/p4b',
};

const TOPIC_A = {
  topicId: 'top-a',
  groupId: GROUP.groupId,
  sessionId: 'sess-top-a',
  title: '话题 A',
  objective: '目标 A',
  participants: [ADMIN.botId, M1.botId, M2.botId],
  state: 'open',
  createdAt: new Date().toISOString(),
  archivedAt: null,
  claims: [],
};
const TOPIC_B = {
  topicId: 'top-b',
  groupId: GROUP.groupId,
  sessionId: 'sess-top-b',
  title: '话题 B',
  objective: '目标 B',
  participants: [M3.botId],
  state: 'open',
  createdAt: new Date().toISOString(),
  archivedAt: null,
  claims: [],
};

interface LogEntry {
  seq: number;
  ts: string;
  role: 'user' | 'admin' | 'member';
  botId?: string;
  agentId?: string;
  text: string;
  injected?: boolean;
}

function mkEntry(seq: number, role: LogEntry['role'], text: string, extra: Partial<LogEntry> = {}): LogEntry {
  return { seq, ts: new Date().toISOString(), role, text, ...extra };
}

function mkSession(id: string, alias: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    sessionId: id,
    projectPath: null,
    alias,
    status: 'idle',
    lastActiveAt: new Date().toISOString(),
    kind: 'group-topic',
    botId: null,
    topicId: null,
    engine: 'pi',
    archivedAt: null,
    ...over,
  };
}

interface SetupOptions {
  topics: Array<Record<string, unknown>>;
  sessions: Array<Record<string, unknown>>;
  /** 话题 id → 日志条目（mock 的 topic/getMessages 数据源） */
  logs: Record<string, LogEntry[]>;
}

/** 打开应用 → 种子会话/项目 → reload → 装 Bot/群/话题/日志 mock 处理器。 */
async function setupTopicApp(page: Page, opts: SetupOptions): Promise<void> {
  await page.goto('/');
  await waitForMock(page);
  await seedProjects(page, [{ path: PROJECT, alias: '演示项目', trustState: 'trusted' }]);
  await seedSessions(page, opts.sessions);
  await page.reload();
  await expect(page.locator('.tree-panel')).toBeVisible();
  await page.evaluate(
    ({ bots, group, topics, logs }) => {
      const mock = window.__forgeMock!;
      const ok = (data: unknown) => ({ code: 0, message: 'success', data });
      (window as unknown as { __logs: Record<string, LogEntry[]> }).__logs = logs;
      (window as unknown as { __afterSeqs: Array<{ topicId: string; afterSeq: number }> }).__afterSeqs = [];
      mock.seed('agent/queryAgentList', () =>
        ok([
          { engine: 'pi', label: 'pi', available: true, goal: true, todo: true, askUser: true, approval: true, subagents: true },
        ]),
      );
      mock.seed('bot/listBots', () => ok({ bots }));
      mock.seed('group/listGroups', () => ok({ groups: [group] }));
      mock.seed('group/getGroup', (p: Record<string, unknown>) =>
        ok({ group, members: bots }),
      );
      mock.seed('group/getMemory', () => ok({ text: '', mtime: null, chars: 0, cap: 12000 }));
      mock.seed('memory/read', () => ok({ text: '', mtime: null }));
      mock.seed('topic/listTopics', (p: Record<string, unknown>) =>
        ok({ topics: topics.filter((t) => (t as { groupId?: string }).groupId === p.groupId) }),
      );
      mock.seed('subagent/queryList', () => ok({ subagents: [] }));
      // 话题日志读取：按 afterSeq 增量返回；记录每次调用的 afterSeq（E2E-005 断言）
      mock.seed('topic/getMessages', (p: Record<string, unknown>) => {
        const topicId = String(p.topicId ?? '');
        const afterSeq = Number(p.afterSeq ?? 0);
        const limit = Number(p.limit ?? 100);
        (window as unknown as { __afterSeqs: Array<{ topicId: string; afterSeq: number }> }).__afterSeqs.push({ topicId, afterSeq });
        const all = (window as unknown as { __logs: Record<string, LogEntry[]> }).__logs[topicId] ?? [];
        const pageItems = all.filter((e) => e.seq > afterSeq).slice(0, limit);
        return ok({
          entries: pageItems,
          nextSeq: pageItems.length > 0 ? pageItems[pageItems.length - 1]!.seq : afterSeq,
          hasMore: all.filter((e) => e.seq > afterSeq).length > pageItems.length,
        });
      });
    },
    { bots: BOTS, group: GROUP, topics: opts.topics, logs: opts.logs },
  );
  // FORGE-020：左栏不再有「群」页签，三线数据靠全局事件触发重取（处理器刚装好）
  await page.evaluate(() => {
    window.__forgeMock!.emitGlobal('bot.changed', {});
  });
  await expect(page.locator(`[data-testid="group-row-${GROUP.groupId}"]`)).toBeVisible();
}

/** 从 Bot/群入口进入某话题页。 */
async function openTopicPage(page: Page, topicId: string): Promise<void> {
  await page.locator('[data-test="bot-org-entry"]').click();
  await page.locator('[data-test="nav-groups"]').click();
  await page.locator(`[data-test="group-row-${GROUP.groupId}"]`).click();
  const archived = page.locator(`[data-test="topic-row-archived-${topicId}"]`);
  if ((await archived.count()) > 0) {
    await archived.click();
  } else {
    await page.locator(`[data-test="topic-row-${topicId}"]`).click();
  }
  await expect(page.locator('[data-test="topic-head"]')).toBeVisible();
}

/** 发射一条 mock 事件（sessionId 由 mock 前缀拼接，话题事件读 payload.topicId）。 */
async function emitMock(page: Page, event: string, payload: Record<string, unknown>): Promise<void> {
  await page.evaluate(
    ({ ev, p }) => {
      (window.__forgeMock!.emit as unknown as (sid: string, e: string, pl: Record<string, unknown>) => void)('', ev, p);
    },
    { ev: event, p: payload },
  );
}

test('P4B-E2E-001 话题流：历史 + 实时合并，按 seq 去重，injected 行标「系统汇总」', async ({ page }) => {
  const health = attachHealthGuards(page);
  await setupTopicApp(page, {
    topics: [TOPIC_A],
    sessions: [mkSession(TOPIC_A.sessionId, TOPIC_A.title, { topicId: TOPIC_A.topicId })],
    logs: {
      [TOPIC_A.topicId]: [
        mkEntry(1, 'user', '请核对行数'),
        mkEntry(2, 'admin', '[系统汇总] 本轮 1 名成员结果已回灌给管理员（摘要 10 字）', { injected: true }),
        mkEntry(3, 'member', '核对完成：100 行', { botId: M1.botId, agentId: 'ag-1' }),
      ],
    },
  });
  await openTopicPage(page, TOPIC_A.topicId);
  await expect(page.locator('[data-test="topic-stream"]')).toBeVisible();
  await expect(page.locator('[data-test="topic-msg-1"]')).toBeVisible();
  await expect(page.locator('[data-test="topic-msg-2"]')).toBeVisible();
  await expect(page.locator('[data-test="topic-msg-3"]')).toBeVisible();
  // injected 行标「系统汇总」
  await expect(page.locator('[data-test="topic-msg-2"] [data-test="topic-msg-injected"]')).toHaveCount(1);
  await expect(page.locator('[data-test="topic-msg-1"] [data-test="topic-msg-injected"]')).toHaveCount(0);
  // 实时：seq 3 重复 + seq 4 新增 → 只多一行，3 不重复
  await emitMock(page, 'topic.message', {
    topicId: TOPIC_A.topicId,
    sessionId: TOPIC_A.sessionId,
    ...mkEntry(3, 'member', '核对完成：100 行', { botId: M1.botId, agentId: 'ag-1' }),
  });
  await emitMock(page, 'topic.message', {
    topicId: TOPIC_A.topicId,
    sessionId: TOPIC_A.sessionId,
    ...mkEntry(4, 'member', '补充：分页也核过', { botId: M2.botId, agentId: 'ag-2' }),
  });
  await expect(page.locator('[data-test="topic-msg-4"]')).toBeVisible();
  await expect(page.locator('[data-test="topic-msg-3"]')).toHaveCount(1);
  await expect(page.locator('[data-test="topic-stream"] .ts-row')).toHaveCount(4);
  // 成员名字按 Bot 表解析
  await expect(page.locator('[data-test="topic-msg-3"] [data-test="topic-msg-name-3"]')).toHaveText('阿岚');
  health.assertHealthy();
});

test('P4B-E2E-002 @ 候选只列 participants∩群成员（不含管理员）；发送只走 sendMessage', async ({ page }) => {
  const health = attachHealthGuards(page);
  await setupTopicApp(page, {
    topics: [TOPIC_A],
    sessions: [mkSession(TOPIC_A.sessionId, TOPIC_A.title, { topicId: TOPIC_A.topicId })],
    logs: { [TOPIC_A.topicId]: [] },
  });
  await page.evaluate(() => {
    const mock = window.__forgeMock!;
    const ok = (data: unknown) => ({ code: 0, message: 'success', data });
    (window as unknown as { __calls: string[] }).__calls = [];
    mock.seed('conversation/sendMessage', () => {
      (window as unknown as { __calls: string[] }).__calls.push('conversation/sendMessage');
      return ok(null);
    });
    mock.seed('topic/dispatch', () => {
      (window as unknown as { __calls: string[] }).__calls.push('topic/dispatch');
      return ok({ agentIds: [], claims: [] });
    });
  });
  await openTopicPage(page, TOPIC_A.topicId);
  const input = page.locator('[data-test="instruction-input"]');
  await input.fill('@');
  await expect(page.locator('[data-test="mention-menu"]')).toBeVisible();
  // participants = 阿岚/小墨；管理员即使被 @ 也不列；路人非 participant 不列；阿青不在本话题不列
  await expect(page.locator('[data-test="mention-item-bot-m1"]')).toHaveCount(1);
  await expect(page.locator('[data-test="mention-item-bot-m2"]')).toHaveCount(1);
  await expect(page.locator('[data-test="mention-item-bot-admin"]')).toHaveCount(0);
  await expect(page.locator('[data-test="mention-item-bot-out"]')).toHaveCount(0);
  await expect(page.locator('[data-test="mention-item-bot-m3"]')).toHaveCount(0);
  await page.locator('[data-test="mention-item-bot-m1"]').click();
  await expect(input).toHaveValue('@阿岚 ');
  await page.locator('.send-btn:not(.queue-send)').click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __calls: string[] }).__calls))
    .toEqual(['conversation/sendMessage']);
  // 全角 ＠ 同样弹出候选
  await input.fill('＠');
  await expect(page.locator('[data-test="mention-menu"]')).toBeVisible();
  health.assertHealthy();
});

test('P4B-E2E-003 memberStatus 驱动右栏成员状态：queued(agentId:null) → running → 终态，旧 run 不覆盖新 run', async ({ page }) => {
  const health = attachHealthGuards(page);
  await setupTopicApp(page, {
    topics: [TOPIC_A],
    sessions: [mkSession(TOPIC_A.sessionId, TOPIC_A.title, { topicId: TOPIC_A.topicId })],
    logs: { [TOPIC_A.topicId]: [] },
  });
  await openTopicPage(page, TOPIC_A.topicId);
  const row = (botId: string) => page.locator(`[data-test="side-member-${botId}"]`);
  // 初始：无运行记录 = 待命
  await expect(row(M1.botId)).toHaveAttribute('data-status', 'standby');
  // queued：agentId 为 null 也要显示
  await emitMock(page, 'topic.memberStatus', {
    topicId: TOPIC_A.topicId, botId: M1.botId, runId: 'run-1', agentId: null, status: 'queued',
  });
  await expect(row(M1.botId)).toHaveAttribute('data-status', 'queued');
  await expect(row(M1.botId)).toContainText('排队');
  // running（同 runId 覆盖）
  await emitMock(page, 'topic.memberStatus', {
    topicId: TOPIC_A.topicId, botId: M1.botId, runId: 'run-1', agentId: 'ag-1', status: 'running',
  });
  await expect(row(M1.botId)).toHaveAttribute('data-status', 'running');
  await expect(row(M1.botId)).toContainText('在跑');
  await emitMock(page, 'topic.memberStatus', {
    topicId: TOPIC_A.topicId, botId: M1.botId, runId: 'run-1', agentId: 'ag-1', status: 'completed',
  });
  await expect(row(M1.botId)).toHaveAttribute('data-status', 'completed');
  // 新 run 排队后，旧 run 的迟到 running 不得抢回显示
  await emitMock(page, 'topic.memberStatus', {
    topicId: TOPIC_A.topicId, botId: M1.botId, runId: 'run-2', agentId: null, status: 'queued',
  });
  await emitMock(page, 'topic.memberStatus', {
    topicId: TOPIC_A.topicId, botId: M1.botId, runId: 'run-1', agentId: 'ag-1', status: 'running',
  });
  await expect(row(M1.botId)).toHaveAttribute('data-status', 'queued');
  // 其它终态
  await emitMock(page, 'topic.memberStatus', {
    topicId: TOPIC_A.topicId, botId: M2.botId, runId: 'run-3', agentId: 'ag-3', status: 'failed',
  });
  await expect(row(M2.botId)).toHaveAttribute('data-status', 'failed');
  await emitMock(page, 'topic.memberStatus', {
    topicId: TOPIC_A.topicId, botId: M3.botId, runId: 'run-4', agentId: 'ag-4', status: 'stopped',
  });
  await expect(row(M3.botId)).toHaveAttribute('data-status', 'stopped');
  // 话题头成员条同步
  await expect(page.locator(`[data-test="topic-member-${M1.botId}"]`)).toHaveAttribute('data-status', 'queued');
  health.assertHealthy();
});

test('P4B-E2E-004 岛任务行 owner = 最新 running 成员；全部终态立即回退管理员', async ({ page }) => {
  const health = attachHealthGuards(page);
  await setupTopicApp(page, {
    topics: [TOPIC_A],
    sessions: [mkSession(TOPIC_A.sessionId, TOPIC_A.title, { topicId: TOPIC_A.topicId })],
    logs: { [TOPIC_A.topicId]: [] },
  });
  // 任务行可见：注入一条进行中的 todo 快照
  await page.evaluate(() => {
    const mock = window.__forgeMock!;
    mock.seed('conversation/getTodoSnapshot', () => ({
      code: 0,
      message: 'success',
      data: {
        snapshot: {
          tasks: [{ id: 1, subject: '成员正在做的步骤', status: 'in_progress', description: '' }],
          version: 1,
        },
      },
    }));
  });
  await openTopicPage(page, TOPIC_A.topicId);
  const taskOwner = page.locator('.island .irow[data-kind="task"] .iowner .oname');
  // 无 running：回退管理员
  await expect(taskOwner).toHaveText('管理员');
  await emitMock(page, 'topic.memberStatus', {
    topicId: TOPIC_A.topicId, botId: M1.botId, runId: 'run-1', agentId: 'ag-1', status: 'running',
  });
  await expect(taskOwner).toHaveText('阿岚');
  // 后到的 running 是最新
  await emitMock(page, 'topic.memberStatus', {
    topicId: TOPIC_A.topicId, botId: M2.botId, runId: 'run-2', agentId: 'ag-2', status: 'running',
  });
  await expect(taskOwner).toHaveText('小墨');
  // 最新那个终态 → 回退到仍在跑的阿岚
  await emitMock(page, 'topic.memberStatus', {
    topicId: TOPIC_A.topicId, botId: M2.botId, runId: 'run-2', agentId: 'ag-2', status: 'completed',
  });
  await expect(taskOwner).toHaveText('阿岚');
  // 全部终态 → 立即回退管理员
  await emitMock(page, 'topic.memberStatus', {
    topicId: TOPIC_A.topicId, botId: M1.botId, runId: 'run-1', agentId: 'ag-1', status: 'completed',
  });
  await expect(taskOwner).toHaveText('管理员');
  health.assertHealthy();
});

test('P4B-E2E-005 切回话题：topic/getMessages 按 afterSeq 增量恢复且无重复行', async ({ page }) => {
  const health = attachHealthGuards(page);
  const initial = [mkEntry(1, 'user', '第一问'), mkEntry(2, 'admin', '第一答'), mkEntry(3, 'member', '成员结果', { botId: M1.botId, agentId: 'ag-1' })];
  await setupTopicApp(page, {
    topics: [TOPIC_A, TOPIC_B],
    sessions: [
      mkSession(TOPIC_A.sessionId, TOPIC_A.title, { topicId: TOPIC_A.topicId }),
      mkSession(TOPIC_B.sessionId, TOPIC_B.title, { topicId: TOPIC_B.topicId }),
    ],
    logs: { [TOPIC_A.topicId]: [...initial], [TOPIC_B.topicId]: [] },
  });
  await openTopicPage(page, TOPIC_A.topicId);
  await expect(page.locator('[data-test="topic-stream"] .ts-row')).toHaveCount(3);
  // 实时 seq 4
  await emitMock(page, 'topic.message', {
    topicId: TOPIC_A.topicId,
    sessionId: TOPIC_A.sessionId,
    ...mkEntry(4, 'member', '实时补的一条', { botId: M2.botId, agentId: 'ag-2' }),
  });
  await expect(page.locator('[data-test="topic-msg-4"]')).toBeVisible();
  // 服务端日志随后也含 seq 4（切回时 afterSeq=3 会把它读回来 → 必须去重）
  await page.evaluate(
    ({ topicId, entry }) => {
      (window as unknown as { __logs: Record<string, LogEntry[]> }).__logs[topicId]!.push(entry);
    },
    { topicId: TOPIC_A.topicId, entry: mkEntry(4, 'member', '实时补的一条', { botId: M2.botId, agentId: 'ag-2' }) },
  );
  // 离开话题再回来（BotOrgShell 的 topicId 变化会触发流重新绑定）
  await page.locator('[data-test="nav-groups"]').click();
  await page.locator(`[data-test="group-row-${GROUP.groupId}"]`).click();
  await page.locator(`[data-test="topic-row-${TOPIC_A.topicId}"]`).click();
  await expect(page.locator('[data-test="topic-head"]')).toBeVisible();
  await expect(page.locator('[data-test="topic-stream"] .ts-row')).toHaveCount(4);
  await expect(page.locator('[data-test="topic-msg-4"]')).toHaveCount(1);
  const calls = await page.evaluate(
    () => (window as unknown as { __afterSeqs: Array<{ topicId: string; afterSeq: number }> }).__afterSeqs,
  );
  // 首读从 0；切回按历史游标 3 增量（实时 seq 4 不推进历史游标）
  expect(calls.filter((c) => c.topicId === TOPIC_A.topicId).map((c) => c.afterSeq)).toEqual([0, 3]);
  health.assertHealthy();
});

test('P4B-E2E-007 历史游标不得被实时超前事件推过未读页（延迟首屏 + seq150 实时 + loadMore）', async ({ page }) => {
  const health = attachHealthGuards(page);
  const all = Array.from({ length: 150 }, (_, i) => mkEntry(i + 1, 'user', `消息 ${i + 1}`));
  await setupTopicApp(page, {
    topics: [TOPIC_A],
    sessions: [mkSession(TOPIC_A.sessionId, TOPIC_A.title, { topicId: TOPIC_A.topicId })],
    logs: { [TOPIC_A.topicId]: all },
  });
  // 首屏 getMessages 挂在门上；放行前先来一条实时 seq150（超前于历史页 1..100）
  await page.evaluate(() => {
    const mock = window.__forgeMock!;
    const ok = (data: unknown) => ({ code: 0, message: 'success', data });
    const w = window as unknown as {
      __logs: Record<string, LogEntry[]>;
      __afterSeqs: Array<{ topicId: string; afterSeq: number }>;
      __gate: Promise<void>;
      __releaseFirst: () => void;
    };
    let first = true;
    w.__gate = new Promise<void>((resolve) => {
      w.__releaseFirst = resolve;
    });
    mock.seed('topic/getMessages', async (p: Record<string, unknown>) => {
      const topicId = String(p.topicId ?? '');
      const afterSeq = Number(p.afterSeq ?? 0);
      w.__afterSeqs.push({ topicId, afterSeq });
      const entries = w.__logs[topicId] ?? [];
      if (first) {
        first = false;
        await w.__gate;
      }
      const pageItems = entries.filter((e) => e.seq > afterSeq).slice(0, 100);
      return ok({
        entries: pageItems,
        nextSeq: pageItems.length > 0 ? pageItems[pageItems.length - 1]!.seq : afterSeq,
        hasMore: entries.filter((e) => e.seq > afterSeq).length > pageItems.length,
      });
    });
  });
  await openTopicPage(page, TOPIC_A.topicId);
  await emitMock(page, 'topic.message', {
    topicId: TOPIC_A.topicId,
    sessionId: TOPIC_A.sessionId,
    ...mkEntry(150, 'member', '超前的实时消息', { botId: M1.botId, agentId: 'ag-150' }),
  });
  await expect(page.locator('[data-test="topic-msg-150"]')).toBeVisible();
  await page.evaluate(() => (window as unknown as { __releaseFirst: () => void }).__releaseFirst());
  await expect(page.locator('[data-test="topic-stream"] .ts-row')).toHaveCount(101);
  await expect(page.locator('[data-test="topic-load-more"]')).toBeVisible();
  await page.locator('[data-test="topic-load-more"]').click();
  await expect(page.locator('[data-test="topic-stream"] .ts-row')).toHaveCount(150);
  const calls = await page.evaluate(
    () => (window as unknown as { __afterSeqs: Array<{ topicId: string; afterSeq: number }> }).__afterSeqs,
  );
  // 关键断言：历史游标只由历史页推进，实时 seq150 不得把它推到 150（漏掉 101..149）
  expect(calls.map((c) => c.afterSeq)).toEqual([0, 100]);
  for (const seq of [1, 50, 100, 101, 149, 150]) {
    await expect(page.locator(`[data-test="topic-msg-${seq}"]`), `seq ${seq} 不得缺口`).toHaveCount(1);
  }
  health.assertHealthy();
});

test('P4B-E2E-008 hasMore 续读：afterSeq 按每页最后 seq 推进，翻到读完无重复行', async ({ page }) => {
  const health = attachHealthGuards(page);
  const all = Array.from({ length: 250 }, (_, i) => mkEntry(i + 1, 'user', `翻页 ${i + 1}`));
  await setupTopicApp(page, {
    topics: [TOPIC_A],
    sessions: [mkSession(TOPIC_A.sessionId, TOPIC_A.title, { topicId: TOPIC_A.topicId })],
    logs: { [TOPIC_A.topicId]: all },
  });
  await openTopicPage(page, TOPIC_A.topicId);
  await expect(page.locator('[data-test="topic-stream"] .ts-row')).toHaveCount(100);
  for (const count of [200, 250]) {
    await page.locator('[data-test="topic-load-more"]').click();
    await expect(page.locator('[data-test="topic-stream"] .ts-row')).toHaveCount(count);
  }
  await expect(page.locator('[data-test="topic-load-more"]')).toHaveCount(0);
  await expect(page.locator('[data-test="topic-msg-250"]')).toHaveCount(1);
  const calls = await page.evaluate(
    () => (window as unknown as { __afterSeqs: Array<{ topicId: string; afterSeq: number }> }).__afterSeqs,
  );
  expect(calls.map((c) => c.afterSeq)).toEqual([0, 100, 200]);
  health.assertHealthy();
});

test('P4B-E2E-009 切回乱序：在途旧响应不得覆盖新话题（readSeq 防串台）', async ({ page }) => {
  const health = attachHealthGuards(page);
  await setupTopicApp(page, {
    topics: [TOPIC_A, TOPIC_B],
    sessions: [
      mkSession(TOPIC_A.sessionId, TOPIC_A.title, { topicId: TOPIC_A.topicId }),
      mkSession(TOPIC_B.sessionId, TOPIC_B.title, { topicId: TOPIC_B.topicId }),
    ],
    logs: {
      [TOPIC_A.topicId]: [mkEntry(1, 'user', 'A 的旧消息'), mkEntry(2, 'admin', 'A 的旧回答'), mkEntry(3, 'user', 'A 的第三条')],
      [TOPIC_B.topicId]: [mkEntry(1, 'user', 'B 的消息'), mkEntry(2, 'admin', 'B 的回答')],
    },
  });
  // A 首屏请求挂门：离开关话题后再放行，迟到的 A 响应不得写进 B
  await page.evaluate(() => {
    const mock = window.__forgeMock!;
    const ok = (data: unknown) => ({ code: 0, message: 'success', data });
    const w = window as unknown as {
      __logs: Record<string, LogEntry[]>;
      __gate: Promise<void>;
      __releaseFirst: () => void;
    };
    let first = true;
    w.__gate = new Promise<void>((resolve) => {
      w.__releaseFirst = resolve;
    });
    mock.seed('topic/getMessages', async (p: Record<string, unknown>) => {
      const topicId = String(p.topicId ?? '');
      const afterSeq = Number(p.afterSeq ?? 0);
      const entries = (w.__logs[topicId] ?? []).filter((e) => e.seq > afterSeq).slice(0, 100);
      if (first) {
        first = false;
        await w.__gate;
      }
      return ok({ entries, nextSeq: entries.length ? entries[entries.length - 1]!.seq : afterSeq, hasMore: false });
    });
  });
  await openTopicPage(page, TOPIC_A.topicId);
  // A 首屏未落地就切到 B
  await page.locator('[data-test="nav-groups"]').click();
  await page.locator(`[data-test="group-row-${GROUP.groupId}"]`).click();
  await page.locator(`[data-test="topic-row-${TOPIC_B.topicId}"]`).click();
  await expect(page.locator('[data-test="topic-head"]')).toContainText('话题 B');
  await expect(page.locator('[data-test="topic-stream"] .ts-row')).toHaveCount(2);
  // 放行迟到的 A 响应
  await page.evaluate(() => (window as unknown as { __releaseFirst: () => void }).__releaseFirst());
  await page.waitForTimeout(150);
  await expect(page.locator('[data-test="topic-stream"] .ts-row')).toHaveCount(2, '迟到的 A 响应不得覆盖 B');
  await expect(page.locator('[data-test="topic-msg-1"]')).toHaveText(/B 的消息/);
  // 切回 A：重新读到 A 的三条，不串 B
  await page.locator('[data-test="nav-groups"]').click();
  await page.locator(`[data-test="group-row-${GROUP.groupId}"]`).click();
  await page.locator(`[data-test="topic-row-${TOPIC_A.topicId}"]`).click();
  await expect(page.locator('[data-test="topic-stream"] .ts-row')).toHaveCount(3);
  await expect(page.locator('[data-test="topic-msg-1"]')).toHaveText(/A 的旧消息/);
  health.assertHealthy();
});

test('P4B-E2E-010 话题日志非空时不得渲染空态 hero，输入框固定底部且不压消息行', async ({ page }) => {
  const health = attachHealthGuards(page);
  await setupTopicApp(page, {
    topics: [TOPIC_A],
    sessions: [mkSession(TOPIC_A.sessionId, TOPIC_A.title, { topicId: TOPIC_A.topicId })],
    logs: {
      [TOPIC_A.topicId]: [
        mkEntry(1, 'user', '话题第一条'),
        mkEntry(2, 'admin', '话题第二条'),
        mkEntry(3, 'member', '话题第三条', { botId: M1.botId, agentId: 'ag-1' }),
      ],
    },
  });
  await openTopicPage(page, TOPIC_A.topicId);
  await expect(page.locator('[data-test="topic-stream"] .ts-row')).toHaveCount(3);
  // 话题日志有内容 → 不得有空会话字标，也不得启用 hero 收窄居中
  await expect(page.locator('.conv-hero')).toHaveCount(0, '话题流有内容时不得渲染空态 hero');
  await expect(page.locator('.conv-input-wrap.hero-mode')).toHaveCount(0, '话题流有内容时不得启用 hero-mode');
  const geo = await page.evaluate(() => {
    const wrap = document.querySelector<HTMLElement>('.conv-input-wrap')!;
    const view = document.querySelector<HTMLElement>('.conv-view')!;
    const rows = [...document.querySelectorAll<HTMLElement>('[data-test="topic-stream"] .ts-row')];
    const wr = wrap.getBoundingClientRect();
    const vr = view.getBoundingClientRect();
    const last = rows[rows.length - 1]!.getBoundingClientRect();
    return {
      inputBottomGap: Math.round(vr.bottom - wr.bottom),
      lift: getComputedStyle(wrap).transform,
      lastMsgBottom: Math.round(last.bottom),
      inputTop: Math.round(wr.top),
    };
  });
  expect(geo.inputBottomGap, '输入框应固定在视图底部').toBeLessThanOrEqual(40);
  expect(geo.lastMsgBottom, '最后一条消息不得被输入框压住').toBeLessThanOrEqual(geo.inputTop + 1);
  health.assertHealthy();
});

test('P4B-E2E-011 App 会话列表直达群话题：目标行/任务行 owner 回退管理员 + 首屏恢复在跑成员', async ({ page }) => {
  const health = attachHealthGuards(page);
  await setupTopicApp(page, {
    topics: [TOPIC_A, TOPIC_B],
    sessions: [
      mkSession(TOPIC_A.sessionId, TOPIC_A.title, { topicId: TOPIC_A.topicId }),
      mkSession(TOPIC_B.sessionId, TOPIC_B.title, { topicId: TOPIC_B.topicId }),
    ],
    logs: {
      [TOPIC_A.topicId]: [mkEntry(1, 'user', '第一问'), mkEntry(2, 'admin', '第一答')],
      [TOPIC_B.topicId]: [mkEntry(1, 'user', '第二问')],
    },
  });
  // 岛两行可见：注入进行中的 todo 快照（任务行）+ goal 快照（目标行）
  await page.evaluate(() => {
    const mock = window.__forgeMock!;
    mock.seed('conversation/getTodoSnapshot', () => ({
      code: 0,
      message: 'success',
      data: { snapshot: { tasks: [{ id: 1, subject: '步骤', status: 'in_progress', description: '' }], version: 1 } },
    }));
    mock.seed('goal/status', () => ({
      code: 0,
      message: 'ok',
      data: {
        goal: {
          text: '群话题目标', status: 'active', id: 'g-app', iteration: 1,
          automaticModelTurns: 3, tokenBudget: 100000, tokensUsed: 1000, timeUsedSeconds: 10, toolFreeRepeatCount: 0,
        },
      },
    }));
  });
  // 不经 BotOrgShell：侧栏群区展开群 → 点话题行（emit select-session → App 直达会话）
  await page.locator(`[data-testid="group-row-${GROUP.groupId}"]`).click();
  await page.locator(`[data-testid="topic-row-${TOPIC_A.topicId}"]`).click();
  await expect(page.locator('[data-test="topic-stream"] .ts-row')).toHaveCount(2);
  // 目标行需要 goal.statusChanged 事件（非空状态串）才渲染
  await emitMock(page, 'goal.statusChanged', { sessionId: TOPIC_A.sessionId, text: 'active 3m · automatic 3/25' });
  const goalOwner = page.locator('.island .irow[data-kind="goal"] .iowner .oname');
  const taskOwner = page.locator('.island .irow[data-kind="task"] .iowner .oname');
  await expect(goalOwner).toHaveCount(1);
  await expect(taskOwner).toHaveCount(1);
  // 无 running：目标行、任务行都应是管理员，不得回退 π（AC-BG-030）
  await expect(goalOwner).toHaveText('管理员');
  await expect(taskOwner).toHaveText('管理员');
  // 实时在跑成员 → 任务行转成员，目标行仍是管理员；终态立即回退管理员
  await emitMock(page, 'topic.memberStatus', {
    topicId: TOPIC_A.topicId, botId: M1.botId, runId: 'run-app-1', agentId: 'ag-app', status: 'running',
  });
  await expect(taskOwner).toHaveText('阿岚');
  await expect(goalOwner).toHaveText('管理员');
  await emitMock(page, 'topic.memberStatus', {
    topicId: TOPIC_A.topicId, botId: M1.botId, runId: 'run-app-1', agentId: 'ag-app', status: 'completed',
  });
  await expect(taskOwner).toHaveText('管理员');
  // 首屏恢复：换个话题会话，queryList 带回在跑成员 → 任务行直接显示成员（不等新事件）
  await page.evaluate((memberBotId) => {
    window.__forgeMock!.seed('subagent/queryList', () => ({
      code: 0,
      message: 'success',
      data: { subagents: [{ agentId: 'ag-b', agentType: `bot-${memberBotId}`, status: 'running', description: '在跑' }] },
    }));
  }, M1.botId);
  await page.locator(`[data-testid="topic-row-${TOPIC_B.topicId}"]`).click();
  await expect(page.locator('[data-test="topic-stream"] .ts-row')).toHaveCount(1);
  await expect(taskOwner).toHaveText('阿岚');
  health.assertHealthy();
});

test('P4B-E2E-012 已删除成员：topic.message 的 botId 不在群成员里 → 渲染「已删除成员」', async ({ page }) => {
  const health = attachHealthGuards(page);
  await setupTopicApp(page, {
    topics: [TOPIC_A],
    sessions: [mkSession(TOPIC_A.sessionId, TOPIC_A.title, { topicId: TOPIC_A.topicId })],
    logs: { [TOPIC_A.topicId]: [mkEntry(1, 'user', '第一问')] },
  });
  await openTopicPage(page, TOPIC_A.topicId);
  // 在跑的成员：botId 存在 → 显示 Bot 名
  await emitMock(page, 'topic.message', {
    topicId: TOPIC_A.topicId,
    sessionId: TOPIC_A.sessionId,
    ...mkEntry(2, 'member', '在跑的成员结果', { botId: M1.botId, agentId: 'ag-1' }),
  });
  await expect(page.locator('[data-test="topic-msg-2"] [data-test="topic-msg-name-2"]')).toHaveText('阿岚');
  // 已删除成员：botId 不在群成员里 → 显示「已删除成员」（不是 botId、也不是空白）
  await emitMock(page, 'topic.message', {
    topicId: TOPIC_A.topicId,
    sessionId: TOPIC_A.sessionId,
    ...mkEntry(3, 'member', '已退群成员的结果', { botId: 'bot-deleted-xxx', agentId: 'ag-gone' }),
  });
  await expect(page.locator('[data-test="topic-msg-3"] [data-test="topic-msg-name-3"]')).toHaveText('已删除成员');
  await expect(page.locator('[data-test="topic-msg-3"] [data-test="topic-msg-name-3"]')).not.toHaveText('bot-deleted-xxx');
  // 头像首字母取「已删除成员」的首字
  await expect(page.locator('[data-test="topic-msg-3"] .ts-avatar')).toHaveText('已');
  health.assertHealthy();
});

test('P4B-E2E-013 旧响应丢弃：同话题慢请求后到，不得覆盖已更新的 entries / 游标 / hasMore', async ({ page }) => {
  const health = attachHealthGuards(page);
  await setupTopicApp(page, {
    topics: [TOPIC_A],
    sessions: [mkSession(TOPIC_A.sessionId, TOPIC_A.title, { topicId: TOPIC_A.topicId })],
    logs: { [TOPIC_A.topicId]: [] },
  });
  // 首个 getMessages 挂起（慢响应）；后续立即返回
  await page.evaluate(() => {
    const mock = window.__forgeMock!;
    const ok = (data: unknown) => ({ code: 0, message: 'success', data });
    const w = window as unknown as {
      __logs: Record<string, LogEntry[]>;
      __afterSeqs: Array<{ topicId: string; afterSeq: number }>;
      __gate: Promise<void>;
      __releaseFirst: () => void;
    };
    let first = true;
    w.__gate = new Promise<void>((resolve) => {
      w.__releaseFirst = resolve;
    });
    mock.seed('topic/getMessages', async (p: Record<string, unknown>) => {
      const topicId = String(p.topicId ?? '');
      const afterSeq = Number(p.afterSeq ?? 0);
      w.__afterSeqs.push({ topicId, afterSeq });
      if (first) {
        first = false;
        await w.__gate;
      }
      const all = w.__logs[topicId] ?? [];
      const pageItems = all.filter((e) => e.seq > afterSeq).slice(0, 100);
      return ok({
        entries: pageItems,
        nextSeq: pageItems.length > 0 ? pageItems[pageItems.length - 1]!.seq : afterSeq,
        hasMore: all.filter((e) => e.seq > afterSeq).length > pageItems.length,
      });
    });
  });
  await openTopicPage(page, TOPIC_A.topicId);
  // 首个请求在途：先把服务端日志补到 2 条，再切走再切回，
  // 让第二次请求（新的 loadSeq）先返回，旧请求后到。
  await page.evaluate(
    ({ topicId, entries }) => {
      const w = window as unknown as { __logs: Record<string, LogEntry[]> };
      for (const e of entries) w.__logs[topicId]!.push(e);
    },
    {
      topicId: TOPIC_A.topicId,
      entries: [mkEntry(1, 'user', '第一问'), mkEntry(2, 'admin', '第一答')],
    },
  );
  await page.locator('[data-test="nav-groups"]').click();
  await page.locator(`[data-test="group-row-${GROUP.groupId}"]`).click();
  await page.locator(`[data-test="topic-row-${TOPIC_A.topicId}"]`).click();
  await expect(page.locator('[data-test="topic-stream"] .ts-row')).toHaveCount(2);
  // 放行迟到的首个响应：它看到的是「只剩 1 条」的日志（nextSeq=1，比新响应旧）
  await page.evaluate(() => {
    const w = window as unknown as { __logs: Record<string, LogEntry[]> };
    w.__logs['top-a'] = w.__logs['top-a']!.slice(0, 1);
  });
  await page.evaluate(() => (window as unknown as { __releaseFirst: () => void }).__releaseFirst());
  await page.waitForTimeout(200);
  // 旧响应不得回写：仍是 2 行，第 2 条还在
  await expect(page.locator('[data-test="topic-stream"] .ts-row')).toHaveCount(2, '迟到旧响应不得覆盖已更新的 entries');
  await expect(page.locator('[data-test="topic-msg-2"]')).toHaveCount(1);
  // 游标不得被旧响应拉回：再切走切回一次，请求必须按游标 2 续读（若被旧响应写成 1，会是 1）
  await page.locator('[data-test="nav-groups"]').click();
  await page.locator(`[data-test="group-row-${GROUP.groupId}"]`).click();
  await page.locator(`[data-test="topic-row-${TOPIC_A.topicId}"]`).click();
  await expect(page.locator('[data-test="topic-stream"] .ts-row')).toHaveCount(2);
  const calls = await page.evaluate(
    () => (window as unknown as { __afterSeqs: Array<{ topicId: string; afterSeq: number }> }).__afterSeqs,
  );
  const afterSeqs = calls.filter((c) => c.topicId === TOPIC_A.topicId).map((c) => c.afterSeq);
  // 末次 afterSeq 必须是 2（旧响应若把游标写成 1，这里会是 1）
  expect(afterSeqs[afterSeqs.length - 1], `游标不得被旧响应拉回，实际 afterSeq 序列: ${JSON.stringify(afterSeqs)}`).toBe(2);
  health.assertHealthy();
});

test('P4B-E2E-006 已归档话题：话题流只读可回看、输入禁用', async ({ page }) => {
  const health = attachHealthGuards(page);
  const archivedAt = new Date().toISOString();
  const archived = { ...TOPIC_A, state: 'archived', archivedAt };
  await setupTopicApp(page, {
    topics: [archived],
    sessions: [mkSession(TOPIC_A.sessionId, TOPIC_A.title, { topicId: TOPIC_A.topicId, archivedAt })],
    logs: {
      [TOPIC_A.topicId]: [
        mkEntry(1, 'user', '归档前的问题'),
        mkEntry(2, 'admin', '归档前的回答'),
      ],
    },
  });
  await openTopicPage(page, TOPIC_A.topicId);
  // 话题流仍可回看
  await expect(page.locator('[data-test="topic-msg-1"]')).toBeVisible();
  await expect(page.locator('[data-test="topic-msg-2"]')).toBeVisible();
  // 只读条 + 输入禁用
  await expect(page.locator('[data-test="readonly-banner"]')).toBeVisible();
  await expect(page.locator('[data-test="instruction-input"]')).toBeDisabled();
  await expect(page.locator('[data-test="topic-state"]')).toContainText('已归档');
  health.assertHealthy();
});
