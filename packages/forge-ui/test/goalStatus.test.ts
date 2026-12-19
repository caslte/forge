/**
 * goal 状态解析的纯函数单测。
 *
 * 守护的真实回归：pi-goal 改版换状态串格式时，这里红掉 = 徽标会显示错，
 * 而错误的进度提示比没有提示更糟（用户会以为目标还在跑）。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { goalStateNeedsUser, parseGoalStatus } from '../src/utils/goalStatus.ts';
import { goalBadgeStatePhase, goalMenuActions } from '../src/utils/goalPhase.ts';

test('空串 / null / undefined 返回 null（UI 据此隐藏徽标）', () => {
  assert.equal(parseGoalStatus(null), null);
  assert.equal(parseGoalStatus(undefined), null);
  assert.equal(parseGoalStatus(''), null);
  assert.equal(parseGoalStatus('   '), null);
});

test('active + 耗时 + 轮次：最常见形态', () => {
  const view = parseGoalStatus('active 3m · automatic 12/25');
  assert.ok(view);
  assert.equal(view!.state, 'active');
  assert.equal(view!.label, '进行中');
  assert.equal(view!.usedTurns, 12);
  assert.equal(view!.limitTurns, 25);
  assert.equal(view!.turnLabel, '12/25');
  assert.equal(view!.budgetLabel, null);
  assert.equal(view!.waitingReason, null);
});

test('active + token 预算：budgetLabel 抽出用量', () => {
  const view = parseGoalStatus('active 18k/100k · automatic 12/25');
  assert.ok(view);
  assert.equal(view!.state, 'active');
  assert.equal(view!.budgetLabel, '18k/100k');
  assert.equal(view!.turnLabel, '12/25');
});

test('active + Unlimited：轮次上限为 null，只显示 ∞', () => {
  const view = parseGoalStatus('active 3m · automatic Unlimited');
  assert.ok(view);
  assert.equal(view!.unlimited, true);
  assert.equal(view!.limitTurns, null);
  // pi-goal 的 Unlimited 形态不带已用轮数，故只能给 `∞`（不能是 `null/∞`）
  assert.equal(view!.usedTurns, null);
  assert.equal(view!.turnLabel, '∞');
});

test('waiting：抽出等待原因', () => {
  const view = parseGoalStatus('waiting review monitor · automatic 12/25');
  assert.ok(view);
  assert.equal(view!.state, 'waiting');
  assert.equal(view!.label, '等待中');
  assert.equal(view!.waitingReason, 'review monitor');
  assert.equal(view!.turnLabel, '12/25');
});

test('paused（含续跑上限触发）：解析出轮次', () => {
  const limited = parseGoalStatus('paused · automatic limit 25/25');
  assert.ok(limited);
  assert.equal(limited!.state, 'paused');
  assert.equal(limited!.label, '已暂停');
  assert.equal(limited!.turnLabel, '25/25');

  const plain = parseGoalStatus('paused · automatic 12/25');
  assert.ok(plain);
  assert.equal(plain!.state, 'paused');
  assert.equal(plain!.turnLabel, '12/25');
});

test('blocked / usage / budget：三种「需用户介入」终局', () => {
  const blocked = parseGoalStatus('blocked · automatic 12/25');
  assert.equal(blocked!.state, 'blocked');
  assert.equal(blocked!.label, '受阻');

  const usage = parseGoalStatus('usage · automatic 12/25');
  assert.equal(usage!.state, 'usage');
  assert.equal(usage!.label, '额度用尽');

  const budget = parseGoalStatus('budget 100k/100k · automatic 12/25');
  assert.equal(budget!.state, 'budget');
  assert.equal(budget!.label, '预算用尽');
  assert.equal(budget!.budgetLabel, '100k/100k');
});

test('complete：无分段形态', () => {
  const view = parseGoalStatus('complete');
  assert.ok(view);
  assert.equal(view!.state, 'complete');
  assert.equal(view!.label, '已完成');
  assert.equal(view!.turnLabel, '');
});

test('未知形态：原样展示，不猜测语义', () => {
  const raw = 'some-future-status · automatic 1/2';
  const view = parseGoalStatus(raw);
  assert.ok(view);
  assert.equal(view!.state, 'unknown');
  // label 用整串原文（不只 head）——未知形态下宁可多显示，也不要让用户漏看状态
  assert.equal(view!.label, raw);
  assert.equal(view!.raw, raw);
  // 仍能解析出轮次，即使状态词不认识
  assert.equal(view!.turnLabel, '1/2');
});

test('缺 automatic 段时不报错（turnLabel 为空）', () => {
  const view = parseGoalStatus('paused');
  assert.ok(view);
  assert.equal(view!.state, 'paused');
  assert.equal(view!.turnLabel, '');
  assert.equal(view!.usedTurns, null);
});

test('goalStateNeedsUser：只有三种终局需要用户介入', () => {
  assert.equal(goalStateNeedsUser(parseGoalStatus('blocked · automatic 12/25')), true);
  assert.equal(goalStateNeedsUser(parseGoalStatus('usage · automatic 12/25')), true);
  assert.equal(goalStateNeedsUser(parseGoalStatus('budget 100k/100k · automatic 12/25')), true);

  assert.equal(goalStateNeedsUser(parseGoalStatus('active 3m · automatic 12/25')), false);
  assert.equal(goalStateNeedsUser(parseGoalStatus('waiting x · automatic 12/25')), false);
  assert.equal(goalStateNeedsUser(parseGoalStatus('paused · automatic 12/25')), false);
  assert.equal(goalStateNeedsUser(parseGoalStatus('complete')), false);
  assert.equal(goalStateNeedsUser(null), false);
});

test('耗时与预算不混淆：active 3m 不被当成预算', () => {
  const view = parseGoalStatus('active 3m · automatic 12/25');
  assert.equal(view!.budgetLabel, null, '`3m` 是耗时不是 token 预算');
});

/**
 * pi-goal 0.58.3 的真实 formatStatus 输出（QA 实测，runtime.ts:1526-1548）。
 *
 * 守护的真实回归：升级后带 token 预算的目标状态串变成 `82k tok left` / `20k tok over` /
 * `token limit`，旧解析器全落 unknown → 状态位显示英文原文、抽屉底部只剩「清除」，
 * 用户丢了「编辑 / 暂停 / 恢复」入口（AC-CV-074/075）。
 */
test('pi-goal 0.58.3 真实状态串：全部解析出中文状态词/相位/动作/预算标签，不落 unknown', () => {
  const cases: Array<{
    raw: string;
    state: string;
    label: string;
    actions: string[];
    budget?: string | null;
  }> = [
    // 进行中：无预算 / 有预算剩余（动作 edit/pause/clear）
    { raw: 'active 3m', state: 'active', label: '进行中', actions: ['edit', 'pause', 'clear'], budget: null },
    { raw: '82k tok left', state: 'active', label: '进行中', actions: ['edit', 'pause', 'clear'], budget: '剩余 82k' },
    { raw: '500 tok left', state: 'active', label: '进行中', actions: ['edit', 'pause', 'clear'], budget: '剩余 500' },
    { raw: '1.5m tok left', state: 'active', label: '进行中', actions: ['edit', 'pause', 'clear'], budget: '剩余 1.5m' },
    // 预算用尽 / 超出：动作 edit/resume/clear
    { raw: '20k tok over', state: 'budget', label: '预算用尽', actions: ['edit', 'resume', 'clear'], budget: '超出 20k' },
    { raw: 'token limit', state: 'budget', label: '预算用尽', actions: ['edit', 'resume', 'clear'] },
    // 暂停（含安全暂停 / 续跑上限）
    { raw: 'paused', state: 'paused', label: '已暂停', actions: ['edit', 'resume', 'clear'] },
    { raw: 'paused · stalled', state: 'paused', label: '已暂停', actions: ['edit', 'resume', 'clear'] },
    { raw: 'paused prev limit', state: 'paused', label: '已暂停', actions: ['edit', 'resume', 'clear'] },
    { raw: 'paused auto 25/25', state: 'paused', label: '已暂停', actions: ['edit', 'resume', 'clear'] },
    // 等待 / 受阻 / 额度用尽
    { raw: 'waiting', state: 'waiting', label: '等待中', actions: ['edit', 'resume', 'clear'] },
    { raw: 'blocked', state: 'blocked', label: '受阻', actions: ['edit', 'resume', 'clear'] },
    { raw: 'usage limit', state: 'usage', label: '额度用尽', actions: ['edit', 'resume', 'clear'] },
    // 完成
    { raw: 'complete', state: 'complete', label: '已完成', actions: ['clear'] },
  ];

  for (const c of cases) {
    const view = parseGoalStatus(c.raw);
    assert.ok(view, `${c.raw} 解析为 null`);
    assert.equal(view.state, c.state, `${c.raw} 的 state`);
    assert.equal(view.label, c.label, `${c.raw} 的 label`);
    assert.notEqual(view.state, 'unknown', `${c.raw} 不得落 unknown`);
    // 状态位只显示状态词，不显示英文原文
    assert.notEqual(view.label, c.raw, `${c.raw} 不应原样透传英文`);
    if (c.budget !== undefined) assert.equal(view.budgetLabel, c.budget, `${c.raw} 的 budgetLabel`);
    const actions = goalMenuActions(goalBadgeStatePhase(view.state)).map((a) => a.kind);
    assert.deepEqual(actions, c.actions, `${c.raw} 的动作`);
  }
});

test('pi-goal 0.58.3 真实状态串：旧格式兼容不回归（automatic 轮次仍可解析）', () => {
  const oldActive = parseGoalStatus('active 27s · automatic 12/25');
  assert.equal(oldActive!.state, 'active');
  assert.equal(oldActive!.turnLabel, '12/25');

  const oldPaused = parseGoalStatus('paused · automatic 0/25');
  assert.equal(oldPaused!.state, 'paused');
  assert.equal(oldPaused!.turnLabel, '0/25');

  const oldWaiting = parseGoalStatus('waiting review monitor · automatic 3/25');
  assert.equal(oldWaiting!.state, 'waiting');
  assert.equal(oldWaiting!.waitingReason, 'review monitor');
});
