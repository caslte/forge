/**
 * CV-S15 目标跟踪抽屉全路径 E2E（2026-12-18）。
 *
 * 覆盖 docs/test/03_conversation/coverage-matrix.md 的 TRACK-E2E-001~007：
 * 抽屉五区、步骤全量展示（跨轮 completed 不隐藏、deleted 过滤、按 id 排序）、
 * 步骤归属（新建/清除清空、编辑/恢复保留、读失败保守保留）、重启/历史恢复与
 * 实时快照合并、降级空态、底部操作兼容、状态位口径。
 *
 * 自动化等级：mock-backend（window.__forgeMock.seed / emit 驱动，无真实 pi 进程）。
 */
import { test, expect, type Page } from '@playwright/test';
import { attachHealthGuards, waitForMock, seedSessions, seedHistory, expandAllProjects } from './helpers/index';

declare global {
  interface Window {
    __trackSent?: Array<{ sid: unknown; content: unknown }>;
    __trackCancels?: number;
  }
}

const SESSION_ID = 'e2e-track-session';
const OTHER_SESSION_ID = 'e2e-track-other';

function mkSession(id: string, alias: string): Record<string, unknown> {
  return {
    sessionId: id,
    projectPath: 'D:/work/aiwork/forge',
    alias,
    status: 'idle',
    lastActiveAt: new Date().toISOString(),
  };
}

async function openSession(page: Page, alias = '目标跟踪会话'): Promise<void> {
  await page.goto('/');
  await waitForMock(page);
  await seedSessions(page, [mkSession(SESSION_ID, '目标跟踪会话'), mkSession(OTHER_SESSION_ID, '其它会话')]);
  // 先有一条历史消息：否则空会话是 hero 态，输入框浮在消息区中央，
  // 会与抽屉底部操作区重叠（真实目标会话必然已有消息，这是测试环境的需要）。
  const opener = [{ id: 'm1', role: 'user', content: '开始一个目标', ts: '2026-12-18T01:00:00.000Z' }];
  await seedHistory(page, SESSION_ID, opener);
  await seedHistory(page, OTHER_SESSION_ID, opener);
  await page.reload();
  await waitForMock(page);
  await expect(page.locator('.tree-panel')).toBeVisible();
  await expandAllProjects(page);
  await page.getByText(alias, { exact: true }).click();
  await waitForMock(page);
  await expect(page.locator('.compose-box')).toBeVisible();
}

/** 注入状态串（null = 清除） */
async function emitStatus(page: Page, text: string | null, sid = SESSION_ID): Promise<void> {
  await page.evaluate(
    ({ sessionId, t }) => window.__forgeMock!.emit(sessionId, 'goal.statusChanged', { text: t }),
    { sessionId: sid, t: text },
  );
}

/** 注入 goal/status 快照 */
async function seedGoal(page: Page, goal: Record<string, unknown> | null): Promise<void> {
  await page.evaluate((g) => {
    window.__forgeMock!.seed('goal/status', () => ({ code: 0, message: 'ok', data: { goal: g } }));
  }, goal);
}

/** 注入 getTodoSnapshot 的 RPC 返回（重启恢复源）；onlySessionId 之外的会话返回 null（隔离） */
async function seedTodoRpc(
  page: Page,
  snapshot: Record<string, unknown> | null,
  code = 0,
  onlySessionId?: string,
  delayMs = 0,
): Promise<void> {
  await page.evaluate(
    ({ snap, c, only, delay }) =>
      window.__forgeMock!.seed('conversation/getTodoSnapshot', (params) => {
        if (only !== undefined && params['sessionId'] !== only) {
          return { code: 0, message: 'ok', data: { snapshot: null } };
        }
        const envelope =
          c === 0
            ? { code: 0, message: 'ok', data: { snapshot: snap } }
            : { code: c, message: '读取步骤快照失败', data: null };
        // 延迟响应：复现「A 请求未回 → 切 B → A 迟到响应」的跨会话竞态
        if (delay > 0) {
          return new Promise<Record<string, unknown>>((resolve) => setTimeout(() => resolve(envelope), delay));
        }
        return envelope;
      }),
    { snap: snapshot, c: code, only: onlySessionId, delay: delayMs },
  );
}

/** 注入一条实时 todo 工具完成事件（rpiv-todo details 形状） */
async function emitTodo(
  page: Page,
  tasks: Array<Record<string, unknown>>,
  nextId: number,
  sid = SESSION_ID,
): Promise<void> {
  await page.evaluate(
    ({ tasks: ts, nextId: nid, sessionId }) => {
      const id = 'track-todo-' + Math.random().toString(36).slice(2);
      const tool = { name: 'todo', input: {} };
      window.__forgeMock!.emit(sessionId, 'tool.started', { toolEventId: id, tool });
      window.__forgeMock!.emit(sessionId, 'tool.completed', {
        toolEventId: id,
        tool,
        result: { text: '', image: null, details: { action: 'update', params: {}, tasks: ts, nextId: nid } },
      });
    },
    { tasks, nextId, sessionId: sid },
  );
}

/** spy 发送与取消（返回成功信封，避免残留 streaming） */
async function spySends(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.__trackSent = [];
    window.__forgeMock!.seed('conversation/sendMessage', (p) => {
      window.__trackSent!.push({ sid: p['sessionId'], content: p['content'] });
      return { code: 0, message: 'ok', data: null };
    });
    window.__trackCancels = 0;
    window.__forgeMock!.seed('conversation/cancelStream', () => {
      window.__trackCancels = (window.__trackCancels ?? 0) + 1;
      return { code: 0, message: 'ok', data: { clearedMessages: [] } };
    });
  });
}

async function sentCommands(page: Page): Promise<Array<{ sid: unknown; content: unknown }>> {
  return page.evaluate(() => window.__trackSent ?? []);
}

/** 打开抽屉 */
async function openTracker(page: Page): Promise<void> {
  await expect(page.locator('.goal-chip')).toBeVisible();
  await page.locator('.goal-chip .chip-label').click();
  await expect(page.locator('.tracker')).toBeVisible();
}

async function closeTracker(page: Page): Promise<void> {
  await page.locator('.tracker-backdrop').click();
  await expect(page.locator('.tracker')).toHaveCount(0);
}

/** 抽屉里的步骤行文本（不含标记） */
async function stepTexts(page: Page): Promise<string[]> {
  return page.locator('.tracker .steps .step .tx').allTextContents();
}

const GOAL_SNAPSHOT: Record<string, unknown> = {
  text: '排查并修复设置页保存失败：数字框输入非整数时保存会抛异常',
  status: 'active',
  id: 'g-track-1',
  iteration: 2,
  automaticModelTurns: 3,
  tokenBudget: 100000,
  tokensUsed: 18000,
  timeUsedSeconds: 452,
  toolFreeRepeatCount: 1,
};

test.describe('目标跟踪抽屉', () => {
  test('TRACK-E2E-001 点状态位打开抽屉：四区齐全（无步骤不渲染步骤区）、开关幂等、不遮挡输入框、1366/1920 无横向溢出', async ({ page }) => {
    const guard = attachHealthGuards(page);
    await openSession(page);
    await seedGoal(page, GOAL_SNAPSHOT);
    await emitStatus(page, 'active 3m · automatic 12/25');

    for (const size of [{ width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
      await page.setViewportSize(size);
      await openTracker(page);

      // 四区：头部状态、目标全文、用量、底部操作（无 todo 时整块步骤区不渲染）
      await expect(page.locator('.tracker .tk-head h2')).toHaveText('目标跟踪');
      await expect(page.locator('.tracker .state-badge')).toHaveText('进行中');
      await expect(page.locator('.tracker .goal-text')).toContainText('排查并修复设置页保存失败');
      await expect(page.locator('.tracker .usage-grid .usage-item')).toHaveCount(4);
      await expect(page.locator('.tracker .tk-body .empty-hint')).toHaveCount(0);
      await expect(page.locator('.tracker .step-bar')).toHaveCount(0);
      await expect(page.locator('.tracker .tk-foot .btn')).toHaveText(['编辑目标', '暂停', '清除']);

      // 不遮挡输入框 + 无横向溢出
      const geo = await page.evaluate(() => {
        const r = (el: Element | null) => {
          const b = el!.getBoundingClientRect();
          return { top: b.top, bottom: b.bottom, left: b.left, right: b.right };
        };
        return {
          drawer: r(document.querySelector('.tracker')),
          box: r(document.querySelector('.compose-box')),
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        };
      });
      const intersects =
        geo.drawer.left < geo.box.right &&
        geo.drawer.right > geo.box.left &&
        geo.drawer.top < geo.box.bottom &&
        geo.drawer.bottom > geo.box.top;
      expect(intersects, `${size.width}x${size.height}：抽屉压住输入框`).toBe(false);
      expect(geo.scrollWidth, `${size.width}x${size.height}：横向溢出`).toBeLessThanOrEqual(
        geo.innerWidth + 0.5,
      );

      // 开关幂等：点遮罩收起，再点状态位重新打开
      await closeTracker(page);
      await openTracker(page);
      await closeTracker(page);
    }

    // ===== P1-2 长文展开/收起 + .tk-close 关闭复开 =====
    // 短文本：不出现展开控件
    await openTracker(page);
    await expect(page.locator('.tracker .goal-expand')).toHaveCount(0);
    // 关闭按钮几何：26×26 正方形、× 不溢出（锁住全局 button padding 回归）
    const closeGeo = await page.locator('.tracker .tk-close').evaluate((el) => {
      const b = el.getBoundingClientRect();
      return {
        width: b.width,
        height: b.height,
        scrollWidth: el.scrollWidth,
        scrollHeight: el.scrollHeight,
        clientWidth: el.clientWidth,
        clientHeight: el.clientHeight,
      };
    });
    expect(closeGeo.width, `关闭按钮宽度应为 26，实测 ${closeGeo.width}`).toBeCloseTo(26, 0);
    expect(closeGeo.height, `关闭按钮高度应为 26，实测 ${closeGeo.height}`).toBeCloseTo(26, 0);
    expect(closeGeo.width, `关闭按钮应为正方形，实测 ${closeGeo.width}×${closeGeo.height}`).toBeCloseTo(
      closeGeo.height,
      0,
    );
    expect(
      closeGeo.scrollWidth,
      `关闭按钮内容横向溢出：scrollWidth=${closeGeo.scrollWidth} > clientWidth=${closeGeo.clientWidth}`,
    ).toBeLessThanOrEqual(closeGeo.clientWidth);
    expect(
      closeGeo.scrollHeight,
      `关闭按钮内容纵向溢出：scrollHeight=${closeGeo.scrollHeight} > clientHeight=${closeGeo.clientHeight}`,
    ).toBeLessThanOrEqual(closeGeo.clientHeight);
    // 关闭按钮（不是遮罩）
    await page.locator('.tracker .tk-close').click();
    await expect(page.locator('.tracker')).toHaveCount(0);

    // 长文本：出现「展开全文」，展开/收起可键盘操作（原生 button）
    const longText = '需要完整展开的目标全文：' + '逐段排查设置页保存链路的异常并修复。'.repeat(20);
    await seedGoal(page, { ...GOAL_SNAPSHOT, text: longText });
    await openTracker(page);
    const expand = page.locator('.tracker .goal-expand');
    await expect(expand).toBeVisible();
    await expect(expand).toHaveText('展开全文');
    await expect(expand).toHaveAttribute('aria-expanded', 'false');
    await expand.click();
    await expect(expand).toHaveText('收起');
    await expect(expand).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('.tracker .goal-text')).toHaveClass(/expanded/);
    await expand.click();
    await expect(expand).toHaveText('展开全文');
    await expect(page.locator('.tracker .goal-text')).not.toHaveClass(/expanded/);
    // .tk-close 关闭后再复开
    await page.locator('.tracker .tk-close').click();
    await expect(page.locator('.tracker')).toHaveCount(0);
    await openTracker(page);
    await expect(page.locator('.tracker')).toBeVisible();
    await expect(page.locator('.tracker .goal-expand')).toHaveText('展开全文');

    guard.assertHealthy();
  });

  test('TRACK-E2E-002 步骤全量展示：跨轮 completed 仍显示、deleted 过滤、按 id 排序、完成数/进度/当前步高亮', async ({ page }) => {
    const guard = attachHealthGuards(page);
    await openSession(page);
    await seedGoal(page, GOAL_SNAPSHOT);
    await emitStatus(page, 'active 3m · automatic 12/25');
    await emitTodo(
      page,
      [
        { id: 3, subject: '跑回归', status: 'pending' },
        { id: 1, subject: '复现崩溃', status: 'completed' },
        { id: 2, subject: '修 parseField', status: 'in_progress', activeForm: '改类型判断' },
        { id: 4, subject: '已删除的墓碑', status: 'deleted' },
      ],
      5,
    );
    // 新轮次起点：CV-S11 面板会把上一轮 completed 藏进 hiddenCompletedIds。
    // 目标抽屉必须无视这层隐藏，仍显示已完成步骤。
    // 注意不要在此之前发终态 done：applyTerminalCleanup 会把 in_progress 兜底标 completed。
    await page.evaluate(
      (sid) => window.__forgeMock!.emit(sid, 'conversation.statusChanged', { status: 'streaming' }),
      SESSION_ID,
    );

    await openTracker(page);
    await expect(page.locator('.tracker .steps .step')).toHaveCount(3);
    // 按 id 升序（1,2,3），不是按状态分段
    const tx = await stepTexts(page);
    expect(tx[0]).toContain('复现崩溃');
    expect(tx[1]).toContain('修 parseField');
    expect(tx[1]).toContain('改类型判断');
    expect(tx[2]).toContain('跑回归');
    // 跨轮已完成项仍在（不套 selectVisibleTasks）
    await expect(page.locator('.tracker .steps .step.done')).toHaveCount(1);
    await expect(page.locator('.tracker .steps .step.done .tx')).toContainText('复现崩溃');
    // 当前步高亮
    await expect(page.locator('.tracker .steps .step.current .tx')).toContainText('修 parseField');
    // 完成数与进度条（1/3 ≈ 33%）
    await expect(page.locator('.tracker .steps-head .cnt')).toContainText('1');
    await expect(page.locator('.tracker .steps-head .cnt')).toContainText('/ 3');
    const width = await page
      .locator('.tracker .step-bar .fill')
      .evaluate((el) => (el as HTMLElement).style.width);
    expect(width).toBe('33%');
    // deleted 不进输出
    await expect(page.locator('.tracker .steps')).not.toContainText('已删除的墓碑');

    await closeTracker(page);
    await page.evaluate(
      (sid) => window.__forgeMock!.emit(sid, 'conversation.statusChanged', { status: 'done' }),
      SESSION_ID,
    );

    guard.assertHealthy();
  });

  test('TRACK-E2E-003 步骤归属：新建清空、编辑/恢复保留、清除立即清空、goal id 读失败保守保留', async ({ page }) => {
    const guard = attachHealthGuards(page);
    await openSession(page);
    await spySends(page);
    await seedGoal(page, GOAL_SNAPSHOT);
    await emitStatus(page, 'active 3m · automatic 12/25');
    await emitTodo(page, [{ id: 1, subject: '第一步', status: 'completed' }], 2);

    await openTracker(page);
    await expect(page.locator('.tracker .steps .step')).toHaveCount(1);

    // 新建目标：输入 `/goal 新目标` 发送 → 步骤清空，不串旧目标
    await page.locator('.compose-input').fill('/goal 新目标');
    await page.locator('.compose-input').press('Enter');
    await expect.poll(() => page.evaluate(() => (window.__trackSent ?? []).length)).toBe(1);
    await expect(page.locator('.tracker .steps')).toHaveCount(0);
    await expect(page.locator('.tracker .empty-hint')).toHaveCount(0);
    // 新目标自己的步骤出现后恢复显示
    await emitTodo(page, [{ id: 1, subject: '新目标第一步', status: 'in_progress' }], 2);
    await expect(page.locator('.tracker .steps .step.current')).toContainText('新目标第一步');
    await closeTracker(page);

    // 编辑：从抽屉点「编辑目标」→ 回填 → 发送 `/goal edit …` → 步骤保留。
    // P2-1：编辑后 pi-goal 会轮换 goal id，mock 也真正换 id，证明不是靠 id 未变才通过。
    await openTracker(page);
    await page.locator('.tracker .tk-foot .btn').filter({ hasText: '编辑目标' }).click();
    await expect(page.locator('.tracker')).toHaveCount(0);
    await page.locator('.compose-input').press('Enter');
    await expect.poll(() => page.evaluate(() => (window.__trackSent ?? []).length)).toBe(2);
    await seedGoal(page, { ...GOAL_SNAPSHOT, id: 'g-track-2' });
    await openTracker(page);
    await expect(page.locator('.tracker .steps .step')).toHaveCount(1);
    await closeTracker(page);

    // 恢复：暂停后实际点一次「恢复」，goal id 再次轮换，步骤仍保留
    await emitStatus(page, 'paused · automatic 12/25');
    await openTracker(page);
    await expect(page.locator('.tracker .tk-foot .btn')).toHaveText(['编辑目标', '恢复', '清除']);
    await page.locator('.tracker .tk-foot .btn').filter({ hasText: '恢复' }).click();
    await expect
      .poll(() => page.evaluate(() => (window.__trackSent ?? []).map((x) => x.content).slice(-2)))
      .toEqual([expect.stringContaining('/goal edit'), '/goal resume']);
    await seedGoal(page, { ...GOAL_SNAPSHOT, id: 'g-track-3' });
    await openTracker(page);
    await expect(page.locator('.tracker .steps .step')).toHaveCount(1);
    await closeTracker(page);

    // goal id 读取失败：保守保留，不误删
    await seedGoal(page, null);
    await openTracker(page);
    await expect(page.locator('.tracker .steps .step')).toHaveCount(1);
    await closeTracker(page);

    // 清除：立即清空并关抽屉，状态位不因迟到事件复活
    await seedGoal(page, { ...GOAL_SNAPSHOT, id: 'g-track-3' });
    await openTracker(page);
    await page.locator('.tracker .tk-foot .btn').filter({ hasText: '清除' }).click();
    await expect(page.locator('.tracker')).toHaveCount(0);
    await expect(page.locator('.goal-chip')).toHaveCount(0);
    await emitStatus(page, 'active 3m · automatic 12/25');
    await expect(page.locator('.goal-chip')).toHaveCount(0);

    guard.assertHealthy();
  });

  test('TRACK-E2E-004 重启/历史会话：getTodoSnapshot 读转录恢复步骤、按会话隔离、实时快照优先', async ({ page }) => {
    const guard = attachHealthGuards(page);
    await openSession(page);
    await seedGoal(page, GOAL_SNAPSHOT);
    await seedTodoRpc(page, {
      tasks: [
        { id: 1, subject: '转录里的已完成', status: 'completed' },
        { id: 2, subject: '转录里的进行中', status: 'in_progress' },
      ],
      nextId: 3,
    }, 0, SESSION_ID);
    await emitStatus(page, 'active 3m · automatic 12/25');

    // 模拟重启：reload 后内存快照全丢，只剩转录（RPC）
    await page.reload();
    await waitForMock(page);
    await expandAllProjects(page);
    await page.getByText('目标跟踪会话', { exact: true }).click();
    await waitForMock(page);
    await seedGoal(page, GOAL_SNAPSHOT);
    await seedTodoRpc(page, {
      tasks: [
        { id: 1, subject: '转录里的已完成', status: 'completed' },
        { id: 2, subject: '转录里的进行中', status: 'in_progress' },
      ],
      nextId: 3,
    }, 0, SESSION_ID);
    await emitStatus(page, 'active 3m · automatic 12/25');
    await openTracker(page);
    await expect(page.locator('.tracker .steps .step')).toHaveCount(2);
    await expect(page.locator('.tracker .steps .step.done')).toContainText('转录里的已完成');
    await closeTracker(page);

    // 实时快照优先：RPC 仍是旧值，实时 todo 已变化 → 不得被 RPC 反覆盖
    await emitTodo(page, [{ id: 2, subject: '实时更新后的步骤', status: 'in_progress' }], 3);
    await openTracker(page);
    await expect(page.locator('.tracker .steps .step')).toHaveCount(1);
    await expect(page.locator('.tracker .steps .step.current')).toContainText('实时更新后的步骤');
    await closeTracker(page);

    // 会话隔离：另一个会话没有步骤，不串
    await page.getByText('其它会话', { exact: true }).click();
    await waitForMock(page);
    await emitStatus(page, 'active 1m · automatic 1/25', OTHER_SESSION_ID);
    await openTracker(page);
    await expect(page.locator('.tracker .empty-hint')).toHaveCount(0);
    await expect(page.locator('.tracker .steps')).toHaveCount(0);
    await closeTracker(page);

    // ===== P1-4a 同会话：RPC 返回 null 时必须清掉旧 rpcTodo =====
    // 在无实时快照的会话 B 上验证（有实时快照时会话本来就轮不到 RPC 显示）。
    await seedTodoRpc(page, { tasks: [{ id: 9, subject: 'B 的旧 RPC 步骤', status: 'pending' }], nextId: 10 }, 0, OTHER_SESSION_ID);
    await openTracker(page);
    await expect(page.locator('.tracker .steps .step')).toHaveCount(1);
    await closeTracker(page);
    // 转录已清空：再次打开必须为空，而不是残留上一条 RPC
    await seedTodoRpc(page, null, 0, OTHER_SESSION_ID);
    await openTracker(page);
    await expect(page.locator('.tracker .steps')).toHaveCount(0);
    await expect(page.locator('.tracker .empty-hint')).toHaveCount(0);
    await closeTracker(page);

    // ===== P1-4b 跨会话竞态：A 的迟到响应不得污染 B =====
    await page.getByText('目标跟踪会话', { exact: true }).click();
    await waitForMock(page);
    await emitStatus(page, 'active 3m · automatic 12/25');
    await seedTodoRpc(
      page,
      { tasks: [{ id: 1, subject: 'A 的迟到步骤', status: 'in_progress' }], nextId: 2 },
      0,
      SESSION_ID,
      1500,
    );
    await openTracker(page); // A 的请求已发出，响应延迟 1.5s
    // 不等响应，立刻切到 B
    await page.getByText('其它会话', { exact: true }).click();
    await waitForMock(page);
    await emitStatus(page, 'active 1m · automatic 1/25', OTHER_SESSION_ID);
    await seedTodoRpc(page, null, 0, OTHER_SESSION_ID);
    await openTracker(page); // B
    // 等 A 的迟到响应回来
    await page.waitForTimeout(1800);
    await expect(page.locator('.tracker .empty-hint')).toHaveCount(0);
    await expect(page.locator('.tracker .steps')).toHaveCount(0);
    await expect(page.locator('.tracker')).not.toContainText('A 的迟到步骤');
    await closeTracker(page);

    guard.assertHealthy();
  });

  test('TRACK-E2E-005 降级：无 todo / RPC 失败 / goal 读不到 → 只显全文/状态/用量，不显引导文案/空步骤区/进度条、不崩不弹错', async ({ page }) => {
    const guard = attachHealthGuards(page);
    await openSession(page);
    await seedGoal(page, GOAL_SNAPSHOT);
    await emitStatus(page, 'active 3m · automatic 12/25');

    // 无 todo：头部状态、全文、用量仍在，步骤区/引导/进度条整块不渲染
    await openTracker(page);
    await expect(page.locator('.tracker .state-badge')).toHaveText('进行中');
    await expect(page.locator('.tracker .goal-text')).toContainText('排查并修复设置页保存失败');
    await expect(page.locator('.tracker .usage-grid .usage-item')).toHaveCount(4);
    await expect(page.locator('.tracker .empty-hint')).toHaveCount(0);
    await expect(page.locator('.tracker .steps')).toHaveCount(0);
    await expect(page.locator('.tracker .step-bar')).toHaveCount(0);
    await closeTracker(page);

    // RPC 失败：静默降级
    await seedTodoRpc(page, null, 5000);
    await openTracker(page);
    await expect(page.locator('.tracker .empty-hint')).toHaveCount(0);
    await expect(page.locator('.tracker .steps')).toHaveCount(0);
    await expect(page.locator('.toast')).toHaveCount(0);
    await closeTracker(page);

    // goal/status 读不到：抽屉仍可打开，全文降级占位，不崩
    await seedGoal(page, null);
    await openTracker(page);
    await expect(page.locator('.tracker .goal-text')).toContainText('目标全文读取中或不可用');
    await expect(page.locator('.tracker')).toBeVisible();
    await closeTracker(page);

    guard.assertHealthy();
  });

  test('TRACK-E2E-006 底部操作兼容：暂停/恢复/清除命令一致、控制命令不留气泡、清除走 cancelStream 且迟到状态不复活', async ({ page }) => {
    const guard = attachHealthGuards(page);
    await openSession(page);
    await spySends(page);
    await seedGoal(page, GOAL_SNAPSHOT);

    await emitStatus(page, 'active 3m · automatic 12/25');
    await openTracker(page);
    await page.locator('.tracker .tk-foot .btn').filter({ hasText: '暂停' }).click();
    await expect.poll(() => page.evaluate(() => (window.__trackSent ?? []).map((x) => x.content))).toEqual(['/goal pause']);
    await expect(page.locator('.conv-messages-inner')).not.toContainText('/goal pause');

    await emitStatus(page, 'paused · automatic 12/25');
    await openTracker(page);
    await page.locator('.tracker .tk-foot .btn').filter({ hasText: '恢复' }).click();
    await expect
      .poll(() => page.evaluate(() => (window.__trackSent ?? []).map((x) => x.content)))
      .toEqual(['/goal pause', '/goal resume']);

    await emitStatus(page, 'active 3m · automatic 12/25');
    await openTracker(page);
    await page.locator('.tracker .tk-foot .btn').filter({ hasText: '清除' }).click();
    await expect
      .poll(() => page.evaluate(() => (window.__trackSent ?? []).map((x) => x.content)))
      .toEqual(['/goal pause', '/goal resume', '/goal clear']);
    await expect.poll(() => page.evaluate(() => window.__trackCancels)).toBe(1);
    // 迟到旧状态串不复活状态位
    await emitStatus(page, 'active 3m · automatic 12/25');
    await expect(page.locator('.goal-chip')).toHaveCount(0);

    guard.assertHealthy();
  });

  test('TRACK-E2E-007 状态位口径：只显状态词、任何相位不含轮次分数、complete 隐藏 chip，抽屉徽标同口径', async ({ page }) => {
    const guard = attachHealthGuards(page);
    await openSession(page);
    await seedGoal(page, GOAL_SNAPSHOT);

    const cases: Array<[string, string, string[]]> = [
      ['active 3m · automatic 12/25', '进行中', ['编辑目标', '暂停', '清除']],
      // pi-goal 0.58.3 真实 formatStatus 输出（QA 实测）
      ['active 3m', '进行中', ['编辑目标', '暂停', '清除']],
      ['82k tok left', '进行中', ['编辑目标', '暂停', '清除']],
      ['20k tok over', '预算用尽', ['编辑目标', '恢复', '清除']],
      ['token limit', '预算用尽', ['编辑目标', '恢复', '清除']],
      ['paused auto 25/25', '已暂停', ['编辑目标', '恢复', '清除']],
      ['paused · automatic 0/25', '已暂停', ['编辑目标', '恢复', '清除']],
      ['blocked · automatic 3/25', '受阻', ['编辑目标', '恢复', '清除']],
      ['waiting review monitor · automatic 3/25', '等待中', ['编辑目标', '恢复', '清除']],
      ['usage limit', '额度用尽', ['编辑目标', '恢复', '清除']],
      ['budget 100k/100k · automatic 25/25', '预算用尽', ['编辑目标', '恢复', '清除']],
    ];
    for (const [status, word, footer] of cases) {
      await emitStatus(page, status);
      await expect(page.locator('.goal-chip .chip-text')).toHaveText(word);
      const text = await page.locator('.goal-chip .chip-text').textContent();
      expect(text ?? '', `${status} 状态位不得含轮次分数`).not.toMatch(/\d+\s*\/\s*\d+/);
      // 抽屉头部徽标与底部动作同口径（真实插件下不能只剩「清除」）
      await openTracker(page);
      await expect(page.locator('.tracker .state-badge')).toHaveText(word);
      await expect(page.locator('.tracker .tk-foot .btn')).toHaveText(footer);
      await closeTracker(page);
    }

    // complete：chip 隐藏（R04），抽屉不可再开
    await emitStatus(page, 'complete');
    await expect(page.locator('.goal-chip')).toHaveCount(0);

    guard.assertHealthy();
  });
});
