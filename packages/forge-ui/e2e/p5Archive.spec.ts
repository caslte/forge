/**
 * FORGE-019 / P5a E2E：完成并归档主流程（mock-backend）。
 *
 * - P5-E2E-001 入口 → 手填结论 → 确认 → 归档 → 只读 → 回群页/继续新话题
 * - P5-E2E-002 1008 保持对话框与 open，改短后再归档成功
 * - P5-E2E-003 归档失败不假归档、可重试
 * - P5-E2E-004 别处已归档（1007）→ 关闭 + 提示 + 刷新为只读
 * - P5-E2E-005 1024 窄窗：归档结论行不压话题头
 * - P5-E2E-006 5000 落盘异常：行内错误 + 重拉校正（不卡在「归档中」）
 *
 * 群记忆单行由 core 的 P5-INT-001（真 store）断言；mock 不写真实 MEMORY.md。
 */
import { test, expect, type Page } from '@playwright/test';
import { attachHealthGuards, waitForMock, seedSessions, seedProjects } from './helpers/index';

const PROJECT = 'C:/works/demo/forge-e2e';

const ADMIN = { botId: 'bot-admin', name: '管理员', role: '管理员', color: '#2563eb', engine: 'pi', model: '', instructions: '' };
const M1 = { botId: 'bot-m1', name: '阿岚', role: '开发', color: '#14b8a6', engine: 'pi', model: '', instructions: '' };
const BOTS = [ADMIN, M1];

const GROUP = {
  groupId: 'grp-p5',
  name: '归档群',
  notice: '',
  adminBotId: ADMIN.botId,
  workDir: 'C:/works/demo/p5',
};

const TOPIC = {
  topicId: 'top-p5',
  groupId: GROUP.groupId,
  sessionId: 'sess-top-p5',
  title: '归档话题',
  objective: '完成并归档',
  participants: [M1.botId],
  state: 'open',
  createdAt: new Date('2026-12-22T00:00:00.000Z').toISOString(),
  archivedAt: null,
  claims: [],
};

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

interface P5State {
  topic: Record<string, unknown> & { topicId: string; sessionId: string; state: string; conclusion?: string | null };
  archiveCalls: Array<{ topicId: string; conclusion?: string }>;
  archiveMode: 'ok' | '1008' | 'fail' | '1007' | '5000';
  /** topic/listTopics 被拉的次数（用于断言 5000 后重拉校正） */
  listCalls: number;
}

/** 打开应用 → 种子数据 → 安装 Bot/群/话题/日志/归档 mock（状态在 window.__p5 里可变）。 */
async function setupArchiveApp(
  page: Page,
  opts?: { archived?: boolean; conclusion?: string | null; log?: unknown[] },
): Promise<void> {
  await page.goto('/');
  await waitForMock(page);
  await seedProjects(page, [{ path: PROJECT, alias: '演示项目', trustState: 'trusted' }]);
  await seedSessions(page, [mkSession(TOPIC.sessionId, TOPIC.title, { topicId: TOPIC.topicId })]);
  await page.reload();
  await expect(page.locator('.tree-panel')).toBeVisible();
  await page.evaluate(
    ({ bots, group, topic, opts }) => {
      const mock = window.__forgeMock!;
      const ok = (data: unknown) => ({ code: 0, message: 'success', data });
      const state: P5State = {
        topic: {
          ...topic,
          state: opts.archived ? 'archived' : 'open',
          archivedAt: opts.archived ? new Date().toISOString() : null,
          conclusion: opts.conclusion ?? null,
        },
        archiveCalls: [],
        archiveMode: 'ok',
        listCalls: 0,
      };
      (window as unknown as { __p5: P5State }).__p5 = state;
      mock.seed('agent/queryAgentList', () =>
        ok([{ engine: 'pi', label: 'pi', available: true, goal: true, todo: true, askUser: true, approval: true, subagents: true }]),
      );
      mock.seed('bot/listBots', () => ok({ bots }));
      mock.seed('group/listGroups', () => ok({ groups: [group] }));
      mock.seed('group/getGroup', () => ok({ group, members: bots }));
      mock.seed('group/getMemory', () => ok({ text: '', mtime: null, chars: 0, cap: 12000 }));
      mock.seed('memory/read', () => ok({ text: '', mtime: null }));
      mock.seed('subagent/queryList', () => ok({ subagents: [] }));
      mock.seed('topic/listTopics', () => {
        state.listCalls += 1;
        return ok({ topics: [{ ...state.topic }] });
      });
      mock.seed('topic/getMessages', (p: Record<string, unknown>) => {
        const all = (opts.log ?? []) as Array<{ seq: number }>;
        const after = Number(p.afterSeq ?? 0);
        const pageItems = all.filter((e) => e.seq > after);
        return ok({
          entries: pageItems,
          nextSeq: pageItems.length > 0 ? pageItems[pageItems.length - 1]!.seq : after,
          hasMore: false,
        });
      });
      mock.seed('topic/archiveTopic', (p: Record<string, unknown>) => {
        state.archiveCalls.push({
          topicId: String(p.topicId ?? ''),
          ...(typeof p.conclusion === 'string' ? { conclusion: p.conclusion } : {}),
        });
        const mode = state.archiveMode;
        if (mode === '1008') return { code: 1008, message: '超长', data: { reason: 'conclusion-too-long' } };
        if (mode === 'fail') return { code: 1009, message: '文件已被改过，请重读后再保存' };
        if (mode === '5000') return { code: 5000, message: '归档失败：disk full' };
        if (mode === '1007') {
          state.topic.state = 'archived';
          state.topic.archivedAt = new Date().toISOString();
          return { code: 1007, message: '该话题已归档，只读' };
        }
        state.topic.state = 'archived';
        state.topic.archivedAt = new Date().toISOString();
        if (typeof p.conclusion === 'string' && p.conclusion !== '') state.topic.conclusion = p.conclusion;
        return ok({ topic: state.topic, sessionId: state.topic.sessionId, memoryAppended: !!p.conclusion });
      });
    },
    { bots: BOTS, group: GROUP, topic: TOPIC, opts: opts ?? {} },
  );
}

async function openTopicPage(page: Page, archived = false): Promise<void> {
  await page.locator('[data-test="bot-org-entry"]').click();
  await page.locator('[data-test="nav-groups"]').click();
  await page.locator(`[data-test="group-row-${GROUP.groupId}"]`).click();
  const row = archived
    ? page.locator(`[data-test="topic-row-archived-${TOPIC.topicId}"]`)
    : page.locator(`[data-test="topic-row-${TOPIC.topicId}"]`);
  await row.click();
  await expect(page.locator('[data-test="topic-head"]')).toBeVisible();
}

async function setArchiveMode(page: Page, mode: P5State['archiveMode']): Promise<void> {
  await page.evaluate((m) => {
    (window as unknown as { __p5: P5State }).__p5.archiveMode = m;
  }, mode);
}

async function archiveCalls(page: Page): Promise<Array<{ topicId: string; conclusion?: string }>> {
  return page.evaluate(() => (window as unknown as { __p5: P5State }).__p5.archiveCalls);
}

test('P5-E2E-001 完成并归档：手填结论 → 确认 → 只读 → 回群页 → 继续新话题', async ({ page }) => {
  const guards = attachHealthGuards(page);
  await setupArchiveApp(page);
  await openTopicPage(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('[data-test="topic-archive"]').click();
  await expect(page.locator('[data-test="archive-dialog"]')).toBeVisible();
  await page.screenshot({ path: 'test-results/p5-archive-1440.png' });
  await expect(page.locator('[data-test="archive-conclusion"]')).toHaveValue('');
  await page.locator('[data-test="archive-conclusion"]').fill('结论一\n补充一句');
  await page.locator('[data-test="archive-confirm"]').click();
  await expect(page.locator('[data-test="archive-done"]')).toBeVisible();
  const calls = await archiveCalls(page);
  expect(calls).toEqual([{ topicId: TOPIC.topicId, conclusion: '结论一\n补充一句' }]);
  // 继续新话题：回群页并直接打开建话题框（不自动新建、不预填）
  await page.locator('[data-test="archive-next"]').click();
  await expect(page.locator('[data-test="group-page"]')).toBeVisible();
  await expect(page.locator('[data-test="topic-title"]')).toBeVisible();
  await expect(page.locator('[data-test="topic-title"]')).toHaveValue('');
  await page.locator('.overlay .dialog-close').click();
  // 回群页：话题进「已归档」列表
  await expect(page.locator(`[data-test="topic-row-archived-${TOPIC.topicId}"]`)).toBeVisible();
  // 已归档话题只读 + 结论可回看
  await page.locator(`[data-test="topic-row-archived-${TOPIC.topicId}"]`).click();
  await expect(page.locator('[data-test="topic-state"]')).toContainText('已归档');
  await expect(page.locator('[data-test="topic-conclusion"]')).toContainText('结论一');
  await expect(page.locator('[data-test="topic-archive"]')).toHaveAttribute('aria-disabled', 'true');
  // 只读态：输入禁用 + 只读条
  await expect(page.locator('[data-test="readonly-banner"]')).toBeVisible();
  await expect(page.locator('[data-test="instruction-input"]')).toBeDisabled();
  guards.assertHealthy();
});

test('P5-E2E-002 1008：保持对话框与 open，改短后再归档成功', async ({ page }) => {
  const guards = attachHealthGuards(page);
  await setupArchiveApp(page);
  await openTopicPage(page);
  await page.locator('[data-test="topic-archive"]').click();
  await setArchiveMode(page, '1008');
  await page.locator('[data-test="archive-conclusion"]').fill('太长'.repeat(200));
  await page.locator('[data-test="archive-confirm"]').click();
  await expect(page.locator('[data-test="archive-error"]')).toContainText('300');
  await expect(page.locator('[data-test="topic-state"]')).toContainText('进行中');
  await setArchiveMode(page, 'ok');
  await page.locator('[data-test="archive-conclusion"]').fill('改短后的结论');
  await page.locator('[data-test="archive-confirm"]').click();
  await expect(page.locator('[data-test="archive-done"]')).toBeVisible();
  guards.assertHealthy();
});

test('P5-E2E-003 归档失败：不假归档，可重试成功', async ({ page }) => {
  const guards = attachHealthGuards(page);
  await setupArchiveApp(page);
  await openTopicPage(page);
  await page.locator('[data-test="topic-archive"]').click();
  await setArchiveMode(page, 'fail');
  await page.locator('[data-test="archive-conclusion"]').fill('结论');
  await page.locator('[data-test="archive-confirm"]').click();
  await expect(page.locator('[data-test="archive-error"]')).toBeVisible();
  await expect(page.locator('[data-test="topic-state"]')).toContainText('进行中');
  await setArchiveMode(page, 'ok');
  await page.locator('[data-test="archive-confirm"]').click();
  await expect(page.locator('[data-test="archive-done"]')).toBeVisible();
  guards.assertHealthy();
});

test('P5-E2E-004 别处已归档（1007）：关闭 + 提示 + 刷新为只读', async ({ page }) => {
  const guards = attachHealthGuards(page);
  await setupArchiveApp(page);
  await openTopicPage(page);
  await page.locator('[data-test="topic-archive"]').click();
  await setArchiveMode(page, '1007');
  await page.locator('[data-test="archive-confirm"]').click();
  await expect(page.locator('.toast')).toContainText('已在别处归档');
  await expect(page.locator('[data-test="archive-dialog"]')).toHaveCount(0);
  await expect(page.locator('[data-test="topic-state"]')).toContainText('已归档');
  guards.assertHealthy();
});

test('P5-E2E-005 1024 窄窗：归档结论行不压话题头', async ({ page }) => {
  const guards = attachHealthGuards(page);
  await setupArchiveApp(page, { archived: true, conclusion: '这是一个很长的归档结论 '.repeat(8), log: [] });
  await openTopicPage(page, true);
  await expect(page.locator('[data-test="topic-conclusion"]')).toBeVisible();
  await expect(page.locator('.conv-hero')).toBeVisible();
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.waitForTimeout(300);
  const gap = await page.evaluate(() => {
    const head = document.querySelector<HTMLElement>('[data-test="topic-head"]');
    const hero = document.querySelector<HTMLElement>('.conv-hero');
    if (!head || !hero) return null;
    const hr = head.getBoundingClientRect();
    const gr = hero.getBoundingClientRect();
    return Math.round(gr.y - (hr.y + hr.height));
  });
  expect(gap, '1024 下字标顶边必须在话题头底边之下').not.toBeNull();
  expect(gap!).toBeGreaterThanOrEqual(0);
  await page.screenshot({ path: 'test-results/p5-archive-1024.png' });
  guards.assertHealthy();
});

test('P5-E2E-006 5000 落盘异常：行内错误 + 重拉校正（不卡在「归档中」）', async ({ page }) => {
  const guards = attachHealthGuards(page);
  await setupArchiveApp(page);
  await openTopicPage(page);
  await page.locator('[data-test="topic-archive"]').click();
  await setArchiveMode(page, '5000');
  const before = await page.evaluate(() => (window as unknown as { __p5: P5State }).__p5.listCalls);
  await page.locator('[data-test="archive-conclusion"]').fill('结论');
  await page.locator('[data-test="archive-confirm"]').click();
  // 行内错误，不是卡死
  await expect(page.locator('[data-test="archive-error"]')).toBeVisible();
  await expect(page.locator('[data-test="archive-archiving"]')).toHaveCount(0);
  await expect(page.locator('[data-test="topic-state"]')).toContainText('进行中');
  // 重拉话题校正：listTopics 被再拉一次
  await expect
    .poll(async () => (await page.evaluate(() => (window as unknown as { __p5: P5State }).__p5.listCalls)) > before)
    .toBe(true);
  guards.assertHealthy();
});
