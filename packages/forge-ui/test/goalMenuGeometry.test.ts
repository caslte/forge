/**
 * 目标浮窗的垂直几何（2026-11-03）。
 *
 * 守护的真实回归：浮窗位置曾经写死成 `bottom: calc(100% + 105px)`，
 * 而触发器钉在输入框**底边** —— 输入框一长（拖 `.cb-resize` / 正文自动增高），
 * 写死的偏移就漂，浮窗压进输入区盖住正文（实测漂了 112~120px）。
 *
 * 正确口径是**相对输入框**：浮窗底边恒定停在「卡片上沿 − 间隙」，
 * 输入框多高都如此。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  GOAL_MENU_GAP,
  computeGoalMenuLift,
  goalMenuGap,
} from '../src/utils/goalMenuGeometry.ts';

/** 静息态实测值（1280×720 视口）：触发器底边 482、输入框卡片上沿 353 */
const ANCHOR_BOTTOM = 482;
const BOX_TOP = 353;

test('静息态：抬升量 = 触发器底边到卡片上沿的距离 + 间隙', () => {
  const lift = computeGoalMenuLift(ANCHOR_BOTTOM, BOX_TOP);
  assert.equal(lift, ANCHOR_BOTTOM - BOX_TOP + GOAL_MENU_GAP);
  assert.equal(lift, 137);
});

test('输入框变高（卡片上沿上移）→ 抬升量同步变大，间隙不变', () => {
  const grownBoxTop = BOX_TOP - 112; // 正文自动增高 112px 的实测值
  const lift = computeGoalMenuLift(ANCHOR_BOTTOM, grownBoxTop);
  assert.equal(lift, ANCHOR_BOTTOM - grownBoxTop + GOAL_MENU_GAP);
  // 关键：抬得更多，但间隙仍是 8 —— 这正是写死 105px 做不到的
  assert.equal(goalMenuGap(ANCHOR_BOTTOM, grownBoxTop, lift), GOAL_MENU_GAP);
});

test('用户拖高输入框（卡片上沿上移 120px）→ 间隙不变', () => {
  const draggedBoxTop = BOX_TOP - 120;
  const lift = computeGoalMenuLift(ANCHOR_BOTTOM, draggedBoxTop);
  assert.equal(goalMenuGap(ANCHOR_BOTTOM, draggedBoxTop, lift), GOAL_MENU_GAP);
});

test('间隙与输入框高度无关（扫一遍高度）', () => {
  for (const extra of [0, 30, 60, 90, 120, 200]) {
    const boxTop = BOX_TOP - extra;
    const lift = computeGoalMenuLift(ANCHOR_BOTTOM, boxTop);
    assert.equal(goalMenuGap(ANCHOR_BOTTOM, boxTop, lift), GOAL_MENU_GAP, `输入框 +${extra}px 时间隙漂了`);
  }
});

test('自定义间隙生效', () => {
  assert.equal(computeGoalMenuLift(ANCHOR_BOTTOM, BOX_TOP, 12), ANCHOR_BOTTOM - BOX_TOP + 12);
});

test('布局异常（卡片上沿跑到触发器之上）→ 抬升量 0，不返回负数', () => {
  // 负的 bottom 会把浮窗推到触发器下方（盖住工具行），必须夹到 0
  assert.equal(computeGoalMenuLift(300, 500), 0);
});
