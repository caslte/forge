/**
 * 目标标记文案单测（2026-11-03 真机实测故障）。
 *
 * 故障现场：点「暂停」→ pi-goal 回 `Goal paused: …`、状态串变 `paused · automatic 0/25`，
 * 但标记上仍显示 `0/25`。根因是「轮次优先」把状态吞了 —— 用户以为目标还在跑。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { goalChipLabel } from '../src/utils/goalChipLabel.ts';
import { parseGoalStatus } from '../src/utils/goalStatus.ts';

test('无目标 → 显示「目标」入口文案', () => {
  assert.equal(goalChipLabel(null, '目标'), '目标');
});

test('运行中 → 显示状态词「进行中」，不再显示轮次 3/25（用户裁定：后台计数即可）', () => {
  const v = parseGoalStatus('active 27s · automatic 3/25');
  assert.ok(v);
  assert.equal(goalChipLabel(v, '目标'), '进行中');
  assert.equal(goalChipLabel(v, '目标').includes('3/25'), false);
});

test('运行中 · 无限轮次 / 无轮次 → 仍显示「进行中」，不出现 ∞', () => {
  for (const status of ['active 3m · automatic Unlimited', 'active 27s']) {
    const v = parseGoalStatus(status);
    assert.ok(v);
    assert.equal(goalChipLabel(v, '目标'), '进行中');
    assert.equal(goalChipLabel(v, '目标').includes('∞'), false);
  }
});

test('已暂停 → 显示「已暂停」而不是轮次（关键回归）', () => {
  const v = parseGoalStatus('paused · automatic 0/25');
  assert.ok(v);
  assert.equal(goalChipLabel(v, '目标'), '已暂停');
});

test('受阻 → 显示「受阻」而不是轮次', () => {
  const v = parseGoalStatus('blocked · automatic 3/25');
  assert.ok(v);
  assert.equal(goalChipLabel(v, '目标'), '受阻');
});

test('已完成 → 显示「已完成」', () => {
  const v = parseGoalStatus('complete');
  assert.ok(v);
  assert.equal(goalChipLabel(v, '目标'), '已完成');
});

test('运行中但解析不出轮次 → 回落状态词（不能显示空）', () => {
  const v = parseGoalStatus('active 27s');
  assert.ok(v);
  assert.equal(goalChipLabel(v, '目标'), '进行中');
});
