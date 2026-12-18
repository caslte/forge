/**
 * 目标相位与操作条目的纯函数单测（goal 接入，2026-11-03）。
 *
 * 职责切分（踩过坑，写清楚免得后人再混）：
 * - **状态位文案**取 pi-goal 的 `setStatus` 状态串（`parseGoalStatus` 已覆盖 12 例），
 *   因为轮次上限 `12/25` 来自 pi-goal 的设置，**不在**会话里的目标快照中 ——
 *   从快照拼上限等于 forge 自己编一个数。
 * - **相位与操作条目**在本文件：由 pi-goal 的 status 推导。
 *
 * 守护的真实回归：
 * 1. `usage_limited` / `budget_limited` 属于"需用户介入"，直接当普通进行中显示会让
 *    用户以为还在跑，实际上它已经停了。
 * 2. 操作条目必须随相位变：paused 给"恢复"、active 给"暂停"，两个都给会点错；
 *    complete 只给"清除"（pi-goal 对其它写入会拒绝）。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { goalMenuActions, goalSlotPhase } from '../src/utils/goalPhase.ts';

test('active → active 相位', () => {
  assert.equal(goalSlotPhase('active'), 'active');
});

test('paused / blocked / complete → 各自相位（不与 active 混）', () => {
  assert.equal(goalSlotPhase('paused'), 'paused');
  assert.equal(goalSlotPhase('blocked'), 'blocked');
  assert.equal(goalSlotPhase('complete'), 'complete');
});

test('usage_limited / budget_limited 归入需用户介入（不能显示成普通进行中）', () => {
  assert.equal(goalSlotPhase('usage_limited'), 'needs-user');
  assert.equal(goalSlotPhase('budget_limited'), 'needs-user');
});

// P1-2 返工：waiting 不是 unknown（不能掉 only-clear 死路），必须给 编辑/恢复/清除。
test('waiting → needs-user，且有「恢复」入口', () => {
  assert.equal(goalSlotPhase('waiting'), 'needs-user');
  assert.deepEqual(goalMenuActions(goalSlotPhase('waiting')).map((a) => a.kind), ['edit', 'resume', 'clear']);
});

test('未知 status 归为 unknown（不猜语义）', () => {
  assert.equal(goalSlotPhase('something_new'), 'unknown');
  assert.equal(goalSlotPhase(''), 'unknown');
});

test('active 的操作：编辑 / 暂停 / 清除（没有「恢复」）', () => {
  assert.deepEqual(goalMenuActions('active').map((a) => a.kind), ['edit', 'pause', 'clear']);
});

test('paused 的操作：编辑 / 恢复 / 清除（没有「暂停」）', () => {
  assert.deepEqual(goalMenuActions('paused').map((a) => a.kind), ['edit', 'resume', 'clear']);
});

test('blocked 的操作：编辑 / 恢复 / 清除', () => {
  assert.deepEqual(goalMenuActions('blocked').map((a) => a.kind), ['edit', 'resume', 'clear']);
});

test('needs-user（额度 / 预算耗尽）也给恢复入口', () => {
  assert.deepEqual(goalMenuActions('needs-user').map((a) => a.kind), ['edit', 'resume', 'clear']);
});

test('complete 只给「清除」（pi-goal 会拒绝其它写入）', () => {
  assert.deepEqual(goalMenuActions('complete').map((a) => a.kind), ['clear']);
});

test('unknown 只给「清除」（状态不明时不做写入冒险）', () => {
  assert.deepEqual(goalMenuActions('unknown').map((a) => a.kind), ['clear']);
});

test('每个操作都带 i18n 文案键与 /goal 斜杠命令（UI 不复制状态机，只注入命令）', () => {
  for (const phase of ['active', 'paused', 'blocked', 'needs-user', 'complete', 'unknown'] as const) {
    for (const action of goalMenuActions(phase)) {
      // 文案走 i18n 键而不是写死中文：英文界面下也要出英文
      assert.ok(action.labelKey.length > 0, `${phase}/${action.kind} 缺文案键`);
      assert.match(action.labelKey, /^input\.goal\.action\./, `${phase}/${action.kind} 的键前缀不对`);
      assert.match(action.command, /^\/goal\s/, `${phase}/${action.kind} 的命令必须是 /goal 开头`);
    }
  }
});

/**
 * 2026-11-03 用户截图故障：点「编辑目标」只发出裸 `/goal edit`，
 * pi-goal 回 `Usage: /goal edit <goal_to_complete>` —— 它不会从状态回填全文。
 * 所以 edit 的 command 只能是前缀，真正的提交必须由输入框把全文拼上。
 */
test('编辑目标：命令是带尾随空格的「前缀」，不能是完整可发送的命令', () => {
  const edit = goalMenuActions('active').find((a) => a.kind === 'edit');
  assert.ok(edit);
  assert.equal(edit.command, '/goal edit ');
  // 必须以空格结尾 —— 调用方直接把目标全文接在后面
  assert.equal(edit.command.endsWith(' '), true);
});
