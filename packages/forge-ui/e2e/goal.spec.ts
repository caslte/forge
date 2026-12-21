/**
 * pi-goal 宿主接入 E2E（goal 接入，2026-10-10）。
 *
 * 覆盖三条真实故障的回归（接入前 forge 全都中招）：
 * - E-GOAL-001：状态徽标不渲染。pi-goal 每次状态变化调
 *   `ctx.ui.setStatus("goal", …)`，forge 未传 uiContext ⇒ 落入
 *   `noOpUIContext.setStatus` 空实现 ⇒ 目标在跑但界面毫无迹象。
 * - E-GOAL-002：confirm 弹窗不出现 / 点了没反应。pi-goal 替换未完成目标时
 *   `await ctx.ui.confirm(...)`，no-op 实现恒返回 false ⇒ 静默拒绝。
 *   本条断言「弹窗出现 + 点确定能回填 value:true」。
 * - E-GOAL-003：清除状态行后徽标必须消失。**不能保留旧值** ——
 *   目标已清空却还显示「进行中 12/25」，用户会以为它还在烧 token。
 *
 * 另覆盖运行期健康（参照 askUserQuestion.spec.ts 的 E-CV-028）：
 * 首屏对话区必须渲染 —— GoalDialog/GoalBadge 引入的 TDZ 或模板错误
 * 会连累整个 ConversationView，真机表现为右侧对话区整块空白。
 *
 * 自动化等级：mock-backend（mock-bridge.emit 注入 goal.statusChanged / goal.uiRequested）。
 */
import { test, expect, type Page } from '@playwright/test';
import { attachHealthGuards, expandAllProjects, waitForMock, seedSessions } from './helpers/index';

const SESSION_ID = 'e2e-goal-session';
/** 非本会话 id：用于「只认领自己会话的状态与弹窗」的负向断言 */
const OTHER_SESSION_ID = 'e2e-goal-other';

/** 会话种子（字段名与既有 spec 一致：sessionId 而非 id） */
function mkSession(id: string, alias: string): Record<string, unknown> {
  return {
    sessionId: id,
    projectPath: 'D:/work/aiwork/forge',
    alias,
    status: 'idle',
    lastActiveAt: new Date().toISOString(),
  };
}

/**
 * 打开会话并等首屏稳定。
 *
 * `page.goto` → seedSessions → **reload** → 等树面板：与既有 spec（branchBadge /
 * askUserQuestion）同一范式。reload 不可省 —— seedSessions 只写 mock DB，
 * 不 reload 时会话树不会重建，点不到目标会话。
 */
async function openSession(page: Page): Promise<void> {
  await page.goto('/');
  await waitForMock(page);
  await seedSessions(page, [
    mkSession(SESSION_ID, 'goal 会话'),
    mkSession(OTHER_SESSION_ID, '其它会话'),
  ]);
  await page.reload();
  await waitForMock(page);
  await expect(page.locator('.tree-panel')).toBeVisible();
  // v6.26 起项目文件夹默认收起：不展开则会话行虽在 DOM 里却被折叠容器遮挡，
  // 点击会被 .project-tree 拦截（pointer-events）。与 subagent.spec 同一处置。
  await expandAllProjects(page);
  // 用 .tree-session 定位（与 subagent / conversationHistoryTimeline 同口径）：
  // 全页 getByText 在树展开后会命中多个同名文本节点，点击落点不确定。
  await page.locator('.tree-session', { hasText: 'goal 会话' }).click();
  await waitForMock(page);
}

/** 注入 pi-goal 的状态行（`setStatus("goal", …)` 的等价载荷） */
async function emitStatus(page: Page, text: string | null, sessionId = SESSION_ID): Promise<void> {
  // mock 的 emit 签名是 (sessionId, event, payload)：会话 id 单独传，载荷不再自带 sessionId。
  await page.evaluate(
    ({ sessionId: sid, text: t }) => {
      // emit 是三参数 (sessionId, event, payload)：漏掉 sessionId 位会把事件名
      // 当成会话 id 发出去，通道名错位 ⇒ 订阅端永不触发（且不报错，静默失效）。
      window.__forgeMock!.emit(sid, 'goal.statusChanged', { sessionId: sid, text: t });
    },
    { sessionId, text },
  );
}

/** 注入一个用户裁决请求（confirm / input / editor / select） */
async function emitRequest(
  page: Page,
  kind: 'confirm' | 'input' | 'editor' | 'select',
  extra: { message?: string; options?: string[]; timeoutMs?: number } = {},
  sessionId = SESSION_ID,
): Promise<void> {
  await page.evaluate(
    ({ sessionId: sid, kind: k, message, options, timeoutMs }) => {
      // 同 emitStatus：三参数签名，sessionId 位不可省
      window.__forgeMock!.emit(sid, 'goal.uiRequested', {
        sessionId: sid,
        requestId: `req-${k}-${Date.now()}`,
        kind: k,
        title: 'Replace goal?',
        message: message ?? '当前目标：A\n新目标：B',
        ...(options ? { options } : {}),
        timeoutMs: timeoutMs ?? 600_000,
      });
    },
    { sessionId, kind, message: extra.message, options: extra.options, timeoutMs: extra.timeoutMs },
  );
}

test.describe('goal 状态徽标', () => {
  test.beforeEach(async ({ page }) => {
    await attachHealthGuards(page);
    await openSession(page);
  });

  /**
   * 目标状态现在由**灵动岛的目标行**承载（2026-12-21）。
   *
   * 输入框工具行的运行态状态位（`.goal-chip`）已按用户要求隐藏：
   * `InstructionInput.vue` 给 GoalTools 传 `hide-status-chip`，理由写在 GoalTools 里 ——
   * 岛的目标行已经表达「目标在跑」，输入框里再挂一个「进行中」就是重复。
   * 故本组用例的状态断言一律走岛内目标行；chip 的隐藏本身由 ISLAND-E2E-009 守护。
   */
  const goalRow = (page: Page) => page.locator('.island .irow[data-kind="goal"]');

  test('E-GOAL-001：状态行到达即在岛内出现目标行，显示状态词不显示轮次', async ({ page }) => {
    await emitStatus(page, 'active 3m · automatic 12/25');

    await expect(goalRow(page)).toBeVisible();
    // 运行中显示状态词「进行中」；自动轮次后台计数，界面不展示
    await expect(goalRow(page)).toContainText('进行中');
    await expect(goalRow(page)).not.toContainText('12/25');
    // 输入框侧运行态状态位不再重复出现
    await expect(page.locator('.goal-chip')).toHaveCount(0);
  });

  test('无目标时不渲染目标行与徽标（不占空间）', async ({ page }) => {
    await expect(page.locator('.goal-chip')).toHaveCount(0);
    await expect(page.locator('.island')).toHaveCount(0);
  });

  test('E-GOAL-003：清除状态行后目标行消失（不能保留旧值）', async ({ page }) => {
    await emitStatus(page, 'active 3m · automatic 12/25');
    await expect(goalRow(page)).toBeVisible();

    // pi-goal 在目标清空时调 setStatus("goal", undefined) ⇒ 载荷 text 为 null
    await emitStatus(page, null);
    await expect(goalRow(page)).toHaveCount(0);
    await expect(page.locator('.island')).toHaveCount(0);
  });

  test('需用户介入的终局显示对应状态词（受阻 / 预算用尽）', async ({ page }) => {
    // 岛目标行的状态词来自 parseGoalStatus().label：blocked → 受阻，budget → 预算用尽。
    // 配色由 .rdot[data-state] 决定（岛内圆点），这里只断言用户可见的状态词。
    await emitStatus(page, 'blocked · automatic 12/25');
    await expect(goalRow(page)).toContainText('受阻');

    await emitStatus(page, 'budget 100k/100k · automatic 12/25');
    await expect(goalRow(page)).toContainText('预算用尽');
  });

  test('已完成：终局不残留目标行（R04：complete 不算活跃目标）', async ({ page }) => {
    // R04 修后口径：pi-goal 完成目标后仍保留 complete 状态串，但目标行必须消失，
    // 既不留「永久挂着的条目」，也不把 +→目标入口堵死（P1-1）。
    // 完成结果由 goal_complete 工具卡片呈现，不靠状态位。
    await emitStatus(page, 'complete');
    await expect(goalRow(page)).toHaveCount(0);
    await expect(page.locator('.goal-chip')).toHaveCount(0);
  });

  test('非本会话的状态不被认领（多窗格隔离）', async ({ page }) => {
    await emitStatus(page, 'active 3m · automatic 1/25', OTHER_SESSION_ID);
    await expect(goalRow(page)).toHaveCount(0);
    await expect(page.locator('.island')).toHaveCount(0);
  });
});

test.describe('goal 用户裁决弹窗', () => {
  test.beforeEach(async ({ page }) => {
    await attachHealthGuards(page);
    await openSession(page);
  });

  /**
   * 岛内目标裁决卡（CV-S15：GoalDialog 已移除，裁决请求改由岛内请求行承接）。
   * 请求到达时岛会自动展开该行。
   */
  const reqCard = (page: Page) => page.locator('.island .island-goal-request-card');
  /** 裁决卡里的按钮（岛会重渲染，按文案定位） */
  const act = (page: Page, label: string) => reqCard(page).locator('.act').filter({ hasText: label });

  test('E-GOAL-002a：confirm 请求在岛内渲染请求卡并带对照正文', async ({ page }) => {
    await emitRequest(page, 'confirm');

    const card = reqCard(page);
    await expect(card).toBeVisible();
    await expect(card).toContainText('Replace goal?');
    await expect(card).toContainText('新目标');
    await expect(act(page, '确定')).toBeVisible();
    await expect(act(page, '取消')).toBeVisible();
  });

  test('E-GOAL-002b：点「确定」回填 value=true（不再是恒 false 的静默拒绝）', async ({ page }) => {
    await emitRequest(page, 'confirm');
    await act(page, '确定').click();

    // 回填经 mock-bridge 记录（真实端投回宿主 uiContext 的 Promise）
    const reply = await page.evaluate(() => window.__forgeMock!.getLastGoalUiReply());
    expect(reply).not.toBeNull();
    expect(reply!.value).toBe(true);
    expect(reply!.cancelled).toBe(false);
  });

  test('点「取消」回填 cancelled=true 且请求行消失', async ({ page }) => {
    await emitRequest(page, 'confirm');
    await act(page, '取消').click();

    const reply = await page.evaluate(() => window.__forgeMock!.getLastGoalUiReply());
    expect(reply!.cancelled).toBe(true);
    await expect(page.locator('.island .irow[data-kind="goal-request"]')).toHaveCount(0);
  });

  test('input：空内容禁用提交，有内容后回填文本', async ({ page }) => {
    await emitRequest(page, 'input', { message: 'Goal objective' });
    const card = reqCard(page);
    await expect(card.locator('input.input')).toBeVisible();

    const submit = card.locator('.act.primary');
    await expect(submit).toBeDisabled();

    await card.locator('input.input').fill('把登录页修好');
    await expect(submit).toBeEnabled();
    await submit.click();

    const reply = await page.evaluate(() => window.__forgeMock!.getLastGoalUiReply());
    expect(reply!.value).toBe('把登录页修好');
  });

  test('editor：多行输入形态（pi-goal 用它取目标全文）', async ({ page }) => {
    await emitRequest(page, 'editor', { message: 'Edit goal objective' });
    await expect(reqCard(page).locator('textarea.multiline')).toBeVisible();
  });

  test('select：点候选项回填该项原文', async ({ page }) => {
    await emitRequest(page, 'select', { options: ['Unlimited', '25', '100'] });
    const card = reqCard(page);
    await expect(card.locator('.ask-opt')).toHaveCount(3);

    await card.locator('.ask-opt').filter({ hasText: '25' }).click();
    const reply = await page.evaluate(() => window.__forgeMock!.getLastGoalUiReply());
    expect(reply!.value).toBe('25');
  });

  test('倒计时：<60s 时显示剩余秒数', async ({ page }) => {
    await emitRequest(page, 'confirm', { timeoutMs: 45_000 });
    await expect(reqCard(page).locator('.pmini')).toBeVisible();
    await expect(reqCard(page).locator('.pmini')).toContainText('s');
  });

  test('非本会话的请求不被认领（多窗格隔离）', async ({ page }) => {
    await emitRequest(page, 'confirm', {}, OTHER_SESSION_ID);
    await expect(page.locator('.island .irow[data-kind="goal-request"]')).toHaveCount(0);
  });
});

test('E-GOAL-004 运行期健康：goal 接入后首屏对话区必须渲染', async ({ page }) => {
  await attachHealthGuards(page);
  await openSession(page);

  // 参照 askUserQuestion.spec.ts 的 E-CV-028：组件层没有单测设施，
  // 声明顺序 / 模板引用类错误只能靠浏览器级用例兜住 ——
  // 它们的表现是「左右分栏正常、右侧对话区整块空白」。
  // 选择器用 .conv-view（ConversationView.vue 实际根类名）；旧的 .conversation-view
  // 早已不存在，靠 [class*="conversation"] 模糊匹配也匹配不到 conv-* 前缀。
  await expect(page.locator('.conv-view')).toBeVisible();
  // 输入框必须可用（goal 接入动了 InstructionInput 的徽标区）
  await expect(page.locator('.compose-input').first()).toBeVisible();
});
