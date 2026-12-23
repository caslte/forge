/**
 * Bot / 群 / 话题 UI E2E（FORGE-010 / P3b）。
 *
 * 自动化等级：mock-backend（window.__forgeMock.seed 驱动，无真实 pi 进程）。
 * 每条用例的断言与标题一致：真改引擎、真勾 13 人、真建 Bot 单聊、真取消归档、
 * 群话题归档终态重开仍只读；右栏三类形态（群话题 / Bot 单聊 / 普通）都至少执行一次。
 *
 * 种子顺序：mock 的 seed 处理器只活在当前 JS 上下文，会话种子写 localStorage；
 * 因此统一「goto → seed → reload → 再 seed」，保证 App 启动时拿得到会话列表。
 */
import { test, expect, type Page } from '@playwright/test';
import { attachHealthGuards, waitForMock, expandAllProjects } from './helpers/index';

declare global {
  interface Window {
    __forgeMock?: {
      seed(method: string, handler: (params: Record<string, unknown>) => unknown): void;
      emit(sessionId: string, event: string, payload?: Record<string, unknown>): void;
      setSessions(list: Array<Record<string, unknown>>): void;
      getSessions(): Array<Record<string, unknown>>;
    };
  }
}

const BOT_A = { botId: 'bot-aaaa1111', name: '阿岚', role: '管理员', engine: 'pi', model: 'M1', instructions: '先对齐口径', workDir: null, color: '#3f8f7a' };
const BOT_B = { botId: 'bot-bbbb2222', name: '老白', role: '开发', engine: 'pi', model: 'M1', instructions: '', workDir: null, color: '#4a6fa5' };
const BOT_C = { botId: 'bot-cccc3333', name: '局外人', role: '测试', engine: 'pi', model: 'M1', instructions: '', workDir: null, color: null };
const GROUP = { groupId: 'group-1111', name: '升级群', notice: '本周升级', adminBotId: BOT_A.botId, workDir: 'D:/work/p' };
const TOPIC = {
  topicId: 'topic-1111', groupId: GROUP.groupId, sessionId: 'sess-topic-1111',
  title: '对一遍表行数', objective: '升级前核对', participants: [BOT_A.botId, BOT_B.botId],
  claims: [], state: 'open', createdAt: '2026-12-21T00:00:00.000Z', archivedAt: null, conclusion: null,
};
const ARCHIVED_TOPIC = { ...TOPIC, state: 'archived', archivedAt: '2026-12-21T01:00:00.000Z' };
const ENGINES = [
  { engine: 'pi', label: 'pi', available: true },
  { engine: 'codex', label: 'Codex', available: true },
];

interface BootArg {
  bots: Array<Record<string, unknown>>;
  groups: Array<Record<string, unknown>>;
  members: Array<Record<string, unknown>>;
  topics: Array<Record<string, unknown>>;
  memory: string;
  engines: Array<Record<string, unknown>>;
  sessions: Array<Record<string, unknown>>;
}

/** 合并后的默认种子 */
function mergedArg(arg?: Partial<BootArg>): BootArg {
  return {
    bots: [BOT_A, BOT_B, BOT_C],
    groups: [GROUP],
    members: [BOT_A, BOT_B],
    topics: [TOPIC],
    memory: '- 旧结论\n- 第二条',
    engines: ENGINES,
    sessions: [],
    ...arg,
  };
}

/** 写入 mock 种子（处理器 + 会话种子）；reload 前后各跑一次 */
async function seedAll(page: Page, arg: BootArg): Promise<void> {
  await page.evaluate((a: BootArg) => {
    const m = window.__forgeMock!;
    m.seed('bot/listBots', () => ({ code: 0, message: 'ok', data: { bots: a.bots } }));
    m.seed('group/listGroups', () => ({ code: 0, message: 'ok', data: { groups: a.groups } }));
    m.seed('agent/queryAgentList', () => ({ code: 0, message: 'ok', data: a.engines }));
    m.seed('group/getGroup', (p) => {
      const g = a.groups.find((x) => x.groupId === p.groupId) ?? a.groups[0]!;
      return {
        code: 0, message: 'ok', data: {
          group: g,
          members: a.members,
          memberRecords: a.members.map((b) => ({ groupId: g.groupId, botId: b.botId })),
        },
      };
    });
    m.seed('topic/listTopics', () => ({ code: 0, message: 'ok', data: { topics: a.topics } }));
    m.seed('group/getMemory', () => ({ code: 0, message: 'ok', data: { text: a.memory, mtime: 1, chars: a.memory.length, cap: 12000 } }));
    m.setSessions(a.sessions);
  }, arg);
}

/** 基础启动：goto → seed → reload → 再 seed（保证 App 启动即拿到会话与处理器） */
async function boot(page: Page, arg?: Partial<BootArg>): Promise<void> {
  const merged = mergedArg(arg);
  await page.goto('/');
  await waitForMock(page);
  await seedAll(page, merged);
  await page.reload();
  await waitForMock(page);
  await seedAll(page, merged);
}

async function openShell(page: Page): Promise<void> {
  await page.locator('[data-test="bot-org-entry"]').click();
  await expect(page.locator('[data-test="bot-org-shell"]')).toBeVisible();
}

async function openGroupPage(page: Page, groupId = GROUP.groupId): Promise<void> {
  await openShell(page);
  await page.locator('[data-test="nav-groups"]').click();
  await page.locator(`[data-test="group-row-${groupId}"]`).click();
  await expect(page.locator('[data-test="group-page"]')).toBeVisible();
}

async function openTopic(page: Page, topicId: string, archived = false): Promise<void> {
  await openGroupPage(page);
  await page.locator(`[data-test="${archived ? 'topic-row-archived' : 'topic-row'}-${topicId}"]`).click();
  await expect(page.locator('[data-test="topic-head"]')).toBeVisible();
}

/**
 * 选中会话（按别名）。
 *
 * P3a 起项目树只收普通会话：Bot 会话在 Bot 视角、归档普通会话在「已归档」折叠组，
 * 且切到 Bot 视角后项目树是 v-show 隐藏的。故按 项目树 → 归档组 → Bot 视角 查找，
 * 需要时切回会话视角并展开项目。只改导航方式，不改用例断言。
 */
async function selectSession(page: Page, alias: string): Promise<void> {
  // FORGE-020：左栏改单页分区，不再有「会话 / Bot / 群」页签——项目树、Bot 会话、
  // 已归档区都在同一栏里，直接按可见文本找。
  await expandAllProjects(page);
  const tree = page.locator('.tree-session', { hasText: alias }).first();
  if ((await tree.count()) > 0) {
    if (!(await tree.isVisible())) await expandAllProjects(page);
    await tree.click();
    return;
  }
  const archiveToggle = page.locator('[data-testid="nav-archive-toggle"]');
  if ((await archiveToggle.count()) > 0) {
    if ((await archiveToggle.getAttribute('aria-expanded')) !== 'true') await archiveToggle.click();
    const archived = page.locator('.nav-archive-row', { hasText: alias }).first();
    if ((await archived.count()) > 0) {
      await archived.click();
      return;
    }
  }
  await page.locator('[data-testid^="botorg-session-"]', { hasText: alias }).first().click();
}

/** 右栏默认收起；需要右栏内容的用例显式打开 */
async function openRightSidebar(page: Page): Promise<void> {
  const side = page.locator('[data-test="right-sidebar"]');
  if ((await side.count()) === 0) await page.locator('[data-test="right-sidebar-toggle"]').click();
  await expect(side).toBeVisible();
}

test('P3B-E2E-001 Bot 改引擎：提示「对之后新建的会话生效，已有会话不变」，已有会话引擎徽标不变', async ({ page }) => {
  const guards = attachHealthGuards(page);
  const botSession = {
    sessionId: 'sess-bot-hist', projectPath: null, alias: '机器人历史一', status: 'idle',
    lastActiveAt: '2026-12-21T00:00:00.000Z', kind: 'bot', botId: BOT_A.botId, engine: 'pi', archivedAt: null,
  };
  await boot(page, { sessions: [botSession] });
  await page.evaluate((arg: Record<string, unknown>) => {
    const w = window as unknown as { __bots: Array<Record<string, unknown>>; __lastUpdateBot?: Record<string, unknown> };
    w.__bots = [arg.botA, arg.botB];
    const m = window.__forgeMock!;
    m.seed('bot/listBots', () => ({ code: 0, message: 'ok', data: { bots: w.__bots } }));
    m.seed('bot/updateBot', (p) => {
      w.__lastUpdateBot = p;
      const b = w.__bots.find((x) => x.botId === p.botId);
      if (b) Object.assign(b, p);
      m.emit('', 'bot.changed', { bot: b });
      return { code: 0, message: 'ok', data: { bot: b } };
    });
  }, { botA: BOT_A, botB: BOT_B });

  await openShell(page);
  await page.locator(`[data-test="bot-row-${BOT_A.botId}"]`).click();
  await page.locator('[data-test="bot-engine-codex"]').click();
  await expect(page.locator('[data-test="bot-engine-note"]')).toContainText('对之后新建的会话生效，已有会话不变');
  // 保存前不做乐观写入：列表徽标仍是 pi
  await expect(page.locator(`[data-test="bot-row-${BOT_A.botId}"] .eng`)).toHaveText('pi');
  await page.locator('[data-test="bot-save"]').click();
  await expect(page.locator('[data-test="bot-hint"]')).toContainText('已保存');
  expect(await page.evaluate(() => (window as unknown as { __lastUpdateBot?: { engine?: string } }).__lastUpdateBot?.engine)).toBe('codex');

  // 已有会话引擎不变：会话仍是 pi，Bot 已是 codex
  await page.locator('[data-test="bot-org-close"]').click();
  await selectSession(page, '机器人历史一');
  await openRightSidebar(page);
  const side = page.locator('[data-test="right-sidebar"]');
  await expect(side).toHaveAttribute('data-kind', 'bot');
  await expect(side.locator('[data-test="side-bot-engine"]')).toHaveText('codex');
  await expect(side.locator('[data-test="side-session-engine"]')).toHaveText('pi');
  guards.assertHealthy();
});

test('P3B-E2E-002 建群成员上限：真勾到第 13 人显示 1011 中文提示且不调 createGroup', async ({ page }) => {
  const guards = attachHealthGuards(page);
  const many = [BOT_A, BOT_B, ...Array.from({ length: 11 }, (_, i) => ({
    botId: `bot-extra-${i}`, name: `成员${i}`, role: '开发', engine: 'pi', model: 'M1', instructions: '', workDir: null, color: null,
  }))];
  await boot(page, { bots: many });
  await openShell(page);
  await page.locator('[data-test="nav-groups"]').click();
  await page.locator('[data-test="group-create-open"]').click();
  await page.evaluate((arg: Record<string, unknown>) => {
    const m = window.__forgeMock!;
    m.seed('group/createGroup', () => {
      const w = window as unknown as { __createGroupCalls?: number };
      w.__createGroupCalls = (w.__createGroupCalls ?? 0) + 1;
      return { code: 0, message: 'ok', data: { group: arg.group, members: [] } };
    });
  }, { group: GROUP });

  await page.locator('[data-test="group-name"]').fill('超限群');
  await page.locator('[data-test="group-workdir"]').fill('D:/work/p');
  await page.locator('[data-test="group-admin"]').selectOption(BOT_A.botId);
  const boxes = page.locator('[data-test="group-create-dialog"] .member-check input:not([disabled])');
  const count = await boxes.count();
  for (let i = 0; i < count; i++) await boxes.nth(i).check();
  await expect(page.locator('[data-test="group-member-count"]')).toContainText('13 / 12');
  await expect(page.locator('[data-test="group-member-count"]')).toContainText('超出上限');
  await page.locator('[data-test="group-create-submit"]').click();
  await expect(page.locator('[data-test="group-hint"]')).toContainText('成员人数已达上限');
  expect(await page.evaluate(() => (window as unknown as { __createGroupCalls?: number }).__createGroupCalls ?? 0)).toBe(0);
  guards.assertHealthy();
});

test('P3B-E2E-003 群页 → 话题页：右栏成员=群成员（非全量 Bot）、群页显示角色、群记忆条数', async ({ page }) => {
  const guards = attachHealthGuards(page);
  await boot(page);
  await openGroupPage(page);
  await expect(page.locator('[data-test="group-page"]')).toContainText('开发');
  await page.locator(`[data-test="topic-row-${TOPIC.topicId}"]`).click();
  await expect(page.locator('[data-test="topic-head"]')).toBeVisible();
  await expect(page.locator('[data-test="topic-head"]')).not.toContainText('pi');
  const side = page.locator('[data-test="right-sidebar"]');
  await expect(side).toHaveAttribute('data-kind', 'group-topic');
  await expect(side.locator('[data-test="side-members"] .member-row')).toHaveCount(2);
  await expect(side.locator('[data-test="side-members"]')).not.toContainText('局外人');
  await expect(side.locator('[data-test="side-mem-count"]')).toHaveText('2 条');

  // 事件刷新闭环：topic.archived 到达后重新拉取，头与正文同时转只读（不靠本地翻状态）
  await page.evaluate((archived: Record<string, unknown>) => {
    const m = window.__forgeMock!;
    m.seed('topic/listTopics', () => ({ code: 0, message: 'ok', data: { topics: [archived] } }));
    m.emit('', 'topic.archived', { topicId: archived.topicId });
  }, ARCHIVED_TOPIC);
  await expect(page.locator('[data-test="topic-state"]')).toContainText('已归档');
  await expect(page.locator('[data-test="readonly-banner"]')).toBeVisible();
  guards.assertHealthy();
});

test('P3B-E2E-004 「完成并归档」打开真入口对话框：确认前不调用归档', async ({ page }) => {
  const guards = attachHealthGuards(page);
  await boot(page);
  await page.evaluate(() => {
    window.__forgeMock!.seed('topic/archiveTopic', () => {
      (window as unknown as { __archived?: boolean }).__archived = true;
      return { code: 0, message: 'ok', data: null };
    });
  });
  await openTopic(page, TOPIC.topicId);
  await page.locator('[data-test="topic-archive"]').click();
  // P5a：入口接成真对话框（不再是 P5 占位提示）
  await expect(page.locator('[data-test="archive-dialog"]')).toBeVisible();
  await expect(page.locator('[data-test="archive-conclusion"]')).toBeVisible();
  await expect(page.locator('[data-test="topic-state"]')).toContainText('进行中');
  expect(await page.evaluate(() => Boolean((window as unknown as { __archived?: boolean }).__archived))).toBe(false);
  guards.assertHealthy();
});

test('P3B-E2E-005 记忆编辑 1009：提示「文件已被改过」，重读后错误态复位并可读新内容', async ({ page }) => {
  const guards = attachHealthGuards(page);
  await boot(page);
  await page.evaluate(() => {
    let reads = 0;
    const m = window.__forgeMock!;
    m.seed('group/getMemory', () => {
      reads += 1;
      return { code: 0, message: 'ok', data: { text: reads === 1 ? '- 旧结论' : '- 重读后的结论', mtime: 100 + reads, chars: 8, cap: 12000 } };
    });
    m.seed('group/saveMemory', () => ({ code: 1009, message: 'mtime 不一致', data: null }));
  });
  await openTopic(page, TOPIC.topicId);
  const side = page.locator('[data-test="right-sidebar"]');
  await side.locator('[data-test="side-memory-edit-btn"]').click();
  await side.locator('[data-test="side-memory-edit"]').fill('- 新结论');
  await side.locator('[data-test="side-memory-save"]').click();
  await expect(side.locator('[data-test="side-hint"]')).toContainText('文件已被改过');
  await side.locator('[data-test="side-reload"]').click();
  await expect(side.locator('[data-test="side-memory"]')).toContainText('重读后的结论');
  // 重读成功后错误态复位：重读按钮与错误提示都消失
  await expect(side.locator('[data-test="side-reload"]')).toHaveCount(0);
  await expect(side.locator('[data-test="side-hint"]')).toHaveCount(0);
  guards.assertHealthy();
});

test('P3B-E2E-006 群话题归档终态：只读、无取消归档、重开仍只读（含 session.archivedAt 判定）', async ({ page }) => {
  const guards = attachHealthGuards(page);
  const topicSession = {
    sessionId: TOPIC.sessionId, projectPath: null, alias: '话题会话', status: 'idle',
    lastActiveAt: '2026-12-21T00:00:00.000Z', kind: 'group-topic', topicId: TOPIC.topicId, engine: 'pi',
    archivedAt: '2026-12-21T01:00:00.000Z',
  };
  await boot(page, { topics: [ARCHIVED_TOPIC], sessions: [topicSession] });
  await openTopic(page, TOPIC.topicId, true);
  await expect(page.locator('[data-test="topic-state"]')).toContainText('已归档');
  await expect(page.locator('[data-test="readonly-banner"]')).toBeVisible();
  await expect(page.locator('[data-test="instruction-input"]')).toBeDisabled();
  await expect(page.locator('[data-test="side-memory-edit-btn"]')).toBeDisabled();
  await expect(page.locator('[data-test="side-topic-state"]')).toContainText('已归档');
  // 群话题归档是终态：不渲染取消归档
  await expect(page.locator('[data-test="topic-unarchive"]')).toHaveCount(0);

  // 回群页重开：仍是只读
  await page.locator('[data-test="nav-groups"]').click();
  await page.locator(`[data-test="group-row-${GROUP.groupId}"]`).click();
  await expect(page.locator('[data-test="group-page"]')).toBeVisible();
  await page.locator(`[data-test="topic-row-archived-${TOPIC.topicId}"]`).click();
  await expect(page.locator('[data-test="readonly-banner"]')).toBeVisible();
  await expect(page.locator('[data-test="instruction-input"]')).toBeDisabled();

  // 隔离分支：话题仍 open，但对应会话已归档 → 头与正文都必须是只读（session.archivedAt 判定）
  await boot(page, { topics: [TOPIC], sessions: [topicSession] });
  await openTopic(page, TOPIC.topicId, false);
  await expect(page.locator('[data-test="topic-state"]')).toContainText('已归档');
  await expect(page.locator('[data-test="readonly-banner"]')).toBeVisible();
  await expect(page.locator('[data-test="instruction-input"]')).toBeDisabled();
  await expect(page.locator('[data-test="topic-unarchive"]')).toHaveCount(0);
  guards.assertHealthy();
});

test('P3B-E2E-007 普通会话取消归档：调用 unarchiveSession，恢复可写且重开仍可写', async ({ page }) => {
  const guards = attachHealthGuards(page);
  const archived = {
    sessionId: 'sess-plain-arch', projectPath: null, alias: '归档普通会话', status: 'idle',
    lastActiveAt: '2026-12-21T00:00:00.000Z', kind: 'single', engine: 'pi', archivedAt: '2026-12-21T01:00:00.000Z',
  };
  const other = {
    sessionId: 'sess-plain-other', projectPath: null, alias: '另一个普通会话', status: 'idle',
    lastActiveAt: '2026-12-21T00:00:00.000Z', kind: 'single', engine: 'pi', archivedAt: null,
  };
  await boot(page, { sessions: [archived, other] });
  await page.evaluate((arg: Record<string, unknown>) => {
    const w = window as unknown as { __sessions: Array<Record<string, unknown>>; __unarchiveCalls?: number; __unarchiveArg?: Record<string, unknown> };
    w.__sessions = [arg.archived, arg.other];
    const m = window.__forgeMock!;
    m.seed('session/querySessionList', () => ({ code: 0, message: 'ok', data: { sessions: w.__sessions } }));
    m.seed('session/unarchiveSession', (p) => {
      w.__unarchiveCalls = (w.__unarchiveCalls ?? 0) + 1;
      w.__unarchiveArg = p;
      const s = w.__sessions.find((x) => x.sessionId === p.sessionId);
      if (s) s.archivedAt = null;
      return { code: 0, message: 'ok', data: { session: s } };
    });
  }, { archived, other });

  await selectSession(page, '归档普通会话');
  await expect(page.locator('[data-test="readonly-banner"]')).toBeVisible();
  await expect(page.locator('[data-test="instruction-input"]')).toBeDisabled();
  await expect(page.locator('[data-test="session-unarchive"]')).toBeVisible();
  await page.locator('[data-test="session-unarchive"]').click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __unarchiveCalls?: number }).__unarchiveCalls ?? 0)).toBe(1);
  expect(await page.evaluate(() => (window as unknown as { __unarchiveArg?: { sessionId?: string } }).__unarchiveArg?.sessionId)).toBe(archived.sessionId);
  await expect(page.locator('[data-test="readonly-banner"]')).toHaveCount(0);
  await expect(page.locator('[data-test="instruction-input"]')).toBeEnabled();

  // 切走再回来：仍是可写（服务端 archivedAt 已清）
  await selectSession(page, '另一个普通会话');
  await selectSession(page, '归档普通会话');
  await expect(page.locator('[data-test="instruction-input"]')).toBeEnabled();
  await expect(page.locator('[data-test="readonly-banner"]')).toHaveCount(0);
  guards.assertHealthy();
});

test('P3B-E2E-008 建群成功进入群页', async ({ page }) => {
  const guards = attachHealthGuards(page);
  await boot(page);
  await page.evaluate((arg: Record<string, unknown>) => {
    const created = { ...(arg.group as Record<string, unknown>), groupId: 'group-new', name: '新群' };
    const m = window.__forgeMock!;
    m.seed('group/createGroup', () => ({ code: 0, message: 'ok', data: { group: created, members: [arg.botA] } }));
    m.seed('group/getGroup', (p) => {
      const g = p.groupId === created.groupId ? created : arg.group;
      return { code: 0, message: 'ok', data: { group: g, members: [arg.botA], memberRecords: [{ groupId: (g as Record<string, unknown>).groupId, botId: (arg.botA as Record<string, unknown>).botId }] } };
    });
    m.seed('group/listGroups', () => ({ code: 0, message: 'ok', data: { groups: [arg.group, created] } }));
    m.seed('topic/listTopics', () => ({ code: 0, message: 'ok', data: { topics: [] } }));
    m.seed('group/getMemory', () => ({ code: 0, message: 'ok', data: { text: '', mtime: null } }));
  }, { group: GROUP, botA: BOT_A });

  await openShell(page);
  await page.locator('[data-test="nav-groups"]').click();
  await page.locator('[data-test="group-create-open"]').click();
  await page.locator('[data-test="group-name"]').fill('新群');
  await page.locator('[data-test="group-workdir"]').fill('D:/work/p');
  await page.locator('[data-test="group-admin"]').selectOption(BOT_A.botId);
  await page.locator('[data-test="group-create-submit"]').click();
  await expect(page.locator('[data-test="group-page"]')).toBeVisible();
  await expect(page.locator('[data-test="group-name"]')).toHaveText('新群');
  guards.assertHealthy();
});

test('P3B-E2E-009 Bot 单聊可达：新建单聊创建 kind=bot 会话并显示 Bot 右栏（指令 + 私有记忆）', async ({ page }) => {
  const guards = attachHealthGuards(page);
  await boot(page);
  await page.evaluate(() => {
    const w = window as unknown as { __sessions: Array<Record<string, unknown>>; __calls: Array<Record<string, unknown>> };
    w.__sessions = [];
    w.__calls = [];
    const m = window.__forgeMock!;
    m.seed('session/querySessionList', () => ({ code: 0, message: 'ok', data: { sessions: w.__sessions } }));
    m.seed('session/createSession', (p) => {
      w.__calls.push(p);
      const s = {
        sessionId: 'sess-bot-new', projectPath: null, alias: '新单聊', status: 'idle',
        lastActiveAt: new Date().toISOString(), kind: 'bot', botId: p.botId, engine: 'pi', archivedAt: null,
      };
      w.__sessions.push(s);
      return { code: 0, message: 'ok', data: { session: s } };
    });
    m.seed('bot/getMemory', () => ({ code: 0, message: 'ok', data: { text: '- Bot 私有记忆', mtime: 1 } }));
    m.seed('memory/read', () => ({ code: 0, message: 'ok', data: { text: '', mtime: null } }));
  });

  await openShell(page);
  await page.locator(`[data-test="bot-row-${BOT_A.botId}"]`).click();
  await page.locator('[data-test="bot-new-chat"]').click();

  await expect.poll(() => page.evaluate(() => (window as unknown as { __calls: Array<Record<string, unknown>> }).__calls.length)).toBe(1);
  const call = await page.evaluate(() => (window as unknown as { __calls: Array<Record<string, unknown>> }).__calls[0]);
  expect(call?.kind).toBe('bot');
  expect(call?.botId).toBe(BOT_A.botId);
  await expect(page.locator('[data-test="bot-org-shell"]')).toHaveCount(0);
  await openRightSidebar(page);
  const side = page.locator('[data-test="right-sidebar"]');
  await expect(side).toHaveAttribute('data-kind', 'bot');
  await expect(side.locator('[data-test="side-instructions"]')).toHaveText(BOT_A.instructions);
  await expect(side.locator('[data-test="side-memory"]')).toContainText('Bot 私有记忆');
  guards.assertHealthy();
});

test('P3B-E2E-010 截图：三种右栏 / 归档只读 / 1440 与 1024（含字标不压话题头）', async ({ page }) => {
  const guards = attachHealthGuards(page);
  const out = 'C:/works/ai_work/_pm/forge/evidence/P3b-20261221';
  await page.setViewportSize({ width: 1440, height: 900 });
  const botSession = {
    sessionId: 'sess-bot-shot', projectPath: null, alias: 'Bot 单聊截图', status: 'idle',
    lastActiveAt: '2026-12-21T00:00:00.000Z', kind: 'bot', botId: BOT_A.botId, engine: 'pi', archivedAt: null,
  };
  const plainSession = {
    sessionId: 'sess-plain-shot', projectPath: null, alias: '普通会话截图', status: 'idle',
    lastActiveAt: '2026-12-21T00:00:00.000Z', kind: 'single', engine: 'pi', archivedAt: null,
  };
  const archivedPlain = { ...plainSession, sessionId: 'sess-plain-arch-shot', alias: '归档普通会话截图', archivedAt: '2026-12-21T01:00:00.000Z' };
  await boot(page, { topics: [TOPIC, ARCHIVED_TOPIC], sessions: [botSession, plainSession, archivedPlain] });
  // 上下文用量真实数据（右栏 plain 形态）
  await page.evaluate(() => {
    window.__forgeMock!.seed('conversation/getContextUsage', () => ({
      code: 0, message: 'ok', data: { usage: { tokens: 1234, contextWindow: 200000 } },
    }));
  });
  // BootWelcome 必须完全退场后再截图（避免 FORGE 字标压在面板上）
  await expect(page.locator('.boot-welcome')).toHaveCount(0);

  await openShell(page);
  await page.screenshot({ path: `${out}/1440-bot-settings.png` });
  await page.locator('[data-test="nav-groups"]').click();
  await page.screenshot({ path: `${out}/1440-group-list.png` });
  await page.locator('[data-test="group-create-open"]').click();
  await page.screenshot({ path: `${out}/1440-group-create.png` });
  await page.locator('[data-test="group-create-dialog"] .dialog-close').click();
  await page.locator(`[data-test="group-row-${GROUP.groupId}"]`).click();
  await page.screenshot({ path: `${out}/1440-group-page.png` });
  await page.locator(`[data-test="topic-row-${TOPIC.topicId}"]`).click();
  await page.screenshot({ path: `${out}/1440-topic-sidebar.png` });

  // 1024 窄窗（打开的话题页）：字标不得压住话题头（等过渡落位后再量）
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect
    .poll(async () => {
      const head = await page.locator('[data-test="topic-head"]').boundingBox();
      const hero = await page.locator('.conv-hero').boundingBox();
      if (!head || !hero) return -999;
      return Math.round(hero.y - (head.y + head.height));
    }, { timeout: 10_000 })
    .toBeGreaterThanOrEqual(0);
  await page.screenshot({ path: `${out}/1024-topic-sidebar.png` });
  await page.locator('[data-test="side-toggle"]').click();
  await page.screenshot({ path: `${out}/1024-topic-sidebar-collapsed.png` });
  await page.setViewportSize({ width: 1440, height: 900 });

  // Bot 单聊右栏
  await page.locator('[data-test="bot-org-close"]').click();
  await selectSession(page, 'Bot 单聊截图');
  await openRightSidebar(page);
  await expect(page.locator('[data-test="right-sidebar"]')).toHaveAttribute('data-kind', 'bot');
  await page.screenshot({ path: `${out}/1440-bot-chat-sidebar.png` });

  // 普通会话右栏
  await selectSession(page, '普通会话截图');
  await expect(page.locator('[data-test="right-sidebar"]')).toHaveAttribute('data-kind', 'plain');
  await expect(page.locator('[data-test="side-context-tokens"]')).toHaveText('1234');
  await page.screenshot({ path: `${out}/1440-plain-sidebar.png` });

  // 开合状态写入 localStorage，reload 后仍是打开（默认是收起，所以能区分）
  expect(await page.evaluate(() => localStorage.getItem('forge:rightSidebar:open'))).toBe('1');
  await page.reload();
  await waitForMock(page);
  await seedAll(page, mergedArg({ topics: [TOPIC, ARCHIVED_TOPIC], sessions: [botSession, plainSession, archivedPlain] }));
  await selectSession(page, '普通会话截图');
  await expect(page.locator('[data-test="right-sidebar"]')).toBeVisible();

  // 归档普通会话：只读 + 只有取消归档按钮（徽标不重复）
  await selectSession(page, '归档普通会话截图');
  await expect(page.locator('[data-test="readonly-banner"]')).toBeVisible();
  await expect(page.locator('[data-test="session-unarchive"]')).toBeVisible();
  await page.screenshot({ path: `${out}/1440-plain-archived.png` });

  // 归档群话题：终态只读、无取消归档
  await openTopic(page, TOPIC.topicId, true);
  await expect(page.locator('[data-test="topic-unarchive"]')).toHaveCount(0);
  await page.screenshot({ path: `${out}/1440-topic-archived.png` });
  guards.assertHealthy();
});

test('P3B-E2E-011 1024 窄窗：窗口变窄后 hero 位移必须重算，字标不压话题头', async ({ page }) => {
  const guards = attachHealthGuards(page);
  await boot(page, { topics: [TOPIC], sessions: [] });
  await expect(page.locator('.boot-welcome')).toHaveCount(0);
  // 进话题页（空态：话题日志为空 → 显示 hero）
  await openShell(page);
  await page.locator('[data-test="nav-groups"]').click();
  await page.locator(`[data-test="group-row-${GROUP.groupId}"]`).click();
  await page.locator(`[data-test="topic-row-${TOPIC.topicId}"]`).click();
  await expect(page.locator('[data-test="topic-head"]')).toBeVisible();
  await expect(page.locator('.conv-hero')).toBeVisible();

  /** 量 hero 位移变量与净空（净空 = hero 顶 - 话题头底） */
  const measure = async () =>
    page.evaluate(() => {
      const wrap = document.querySelector<HTMLElement>('.conv-input-wrap');
      const head = document.querySelector<HTMLElement>('[data-test="topic-head"]');
      const hero = document.querySelector<HTMLElement>('.conv-hero');
      if (!wrap || !head || !hero) return { lift: null, gap: null };
      const lift = getComputedStyle(wrap).getPropertyValue('--conv-hero-lift').trim();
      const hr = head.getBoundingClientRect();
      const gr = hero.getBoundingClientRect();
      return { lift, gap: Math.round(gr.y - (hr.y + hr.height)) };
    });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(300);
  const before = await measure();
  expect(before.lift, '1440 下应已算出 hero 位移').not.toBe('');

  // 变窄：位移必须重算（未重算则停在 1440 的旧值，1024 下会压住话题头）
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect
    .poll(async () => (await measure()).lift, { timeout: 10_000 })
    .not.toBe(before.lift);
  const after = await measure();
  expect(after.gap, '1024 下字标顶边必须在话题头底边之下').toBeGreaterThanOrEqual(0);
  guards.assertHealthy();
});

/**
 * FORGE-031 克隆边界回归：真实 Electron 里 window.forge.invoke 经 contextBridge
 * 结构化克隆，Vue 响应式数组（Proxy）会抛「An object could not be cloned.」。
 * 浏览器 mock 同域直传不会克隆，所以这里在 seed 处理器里显式 structuredClone 入参，
 * 复现真实 IPC 边界（修前红、修后绿）。
 */
test('P3B-E2E-012 D-02 建群：UI 提交入参可结构化克隆并真调 createGroup', async ({ page }) => {
  const guards = attachHealthGuards(page);
  await boot(page);
  await openShell(page);
  await page.locator('[data-test="nav-groups"]').click();
  await page.locator('[data-test="group-create-open"]').click();
  await page.evaluate((arg: Record<string, unknown>) => {
    const w = window as unknown as { __lastCreateGroup?: Record<string, unknown> };
    window.__forgeMock!.seed('group/createGroup', (p) => {
      // 结构化克隆边界：Vue Proxy 会抛 DataCloneError
      w.__lastCreateGroup = structuredClone(p);
      return { code: 0, message: 'ok', data: { group: arg.group, members: [] } };
    });
  }, { group: GROUP });

  await page.locator('[data-test="group-name"]').fill('克隆群');
  await page.locator('[data-test="group-workdir"]').fill('D:/work/p');
  await page.locator('[data-test="group-admin"]').selectOption(BOT_A.botId);
  await page.locator('[data-test="group-create-dialog"] .member-check', { hasText: '老白' }).locator('input').check();
  await page.locator('[data-test="group-create-submit"]').click();

  await expect.poll(() => page.evaluate(() => (window as unknown as { __lastCreateGroup?: unknown }).__lastCreateGroup ?? null)).not.toBeNull();
  const sent = await page.evaluate(() => (window as unknown as { __lastCreateGroup?: Record<string, unknown> }).__lastCreateGroup);
  expect(Array.isArray(sent!.members), 'members 是普通数组不是 Proxy').toBe(true);
  expect(sent!.members).toEqual([BOT_B.botId]);
  expect(sent!.adminBotId).toBe(BOT_A.botId);
  await expect(page.locator('[data-test="group-page"]')).toBeVisible();
  guards.assertHealthy();
});

test('P3B-E2E-013 D-04 建话题：参与者数组可结构化克隆并进入新话题', async ({ page }) => {
  const guards = attachHealthGuards(page);
  await boot(page);
  await openGroupPage(page);
  await page.locator('[data-test="group-new-topic"]').click();
  await page.evaluate(() => {
    const w = window as unknown as { __lastCreateTopic?: Record<string, unknown> };
    window.__forgeMock!.seed('topic/createTopic', (p) => {
      w.__lastCreateTopic = structuredClone(p);
      return {
        code: 0,
        message: 'ok',
        data: {
          topic: { topicId: 'topic-new', groupId: p.groupId, sessionId: 'sess-topic-new', title: p.title, objective: p.objective, participants: p.participants, state: 'open', archivedAt: null },
          sessionId: 'sess-topic-new',
        },
      };
    });
    window.__forgeMock!.seed('topic/listTopics', () => ({
      code: 0,
      message: 'ok',
      data: {
        topics: [{ topicId: 'topic-new', groupId: 'group-1111', sessionId: 'sess-topic-new', title: '新任务', objective: '', participants: [], state: 'open', archivedAt: null }],
      },
    }));
  });

  await page.locator('[data-test="topic-title"]').fill('新任务');
  await page.locator('[data-test="topic-create-submit"]').click();

  await expect.poll(() => page.evaluate(() => (window as unknown as { __lastCreateTopic?: unknown }).__lastCreateTopic ?? null)).not.toBeNull();
  const sent = await page.evaluate(() => (window as unknown as { __lastCreateTopic?: Record<string, unknown> }).__lastCreateTopic);
  expect(Array.isArray(sent!.participants), 'participants 是普通数组不是 Proxy').toBe(true);
  expect(sent!.participants).toEqual([BOT_A.botId, BOT_B.botId]);
  await expect(page.locator('[data-test="topic-head"]')).toBeVisible();
  guards.assertHealthy();
});

test('P3B-E2E-014 D-13 群设置保存：成员数组可结构化克隆且落盘后重载可见', async ({ page }) => {
  const guards = attachHealthGuards(page);
  await boot(page);
  await openGroupPage(page);
  await page.locator('[data-test="group-manage"]').click();
  await page.evaluate((arg: { group: Record<string, unknown>; members: Array<Record<string, unknown>>; extra: Record<string, unknown> }) => {
    const w = window as unknown as { __lastUpdateGroup?: Record<string, unknown> };
    const m = window.__forgeMock!;
    const group = { ...arg.group };
    const members = [...arg.members];
    m.seed('group/getGroup', () => ({
      code: 0,
      message: 'ok',
      data: { group, members, memberRecords: members.map((b) => ({ groupId: group.groupId, botId: b.botId })) },
    }));
    m.seed('group/updateGroup', (p) => {
      w.__lastUpdateGroup = structuredClone(p);
      group.notice = p.notice;
      const ids = p.members as string[];
      const pool = [...members, arg.extra];
      const next = ids.map((id) => pool.find((b) => b.botId === id)).filter((b): b is Record<string, unknown> => b !== undefined);
      members.splice(0, members.length, ...next);
      return { code: 0, message: 'ok', data: { group, members } };
    });
  }, { group: GROUP, members: [BOT_A, BOT_B], extra: BOT_C });

  await page.locator('.dialog textarea').fill('新公告：克隆边界');
  await page.locator('.dialog .member-check input').nth(2).check();
  await page.locator('.dialog .dialog-footer .primary').click();

  await expect.poll(() => page.evaluate(() => (window as unknown as { __lastUpdateGroup?: unknown }).__lastUpdateGroup ?? null)).not.toBeNull();
  const sent = await page.evaluate(() => (window as unknown as { __lastUpdateGroup?: Record<string, unknown> }).__lastUpdateGroup);
  expect(Array.isArray(sent!.members), 'members 是普通数组不是 Proxy').toBe(true);
  expect(sent!.members).toEqual([BOT_A.botId, BOT_B.botId, BOT_C.botId]);
  expect(sent!.notice).toBe('新公告：克隆边界');
  await expect(page.locator('[data-test="group-announce"]')).toContainText('新公告：克隆边界');
  guards.assertHealthy();
});

test('P3B-E2E-020 Bot 私有记忆 1009 冲突后切走再切回：错误提示复位并重读新内容', async ({ page }) => {
  const guards = attachHealthGuards(page);
  await boot(page, { bots: [BOT_A, BOT_B] });
  await page.evaluate(({ a, b }) => {
    const w = window as unknown as { __mem: Record<string, { text: string; mtime: number }> };
    w.__mem = {
      [a.botId]: { text: '- 旧内容', mtime: 100 },
      [b.botId]: { text: '- B 的记忆', mtime: 300 },
    };
    const m = window.__forgeMock!;
    m.seed('bot/getMemory', (p) => ({ code: 0, message: 'ok', data: w.__mem[p['botId'] as string] ?? null }));
    m.seed('bot/saveMemory', (p) => {
      if (p['botId'] === a.botId) {
        // 模拟磁盘已被别处改过：保存冲突 1009，同时磁盘上已有新内容
        w.__mem[a.botId] = { text: '- 新内容（磁盘已变）', mtime: 200 };
        return { code: 1009, message: '文件已被改过', data: null };
      }
      w.__mem[b.botId] = { text: String(p['text'] ?? ''), mtime: 400 };
      return { code: 0, message: 'ok', data: w.__mem[b.botId] };
    });
  }, { a: BOT_A, b: BOT_B });

  await openShell(page);
  await page.locator(`[data-test="bot-row-${BOT_A.botId}"]`).click();
  await expect(page.locator('[data-test="bot-memory"]')).toContainText('旧内容');
  const memBlock = page.locator('.block', { has: page.locator('[data-test="bot-memory"]') });
  await memBlock.locator('button.link-btn').click();
  await page.locator('[data-test="bot-memory-edit"]').fill('- 我改的草稿');
  await page.locator('[data-test="bot-memory-save"]').click();
  await expect(page.locator('[data-test="bot-hint"]')).toContainText('文件已被改过，请重读后再保存');

  // 切到另一个 Bot 再切回：错误提示必须复位，且重读拿到磁盘上的新内容
  await page.locator(`[data-test="bot-row-${BOT_B.botId}"]`).click();
  await page.locator(`[data-test="bot-row-${BOT_A.botId}"]`).click();
  await expect(page.locator('[data-test="bot-hint"]')).toHaveCount(0);
  await expect(page.locator('[data-test="bot-memory"]')).toContainText('新内容（磁盘已变）');
  guards.assertHealthy();
});
