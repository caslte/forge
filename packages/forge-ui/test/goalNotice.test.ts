/**
 * pi-goal 通知本地化单测（2026-11-03 用户反馈"右下角提示全是英文"）。
 *
 * 守护两个真实风险：
 * 1. **匹配不上要原样透出**：pi-goal 改版会加新文案，硬编码兜底会显示错误信息；
 *    宁可让用户看英文，也不能给一个译错的提示（尤其 blocked / 预算耗尽这类安全文案）。
 * 2. **参数不能被吞掉**：这些文案里嵌着目标全文、轮次数、token 数 ——
 *    模板化时漏捕获，用户就看不到自己的目标是什么了。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { localizeGoalNotice } from '../src/utils/goalNotice.ts';

test('启动目标（含自动续跑上限）→ 中文', () => {
  const r = localizeGoalNotice(
    'Goal started: 写一个for循环 1-5. Automatic work pauses after 25 responses; open /goal to monitor progress.',
  );
  assert.equal(r.translated, true);
  assert.equal(r.text, '目标已启动 写一个for循环 1-5（自动续跑上限 25 轮）');
  assert.equal(r.raw.includes('Goal started'), true, '原文必须保留');
});

test('暂停 / 恢复 / 清除 → 中文且带上目标全文', () => {
  const paused = localizeGoalNotice('Goal paused: 循环1-5');
  assert.equal(paused.text, '目标已暂停 循环1-5');

  const resumed = localizeGoalNotice('Goal resumed from paused: 循环1-5. The automatic-work counter will reset…');
  assert.equal(resumed.text, '目标已恢复 循环1-5');

  const cleared = localizeGoalNotice('Goal cleared: 循环1-5');
  assert.equal(cleared.text, '目标已清除 循环1-5');
});

/**
 * 2026-11-03 实测：`ToastNotification.vue` 会在第一个全角冒号 `：` 处把文案切成
 * label + value 两段，导致 `目标已启动：xxx` 被渲染成三段、冒号被挤到下一行。
 * 所以本地化文案**一律不得含全角冒号**。
 */
test('所有本地化文案都不含全角冒号（否则会被 toast 二次切分）', () => {
  const samples = [
    'Goal started: 循环1-5. Automatic work pauses after 25 responses; open /goal to monitor progress.',
    'Goal paused: 循环1-5',
    'Goal cleared: 循环1-5',
    'No active goal.',
    'Goal tools are unavailable, so the active goal was paused.',
  ];
  for (const s of samples) {
    const r = localizeGoalNotice(s);
    assert.equal(r.text.includes('：'), false, `文案含全角冒号：${r.text}`);
  }
});

test('受阻（用户截图里的那条）→ 中文', () => {
  const r = localizeGoalNotice(
    'Goal blocked after agent error (400: {"type":"bad_request_error","message":"invalid params, 400 (2013)"}). Resolve the blocker or run /goal resume to retry.',
  );
  assert.equal(r.translated, true);
  assert.equal(r.text.includes('目标已受阻'), true);
  assert.equal(r.text.includes('bad_request_error'), true, '错误详情不能丢，用户要能贴给我们');
});

test('自动续跑上限 → 中文且带轮次数字', () => {
  const r = localizeGoalNotice(
    'Automatic-work limit reached: 25 of 25 responses. Goal progress is saved with 18k cumulative tokens. Open /goal to review and continue.',
  );
  assert.equal(r.text.includes('25/25'), true);
});

test('未命中的新文案 → 原样透出（宁可英文，不能译错）', () => {
  const r = localizeGoalNotice('Some brand new pi-goal message nobody has seen yet.');
  assert.equal(r.translated, false);
  assert.equal(r.text, 'Some brand new pi-goal message nobody has seen yet.');
});

test('空串 / 非字符串不抛异常', () => {
  assert.equal(localizeGoalNotice('').translated, false);
  assert.equal(localizeGoalNotice(undefined as unknown as string).translated, false);
});

test('目标全文里的换行不会被正则打断', () => {
  const r = localizeGoalNotice('Goal started: 第一行\n第二行');
  assert.equal(r.text.includes('第一行'), true);
});
