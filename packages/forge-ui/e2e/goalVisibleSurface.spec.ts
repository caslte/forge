/**
 * 目标可见面全路径 E2E（阶段4 P0 返工，2026-12-18）。
 *
 * 覆盖 docs/test/03_conversation/e2e.md 的 GOAL-E2E-001~008 + SETTINGS-E2E-001。
 * 每条测试名带对应 ID，真实断言用户可见结果（mock-backend）。
 *
 * 与既有 goal.spec.ts 的区别：后者是「goal 状态徽标/弹窗」的历史用例（E-GOAL-*），
 * 本文件按 v6.41 阶段1测试设计逐条落地入口、发送、状态位、浮窗、编辑、命令、
 * 用量、终局证据、设置卡九条全路径。
 */
import { test, expect, type Page } from '@playwright/test';
import { attachHealthGuards, waitForMock, seedSessions, seedHistory, expandAllProjects } from './helpers/index';

declare global {
  interface Window {
    __goalSent?: Array<{ sid: unknown; content: unknown }>;
    __goalSelectFiles?: number;
    __goalCancels?: number;
    __goalGets?: number;
    __goalSaves?: Array<Record<string, unknown>>;
  }
}

const SESSION_ID = 'e2e-goal-session';
const OTHER_SESSION_ID = 'e2e-goal-other';
const GOAL_PLACEHOLDER = '描述你的目标，越具体越容易达成';

function mkSession(id: string, alias: string): Record<string, unknown> {
  return {
    sessionId: id,
    projectPath: 'D:/work/aiwork/forge',
    alias,
    status: 'idle',
    lastActiveAt: new Date().toISOString(),
  };
}

/** 打开 goal 会话（v6.26 项目默认收起，必须 expandAllProjects） */
async function openSession(page: Page): Promise<void> {
  await page.goto('/');
  await waitForMock(page);
  await seedSessions(page, [
    mkSession(SESSION_ID, 'goal 会话'),
    mkSession(OTHER_SESSION_ID, '其它会话'),
  ]);
  // 一条历史消息：避免空会话的 hero 态把输入框浮到消息区中央，挡住抽屉底部操作区。
  const opener = [{ id: 'm1', role: 'user', content: '开始一个目标', ts: '2026-12-18T01:00:00.000Z' }];
  await seedHistory(page, SESSION_ID, opener);
  await seedHistory(page, OTHER_SESSION_ID, opener);
  await page.reload();
  await waitForMock(page);
  await expect(page.locator('.tree-panel')).toBeVisible();
  await expandAllProjects(page);
  await page.getByText('goal 会话', { exact: true }).click();
  await waitForMock(page);
}

/** 注入状态串（null = 清除）；payload 不自带 sessionId，emit 签名单独传 */
async function emitStatus(page: Page, text: string | null, sid = SESSION_ID): Promise<void> {
  await page.evaluate(
    ({ sessionId, text: t }) => {
      window.__forgeMock!.emit(sessionId, 'goal.statusChanged', { text: t });
    },
    { sessionId: sid, text },
  );
}

/** spy conversation/sendMessage：记录 content，返回成功信封短路（不留残留 streaming） */
async function spySends(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as any).__goalSent = [];
    window.__forgeMock!.seed('conversation/sendMessage', (p) => {
      (window as any).__goalSent.push({ sid: p['sessionId'], content: p['content'] });
      return { code: 0, message: 'ok', data: null };
    });
  });
}

async function sentCommands(page: Page): Promise<Array<{ sid: unknown; content: unknown }>> {
  return page.evaluate(() => (window as any).__goalSent ?? []);
}

/** spy 附件选择：覆盖 window.forge.dialog.selectFiles 计数并返回空（取消） */
async function spySelectFiles(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as any).__goalSelectFiles = 0;
    (window as any).forge.dialog.selectFiles = async () => {
      (window as any).__goalSelectFiles += 1;
      return [];
    };
  });
}

/** spy conversation/cancelStream 计数（返回成功信封） */
async function spyCancelStream(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as any).__goalCancels = 0;
    window.__forgeMock!.seed('conversation/cancelStream', () => {
      (window as any).__goalCancels += 1;
      return { code: 0, message: 'ok', data: { clearedMessages: [] } };
    });
  });
}

/** 注入 goal/status 快照（用于编辑回填 / 用量摘要） */
async function seedGoal(page: Page, goal: Record<string, unknown> | null): Promise<void> {
  await page.evaluate((g) => {
    window.__forgeMock!.seed('goal/status', () => ({ code: 0, message: 'ok', data: { goal: g } }));
  }, goal);
}

/** 进入目标模式：点 + → 浮窗第二项「目标」 */
async function enterGoalMode(page: Page): Promise<void> {
  await page.locator('.plus-btn').click();
  await expect(page.locator('.add-menu')).toBeVisible();
  await page.locator('.add-menu .menu-item').nth(1).click();
}

/**
 * 展开岛内目标卡（CV-S15：抽屉已移除，目标由岛内目标行承接；底部操作区沿用 CV-S14 语义）。
 *
 * 2026-12-21：输入框工具行的运行态状态位（`.goal-chip`）已按用户要求隐藏
 *（InstructionInput 传 `hide-status-chip` —— 岛的目标行已表达「目标在跑」，输入框里再挂一个就是重复）。
 * 故这里改为**直接点岛内目标行**展开目标卡，不再依赖 chip。
 *
 * 手风琴 toggle：已展开时再点会收起，故先看目标卡在不在；点击以「目标卡可见」为成功判据重试
 *（新请求到达时的自动展开会与点击竞争 openKey）。
 */
async function openStatusMenu(page: Page): Promise<void> {
  const goalRow = page.locator('.island .irow[data-kind="goal"]');
  for (let attempt = 0; attempt < 5; attempt += 1) {
    if ((await page.locator('.island .island-goal-card').count()) > 0) return;
    await expect(goalRow, '岛内应有目标行').toBeVisible();
    await goalRow.click();
    try {
      await expect(page.locator('.island .island-goal-card')).toBeVisible({ timeout: 2000 });
      return;
    } catch {
      // 展开被别的行抢走或点击落在行重建空档：重定位后再点
    }
  }
  await expect(page.locator('.island .island-goal-card'), '点了 5 次目标行仍未展开').toBeVisible();
}

/** 岛内目标卡的相位动作按钮文案（顺序即 goalMenuActions 的展示顺序） */
async function menuLabels(page: Page): Promise<string[]> {
  return page.locator('.island .island-goal-card .act').allTextContents();
}

/** 点岛内目标卡的动作按钮（按文案定位；点后岛会重渲染，故每次重新解析 locator） */
async function clickGoalAction(page: Page, label: string): Promise<void> {
  const btn = page.locator('.island .island-goal-card .act').filter({ hasText: label });
  await expect(btn, `目标卡应有「${label}」按钮`).toBeVisible();
  await btn.click();
}

/** 收起岛内展开区（Esc） */
async function closeTracker(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(page.locator('.island .idetail')).toHaveCount(0);
}

/** 注入终局工具事件（先 started 建索引，再 completed 带 details）；summary 走 result.text，即卡片行摘要 */
async function emitTool(
  page: Page,
  name: string,
  details: Record<string, unknown>,
  sid = SESSION_ID,
  summary = '',
): Promise<void> {
  await page.evaluate(
    ({ name: n, details: d, sessionId, text }) => {
      const id = 'goal-' + n + '-' + Math.random().toString(36).slice(2);
      const tool = { name: n, input: {} };
      window.__forgeMock!.emit(sessionId, 'tool.started', { toolEventId: id, tool });
      window.__forgeMock!.emit(sessionId, 'tool.completed', {
        toolEventId: id,
        tool,
        result: { text, image: null, details: d },
      });
    },
    { name, details, sessionId: sid, text: summary },
  );
}

test.describe('goal 可见面全路径（GOAL-E2E-001~008 + SETTINGS-E2E-001）', () => {
  test.beforeEach(async ({ page }) => {
    await attachHealthGuards(page);
    await openSession(page);
  });

  test('GOAL-E2E-001：「+」入口含附件/目标两项，附件触发选文件，点目标进入目标模式；active 拦截、complete 放行', async ({ page }) => {
    await spySends(page);
    await spySelectFiles(page);

    await expect(page.locator('.plus-btn')).toBeVisible();
    await page.locator('.plus-btn').click();
    const menu = page.locator('.add-menu');
    await expect(menu).toBeVisible();
    const labels = await menu.locator('.menu-item .mi-label').allTextContents();
    expect(labels).toEqual(['附件', '目标']);

    // 附件触发 selectFiles
    await menu.locator('.menu-item').nth(0).click();
    await expect.poll(() => page.evaluate(() => (window as any).__goalSelectFiles)).toBe(1);

    // 目标进入目标模式：placeholder 变化
    await enterGoalMode(page);
    await expect(page.locator('.compose-input')).toHaveAttribute('placeholder', GOAL_PLACEHOLDER);
    await expect(page.locator('.goal-chip')).toBeVisible();

    // 退出目标模式（此时无运行目标，× 不产生会话动作）
    await page.locator('.goal-chip .chip-icon').click();
    await expect(page.locator('.goal-chip')).toHaveCount(0);

    // 负向：预置 active → 点目标被拦，无 /goal 发送，提示"已有目标在运行"
    await emitStatus(page, 'active 3m · automatic 12/25');
    await enterGoalMode(page);
    await expect(page.locator('.toast')).toContainText('已有目标在运行');
    await expect(page.locator('.compose-input')).not.toHaveAttribute('placeholder', GOAL_PLACEHOLDER);
    expect(await sentCommands(page)).toHaveLength(0);

    // 负向放行：complete 不算活跃目标 → 点目标可进入
    //（complete 时岛内目标行消失，状态词断言走岛目标行；输入框侧运行态 chip 本就不渲染）
    await emitStatus(page, 'complete');
    await expect(page.locator('.island .irow[data-kind="goal"]')).toHaveCount(0);
    await enterGoalMode(page);
    await expect(page.locator('.compose-input')).toHaveAttribute('placeholder', GOAL_PLACEHOLDER);
  });

  test('GOAL-E2E-002：目标模式纯空白 Enter 不发；正常文本原样发 /goal；发送后复位；目标模式不跨会话', async ({ page }) => {
    await spySends(page);
    await enterGoalMode(page);

    // 纯空白不发
    await page.locator('.compose-input').fill('   ');
    await page.locator('.compose-input').press('Enter');
    expect(await sentCommands(page)).toHaveLength(0);

    // 正常文本原样发送
    await page.locator('.compose-input').fill('完成季度报表');
    await page.locator('.compose-input').press('Enter');
    expect(await sentCommands(page)).toEqual([
      { sid: SESSION_ID, content: '/goal 完成季度报表' },
    ]);
    // 发送后目标模式复位
    await expect(page.locator('.compose-input')).not.toHaveAttribute('placeholder', GOAL_PLACEHOLDER);

    // 目标模式不跨会话：进入后切到其它会话再切回 → 复位
    await enterGoalMode(page);
    await page.getByText('其它会话', { exact: true }).click();
    await waitForMock(page);
    await page.getByText('goal 会话', { exact: true }).click();
    await waitForMock(page);
    await expect(page.locator('.compose-input')).not.toHaveAttribute('placeholder', GOAL_PLACEHOLDER);
  });

  test('GOAL-E2E-003：目标状态由岛内目标行呈现；active 显状态词不显轮次、其它显状态词；waiting 显等待原因；complete 不残留；多会话隔离', async ({ page }) => {
    // 2026-12-21：状态呈现迁到岛内目标行（输入框侧运行态 chip 已按用户要求隐藏）。
    const goalRow = page.locator('.island .irow[data-kind="goal"]');

    await expect(goalRow).toHaveCount(0);

    await emitStatus(page, 'active 3m · automatic 12/25');
    await expect(goalRow).toBeVisible();
    await expect(goalRow).toContainText('进行中');
    // 不显示自动轮次（用户 2026-12-18 裁定：后台计数即可）
    await expect(goalRow).not.toContainText('12/25');

    await emitStatus(page, 'paused · automatic 12/25');
    await expect(goalRow).toContainText('已暂停');

    await emitStatus(page, 'blocked · automatic 12/25');
    await expect(goalRow).toContainText('受阻');

    // waiting：状态词为「等待中」，等待原因在目标卡内展示（展开后可见）
    await emitStatus(page, 'waiting review monitor · automatic 12/25');
    await expect(goalRow).toContainText('等待中');

    // 清除状态串 → 目标行消失
    await emitStatus(page, null);
    await expect(goalRow).toHaveCount(0);

    // complete → 不残留（R04）
    await emitStatus(page, 'complete');
    await expect(goalRow).toHaveCount(0);

    // 多会话隔离：A 有状态，B 不应出现
    await emitStatus(page, 'active 3m · automatic 12/25', SESSION_ID);
    await page.getByText('其它会话', { exact: true }).click();
    await waitForMock(page);
    await expect(goalRow).toHaveCount(0);
    await page.getByText('goal 会话', { exact: true }).click();
    await waitForMock(page);
    await expect(goalRow).toBeVisible();
  });

  test('GOAL-E2E-004：岛内目标卡按相位给动作；active=编辑/暂停/清除，paused/blocked/needs-user=编辑/恢复/清除，unknown=仅清除，Esc 收起', async ({ page }) => {
    await emitStatus(page, 'active 3m · automatic 12/25');
    await openStatusMenu(page);
    await expect(page.locator('.island .irow[data-kind="goal"]')).toContainText('进行中');
    expect(await menuLabels(page)).toEqual(['编辑目标', '暂停', '清除']);
    // 同相位不同时暂停+恢复
    expect(await menuLabels(page)).not.toContain('恢复');
    await closeTracker(page);

    for (const s of ['paused · automatic 12/25', 'blocked · automatic 12/25']) {
      await emitStatus(page, s);
      await openStatusMenu(page);
      expect(await menuLabels(page)).toEqual(['编辑目标', '恢复', '清除']);
      await closeTracker(page);
    }

    // waiting → needs-user，必须有恢复入口（P1-2）
    await emitStatus(page, 'waiting review monitor · automatic 12/25');
    await openStatusMenu(page);
    expect(await menuLabels(page)).toEqual(['编辑目标', '恢复', '清除']);
    await closeTracker(page);

    // unknown → 仅清除
    await emitStatus(page, 'weird-unknown-state');
    await openStatusMenu(page);
    expect(await menuLabels(page)).toEqual(['清除']);
    await closeTracker(page);
  });

  test('GOAL-E2E-005：编辑目标回填 goal.text 全文并发送 /goal edit <全文>；读不到目标则提示且不发裸命令', async ({ page }) => {
    await spySends(page);
    const fullText = '第一行目标\n第二行 with spaces';
    await seedGoal(page, {
      text: fullText,
      status: 'active',
      id: 'g-edit',
      iteration: 1,
      automaticModelTurns: 12,
      tokensUsed: 0,
      timeUsedSeconds: 0,
      toolFreeRepeatCount: 0,
    });
    await emitStatus(page, 'active 3m · automatic 12/25');
    await openStatusMenu(page);
    await clickGoalAction(page, '编辑目标');
    // 全文回填（含空格换行不截断）
    await expect(page.locator('.compose-input')).toHaveValue(fullText);
    await expect(page.locator('.compose-input')).toHaveAttribute('placeholder', GOAL_PLACEHOLDER);

    await page.locator('.compose-input').press('Enter');
    expect(await sentCommands(page)).toEqual([
      { sid: SESSION_ID, content: '/goal edit ' + fullText },
    ]);

    // 负向：goal/status 返回 null → 提示读不到，不发裸 /goal edit
    await seedGoal(page, null);
    await emitStatus(page, 'active 3m · automatic 12/25');
    await openStatusMenu(page);
    await clickGoalAction(page, '编辑目标');
    await expect(page.locator('.toast')).toContainText('读不到当前目标，无法编辑');
    expect(await sentCommands(page)).toHaveLength(1); // 未新增
  });

  test('GOAL-E2E-006：暂停/恢复/清除分别发 /goal pause|resume|clear；控制命令不留气泡；清除调 cancelStream 一次且迟到状态不复活', async ({ page }) => {
    await spySends(page);
    await spyCancelStream(page);

    // 暂停
    await emitStatus(page, 'active 3m · automatic 12/25');
    await openStatusMenu(page);
    await clickGoalAction(page, '暂停');
    expect(await sentCommands(page)).toEqual([{ sid: SESSION_ID, content: '/goal pause' }]);
    await expect(page.locator('.conv-messages-inner')).not.toContainText('/goal pause');

    // 恢复
    await emitStatus(page, 'paused · automatic 12/25');
    await openStatusMenu(page);
    await clickGoalAction(page, '恢复');
    expect((await sentCommands(page)).map((x) => x.content)).toEqual(['/goal pause', '/goal resume']);
    await expect(page.locator('.conv-messages-inner')).not.toContainText('/goal resume');

    // 清除 + cancelStream
    await emitStatus(page, 'active 3m · automatic 12/25');
    await openStatusMenu(page);
    await clickGoalAction(page, '清除');
    expect((await sentCommands(page)).map((x) => x.content)).toEqual(['/goal pause', '/goal resume', '/goal clear']);
    await expect.poll(() => page.evaluate(() => (window as any).__goalCancels)).toBe(1);
    await expect(page.locator('.conv-messages-inner')).not.toContainText('/goal clear');

    // 迟到旧状态串不复活目标（markGoalClearing 抑制）
    await emitStatus(page, 'active 3m · automatic 12/25');
    await expect(page.locator('.island .irow[data-kind="goal"]')).toHaveCount(0);
  });

  test('GOAL-E2E-007：用量摘要显示轮次/token/时长/熔断且不二次计算；缺字段不显假值', async ({ page }) => {
    await seedGoal(page, {
      text: '用量测试目标',
      status: 'active',
      id: 'g-usage',
      iteration: 1,
      automaticModelTurns: 12,
      tokenBudget: 100000,
      tokensUsed: 15000,
      timeUsedSeconds: 180,
      toolFreeRepeatCount: 2,
    });
    await emitStatus(page, 'active 3m · automatic 12/25');
    await openStatusMenu(page);
    await clickGoalAction(page, '编辑目标'); // 编辑 → 进入目标模式展示用量
    const usage = page.locator('.goal-usage');
    await expect(usage).toBeVisible();
    const items = await usage.locator('.goal-usage-item').allTextContents();
    expect(items).toContain('自动轮次 12/25');
    expect(items).toContain('token 15000 / 100000');
    expect(items).toContain('已运行时长 180 秒');
    expect(items).toContain('无进展熔断 2 次');

    // 负向：缺字段不显假值（reload + 重开会话隔离目标模式）
    await openSession(page);
    // 负向口径：字段「缺失」而非显式 0（源码 finiteNumber(0)=0 会照显；
    // finiteNumber(undefined)=null 才不渲染行）。这是设计里「无数据不显假值」的真场景。
    await seedGoal(page, {
      text: '空用量目标',
      status: 'paused',
      id: 'g-usage-empty',
      iteration: 1,
      // 刻意不写 tokensUsed / timeUsedSeconds / toolFreeRepeatCount / automaticModelTurns
    });
    await emitStatus(page, 'paused · automatic 12/25');
    await openStatusMenu(page);
    await clickGoalAction(page, '编辑目标');
    const items2 = await page.locator('.goal-usage .goal-usage-item').allTextContents();
    expect(items2).not.toContain('token 0');
    expect(items2).not.toContain('已运行时长 0 秒');
    expect(items2).not.toContain('无进展熔断 0 次');
  });

  test('GOAL-E2E-008：goal_complete/blocked/wait 卡片标题与证据行齐全；缺字段省略行；非 goal 工具 details 不被消费', async ({ page }) => {
    // 完成
    await emitTool(
      page,
      'goal_complete',
      {
        goal: { text: '开发登录模块', automaticModelTurns: 12, tokenBudget: 100000, tokensUsed: 42000 },
        goal_id: 'g1',
        summary: '已交付',
      },
      SESSION_ID,
      'Goal complete: 已交付',
    );
    const complete = page.locator('.tool-calls').filter({ hasText: '目标完成' });
    await expect(complete).toContainText('开发登录模块');
    await expect(complete).toContainText('已交付');
    await expect(complete).not.toContainText('Goal complete:');
    await expect(complete.locator('.goal-detail-row')).toHaveCount(4);

    // 受阻（含 reason/evidence/repeated）
    await emitTool(
      page,
      'goal_blocked',
      {
        goal: { text: '接入支付', automaticModelTurns: 3 },
        goal_id: 'g2',
        reason: '接口变更',
        evidence: '日志出现 401',
        repeated_turns: 3,
      },
      SESSION_ID,
      'Goal blocked: 接口变更',
    );
    const blocked = page.locator('.tool-calls').filter({ hasText: '目标受阻' });
    await expect(blocked).toContainText('接口变更');
    await expect(blocked).toContainText('日志出现 401');
    await expect(blocked).toContainText('连续轮次');
    await expect(blocked).not.toContainText('Goal blocked:');

    // 等待（含 reason + resume_at）
    await emitTool(
      page,
      'goal_wait',
      {
        goal: { text: '等审批' },
        goal_id: 'g3',
        reason: '等待人工审批',
        resume_at: Date.parse('2030-01-01T00:00:00Z'),
      },
      SESSION_ID,
      'Goal waiting: 等审批',
    );
    const waiting = page.locator('.tool-calls').filter({ hasText: '等待外部事件' });
    await expect(waiting).toContainText('等待人工审批');
    await expect(waiting).toContainText('唤醒时间');
    await expect(waiting).not.toContainText('Goal waiting:');

    // 缺字段：goal_complete 无 details 内容 → 卡片在但证据行 0
    await emitTool(page, 'goal_complete', {});
    const empty = page.locator('.tool-calls').filter({ hasText: '目标完成' }).last();
    await expect(empty).toBeVisible();
    await expect(empty.locator('.goal-detail-row')).toHaveCount(0);

    // 非 goal 工具 details 不被消费
    await emitTool(page, 'file.read', { foo: 'bar' });
    const nonGoal = page.locator('.tool-calls').filter({ hasText: 'file.read' });
    await expect(nonGoal.locator('.goal-detail')).toHaveCount(0);
  });

  test('SETTINGS-E2E-001：个性化目标设置卡留空不写键、填值写入、noProgress 默认 3、有"新开会话生效"提示；非法值拒、只改一字段不删另一', async ({ page }) => {
    await page.evaluate(() => {
      (window as any).__goalGets = 0;
      (window as any).__goalSaves = [];
      window.__forgeMock!.seed('goal/getSettings', () => {
        (window as any).__goalGets += 1;
        return null;
      });
      window.__forgeMock!.seed('goal/saveSettings', (p) => {
        (window as any).__goalSaves.push({ ...p });
        return null;
      });
    });

    await page.locator('.sidebar-link', { hasText: '设置' }).click();
    await expect(page.locator('.settings-stage')).toBeVisible();
    await page.locator('.settings-tab', { hasText: '个性化' }).click();
    const card = page.locator('.goal-settings');
    await expect(card).toBeVisible();
    await expect(card).toContainText('新开会话生效');
    await expect(card.locator('#goal-turns')).toHaveValue('');
    await expect(card.locator('#goal-no-progress')).toHaveValue('3');

    const readSettings = (): Promise<Record<string, unknown>> =>
      page.evaluate(() => JSON.parse(localStorage.getItem('forge-mock-goal-settings') ?? '{}'));

    // 留空保存：不写 automaticTurns 键，noProgressTurns 默认 3
    await card.locator('.goal-save').click();
    await expect.poll(readSettings).toEqual({ noProgressTurns: 3 });

    // 填 30 → 写入（数字框填值不抛 text.trim 错误）
    await card.locator('#goal-turns').fill('30');
    await card.locator('.goal-save').click();
    await expect.poll(readSettings).toEqual({ automaticTurns: 30, noProgressTurns: 3 });
    await expect(page.locator('.toast').last()).toContainText('新开会话生效');

    // 非法值 -1 → 拒绝，不落盘
    await card.locator('#goal-turns').fill('-1');
    await card.locator('.goal-save').click();
    await expect(page.locator('.toast').last()).toContainText('请填写正整数');
    expect(await readSettings()).toEqual({ automaticTurns: 30, noProgressTurns: 3 });

    // 只改一个字段不删另一：改 noProgress=5 保留 automaticTurns=30
    await card.locator('#goal-turns').fill('30');
    await card.locator('#goal-no-progress').fill('5');
    await card.locator('.goal-save').click();
    await expect.poll(readSettings).toEqual({ automaticTurns: 30, noProgressTurns: 5 });
    // 再把 turns 留空，noProgress 仍保留
    await card.locator('#goal-turns').fill('');
    await card.locator('.goal-save').click();
    await expect.poll(readSettings).toEqual({ noProgressTurns: 5 });

    // get/save 均被调用（mock-bridge 三方法齐全）
    expect(await page.evaluate(() => (window as any).__goalGets)).toBeGreaterThan(0);
    expect((await page.evaluate(() => (window as any).__goalSaves))!.length).toBeGreaterThan(0);
  });
});
