/**
 * FORGE-009 / P3a E2E：三线新建浮层 + 左栏单页分区 + 统一搜索/归档折叠 + 并发未读。
 * FORGE-020：左栏由「会话 / Bot / 群」三个互斥页签改为单页分区（项目会话 / Bot 单聊 /
 * 群 / 已归档 四段同屏），搜索一个输入框覆盖三线。
 *
 * 自动化等级：mock-backend（window.__forgeMock.seed / emit；无真实 pi、无真实 RPC）。
 * 覆盖 docs/test/02_session/coverage-matrix-p3a.md 的 P3A-E2E-001~006 六条操作路径。
 * 端口：FORGE_E2E_PORT（默认 51731 常被占，跑时另起，如 51734）。
 */
import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { attachHealthGuards, waitForMock, seedSessions, seedProjects, expandAllProjects } from './helpers/index';

const EVIDENCE = 'C:\\works\\ai_work\\_pm\\forge\\evidence\\P3a-single-page-20261223';
fs.mkdirSync(EVIDENCE, { recursive: true });

const PROJECT = 'C:/works/demo/forge-e2e';
const BOT = { botId: 'bot-e2e-1', name: '小墨', role: '开发', color: '#14b8a6', engine: 'pi' };
const GROUP = {
  groupId: 'grp-e2e-1',
  name: '升级群',
  notice: '把升级做完',
  adminBotId: BOT.botId,
  workDir: 'C:/works/demo/group',
};
const TOPIC = {
  topicId: 'top-e2e-1',
  groupId: GROUP.groupId,
  sessionId: 'sess-topic-1',
  title: '表行数核对',
  objective: '对一遍升级前后行数',
  participants: [BOT.botId],
  state: 'open',
  createdAt: new Date().toISOString(),
  archivedAt: null,
};

function mkSession(id: string, alias: string | null, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    sessionId: id,
    projectPath: PROJECT,
    alias,
    status: 'idle',
    lastActiveAt: new Date().toISOString(),
    kind: 'single',
    botId: null,
    topicId: null,
    engine: 'pi',
    archivedAt: null,
    ...over,
  };
}

/** 用 seed 覆盖三线 RPC；create 类会把新会话写回 mock 会话表 */
async function seedBotOrg(
  page: Page,
  sessions: Array<Record<string, unknown>>,
  topics: Array<Record<string, unknown>> = [],
): Promise<void> {
  await page.goto('/');
  await waitForMock(page);
  await seedProjects(page, [{ path: PROJECT, alias: '演示项目', trustState: 'trusted' }]);
  await seedSessions(page, sessions);
  await page.evaluate(
    ({ bots, groups, topics: topicList }) => {
      const mock = window.__forgeMock!;
      const ok = (data: unknown) => ({ code: 0, message: 'success', data });
      mock.seed('agent/queryAgentList', () =>
        ok([
          {
            engine: 'pi',
            label: 'pi',
            available: true,
            goal: true,
            todo: true,
            askUser: true,
            approval: true,
            subagents: true,
          },
        ]),
      );
      mock.seed('bot/listBots', () => ok({ bots }));
      mock.seed('group/listGroups', () => ok({ groups }));
      mock.seed('group/getGroup', (p: Record<string, unknown>) =>
        ok({
          group: groups.find((g: { groupId: string }) => g.groupId === p.groupId) ?? null,
          members: [{ groupId: p.groupId, botId: bots[0]?.botId, joinedAt: '' }],
        }),
      );
      mock.seed('topic/listTopics', (p: Record<string, unknown>) =>
        ok({ topics: topicList.filter((t: { groupId: string }) => t.groupId === p.groupId) }),
      );
      mock.seed('session/createSession', (p: Record<string, unknown>) => {
        const list = mock.getSessions() as Array<Record<string, unknown>>;
        const id = `new-${Math.random().toString(36).slice(2, 9)}`;
        const session = {
          sessionId: id,
          projectPath: p.kind === 'single' ? (p.projectPath ?? null) : null,
          alias: null,
          status: 'idle',
          lastActiveAt: new Date().toISOString(),
          kind: p.kind ?? 'single',
          botId: p.botId ?? null,
          topicId: p.topicId ?? null,
          engine: p.engine ?? 'pi',
          archivedAt: null,
        };
        mock.setSessions([...list, session]);
        return ok({ session });
      });
      mock.seed('topic/createTopic', (p: Record<string, unknown>) => {
        const list = mock.getSessions() as Array<Record<string, unknown>>;
        const id = `topic-session-${Math.random().toString(36).slice(2, 9)}`;
        topicList.push({
          topicId: `top-${Math.random().toString(36).slice(2, 7)}`,
          groupId: p.groupId,
          sessionId: id,
          title: p.title,
          objective: p.objective,
          participants: p.participants ?? [],
          state: 'open',
          archivedAt: null,
        });
        mock.setSessions([
          ...list,
          {
            sessionId: id,
            projectPath: null,
            alias: p.title,
            status: 'idle',
            lastActiveAt: new Date().toISOString(),
            kind: 'group-topic',
            botId: null,
            topicId: 'top-new',
            engine: 'pi',
            archivedAt: null,
          },
        ]);
        return ok({ topic: { topicId: 'top-new' }, sessionId: id });
      });
      mock.seed('session/archiveSession', () => ok({ session: {} }));
    },
    { bots: [BOT], groups: [GROUP], topics: topics },
  );
  await page.reload();
  await expect(page.locator('.tree-panel')).toBeVisible();
  // reload 后 seed 处理器已丢（只有 sessions/projects 走 localStorage 持久化），
  // 所以处理器在 reload 之后再装，再切一次视角强制重取三线数据。
  await page.evaluate(
    ({ bots, groups, topics: topicList }) => {
      const mock = window.__forgeMock!;
      const ok = (data: unknown) => ({ code: 0, message: 'success', data });
      mock.seed('agent/queryAgentList', () =>
        ok([
          {
            engine: 'pi',
            label: 'pi',
            available: true,
            goal: true,
            todo: true,
            askUser: true,
            approval: true,
            subagents: true,
          },
        ]),
      );
      mock.seed('bot/listBots', () => ok({ bots }));
      mock.seed('group/listGroups', () => ok({ groups }));
      mock.seed('group/getGroup', (p: Record<string, unknown>) =>
        ok({
          group: groups.find((g: { groupId: string }) => g.groupId === p.groupId) ?? null,
          members: [{ groupId: p.groupId, botId: bots[0]?.botId, joinedAt: '' }],
        }),
      );
      mock.seed('topic/listTopics', (p: Record<string, unknown>) =>
        ok({ topics: topicList.filter((t: { groupId: string }) => t.groupId === p.groupId) }),
      );
      mock.seed('session/createSession', (p: Record<string, unknown>) => {
        const list = mock.getSessions() as Array<Record<string, unknown>>;
        const id = `new-${Math.random().toString(36).slice(2, 9)}`;
        const session = {
          sessionId: id,
          projectPath: p.kind === 'single' ? (p.projectPath ?? null) : null,
          alias: null,
          status: 'idle',
          lastActiveAt: new Date().toISOString(),
          kind: p.kind ?? 'single',
          botId: p.botId ?? null,
          topicId: p.topicId ?? null,
          engine: p.engine ?? 'pi',
          archivedAt: null,
        };
        mock.setSessions([...list, session]);
        return ok({ session });
      });
      mock.seed('topic/createTopic', (p: Record<string, unknown>) => {
        const list = mock.getSessions() as Array<Record<string, unknown>>;
        const id = `topic-session-${Math.random().toString(36).slice(2, 9)}`;
        topicList.push({
          topicId: `top-${Math.random().toString(36).slice(2, 7)}`,
          groupId: p.groupId,
          sessionId: id,
          title: p.title,
          objective: p.objective,
          participants: p.participants ?? [],
          state: 'open',
          archivedAt: null,
        });
        mock.setSessions([
          ...list,
          {
            sessionId: id,
            projectPath: null,
            alias: p.title,
            status: 'idle',
            lastActiveAt: new Date().toISOString(),
            kind: 'group-topic',
            botId: null,
            topicId: 'top-new',
            engine: 'pi',
            archivedAt: null,
          },
        ]);
        return ok({ topic: { topicId: 'top-new' }, sessionId: id });
      });
      mock.seed('session/archiveSession', () => ok({ session: {} }));
      // 记录选中会话的 attach 调用：证明「创建后真正进入该会话」，而不只是建了行
      mock.seed('session/attachSessionWindow', (p: Record<string, unknown>) => {
        (window as unknown as { __attachedSessionId?: string }).__attachedSessionId = String(
          p.sessionId ?? '',
        );
        return ok({});
      });
    },
    { bots: [BOT], groups: [GROUP], topics: topics },
  );
  // 左栏不再有三线页签：三线数据靠全局事件触发重取（对应生产里 bot.changed 的刷新链路）
  await page.evaluate(() => {
    window.__forgeMock!.emitGlobal('bot.changed', {});
  });
  await expect(page.locator(`[data-testid="bot-row-${BOT.botId}"]`)).toBeVisible();
}

/** 截图：同一路径模式覆盖 1440×900 与 1024×768 */
async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(EVIDENCE, name) });
}

test('P3A-E2E-001 普通会话：＋新建 → 选项目/引擎 → 创建 → 进入新会话并入侧栏', async ({ page }) => {
  const health = attachHealthGuards(page);
  await seedBotOrg(page, [mkSession('sess-existing', '已有会话')]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('[data-testid="new-session-dialog-btn"]').click();
  await expect(page.locator('[data-testid="new-session-overlay"]')).toBeVisible();
  await shot(page, '01-new-plain-1440.png');
  await page.locator('[data-testid="ns-project"]').selectOption(PROJECT);
  await page.locator('[data-testid="ns-engine"]').selectOption('pi');
  await page.locator('[data-testid="ns-create"]').click();
  await expect(page.locator('[data-testid="new-session-overlay"]')).toHaveCount(0);
  const sessions = await page.evaluate(() => window.__forgeMock!.getSessions());
  expect(sessions.length).toBe(2);
  expect(sessions[1]?.kind).toBe('single');
  // 真正进入新会话：会话视图可见，且 attach 到的是刚建的 sessionId（不是只建了行）
  const newId = sessions[1]!.sessionId as string;
  await expect(page.locator('.conv-view')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { __attachedSessionId?: string }).__attachedSessionId ?? null,
      ),
    )
    .toBe(newId);
  health.assertHealthy();
});

test('P3A-E2E-002 Bot 单聊：选 Bot → 创建 → Bot 视角出现该会话并进入', async ({ page }) => {
  const health = attachHealthGuards(page);
  await seedBotOrg(page, [mkSession('sess-existing', '已有会话')]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('[data-testid="new-session-dialog-btn"]').click();
  await page.locator('[data-testid="ns-tab-bot"]').click();
  await page.locator('[data-testid="ns-bot"]').selectOption(BOT.botId);
  await shot(page, '02-new-bot-1440.png');
  await page.locator('[data-testid="ns-create"]').click();
  await expect(page.locator('[data-testid="new-session-overlay"]')).toHaveCount(0);
  // 进入会话视图（不是只建了行）
  await expect(page.locator('.conv-view')).toBeVisible();
  const sessions = await page.evaluate(() => window.__forgeMock!.getSessions());
  const botSession = sessions.find((s) => s.kind === 'bot');
  expect(botSession).toBeTruthy();
  const botRow = page.locator(`[data-testid="botorg-session-${botSession!.sessionId}"]`);
  await expect(botRow).toBeVisible();
  // 进入 = 该行是当前会话（active），不是只出现在列表里
  await expect(botRow).toHaveClass(/active/);
  await shot(page, '03-bots-sidebar-1440.png');
  health.assertHealthy();
});

test('P3A-E2E-003 群话题：选群 → 填标题/目标 → 创建 → 话题挂在群下', async ({ page }) => {
  const health = attachHealthGuards(page);
  await seedBotOrg(page, [mkSession('sess-existing', '已有会话')]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('[data-testid="new-session-dialog-btn"]').click();
  await page.locator('[data-testid="ns-tab-group"]').click();
  await expect(page.locator('[data-testid="ns-group"]')).toBeVisible();
  await page.locator('[data-testid="ns-group"]').selectOption(GROUP.groupId);
  await page.locator('[data-testid="ns-topic-title"]').fill('行数再核对');
  await page.locator('[data-testid="ns-topic-objective"]').fill('升级前后各数一遍');
  await shot(page, '04-new-group-topic-1440.png');
  await page.locator('[data-testid="ns-create"]').click();
  await expect(page.locator('[data-testid="new-session-overlay"]')).toHaveCount(0);
  // 进入会话视图（不是只建了行）
  await expect(page.locator('.conv-view')).toBeVisible();
  // 群行下挂新话题（点群行展开）
  await page.locator(`[data-testid="group-row-${GROUP.groupId}"]`).click();
  const topicRow = page.locator('[data-testid^="topic-row-"]').first();
  await expect(topicRow).toBeVisible();
  // 进入 = 用 createTopic 返回的 sessionId 选中该话题（行 active），不是只挂到群下
  await expect(topicRow).toHaveClass(/active/);
  await shot(page, '05-groups-sidebar-1440.png');
  health.assertHealthy();
});

test('P3A-E2E-004 搜索：一个输入框命中三线 / 空态 / 清空恢复（含 1024 截图）', async ({ page }) => {
  const health = attachHealthGuards(page);
  await seedBotOrg(
    page,
    [
      mkSession('sess-existing', '已有会话'),
      mkSession('sess-bot-history', '机器人历史一', { kind: 'bot', botId: BOT.botId }),
      mkSession('abcdef654321', null, { archivedAt: '2026-12-20T10:00:00.000Z' }),
    ],
    [TOPIC],
  );
  await page.setViewportSize({ width: 1024, height: 768 });

  // FORGE-020：三线同屏（不再切页签），左栏只有一个搜索输入框
  await expect(page.locator('[data-testid="nav-section-sessions"]')).toBeVisible();
  await expect(page.locator('[data-testid="botorg-bots"]')).toBeVisible();
  await expect(page.locator('[data-testid="botorg-groups"]')).toBeVisible();
  await expect(page.locator('[data-testid="nav-section-archived"]')).toBeVisible();
  await expect(page.locator(`[data-testid="group-row-${GROUP.groupId}"]`)).toContainText('1 人');
  await expect(page.locator('[data-testid="botorg-search"]')).toHaveCount(1);

  const search = page.locator('[data-testid="botorg-search"]');
  // 已归档的无名普通会话：显示名与项目树一致（会话 <末6位>），按同名可搜（QA2 P1 回归）
  await expect(page.locator('[data-testid="nav-archive-count"]')).toHaveText('1');
  await search.fill('会话 654321');
  await expect(page.locator('[data-testid="nav-archive-row-abcdef654321"]')).toBeVisible();
  await expect(page.locator('[data-testid="nav-archive-row-abcdef654321"]')).toContainText('会话 654321');
  await expect(page.locator('[data-testid="botorg-no-match"]')).toHaveCount(0);
  await search.fill('');
  // Bot 线：Bot 名命中，Bot 行与它的历史会话都保留
  await search.fill('小墨');
  await expect(page.locator(`[data-testid="bot-row-${BOT.botId}"]`)).toBeVisible();
  // Bot 线：历史会话别名命中，会话行可见
  await search.fill('机器人历史一');
  await expect(page.locator('[data-testid="botorg-session-sess-bot-history"]')).toBeVisible();
  // 群线：话题标题命中时群保留并自动展开命中话题
  await search.fill('表行数');
  await expect(page.locator(`[data-testid="group-row-${GROUP.groupId}"]`)).toBeVisible();
  await expect(page.locator(`[data-testid="topic-row-${TOPIC.topicId}"]`)).toBeVisible();
  // 会话线：项目树里的普通会话同样可搜
  await search.fill('已有会话');
  await expect(page.locator('.tree-session').filter({ hasText: '已有会话' })).toBeVisible();
  // 三线都没命中 → 整栏空态
  await search.fill('不存在的词');
  await expect(page.locator('[data-testid="botorg-no-match"]')).toBeVisible();
  await shot(page, '06-search-empty-1024.png');
  // 清空恢复：两线都回来
  await search.fill('');
  await expect(page.locator(`[data-testid="bot-row-${BOT.botId}"]`)).toBeVisible();
  await expect(page.locator('.tree-session').filter({ hasText: '已有会话' })).toBeVisible();
  health.assertHealthy();
});

test('P3A-E2E-005 归档折叠：Bot 历史会话与话题计数、展开、只读标识', async ({ page }) => {
  const health = attachHealthGuards(page);
  await seedBotOrg(
    page,
    [
      mkSession('sess-open', '进行中'),
      mkSession('sess-plain-archived', '旧普通会话', {
        archivedAt: '2026-12-20T10:00:00.000Z',
      }),
      mkSession('sess-archived', '旧会话', {
        kind: 'bot',
        botId: BOT.botId,
        archivedAt: '2026-12-20T10:00:00.000Z',
      }),
    ],
    [{ ...TOPIC, state: 'archived', archivedAt: '2026-12-20T10:00:00.000Z' }],
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  // FORGE-020：普通会话 / Bot 会话 / 群话题三类归档合并成一个「已归档」区，计数不重复
  await expect(page.locator('[data-testid="nav-archive-count"]')).toHaveText('3');
  await page.locator('[data-testid="nav-archive-toggle"]').click();
  await expect(page.locator('[data-testid="nav-archive-row-sess-plain-archived"]')).toBeVisible();
  await expect(page.locator('[data-testid="nav-archive-row-sess-archived"]')).toBeVisible();
  await expect(page.locator('[data-testid="nav-archive-row-top-e2e-1"]')).toBeVisible();
  await expect(page.locator('[data-testid="nav-archive-row-sess-plain-archived"]')).toContainText('已归档');
  await shot(page, '07-archived-single-page-1440.png');
  // 文件名标 1024：截图前切到 1024×768，避免 1440 的图冒名
  await page.setViewportSize({ width: 1024, height: 768 });
  await shot(page, '08-archived-single-page-1024.png');
  health.assertHealthy();
});

test('P3A-E2E-008 普通会话行徽标：项目树里的待处理 / 新消息（§8.4）', async ({ page }) => {
  const health = attachHealthGuards(page);
  await seedBotOrg(page, [
    mkSession('sess-plain-a', '普通会话A'),
    mkSession('sess-plain-b', '普通会话B'),
  ]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expandAllProjects(page);
  // A 有待处理请求 → 项目树里 A 行打「待处理」徽标
  await page.evaluate(() => {
    window.__forgeMock!.emit('sess-plain-a', 'conversation.askUserQuestionRequested', {
      sessionId: 'sess-plain-a',
      requestId: 'req-plain-a',
      questions: [
        {
          question: '普通会话的问题',
          header: '普通',
          options: [{ label: '好', description: '继续' }],
        },
      ],
      timeoutMs: 60_000,
    });
  });
  const treeRowA = page.locator('.tree-session').filter({ hasText: '普通会话A' }).first();
  await expect(treeRowA.locator('[data-testid="tree-pending"]')).toBeVisible();
  // 后台流式 → B 行打「新消息」徽标
  await page.evaluate(() => {
    window.__forgeMock!.emit('sess-plain-b', 'conversation.statusChanged', {
      sessionId: 'sess-plain-b',
      status: 'streaming',
    });
  });
  const treeRowB = page.locator('.tree-session').filter({ hasText: '普通会话B' }).first();
  await expect(treeRowB.locator('[data-testid="tree-unread"]')).toBeVisible();
  // 选中即清「新消息」
  await treeRowB.click();
  await expect(treeRowB.locator('[data-testid="tree-unread"]')).toHaveCount(0);
  // 选中 A：当前会话行不挂待处理徽标（请求已显示在岛上），但请求本身不被清除
  await treeRowA.click();
  await expect(treeRowA.locator('[data-testid="tree-pending"]')).toHaveCount(0);
  await expect(page.locator('.island-root .irow[data-kind="ask"]')).toBeVisible();
  // 切回 B：A 的「待处理」重新出现 = 选中没有把请求清掉（生命周期跟请求走）
  await treeRowB.click();
  await expect(treeRowA.locator('[data-testid="tree-pending"]')).toBeVisible();
  await shot(page, '15-plain-badges-1440.png');
  health.assertHealthy();
});

test('P3A-E2E-007 1024×768：浮层 / 三线侧栏 / 搜索 / 归档折叠 均无横向溢出', async ({ page }) => {
  const health = attachHealthGuards(page);
  await seedBotOrg(
    page,
    [
      mkSession('sess-open', '进行中会话'),
      mkSession('sess-archived-2', '旧会话', {
        kind: 'bot',
        botId: BOT.botId,
        archivedAt: '2026-12-20T10:00:00.000Z',
      }),
    ],
    [{ ...TOPIC, state: 'archived', archivedAt: '2026-12-20T10:00:00.000Z' }],
  );
  await page.setViewportSize({ width: 1024, height: 768 });
  const noOverflow = async (): Promise<void> => {
    const overflow = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    }));
    expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
  };
  // 浮层
  await page.locator('[data-testid="new-session-dialog-btn"]').click();
  await shot(page, '09-new-dialog-1024.png');
  await noOverflow();
  await page.locator('[data-testid="ns-tab-group"]').click();
  await shot(page, '10-new-dialog-group-1024.png');
  await noOverflow();
  await page.keyboard.press('Escape');
  await page.locator('[data-testid="new-session-overlay"]').click({ position: { x: 5, y: 5 } });
  // 三线侧栏（Bot + 群同屏）
  await expect(page.locator('[data-testid="botorg-bots"]')).toBeVisible();
  await expect(page.locator('[data-testid="botorg-groups"]')).toBeVisible();
  await shot(page, '11-bots-sidebar-1024.png');
  await noOverflow();
  await page.locator(`[data-testid="group-row-${GROUP.groupId}"]`).click();
  await shot(page, '12-groups-sidebar-1024.png');
  await noOverflow();
  // 搜索
  await page.locator('[data-testid="botorg-search"]').fill('升级');
  await shot(page, '13-search-1024.png');
  await noOverflow();
  // 归档折叠
  await page.locator('[data-testid="botorg-search"]').fill('');
  await page.locator('[data-testid="nav-archive-toggle"]').click();
  await shot(page, '14-archive-fold-1024.png');
  await noOverflow();
  health.assertHealthy();
});

test('P3A-E2E-006 并发：切换不中断 + 后台请求不抢岛 + 切回回放', async ({ page }) => {
  const health = attachHealthGuards(page);
  // 两条都是 Bot 会话，才能在 Bot 视角的行上看到徽标
  await seedBotOrg(page, [
    mkSession('sess-a', '会话A', { projectPath: null, kind: 'bot', botId: BOT.botId }),
    mkSession('sess-b', '会话B', { projectPath: null, kind: 'bot', botId: BOT.botId }),
  ]);
  await page.locator('[data-testid="botorg-session-sess-a"]').click();
  // A 发送一条，mock 延迟脚本：切走之后才吐完
  await page.evaluate(() => {
    window.__forgeMock!.onSend('sess-a', [
      { type: 'delta', delayMs: 600, payload: { sessionId: 'sess-a', text: '后台继续' } },
      { type: 'message', delayMs: 200, payload: { sessionId: 'sess-a', role: 'assistant', content: '后台完成' } },
    ]);
  });
  const input = page.locator('.compose-input');
  await input.fill('跑一个长任务');
  await input.press('Enter');
  // 流式中切到 B
  await page.locator('[data-testid="botorg-session-sess-b"]').click();
  // A 的请求（合法载荷：必填 timeoutMs，options 必须是 {label, description} 对象）
  // 只打 A 行徽标，不弹当前（B）的岛
  await page.evaluate(() => {
    window.__forgeMock!.emit('sess-a', 'conversation.askUserQuestionRequested', {
      sessionId: 'sess-a',
      requestId: 'req-a',
      questions: [
        {
          question: '后台问题',
          header: '后台',
          options: [{ label: '好', description: '继续' }],
        },
      ],
      timeoutMs: 60_000,
    });
  });
  const pendingBadge = page.locator(
    '[data-testid="botorg-session-sess-a"] [data-testid="botorg-pending"]',
  );
  await expect(pendingBadge).toBeVisible();
  await expect(page.locator('.island-root .irow[data-kind="ask"]')).toHaveCount(0);
  // 在 B 停留等待脚本吐完（期间不查看 A）
  await page.waitForTimeout(1_600);
  await expect(page.locator('[data-testid="botorg-session-sess-b"]')).toHaveClass(/active/);
  // 切回 A：回复已上屏 = A 在后台继续跑完；且后台请求被回放到岛（不是丢失）
  await page.locator('[data-testid="botorg-session-sess-a"]').click();
  await expect(page.locator('.conversation, .conv-scroll, main').getByText('后台完成').first()).toBeVisible();
  await expect(page.locator('.island-root .irow[data-kind="ask"]')).toBeVisible();
  await expect(page.locator('.island-ask-card')).toBeVisible();
  // 工具返回 → 请求释放，徽标与岛行一起消失（生命周期收尾，不是选中即清）
  await page.evaluate(() => {
    window.__forgeMock!.emit('sess-a', 'tool.completed', {
      toolEventId: 'te-ask-a',
      tool: { name: 'ask_user_question' },
      result: { text: null, details: { answers: [], cancelled: true } },
    });
  });
  await expect(pendingBadge).toHaveCount(0);
  await expect(page.locator('.island-root .irow[data-kind="ask"]')).toHaveCount(0);
  health.assertHealthy();
});

test('P3A-E2E-009 壳开着点左栏 Bot 行：收壳并进入新会话，不白建空会话', async ({ page }) => {
  const health = attachHealthGuards(page);
  await seedBotOrg(page, [mkSession('sess-existing', '已有会话')]);
  await page.setViewportSize({ width: 1440, height: 900 });
  // 打开 Bot/群 壳（左栏 Bot 区常驻可见）
  await page.locator('[data-test="bot-org-entry"]').click();
  await expect(page.locator('[data-test="bot-org-entry"]')).toHaveClass(/is-active/);
  const before = (await page.evaluate(() => window.__forgeMock!.getSessions())).length;
  // 点左栏 Bot 行：应收壳并进入新会话，而不是壳盖着、只白建一条会话
  await page.locator(`[data-testid="bot-row-${BOT.botId}"]`).click();
  await expect(page.locator('[data-test="bot-org-entry"]')).not.toHaveClass(/is-active/);
  await expect(page.locator('.conv-view')).toBeVisible();
  const sessions = await page.evaluate(() => window.__forgeMock!.getSessions());
  expect(sessions.length).toBe(before + 1);
  const newId = sessions[sessions.length - 1]!.sessionId as string;
  await expect(page.locator(`[data-testid="botorg-session-${newId}"]`)).toHaveClass(/active/);
  health.assertHealthy();
});

test('P3A-E2E-010 主区顶部「新会话」按钮：与左栏「＋」同弹三页签新建浮层（A-02）', async ({ page }) => {
  const health = attachHealthGuards(page);
  await seedBotOrg(page, [mkSession('sess-existing', '已有会话')]);
  await page.setViewportSize({ width: 1440, height: 900 });

  // 主区 app-toolbar 的「新会话」按钮（保留 data-onboarding 锚点与 tooltip），修复前只弹 tooltip / 进草稿态
  const toolbarBtn = page.locator('.app-toolbar [data-onboarding="newsession"]');
  await expect(toolbarBtn).toBeVisible();
  await expect(toolbarBtn).toHaveAttribute('data-tooltip', /.+/);
  const before = await page.evaluate(() => window.__forgeMock!.getSessions().length);
  await toolbarBtn.click();

  // 与左栏「＋」同一个 new-session-overlay，三页签齐全
  await expect(page.locator('[data-testid="new-session-overlay"]')).toBeVisible();
  await expect(page.locator('[data-testid="ns-tab-plain"]')).toBeVisible();
  await expect(page.locator('[data-testid="ns-tab-bot"]')).toBeVisible();
  await expect(page.locator('[data-testid="ns-tab-group"]')).toBeVisible();
  // 只是开浮层，不建会话、不进草稿态
  expect(await page.evaluate(() => window.__forgeMock!.getSessions().length)).toBe(before);
  await shot(page, '10-toolbar-new-session-1440.png');

  // 关闭后左栏「＋」仍开同一浮层（A-03 不回归）
  await page.locator('[data-testid="new-session-overlay"] .dialog-close').click();
  await expect(page.locator('[data-testid="new-session-overlay"]')).toHaveCount(0);
  await page.locator('[data-testid="new-session-dialog-btn"]').click();
  await expect(page.locator('[data-testid="new-session-overlay"]')).toBeVisible();
  health.assertHealthy();
});
