/**
 * FORGE-022 E2E：「新会话 → 群话题」无群时就地一步拉群并进群话题。
 *
 * 自动化等级：mock-backend（window.__forgeMock.seed；无真实 pi、无真实 RPC）。
 * 覆盖：
 * - NSG-E2E-001 空群态：选 pi 管理员 + 成员 + 第一句话 → createGroup → createTopic
 *   （用返回的 groupId）→ 首条消息 → 进入群话题。
 * - NSG-E2E-002 校验：无管理员 / 无成员 / 无第一句话 → 中文提示且不调用 createGroup。
 * - NSG-E2E-003 已有群：仍走原「选群 + 建话题」流程，不显示就地建群。
 * - NSG-E2E-004 建话题失败不留半建群：deleteGroup 回滚 + 错误提示，浮层不关闭。
 * - NSG-E2E-005 首条消息慢（2.5s）也立即进入话题：不被整轮回复阻塞（QA P1-1）。
 * - NSG-E2E-006 createTopic 直接 reject：同样回滚刚建的群（QA P2-2）。
 */
import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { attachHealthGuards, waitForMock, seedSessions, seedProjects } from './helpers/index';

/** 浏览器实操证据（截图）落 PM 证据目录：test-results 每次跑会被清 */
const EVIDENCE = 'C:\\works\\ai_work\\_pm\\forge\\evidence\\FORGE-022-20261223';
fs.mkdirSync(EVIDENCE, { recursive: true });

const PROJECT = 'C:/works/demo/forge-e2e';

const ADMIN = { botId: 'bot-admin', name: '管理员', role: '管理员', color: '#2563eb', engine: 'pi' };
const M1 = { botId: 'bot-m1', name: '阿岚', role: '开发', color: '#14b8a6', engine: 'pi' };
const M2 = { botId: 'bot-m2', name: '小周', role: '测试', color: '#f59e0b', engine: 'pi' };
const BOTS = [ADMIN, M1, M2];

const GROUP = {
  groupId: 'grp-existing',
  name: '升级群',
  notice: '',
  adminBotId: ADMIN.botId,
  workDir: 'C:/works/demo/group',
};

const TOPIC = {
  topicId: 'top-existing',
  groupId: GROUP.groupId,
  sessionId: 'sess-topic-existing',
  title: '表行数核对',
  objective: '对一遍升级前后行数',
  participants: [M1.botId],
  state: 'open',
  createdAt: new Date().toISOString(),
  archivedAt: null,
};

function mkSession(id: string, alias: string | null, over: Record<string, unknown> = {}): Record<string, unknown> {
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

/** 页面内记录的调用（读回用） */
interface Calls {
  createGroup: Array<Record<string, unknown>>;
  createTopic: Array<Record<string, unknown>>;
  send: Array<Record<string, unknown>>;
  deleteGroup: string[];
  attached: string[];
  /** topic/createTopic 返回的会话 id（断言 attach 到的是它） */
  topicSession: string;
}

/** 读回页面里的调用记录（evaluate 传入的对象是副本，不能拿 Node 侧引用断言） */
async function readCalls(page: Page): Promise<Calls> {
  return page.evaluate(() => (window as unknown as { __calls: Calls }).__calls);
}

/**
 * 装 mock：bots/groups/topics + 建群/建话题/发消息/删群/attach 记录。
 * `topicFail` = 建话题返回失败（测回滚）；`sendDelayMs` = 首条消息延迟返回
 * （模拟真实 pi 适配器 await 整轮回复，测「不被发送阻塞」）。
 */
async function setupMock(
  page: Page,
  opts: {
    groups?: Array<Record<string, unknown>>;
    topics?: Array<Record<string, unknown>>;
    topicFail?: boolean;
    /** createTopic 直接 reject（IPC 断链，非失败信封） */
    topicReject?: boolean;
    sendDelayMs?: number;
  } = {},
): Promise<void> {
  await page.goto('/');
  await waitForMock(page);
  await seedProjects(page, [{ path: PROJECT, alias: '演示项目', trustState: 'trusted' }]);
  await seedSessions(page, [mkSession('sess-existing', '已有会话')]);
  await page.reload();
  await expect(page.locator('.tree-panel')).toBeVisible();

  await page.evaluate(
    ({ bots, groups: initialGroups, topics: initialTopics, topicFail, topicReject, sendDelayMs }) => {
      const mock = window.__forgeMock!;
      const ok = (data: unknown) => ({ code: 0, message: 'success', data });
      const groups = [...initialGroups] as Array<Record<string, unknown>>;
      const topics = [...initialTopics] as Array<Record<string, unknown>>;
      const calls: Calls = {
        createGroup: [],
        createTopic: [],
        send: [],
        deleteGroup: [],
        attached: [],
        topicSession: '',
      };
      (window as unknown as { __calls: Calls }).__calls = calls;

      mock.seed('agent/queryAgentList', () =>
        ok([{ engine: 'pi', label: 'pi', available: true, goal: true, todo: true, askUser: true, approval: true, subagents: true }]),
      );
      mock.seed('bot/listBots', () => ok({ bots }));
      mock.seed('group/listGroups', () => ok({ groups }));
      mock.seed('group/getGroup', (p: Record<string, unknown>) => {
        const group = groups.find((g) => g.groupId === p.groupId) ?? null;
        return ok({ group, members: bots });
      });
      mock.seed('topic/listTopics', (p: Record<string, unknown>) =>
        ok({ topics: topics.filter((t) => t.groupId === p.groupId) }),
      );
      mock.seed('group/createGroup', (p: Record<string, unknown>) => {
        calls.createGroup.push({ ...p });
        const group = {
          groupId: `grp-new-${groups.length + 1}`,
          name: p.name,
          notice: p.notice ?? '',
          adminBotId: p.adminBotId,
          workDir: p.workDir,
        };
        groups.push(group);
        return ok({ group, members: bots });
      });
      mock.seed('group/deleteGroup', (p: Record<string, unknown>) => {
        calls.deleteGroup.push(String(p.groupId ?? ''));
        return ok(null);
      });
      mock.seed('topic/createTopic', (p: Record<string, unknown>) => {
        calls.createTopic.push({ ...p });
        if (topicReject) throw new Error('IPC 通道断开');
        if (topicFail) return { code: 1002, message: '群不存在或已被删除', data: null };
        const list = mock.getSessions() as Array<Record<string, unknown>>;
        const id = `topic-session-${Math.random().toString(36).slice(2, 9)}`;
        calls.topicSession = id;
        topics.push({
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
      mock.seed('conversation/sendMessage', async (p: Record<string, unknown>) => {
        calls.send.push({ ...p });
        // 真实 pi 适配器会 await 整轮回复：这里延迟返回，验证 UI 不被它阻塞
        if (sendDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, sendDelayMs));
        return ok(null);
      });
      mock.seed('session/attachSessionWindow', (p: Record<string, unknown>) => {
        calls.attached.push(String(p.sessionId ?? ''));
        return ok({});
      });
    },
    {
      bots: BOTS,
      groups: opts.groups ?? [],
      topics: opts.topics ?? [],
      topicFail: opts.topicFail === true,
      topicReject: opts.topicReject === true,
      sendDelayMs: opts.sendDelayMs ?? 0,
    },
  );
  // 三线数据靠全局事件触发重取（对应生产 bot.changed 的刷新链路）
  await page.evaluate(() => window.__forgeMock!.emitGlobal('bot.changed', {}));
}

async function openGroupTab(page: Page): Promise<void> {
  await page.locator('[data-testid="new-session-dialog-btn"]').click();
  await expect(page.locator('[data-testid="new-session-overlay"]')).toBeVisible();
  await page.locator('[data-testid="ns-tab-group"]').click();
}

test('NSG-E2E-001 空群态：选管理员+成员+第一句话 → 一次建群建话题并进入群话题', async ({ page }) => {
  const health = attachHealthGuards(page);
  await setupMock(page, { groups: [] });
  await page.setViewportSize({ width: 1440, height: 900 });
  await openGroupTab(page);

  // 无群 → 就地建群分支（不跳群管理页）
  await expect(page.locator('[data-testid="ns-new-group"]')).toBeVisible();
  await page.locator('[data-testid="ns-ng-admin"]').selectOption(ADMIN.botId);
  await page.locator(`[data-testid="ns-ng-member-${M1.botId}"]`).check();
  await page.locator('[data-testid="ns-ng-message"]').fill('帮我排查登录接口的 500 报错');
  await page.screenshot({ path: path.join(EVIDENCE, 'nsg-inline-1440.png') });
  await page.locator('[data-testid="ns-ng-create"]').click();

  // 调用顺序：createGroup → createTopic（带 createGroup 返回的 groupId）→ 首条消息
  await expect.poll(async () => (await readCalls(page)).createTopic.length).toBe(1);
  const calls = await readCalls(page);
  expect(calls.createGroup.length, '只建一次群').toBe(1);
  const groupCall = calls.createGroup[0]!;
  expect(groupCall.adminBotId).toBe(ADMIN.botId);
  expect(groupCall.members).toEqual([M1.botId]);
  expect(String(groupCall.name)).toContain('管理员');
  expect(groupCall.notice, '公告给默认值').toBe('');
  expect(groupCall.workDir, '工作目录默认取第一个项目').toBe(PROJECT);
  expect(calls.createTopic[0]!.groupId, '用 createGroup 返回的 groupId').toBe('grp-new-1');
  expect(calls.createTopic[0]!.title).toBe('帮我排查登录接口的 500 报错');
  await expect.poll(async () => (await readCalls(page)).send.length, '第一句话作为首条消息发出').toBe(1);
  expect((await readCalls(page)).send[0]!.content).toBe('帮我排查登录接口的 500 报错');
  expect((await readCalls(page)).send[0]!.sessionId).toBe(calls.topicSession);

  // 浮层关闭并真正进入新话题会话（attach 的是 createTopic 返回的 sessionId）
  await expect(page.locator('[data-testid="new-session-overlay"]')).toHaveCount(0);
  await expect(page.locator('.conv-view')).toBeVisible();
  await expect.poll(async () => (await readCalls(page)).attached.length).toBeGreaterThan(0);
  expect((await readCalls(page)).attached).toContain(calls.topicSession);
  health.assertHealthy();
});

test('NSG-E2E-002 校验：无管理员 / 无成员 / 无第一句话 → 中文提示且不建群', async ({ page }) => {
  const health = attachHealthGuards(page);
  await setupMock(page, { groups: [] });
  await openGroupTab(page);

  // 无管理员
  await page.locator(`[data-testid="ns-ng-member-${M1.botId}"]`).check();
  await page.locator('[data-testid="ns-ng-message"]').fill('第一句话');
  await page.locator('[data-testid="ns-ng-create"]').click();
  await expect(page.locator('[data-testid="ns-ng-error"]')).toContainText('请选择管理员');
  expect((await readCalls(page)).createGroup.length).toBe(0);

  // 有管理员但无成员
  await page.locator('[data-testid="ns-ng-admin"]').selectOption(ADMIN.botId);
  await page.locator(`[data-testid="ns-ng-member-${M1.botId}"]`).uncheck();
  await page.locator('[data-testid="ns-ng-create"]').click();
  await expect(page.locator('[data-testid="ns-ng-error"]')).toContainText('至少再选 1 位成员');
  expect((await readCalls(page)).createGroup.length).toBe(0);

  // 有管理员+成员但无第一句话
  await page.locator(`[data-testid="ns-ng-member-${M1.botId}"]`).check();
  await page.locator('[data-testid="ns-ng-message"]').fill('');
  await page.locator('[data-testid="ns-ng-create"]').click();
  await expect(page.locator('[data-testid="ns-ng-error"]')).toContainText('请先输入第一句话');
  expect((await readCalls(page)).createGroup.length).toBe(0);
  await expect(page.locator('[data-testid="new-session-overlay"]')).toBeVisible();
  // 1024 窄窗证据：浮层内就地建群表单仍完整可见、无横向溢出
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(page.locator('[data-testid="ns-new-group"]')).toBeVisible();
  await page.screenshot({ path: path.join(EVIDENCE, 'nsg-inline-1024.png') });
  health.assertHealthy();
});

test('NSG-E2E-003 已有群：仍可选群建话题，不显示就地建群', async ({ page }) => {
  const health = attachHealthGuards(page);
  await setupMock(page, { groups: [GROUP], topics: [TOPIC] });
  await openGroupTab(page);

  await expect(page.locator('[data-testid="ns-group"]')).toBeVisible();
  await expect(page.locator('[data-testid="ns-new-group"]')).toHaveCount(0);
  await page.locator('[data-testid="ns-group"]').selectOption(GROUP.groupId);
  await page.locator('[data-testid="ns-topic-title"]').fill('第二个话题');
  await page.locator('[data-testid="ns-topic-objective"]').fill('接着核对');
  await page.locator('[data-testid="ns-create"]').click();

  await expect.poll(async () => (await readCalls(page)).createTopic.length).toBe(1);
  const calls = await readCalls(page);
  expect(calls.createGroup.length, '已有群不建新群').toBe(0);
  expect(calls.createTopic[0]!.groupId).toBe(GROUP.groupId);
  await expect(page.locator('[data-testid="new-session-overlay"]')).toHaveCount(0);
  health.assertHealthy();
});

test('NSG-E2E-005 首条消息慢（2.5s）也立即进入话题：不被整轮回复阻塞', async ({ page }) => {
  const health = attachHealthGuards(page);
  await setupMock(page, { groups: [], sendDelayMs: 2500 });
  await openGroupTab(page);
  await page.locator('[data-testid="ns-ng-admin"]').selectOption(ADMIN.botId);
  await page.locator(`[data-testid="ns-ng-member-${M1.botId}"]`).check();
  await page.locator('[data-testid="ns-ng-message"]').fill('慢慢回也没关系');
  const start = Date.now();
  await page.locator('[data-testid="ns-ng-create"]').click();
  // 1s 内必须关浮层进话题（真实 pi 适配器 await 整轮，不能等它）
  await expect(page.locator('[data-testid="new-session-overlay"]')).toHaveCount(0, { timeout: 1000 });
  expect(Date.now() - start, '进入话题不等发送返回').toBeLessThan(1500);
  await expect(page.locator('.conv-view')).toBeVisible();
  // 首条消息仍在后台发出（不因先切会话而丢）
  await expect.poll(async () => (await readCalls(page)).send.length).toBe(1);
  health.assertHealthy();
});

test('NSG-E2E-006 建话题 IPC 抛错（reject）：同样回滚刚建的群 + 中文错误', async ({ page }) => {
  const health = attachHealthGuards(page);
  await setupMock(page, { groups: [], topicReject: true });
  await openGroupTab(page);
  await page.locator('[data-testid="ns-ng-admin"]').selectOption(ADMIN.botId);
  await page.locator(`[data-testid="ns-ng-member-${M1.botId}"]`).check();
  await page.locator('[data-testid="ns-ng-message"]').fill('第一句话');
  await page.locator('[data-testid="ns-ng-create"]').click();

  await expect(page.locator('[data-testid="ns-ng-error"]')).toContainText('建群失败');
  await expect.poll(async () => (await readCalls(page)).deleteGroup.length).toBe(1);
  expect((await readCalls(page)).deleteGroup).toEqual(['grp-new-1']);
  expect((await readCalls(page)).send.length).toBe(0);
  await expect(page.locator('[data-testid="new-session-overlay"]')).toBeVisible();
  health.assertHealthy();
});

test('NSG-E2E-004 建话题失败：删掉刚建的群（不留半建群）+ 中文错误，浮层不关闭', async ({ page }) => {
  const health = attachHealthGuards(page);
  await setupMock(page, { groups: [], topicFail: true });
  await openGroupTab(page);
  await page.locator('[data-testid="ns-ng-admin"]').selectOption(ADMIN.botId);
  await page.locator(`[data-testid="ns-ng-member-${M1.botId}"]`).check();
  await page.locator('[data-testid="ns-ng-message"]').fill('第一句话');
  await page.locator('[data-testid="ns-ng-create"]').click();

  await expect(page.locator('[data-testid="ns-ng-error"]')).toBeVisible();
  await expect.poll(async () => (await readCalls(page)).deleteGroup.length).toBe(1);
  const calls = await readCalls(page);
  expect(calls.createGroup.length).toBe(1);
  expect(calls.deleteGroup, '回滚刚建的群').toEqual(['grp-new-1']);
  expect(calls.send.length, '不进入空会话、不发消息').toBe(0);
  await expect(page.locator('[data-testid="new-session-overlay"]')).toBeVisible();
  health.assertHealthy();
});
