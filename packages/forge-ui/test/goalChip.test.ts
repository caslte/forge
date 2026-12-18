/**
 * 目标标记可见性（2026-11-03 用户：「默认会话不要目标模式，用户选择才有；
 * 目标执行完了，页面不要残留」）。
 *
 * 守护两个真实回归：
 * 1. **完成后不残留**：pi-goal 在目标完成后仍会 `setStatus('complete')`，
 *    若只判「有没有状态串」，标记会一直挂着 —— 用户以为还有目标在跑。
 * 2. **默认不显示**：没有任何目标、也没进目标模式时，工具行不该有目标痕迹。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { shouldShowGoalChip, isGoalEntryBlocked } from '../src/utils/goalChip.ts';

test('默认：无目标、未进目标模式 → 不显示标记', () => {
  assert.equal(shouldShowGoalChip(null, false), false);
});

test('目标模式已开启（还没提交）→ 显示标记，提示输入会被当作目标', () => {
  assert.equal(shouldShowGoalChip(null, true), true);
});

test('运行中 → 显示（用户需要看到进度）', () => {
  assert.equal(shouldShowGoalChip('active 27s · automatic 3/25', false), true);
});

test('已暂停 / 受阻 / 额度耗尽 → 显示（用户需要处理）', () => {
  assert.equal(shouldShowGoalChip('paused · automatic 3/25', false), true);
  assert.equal(shouldShowGoalChip('blocked · automatic 3/25', false), true);
  assert.equal(shouldShowGoalChip('usage · automatic 3/25', false), true);
  assert.equal(shouldShowGoalChip('budget 100k/100k · automatic 3/25', false), true);
});

test('已完成 → **不显示**（终局没有可操作的东西，页面不残留）', () => {
  assert.equal(shouldShowGoalChip('complete', false), false);
});

test('目标模式开着 + 目标已完成 → 仍显示（模式还没退出，得让用户能取消）', () => {
  assert.equal(shouldShowGoalChip('complete', true), true);
});

test('空串状态串（pi-goal 清除徽标）→ 不显示', () => {
  assert.equal(shouldShowGoalChip('', false), false);
  assert.equal(shouldShowGoalChip('   ', false), false);
});

// P1-1 返工：completed 状态串仍在，但不能当「活跃目标」把 +→目标 / 斜杠入口堵死。
test('complete 不算活跃目标 → 目标入口放行（可再建新目标）', () => {
  assert.equal(isGoalEntryBlocked('complete'), false);
});

test('active / paused / blocked / waiting → 仍是活跃目标，入口被拦', () => {
  assert.equal(isGoalEntryBlocked('active 3m · automatic 12/25'), true);
  assert.equal(isGoalEntryBlocked('paused · automatic 12/25'), true);
  assert.equal(isGoalEntryBlocked('blocked · automatic 12/25'), true);
  assert.equal(isGoalEntryBlocked('waiting review monitor · automatic 12/25'), true);
});

test('无目标 → 入口放行', () => {
  assert.equal(isGoalEntryBlocked(null), false);
  assert.equal(isGoalEntryBlocked(''), false);
});
