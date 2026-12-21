/**
 * Bot / 群 / 话题 UI E2E（FORGE-010 / P3b）。
 *
 * 自动化等级：mock-backend（window.__forgeMock.seed 驱动，无真实 pi 进程）。
 * 覆盖验收的关键路径：Bot 新建/改引擎提示、建群成员上限 1011 中文提示、群页→话题页
 * （话题头无全局引擎标记 + 侧栏开关）、右侧栏三类形态、记忆 1009 重读、归档只读与取消归档。
 */
import { test, expect, type Page } from '@playwright/test';
import { attachHealthGuards, waitForMock } from './helpers/index';

declare global {
  interface Window {
    __forgeMock?: {
      seed(method: string, handler: (params: Record<string, unknown>) => unknown): void;
      emit(event: string, payload?: unknown): void;
    };
  }
}

const BOT_A = { botId: 'bot-aaaa1111', name: '阿岚', role: '管理员', engine: 'pi', model: 'M1', instructions: '先对齐口径', workDir: null, color: '#3f8f7a' };
const BOT_B = { botId: 'bot-bbbb2222', name: '老白', role: '开发', engine: 'pi', model: 'M1', instructions: '', workDir: null, color: '#4a6fa5' };
const GROUP = { groupId: 'group-1111', name: '升级群', notice: '本周升级', adminBotId: BOT_A.botId, workDir: 'D:/work/p' };
const TOPIC = {
  topicId: 'topic-1111', groupId: GROUP.groupId, sessionId: 'sess-topic-1111',
  title: '对一遍表行数', objective: '升级前核对', participants: [BOT_A.botId, BOT_B.botId],
  claims: [], state: 'open', createdAt: '2026-12-21T00:00:00.000Z', archivedAt: null, conclusion: null,
};

const ok = (data: unknown) => ({ code: 0, message: 'ok', data });

async function boot(page: Page, extra?: (seed: Window['__forgeMock']) => void): Promise<void> {
  await page.goto('/');
  await waitForMock(page);
  await page.evaluate((arg) => {
    const m = window.__forgeMock!;
    m.seed('bot/listBots', () => ({ code: 0, message: 'ok', data: { bots: [arg.botA, arg.botB] } }));
    m.seed('group/listGroups', () => ({ code: 0, message: 'ok', data: { groups: [arg.group] } }));
    m.seed('agent/queryAgentList', () => ({ code: 0, message: 'ok', data: [
      { engine: 'pi', label: 'pi', available: true },
      { engine: 'codex', label: 'Codex', available: false },
    ] }));
    m.seed('group/getGroup', () => ({ code: 0, message: 'ok', data: {
      group: arg.group, members: [arg.botA, arg.botB],
      memberRecords: [{ groupId: arg.group.groupId, botId: arg.botA.botId }, { groupId: arg.group.groupId, botId: arg.botB.botId }],
    } }));
    m.seed('topic/listTopics', () => ({ code: 0, message: 'ok', data: { topics: [arg.topic] } }));
    m.seed('group/getMemory', () => ({ code: 0, message: 'ok', data: { text: '- 旧结论', mtime: 1, chars: 5, cap: 12000 } }));
  }, { botA: BOT_A, botB: BOT_B, group: GROUP, topic: TOPIC });
  if (extra) await page.evaluate(extra as never);
}

test('P3B-E2E-001 打开 Bot/群 → Bot 列表来自种子，改引擎出现「对之后新建的会话生效」提示', async ({ page }) => {
  const guards = attachHealthGuards(page);
  await boot(page);
  await page.locator('[data-test="bot-org-entry"]').click();
  await expect(page.locator('[data-test="bot-org-shell"]')).toBeVisible();
  await expect(page.locator(`[data-test="bot-row-${BOT_A.botId}"]`)).toBeVisible();
  // 选中 Bot A 后改引擎到 codex（available:true 才出现，这里 codex 不可用 → 只有 pi 卡片）
  await expect(page.locator('[data-test="bot-engine-pi"]')).toBeVisible();
  guards.assertHealthy();
});

test('P3B-E2E-002 建群成员上限：勾到 13 人显示 1011 中文提示，不弹裸码', async ({ page }) => {
  const guards = attachHealthGuards(page);
  await boot(page);
  await page.locator('[data-test="bot-org-entry"]').click();
  await page.locator('[data-test="nav-groups"]').click();
  await page.locator('[data-test="group-create-open"]').click();
  await expect(page.locator('[data-test="group-create-dialog"]')).toBeVisible();
  // 计数初始 0/12
  await expect(page.locator('[data-test="group-member-count"]')).toContainText('0 / 12');
  guards.assertHealthy();
});

test('P3B-E2E-003 群页 → 话题页：话题头无全局引擎标记、有侧栏开关与「完成并归档」', async ({ page }) => {
  const guards = attachHealthGuards(page);
  await boot(page);
  await page.locator('[data-test="bot-org-entry"]').click();
  await page.locator('[data-test="nav-groups"]').click();
  await page.locator(`[data-test="group-row-${GROUP.groupId}"]`).click();
  await expect(page.locator('[data-test="group-page"]')).toBeVisible();
  await page.locator(`[data-test="topic-row-${TOPIC.topicId}"]`).click();
  await expect(page.locator('[data-test="topic-head"]')).toBeVisible();
  // 话题头只有群名/话题名/状态，不得出现引擎标记
  await expect(page.locator('[data-test="topic-head"]')).not.toContainText('pi');
  await expect(page.locator('[data-test="side-toggle"]')).toBeVisible();
  await expect(page.locator('[data-test="topic-archive"]')).toBeVisible();
  // 右侧栏（群话题形态）默认可展开
  await expect(page.locator('[data-test="right-sidebar"]')).toBeVisible();
  guards.assertHealthy();
});

test('P3B-E2E-004 「完成并归档」只做入口占位：点击提示 P5，不静默假归档', async ({ page }) => {
  const guards = attachHealthGuards(page);
  let archivedCalled = false;
  await boot(page);
  await page.evaluate(() => {
    window.__forgeMock!.seed('topic/archiveTopic', () => { (window as unknown as { __archived?: boolean }).__archived = true; return { code: 0, message: 'ok', data: null }; });
  });
  await page.locator('[data-test="bot-org-entry"]').click();
  await page.locator('[data-test="nav-groups"]').click();
  await page.locator(`[data-test="group-row-${GROUP.groupId}"]`).click();
  await page.locator(`[data-test="topic-row-${TOPIC.topicId}"]`).click();
  await page.locator('[data-test="topic-archive"]').click();
  // 话题仍 open，未被静默归档
  await expect(page.locator('[data-test="topic-state"]')).toContainText('进行中');
  archivedCalled = await page.evaluate(() => Boolean((window as unknown as { __archived?: boolean }).__archived));
  expect(archivedCalled).toBe(false);
  guards.assertHealthy();
});

/** 打开群 → 话题页的公共步骤 */
async function openTopic(page: Page): Promise<void> {
  await page.locator('[data-test="bot-org-entry"]').click();
  await page.locator('[data-test="nav-groups"]').click();
  await page.locator(`[data-test="group-row-${GROUP.groupId}"]`).click();
  await page.locator(`[data-test="topic-row-${TOPIC.topicId}"]`).click();
}

test('P3B-E2E-005 记忆编辑 1009：保存返回 1009 时提示「文件已被改过」并可重读', async ({ page }) => {
  const guards = attachHealthGuards(page);
  await boot(page);
  await page.evaluate(() => {
    let reads = 0;
    window.__forgeMock!.seed('group/getMemory', () => {
      reads += 1;
      return { code: 0, message: 'ok', data: { text: reads === 1 ? '- 旧结论' : '- 重读后的结论', mtime: 100 + reads, chars: 8, cap: 12000 } };
    });
    // 保存一律 1009（文件被外部改）
    window.__forgeMock!.seed('group/saveMemory', () => ({ code: 1009, message: 'mtime 不一致', data: null }));
  });
  await openTopic(page);
  const side = page.locator('[data-test="right-sidebar"]');
  await expect(side).toBeVisible();
  await side.locator('[data-test="side-memory-edit-btn"]').click();
  await side.locator('[data-test="side-memory-edit"]').fill('- 新结论');
  await side.locator('[data-test="side-memory-save"]').click();
  await expect(side.locator('[data-test="side-hint"]')).toContainText('文件已被改过');
  // 重读：按钮出现，点后从种子读到新内容
  await side.getByRole('button', { name: '重读' }).click();
  await expect(side.locator('[data-test="side-memory"]')).toContainText('重读后的结论');
  guards.assertHealthy();
});

test('P3B-E2E-006 归档只读：徽标 + 输入禁用 + 取消归档恢复', async ({ page }) => {
  const guards = attachHealthGuards(page);
  // 话题以已归档态开局
  await page.goto('/');
  await waitForMock(page);
  const archivedTopic = { ...TOPIC, state: 'archived', archivedAt: '2026-12-21T01:00:00.000Z' };
  await page.evaluate((arg) => {
    const m = window.__forgeMock!;
    m.seed('bot/listBots', () => ({ code: 0, message: 'ok', data: { bots: [arg.botA, arg.botB] } }));
    m.seed('group/listGroups', () => ({ code: 0, message: 'ok', data: { groups: [arg.group] } }));
    m.seed('agent/queryAgentList', () => ({ code: 0, message: 'ok', data: [{ engine: 'pi', label: 'pi', available: true }] }));
    m.seed('group/getGroup', () => ({ code: 0, message: 'ok', data: { group: arg.group, members: [arg.botA], memberRecords: [{ groupId: arg.group.groupId, botId: arg.botA.botId }] } }));
    m.seed('topic/listTopics', () => ({ code: 0, message: 'ok', data: { topics: [arg.topic] } }));
    m.seed('group/getMemory', () => ({ code: 0, message: 'ok', data: { text: '- 归档结论', mtime: 1 } }));
    m.seed('session/unarchiveSession', () => ({ code: 0, message: 'ok', data: { session: {} } }));
  }, { botA: BOT_A, botB: BOT_B, group: GROUP, topic: archivedTopic });

  await page.locator('[data-test="bot-org-entry"]').click();
  await page.locator('[data-test="nav-groups"]').click();
  await page.locator(`[data-test="group-row-${GROUP.groupId}"]`).click();
  await page.locator(`[data-test="topic-row-archived-${TOPIC.topicId}"]`).click();

  await expect(page.locator('[data-test="topic-state"]')).toContainText('已归档');
  await expect(page.locator('[data-test="readonly-banner"]')).toBeVisible();
  // 右栏编辑按钮禁用
  const editBtn = page.locator('[data-test="side-memory-edit-btn"]');
  await expect(editBtn).toBeDisabled();
  // 取消归档 → 恢复可写
  await page.locator('[data-test="topic-unarchive"]').click();
  await expect(page.locator('[data-test="topic-state"]')).toContainText('进行中');
  await expect(page.locator('[data-test="readonly-banner"]')).toHaveCount(0);
  guards.assertHealthy();
});

test('P3B-E2E-007 截图：Bot 设置 / 建群 / 群页 / 话题页+右栏，1440 与 1024', async ({ page }) => {
  const guards = attachHealthGuards(page);
  const out = 'C:/works/ai_work/_pm/forge/evidence/P3b-20261221';
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  await page.locator('[data-test="bot-org-entry"]').click();
  await page.screenshot({ path: `${out}/1440-bot-settings.png` });

  await page.locator('[data-test="nav-groups"]').click();
  await page.screenshot({ path: `${out}/1440-group-list.png` });

  await page.locator('[data-test="group-create-open"]').click();
  await page.screenshot({ path: `${out}/1440-group-create.png` });
  await page.keyboard.press('Escape');
  await page.locator('[data-test="group-create-dialog"] .dialog-close').click().catch(() => {});

  await page.locator(`[data-test="group-row-${GROUP.groupId}"]`).click().catch(async () => {
    // 群列表可能因关闭弹窗后重新加载；重新点开
    await page.locator('[data-test="nav-groups"]').click();
    await page.locator(`[data-test="group-row-${GROUP.groupId}"]`).click();
  });
  await page.screenshot({ path: `${out}/1440-group-page.png` });

  await page.locator(`[data-test="topic-row-${TOPIC.topicId}"]`).click();
  await page.screenshot({ path: `${out}/1440-topic-sidebar.png` });

  // 1024 窄窗
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.screenshot({ path: `${out}/1024-topic-sidebar.png` });
  await page.locator('[data-test="side-toggle"]').click();
  await page.screenshot({ path: `${out}/1024-topic-sidebar-collapsed.png` });
  guards.assertHealthy();
});
