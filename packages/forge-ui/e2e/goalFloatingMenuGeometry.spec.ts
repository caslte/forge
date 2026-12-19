/**
 * 目标浮窗 / 抽屉几何 E2E（goal 接入 2026-11-03；CV-S15 抽屉 2026-12-18）。
 *
 * 守的不是某个魔法像素，而是**浮窗与输入框之间的关系**：
 *
 * - 「+」浮窗底边贴在输入框卡片（.compose-box）**上沿外侧**，不压进卡片；
 * - 浮窗与输入区（textarea 矩形）**零相交** —— 用户正在写的字不会被盖住；
 * - 这段间隙**不随输入框高度漂移**（静息 / 正文自动增高 / 手动拖高 三态一致）；
 * - 浮窗左沿与触发器（「+」圆钮）左沿对齐，不飘到别处；
 * - 浮窗完整落在视口内。
 *
 * CV-S15 起点状态位打开的是右侧抽屉（PRD「点状态位打开右侧抽屉」），
 * 原状态位浮窗的几何断言同步改为抽屉不变量：抽屉只覆盖消息区、
 * 不遮挡输入框、不出视口、不开合时产生横向溢出。
 *
 * 自动化等级：mock-backend（window.__forgeMock.emit 注入 goal.statusChanged）。
 */
import { test, expect, type Page } from '@playwright/test';
import { attachHealthGuards, waitForMock, seedSessions, seedHistory, expandAllProjects } from './helpers/index';

const SESSION_ID = 'e2e-goal-float-geom-session';
const ALIAS = '浮窗几何验收';

/** 浮窗底边与输入框卡片上沿之间的允许间隙带（px）。
 *  下界 0：浮窗不得压进卡片（负值 = 盖住输入区）；
 *  上界 24：不能飘太远（旧实现 152px 被用户判"不用浮这么高"）。 */
const GAP_MIN = 0;
const GAP_MAX = 24;

/** 水平锚定容差（px） */
const ALIGN_TOLERANCE = 2;

interface Rect {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
}

interface Geometry {
  viewport: { w: number; h: number };
  /** 浮窗（浮窗没开时为 null —— 量卡片高度时用得到） */
  menu: Rect | null;
  /** 触发器（「+」圆钮） */
  trigger: Rect;
  /** 输入框卡片 */
  box: Rect;
  /** 输入区（textarea） */
  input: Rect;
  /** 浮窗底边到卡片上沿的间隙（正 = 浮窗在卡片外侧） */
  gap: number;
}

/** 会话种子（字段名与既有 spec 一致：sessionId 而非 id） */
function mkSession(): Record<string, unknown> {
  return {
    sessionId: SESSION_ID,
    projectPath: 'D:/work/aiwork/forge',
    alias: ALIAS,
    status: 'idle',
    lastActiveAt: new Date().toISOString(),
  };
}

/**
 * 打开会话并等首屏稳定。
 *
 * `page.goto` → seedSessions → **reload** → 等树面板：与既有 spec 同一范式。
 * reload 不可省 —— seedSessions 只写 mock DB，不 reload 时会话树不会重建。
 */
async function openSession(page: Page): Promise<void> {
  await page.goto('/');
  await waitForMock(page);
  await seedSessions(page, [mkSession()]);
  // 一条历史消息：避免空会话的 hero 态把输入框浮到消息区中央，与抽屉底部操作区重叠。
  await seedHistory(page, SESSION_ID, [
    { id: 'm1', role: 'user', content: '开始一个目标', ts: '2026-12-18T01:00:00.000Z' },
  ]);
  await page.reload();
  await waitForMock(page);
  await expect(page.locator('.tree-panel')).toBeVisible();
  // v6.26 起项目组默认收起：先展开再点会话
  await expandAllProjects(page);
  await page.getByText(ALIAS, { exact: true }).click();
  await expect(page.locator('.compose-box')).toBeVisible();
  // 目标状态到达 → 工具行出现可取消标记（GoalTools.showChip）
  // mock 的 emit 签名是 (sessionId, event, payload)：会话 id 单独传。
  await page.evaluate((sid) => {
    window.__forgeMock!.emit(sid, 'goal.statusChanged', { text: 'active 3m · automatic 12/25' });
  }, SESSION_ID);
  await expect(page.locator('.goal-chip')).toBeVisible();
}

/**
 * 量一次浮窗几何。
 *
 * 参照盒取**触发器所在的那张卡片**（trigger.closest('.compose-box')），
 * 不用 document.querySelector('.compose-box')：多窗格并排时页面里有多个
 * 输入框卡片，取全局第一个会量到另一个窗格的卡片，几何断言就成了假账。
 */
async function measure(page: Page, menuSelector: string, triggerSelector: string): Promise<Geometry> {
  return page.evaluate(
    ({ menuSel, triggerSel }) => {
      const rect = (el: Element | null): Rect | null => {
        if (!el) return null;
        const b = el.getBoundingClientRect();
        return {
          top: b.top,
          bottom: b.bottom,
          left: b.left,
          right: b.right,
          width: b.width,
          height: b.height,
        };
      };
      const trigger = document.querySelector(triggerSel);
      const box = trigger?.closest('.compose-box');
      const input = box?.querySelector('.compose-input');
      const menu = document.querySelector(menuSel);
      if (!trigger || !box || !input) {
        throw new Error(
          `量不到浮窗几何：trigger=${!!trigger} box=${!!box} input=${!!input}`,
        );
      }
      const b = rect(box)!;
      const m = menu ? rect(menu)! : null;
      return {
        viewport: { w: window.innerWidth, h: window.innerHeight },
        menu: m,
        trigger: rect(trigger)!,
        box: b,
        input: rect(input)!,
        gap: m === null ? Number.NaN : b.top - m.bottom,
      };
    },
    { menuSel: menuSelector, triggerSel: triggerSelector },
  );
}

/** 几何不变量：贴卡片外侧 / 不压输入区 / 锚在触发器上 / 不出视口 */
function assertGeometry(g: Geometry, label: string): void {
  expect(g.menu, `${label}：浮窗未渲染`).not.toBeNull();
  const menu = g.menu!;

  // 1) 贴在卡片上沿外侧，且不飘太远
  expect(g.gap, `${label}：浮窗底边应在输入框卡片上沿外侧`).toBeGreaterThanOrEqual(GAP_MIN);
  expect(g.gap, `${label}：浮窗不应飘离输入框卡片太远`).toBeLessThanOrEqual(GAP_MAX);

  // 2) 与输入区（textarea）矩形零相交 —— 用户正在写的字不被盖住
  const overlap =
    menu.left < g.input.right &&
    menu.right > g.input.left &&
    menu.top < g.input.bottom &&
    menu.bottom > g.input.top;
  expect(overlap, `${label}：浮窗压住了输入区`).toBe(false);

  // 3) 水平锚在触发器上
  expect(
    Math.abs(menu.left - g.trigger.left),
    `${label}：浮窗左沿应与触发器左沿对齐`,
  ).toBeLessThanOrEqual(ALIGN_TOLERANCE);

  // 4) 浮窗在触发器上方
  expect(menu.bottom, `${label}：浮窗应在触发器上方`).toBeLessThanOrEqual(g.trigger.top);

  // 5) 完整落在视口内
  expect(menu.top, `${label}：浮窗顶出视口`).toBeGreaterThanOrEqual(0);
  expect(menu.left, `${label}：浮窗左出视口`).toBeGreaterThanOrEqual(0);
  expect(menu.right, `${label}：浮窗右出视口`).toBeLessThanOrEqual(g.viewport.w + 0.5);
  expect(menu.bottom, `${label}：浮窗底出视口`).toBeLessThanOrEqual(g.viewport.h + 0.5);
}

/** 关掉「+」浮窗（点透明遮罩）。 */
async function closeMenus(page: Page): Promise<void> {
  const backdrop = page.locator('.goal-backdrop');
  if ((await backdrop.count()) > 0) {
    await backdrop.dispatchEvent('click');
    await expect(backdrop).toHaveCount(0);
  }
}

/**
 * 用户手动把输入框拖高（.cb-resize 拖拽带）。
 *
 * 拖拽带是输入框卡片**上边沿**的一条 10px 透明带（top:-5px），一半在卡片外 ——
 * 取带的下沿（在卡片内侧）下手，落点必在带上。
 */
async function dragComposeTaller(page: Page, delta: number): Promise<void> {
  const band = page.locator('.cb-resize');
  const bb = await band.boundingBox();
  expect(bb, '找不到 .cb-resize 拖拽带').not.toBeNull();
  const x = bb!.x + bb!.width / 2;
  const y = bb!.y + bb!.height - 1;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - delta, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(250);
}

/** 打开目标跟踪抽屉（点状态位正文，CV-S15），并等 200ms 滑入过渡真正结束 */
async function openTracker(page: Page): Promise<void> {
  await page.locator('.goal-chip .chip-label').click();
  await expect(page.locator('.tracker')).toBeVisible();
  // 过渡中 transform 仍是 matrix(...)；结束后基样式无 transform（computed 'none'）。
  // 固定 sleep 在慢机器上会量到半途位置（曾量到 right=1365 超出 1280 视口）。
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const el = document.querySelector('.tracker');
          return el === null ? 'missing' : getComputedStyle(el).transform;
        }),
      { timeout: 5000 },
    )
    .toBe('none');
}

interface DrawerGeometry {
  viewport: { w: number; h: number };
  drawer: Rect;
  box: Rect;
  input: Rect;
}

/** 量抽屉 / 输入框几何（判断不遮挡与不出视口） */
async function measureDrawer(page: Page): Promise<DrawerGeometry> {
  return page.evaluate(() => {
    const r = (el: Element | null): Rect | null => {
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, width: b.width, height: b.height };
    };
    const drawer = r(document.querySelector('.tracker'));
    const box = r(document.querySelector('.compose-box'));
    const input = r(document.querySelector('.compose-input'));
    if (!drawer || !box || !input) throw new Error('量不到抽屉几何');
    return { viewport: { w: window.innerWidth, h: window.innerHeight }, drawer, box, input };
  });
}

/** 抽屉不变量：不压输入框 / 不出视口 / 宽度有界 */
function assertDrawerGeometry(g: DrawerGeometry, label: string): void {
  const overlap = (a: Rect, b: Rect): boolean =>
    a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  expect(overlap(g.drawer, g.box), `${label}：抽屉压住了输入框卡片`).toBe(false);
  expect(overlap(g.drawer, g.input), `${label}：抽屉压住了输入区`).toBe(false);
  expect(g.drawer.top, `${label}：抽屉顶出视口`).toBeGreaterThanOrEqual(-0.5);
  expect(g.drawer.bottom, `${label}：抽屉底出视口`).toBeLessThanOrEqual(g.viewport.h + 0.5);
  expect(g.drawer.right, `${label}：抽屉右出视口`).toBeLessThanOrEqual(g.viewport.w + 0.5);
  expect(g.drawer.width, `${label}：抽屉宽度应 ≤ 420`).toBeLessThanOrEqual(420.5);
}

test.describe('目标浮窗几何', () => {
  test('GEOM-E2E-001 静息态：抽屉不压输入区、不出视口、无横向溢出', async ({ page }) => {
    const guard = attachHealthGuards(page);
    await openSession(page);

    await openTracker(page);
    const g = await measureDrawer(page);
    assertDrawerGeometry(g, '静息态');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      '抽屉不得产生横向溢出',
    ).toBeLessThanOrEqual(g.viewport.w + 0.5);

    guard.assertHealthy();
  });

  test('GEOM-E2E-002 深色主题下同样成立（几何与主题无关，但要钉一条）', async ({ page }) => {
    const guard = attachHealthGuards(page);
    await openSession(page);
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await page.waitForTimeout(200);

    await openTracker(page);
    const g = await measureDrawer(page);
    assertDrawerGeometry(g, '深色主题');

    guard.assertHealthy();
  });

  test('GEOM-E2E-003 用户拖高输入框后：抽屉仍不压输入区', async ({ page }) => {
    const guard = attachHealthGuards(page);
    await openSession(page);
    await openTracker(page);

    const before = await measureDrawer(page);
    await dragComposeTaller(page, 120);
    const grown = await measureDrawer(page);
    expect(grown.box.height, '输入框卡片应被拖高').toBeGreaterThan(before.box.height + 80);

    // 抽屉开着时调整输入框：几何不变量仍成立
    assertDrawerGeometry(grown, '拖高后');

    guard.assertHealthy();
  });

  test('GEOM-E2E-004 抽屉开着时正文自动增高：仍不压正文', async ({ page }) => {
    const guard = attachHealthGuards(page);
    await openSession(page);
    await openTracker(page);

    const before = await measureDrawer(page);
    // 抽屉打开时焦点在抽屉里，先把焦点给输入框再写长文
    await page.locator('.compose-input').fill(
      '第一行\n第二行\n第三行\n第四行\n第五行\n第六行\n第七行\n第八行\n第九行\n第十行',
    );
    await page.waitForTimeout(400);

    const after = await measureDrawer(page);
    expect(after.box.height, '输入框卡片应被正文撑高').toBeGreaterThan(before.box.height);
    assertDrawerGeometry(after, '开着时增高');

    guard.assertHealthy();
  });

  test('GEOM-E2E-005 「+」浮窗（附件 / 目标）同样满足几何不变量', async ({ page }) => {
    const guard = attachHealthGuards(page);
    await openSession(page);

    await page.locator('.plus-btn').click();
    await expect(page.locator('.add-menu')).toBeVisible();
    await page.waitForTimeout(150);

    const g = await measure(page, '.add-menu', '.plus-btn');
    assertGeometry(g, '「+」浮窗');
    // 两项都在（附件 / 目标）
    await expect(page.locator('.add-menu .menu-item')).toHaveCount(2);

    guard.assertHealthy();
  });

  /**
   * GEOM-E2E-006 矮窗口下抽屉仍完整落在视口内。
   */
  test('GEOM-E2E-006 矮窗口（420px）下抽屉不出视口', async ({ page }) => {
    const guard = attachHealthGuards(page);
    await openSession(page);
    await page.setViewportSize({ width: 1280, height: 420 });
    await page.waitForTimeout(250);

    await openTracker(page);
    const g = await measureDrawer(page);
    assertDrawerGeometry(g, '矮窗口');

    guard.assertHealthy();
  });

  /**
   * GEOM-E2E-007 「+」浮窗在输入框变高后同样不漂移。
   *
   * GEOM-E2E-005 只覆盖了静息高度 —— 而写死像素的实现**恰好**在静息高度下是对的
   * （实测：把落位改回 `calc(100% + 105px)`，GEOM-E2E-005 仍绿），
   * 所以「+」浮窗必须补一条"输入框变高"的用例，否则这条回归从它身上漏过去。
   */
  test('GEOM-E2E-007 「+」浮窗：输入框变高后间隙不漂移', async ({ page }) => {
    const guard = attachHealthGuards(page);
    await openSession(page);

    await page.locator('.plus-btn').click();
    await expect(page.locator('.add-menu')).toBeVisible();
    await page.waitForTimeout(150);
    const before = await measure(page, '.add-menu', '.plus-btn');

    await closeMenus(page);
    await dragComposeTaller(page, 120);

    const grown = await measure(page, '.add-menu', '.plus-btn');
    expect(grown.box.height, '输入框卡片应被拖高').toBeGreaterThan(before.box.height + 80);

    await page.locator('.plus-btn').click();
    await expect(page.locator('.add-menu')).toBeVisible();
    await page.waitForTimeout(150);
    const after = await measure(page, '.add-menu', '.plus-btn');

    assertGeometry(after, '「+」浮窗（拖高后）');
    expect(
      Math.abs(after.gap - before.gap),
      `「+」浮窗与卡片上沿的间隙不应随卡片高度漂移（拖高前 ${before.gap.toFixed(1)} → 拖高后 ${after.gap.toFixed(1)}）`,
    ).toBeLessThanOrEqual(2);

    guard.assertHealthy();
  });
});
