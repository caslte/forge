/**
 * 目标浮窗几何 E2E（goal 接入，2026-11-03）。
 *
 * 这条用例守的不是某个魔法像素，而是**浮窗与输入框之间的关系**：
 *
 * - 浮窗底边贴在输入框卡片（.compose-box）**上沿外侧**，不压进卡片；
 * - 浮窗与输入区（textarea 矩形）**零相交** —— 用户正在写的字不会被盖住；
 * - 这段间隙**不随输入框高度漂移**（静息 / 正文自动增高 / 手动拖高 三态一致）；
 * - 浮窗左沿与触发器（目标标记 / 「+」圆钮）左沿对齐，不飘到别处；
 * - 浮窗完整落在视口内。
 *
 * 为什么必须是自动化：浮窗落位是用户拿截图逐轮盯出来的（前三轮分别被否：
 * 盖住正文 / 飘得太高 / 硬编码像素只在静息高度成立）。这类"几何"属性肉眼
 * 回归靠不住 —— 改一次 padding 或字号，浮窗就会悄悄盖回输入区，
 * 而"看起来还挺好"正是上一轮踩坑的成因。
 *
 * 自动化等级：mock-backend（window.__forgeMock.emit 注入 goal.statusChanged）。
 */
import { test, expect, type Page } from '@playwright/test';
import { attachHealthGuards, waitForMock, seedSessions, expandAllProjects } from './helpers/index';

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
  /** 触发器（目标标记 / 「+」圆钮） */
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

/**
 * 关掉浮窗。
 *
 * 浮窗开着时会铺一层全屏遮罩（.goal-backdrop，z-index 690）：它既挡住
 * 输入框的拖拽带（拖不动），也挡住"再点一次标记收起"。所以要拖输入框、
 * 要写正文时，先把浮窗关掉 —— 这也是真实用户的操作顺序。
 * 用 dispatchEvent 而不是真实点击：真实点击要找一块"既没被浮窗也没被别的
 * 浮层盖住"的坐标，脆；关浮窗本身不是被测行为，别让它变成偶发失败源。
 */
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

/** 打开运行态浮窗（点目标标记正文） */
async function openStatusMenu(page: Page): Promise<void> {
  await page.locator('.goal-chip .chip-label').click();
  await expect(page.locator('.status-menu')).toBeVisible();
  await page.waitForTimeout(150);
}

test.describe('目标浮窗几何', () => {
  test('GEOM-E2E-001 静息态：浮窗贴卡片外侧、不压输入区、锚在触发器上、不出视口', async ({ page }) => {
    const guard = attachHealthGuards(page);
    await openSession(page);

    await openStatusMenu(page);
    const g = await measure(page, '.status-menu', '.goal-chip');
    assertGeometry(g, '静息态');

    guard.assertHealthy();
  });

  test('GEOM-E2E-002 深色主题下同样成立（几何与主题无关，但要钉一条）', async ({ page }) => {
    const guard = attachHealthGuards(page);
    await openSession(page);
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await page.waitForTimeout(200);

    await openStatusMenu(page);
    const g = await measure(page, '.status-menu', '.goal-chip');
    assertGeometry(g, '深色主题');

    guard.assertHealthy();
  });

  test('GEOM-E2E-003 用户拖高输入框后：浮窗跟着卡片上沿上移，间隙不漂移', async ({ page }) => {
    const guard = attachHealthGuards(page);
    await openSession(page);

    await openStatusMenu(page);
    const before = await measure(page, '.status-menu', '.goal-chip');

    await closeMenus(page);
    await dragComposeTaller(page, 120);

    // 拖拽确实生效了（卡片变高）——否则这条用例就是"什么都没发生也绿"
    // （此时浮窗是关着的，量不到浮窗，只量卡片高度）
    const grown = await measure(page, '.status-menu', '.goal-chip');
    expect(grown.box.height, '输入框卡片应被拖高').toBeGreaterThan(before.box.height + 80);

    await openStatusMenu(page);
    const after = await measure(page, '.status-menu', '.goal-chip');
    assertGeometry(after, '拖高后');

    // 核心：间隙是**相对卡片**的，不该随卡片变高而漂
    expect(
      Math.abs(after.gap - before.gap),
      `浮窗与卡片上沿的间隙不应随卡片高度漂移（拖高前 ${before.gap.toFixed(1)} → 拖高后 ${after.gap.toFixed(1)}）`,
    ).toBeLessThanOrEqual(2);

    guard.assertHealthy();
  });

  test('GEOM-E2E-004 浮窗开着时正文自动增高：浮窗实时上移，不压正文', async ({ page }) => {
    const guard = attachHealthGuards(page);
    await openSession(page);

    await openStatusMenu(page);
    const before = await measure(page, '.status-menu', '.goal-chip');

    // 浮窗开着的时候把正文写长：autoGrow 撑高输入区，浮窗必须实时跟着上移
    await page.locator('.compose-input').fill(
      '第一行\n第二行\n第三行\n第四行\n第五行\n第六行\n第七行\n第八行\n第九行\n第十行',
    );
    await page.waitForTimeout(400);

    const after = await measure(page, '.status-menu', '.goal-chip');
    expect(after.box.height, '输入框卡片应被正文撑高').toBeGreaterThan(before.box.height);
    assertGeometry(after, '开着时增高');
    expect(
      Math.abs(after.gap - before.gap),
      `浮窗与卡片上沿的间隙不应随卡片高度漂移（增高前 ${before.gap.toFixed(1)} → 增高后 ${after.gap.toFixed(1)}）`,
    ).toBeLessThanOrEqual(2);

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
   * GEOM-E2E-006 矮窗口下浮窗仍完整落在视口内。
   *
   * 视口变矮 → 输入框卡片整体上移 → 浮窗跟着上移，可能顶出视口上沿被裁掉。
   * 浮窗高约 136px，卡片上沿离视口顶太近时就会露头。
   */
  test('GEOM-E2E-006 矮窗口（420px）下浮窗不出视口', async ({ page }) => {
    const guard = attachHealthGuards(page);
    await openSession(page);
    await page.setViewportSize({ width: 1280, height: 420 });
    await page.waitForTimeout(250);

    await openStatusMenu(page);
    const g = await measure(page, '.status-menu', '.goal-chip');

    expect(g.menu!.top, '浮窗顶出视口').toBeGreaterThanOrEqual(0);
    expect(g.menu!.bottom, '浮窗底出视口').toBeLessThanOrEqual(g.viewport.h + 0.5);
    expect(g.menu!.left, '浮窗左出视口').toBeGreaterThanOrEqual(0);
    expect(g.menu!.right, '浮窗右出视口').toBeLessThanOrEqual(g.viewport.w + 0.5);
    // 位置契约不因视口变矮而破
    assertGeometry(g, '矮窗口');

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
