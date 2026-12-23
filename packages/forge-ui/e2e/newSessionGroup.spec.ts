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
 * - NSG-E2E-007 D-01：createGroup 发 group.changed 使 hasGroups 翻真时，浮层仍立即关闭并进话题。
 * - NSG-E2E-008 D-01：无项目时工作目录留空不报「工作目录不能为空」，省略 workDir 提交。
 * - NSG-E2E-009 D-06/D-07：会话列表直达群话题，右栏成员=全组成员、@ 候选=participants∩群成员且不含管理员。
 */
import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { attachHealthGuards, waitForMock, seedSessions, seedProjects } from './helpers/index';

/** 浏览器实操证据（截图）落 PM 证据目录：test-results 每次跑会被清 */
const EVIDENCE = 'C:\\works\\ai_work\\_pm\\forge\\evidence\\FORGE-022-20261223';
/** FORGE-024 新增用例的截图目录（不复用 FORGE-022 的历史证据） */
const EVIDENCE_024 = 'C:\\works\\ai_work\\_pm\\forge\\evidence\\FORGE-024-20261223';
fs.mkdirSync(EVIDENCE, { recursive: true });
fs.mkdirSync(EVIDENCE_024, { recursive: true });

const PROJECT = 'C:/works/demo/forge-e2e';

const ADMIN = { botId: 'bot-admin', name: '管理员', role: '管理员', color: '#2563eb', engine: 'pi' };
const M1 = { botId: 'bot-m1', name: '阿岚', role: '开发', color: '#14b8a6', engine: 'pi' };
const M2 = { botId: 'bot-m2', name: '小周', role: '测试', color: '#f59e0b', engine: 'pi' };
const OUTSIDER = { botId: 'bot-out', name: '编外', role: '外部', color: '#888888', engine: 'pi' };
const BOTS = [ADMIN, M1, M2, OUTSIDER];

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
    /** 无注册项目（D-01 无项目边界） */
    noProjects?: boolean;
    /** createGroup 后发 group.changed（复现真实 groupMethods.ts:78 的 D-01 根因） */
    emitGroupChanged?: boolean;
    /** 群 → 成员 botId 列表（group/getGroup 真口径） */
    groupMembers?: Record<string, string[]>;
    /** createTopic 延迟返回：给 group.changed → loadBotOrg 的卸载留出真实时间窗 */
    topicDelayMs?: number;
  } = {},
): Promise<void> {
  await page.goto('/');
  await waitForMock(page);
  await seedProjects(
    page,
    opts.noProjects ? [] : [{ path: PROJECT, alias: '演示项目', trustState: 'trusted' }],
  );
  await seedSessions(page, [mkSession('sess-existing', '已有会话')]);
  await page.reload();
  await expect(page.locator('.tree-panel')).toBeVisible();

  await page.evaluate(
    ({ bots, groups: initialGroups, topics: initialTopics, topicFail, topicReject, sendDelayMs, emitGroupChanged, groupMembers, topicDelayMs }) => {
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
      mock.seed('group/listGroups', () =>
        // 每次返回新数组（真实 IPC 会反序列化成新对象）：原地 push 不会触发 Vue 更新
        ok({ groups: groups.map((g) => ({ ...g })) }),
      );
      mock.seed('group/getGroup', (p: Record<string, unknown>) => {
        const group = groups.find((g) => g.groupId === p.groupId) ?? null;
        const ids = groupMembers?.[String(p.groupId ?? '')] as string[] | undefined;
        const members = ids === undefined ? bots : bots.filter((b: { botId: string }) => ids.includes(b.botId));
        return ok({ group, members });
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
        if (emitGroupChanged) mock.emitGlobal('group.changed', {});
        return ok({ group, members: bots });
      });
      mock.seed('group/deleteGroup', (p: Record<string, unknown>) => {
        calls.deleteGroup.push(String(p.groupId ?? ''));
        return ok(null);
      });
      mock.seed('topic/createTopic', async (p: Record<string, unknown>) => {
        calls.createTopic.push({ ...p });
        // 真实建话题有落盘耗时：延迟返回，让 group.changed → loadBotOrg 的重渲染先发生
        if (topicDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, topicDelayMs));
        if (topicReject) throw new Error('IPC 通道断开');
        if (topicFail) return { code: 1002, message: '群不存在或已被删除', data: null };
        const list = mock.getSessions() as Array<Record<string, unknown>>;
        const id = `topic-session-${Math.random().toString(36).slice(2, 9)}`;
        const topicId = `top-${Math.random().toString(36).slice(2, 7)}`;
        calls.topicSession = id;
        topics.push({
          topicId,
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
            topicId,
            engine: 'pi',
            archivedAt: null,
          },
        ]);
        return ok({ topic: { topicId }, sessionId: id });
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
      emitGroupChanged: opts.emitGroupChanged === true,
      groupMembers: opts.groupMembers ?? null,
      topicDelayMs: opts.topicDelayMs ?? 0,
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

test('NSG-E2E-007 D-01：createGroup 触发 group.changed（hasGroups 翻真）也不卸载就地分支，浮层立即关闭', async ({ page }) => {
  const health = attachHealthGuards(page);
  // 复现真实 groupMethods.ts:78：建群后发 group.changed → App.loadBotOrg 把 botOrgGroups 填非空
  await setupMock(page, { groups: [], emitGroupChanged: true, topicDelayMs: 400 });
  await page.setViewportSize({ width: 1440, height: 900 });
  await openGroupTab(page);
  await page.locator('[data-testid="ns-ng-admin"]').selectOption(ADMIN.botId);
  await page.locator(`[data-testid="ns-ng-member-${M1.botId}"]`).check();
  await page.locator('[data-testid="ns-ng-message"]').fill('一步拉群不卡浮层');
  const start = Date.now();
  await page.locator('[data-testid="ns-ng-create"]').click();

  // group.changed 到达后 groups 非空，但就地分支必须保持挂载直到 created 发出
  await expect.poll(async () => (await readCalls(page)).createTopic.length).toBe(1);
  await expect(page.locator('[data-testid="new-session-overlay"]')).toHaveCount(0, { timeout: 1000 });
  expect(Date.now() - start, '成功后 1s 内关浮层').toBeLessThan(1000);
  await expect(page.locator('.conv-view')).toBeVisible();
  await page.screenshot({ path: path.join(EVIDENCE_024, 'nsg-d01-after-create.png') });
  health.assertHealthy();
});

test('NSG-E2E-008 D-01：无项目时工作目录留空不报错，省略 workDir 提交（服务端回落自由工作区）', async ({ page }) => {
  const health = attachHealthGuards(page);
  await setupMock(page, { groups: [], noProjects: true });
  await openGroupTab(page);
  await page.locator('[data-testid="ns-ng-admin"]').selectOption(ADMIN.botId);
  await page.locator(`[data-testid="ns-ng-member-${M1.botId}"]`).check();
  await page.locator('[data-testid="ns-ng-message"]').fill('无项目也能建群');
  await expect(page.locator('[data-testid="ns-ng-workdir"]')).toHaveValue('');
  await page.locator('[data-testid="ns-ng-create"]').click();

  await expect.poll(async () => (await readCalls(page)).createGroup.length).toBe(1);
  const call = (await readCalls(page)).createGroup[0]!;
  expect(call.workDir, '无项目时不传 workDir，由服务端取自由工作区默认').toBeUndefined();
  await expect(page.locator('[data-testid="ns-ng-error"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="new-session-overlay"]')).toHaveCount(0, { timeout: 1000 });
  health.assertHealthy();
});

test('NSG-E2E-009 D-06/D-07：直达群话题右栏成员=全组成员、@ 候选=participants∩群成员且不含管理员', async ({ page }) => {
  const health = attachHealthGuards(page);
  await setupMock(page, {
    groups: [GROUP],
    // 群成员 = 管理员/阿岚/小周；编外不在群里（@ 候选应被群成员集合过滤掉）
    groupMembers: { [GROUP.groupId]: [ADMIN.botId, M1.botId, M2.botId] },
  });
  // 已有群 → 选群建话题，进入后走 App 会话列表直达路径（非 BotOrgShell）
  await openGroupTab(page);
  await page.locator('[data-testid="ns-group"]').selectOption(GROUP.groupId);
  await page.locator('[data-testid="ns-topic-title"]').fill('直达话题');
  await page.locator('[data-testid="ns-topic-objective"]').fill('验证右栏与 @ 候选');
  await page.locator('[data-testid="ns-create"]').click();
  await expect(page.locator('[data-testid="new-session-overlay"]')).toHaveCount(0);
  await expect(page.locator('.conv-view')).toBeVisible();
  // App 直达路径的右栏默认收起：点重开入口再断言
  await page.locator('[data-test="right-sidebar-toggle"]').click();

  const side = page.locator('[data-test="right-sidebar"]');
  await expect(side).toHaveAttribute('data-kind', 'group-topic');
  await expect(side.locator('[data-test="side-members"] .member-row')).toHaveCount(3);
  await expect(side.locator('[data-test="side-members"]')).not.toContainText('编外');

  const input = page.locator('[data-test="instruction-input"]');
  await input.fill('@');
  await expect(page.locator('[data-test="mention-menu"]')).toBeVisible();
  await expect(page.locator(`[data-test="mention-item-${M1.botId}"]`)).toHaveCount(1);
  await expect(page.locator(`[data-test="mention-item-${M2.botId}"]`)).toHaveCount(1);
  await expect(page.locator(`[data-test="mention-item-${ADMIN.botId}"]`), '管理员不列').toHaveCount(0);
  await expect(page.locator(`[data-test="mention-item-${OUTSIDER.botId}"]`), '非群成员不列').toHaveCount(0);
  await page.screenshot({ path: path.join(EVIDENCE_024, 'nsg-d06-d07-direct-topic.png') });
  health.assertHealthy();
});
