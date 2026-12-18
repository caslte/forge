/**
 * 阶段2 A 包（R04 / R05 / R07 / R08 / R09）纯函数用例。
 *
 * 修前（旧实现）：
 * - R04：没有任何「complete 算不算活跃目标」的判定入口，InstructionInput 一律
 *   `goalStatusText.value !== null` 就拒 → complete 后无路可走。
 * - R05：goalSlotPhase('waiting') 落 unknown → 只有清除，没有恢复。
 * - R08：goalUsageItems 不存在，tokensUsed/timeUsedSeconds/toolFreeRepeatCount 零引用。
 * - R09：没有任何可 await 的发送时序护具，nextTick 等不到 sendMessage 落定。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isGoalEntryBlocked } from '../src/utils/goalChip.ts';
import {
  goalBadgeStatePhase,
  goalSlotPhase,
  goalMenuActions,
  goalUsageItems,
  runGoalClearSequence,
} from '../src/utils/goalPhase.ts';

// ===== R04：complete 是终局，不算活跃目标 → 入口必须放行 =====

test('R04：complete 状态不算活跃目标 → 入口不拦（可再建新目标）', () => {
  assert.equal(isGoalEntryBlocked('complete'), false);
});

test('R04：无目标（null / 空串 / 纯空白）→ 入口放行', () => {
  assert.equal(isGoalEntryBlocked(null), false);
  assert.equal(isGoalEntryBlocked(''), false);
  assert.equal(isGoalEntryBlocked('   '), false);
});

test('R04：真正活跃的相位仍然拦（active/paused/blocked/waiting/usage/budget）', () => {
  for (const text of [
    'active 27s · automatic 3/25',
    'paused · automatic 3/25',
    'blocked · automatic 3/25',
    'waiting review monitor · automatic 3/25',
    'usage · automatic 3/25',
    'budget 100k/100k · automatic 3/25',
  ]) {
    assert.equal(isGoalEntryBlocked(text), true, text);
  }
});

test('R04：未知状态串保守拦下（不认识的语义不冒进）', () => {
  assert.equal(isGoalEntryBlocked('something_new'), true);
});

// ===== R05：waiting 相位必须有恢复入口 =====

test('R05：waiting → needs-user 相位（不得落 unknown）', () => {
  assert.equal(goalSlotPhase('waiting'), 'needs-user');
  assert.notEqual(goalSlotPhase('waiting'), 'unknown');
});

test('R05：waiting 的菜单动作是 编辑/恢复/清除，不是 only-clear', () => {
  assert.deepEqual(goalMenuActions(goalSlotPhase('waiting')).map((a) => a.kind), ['edit', 'resume', 'clear']);
});

test('R05：GoalBadgeView.state=waiting → needs-user（GoalTools 相位映射的纯函数入口）', () => {
  assert.equal(goalBadgeStatePhase('waiting'), 'needs-user');
  assert.equal(goalBadgeStatePhase('active'), 'active');
  assert.equal(goalBadgeStatePhase('unknown'), 'unknown');
  assert.equal(goalBadgeStatePhase(undefined), 'unknown');
});

// ===== R08：用量摘要（字段来自 pi-goal 快照，只格式化不计算） =====

const FULL = {
  automaticModelTurns: 12,
  tokensUsed: 18_400,
  tokenBudget: 100_000,
  timeUsedSeconds: 200,
  toolFreeRepeatCount: 3,
};

test('R08：全量快照 → 轮次/token/时长/熔断四行都有，值来自快照', () => {
  const items = goalUsageItems(FULL, '12/25');
  assert.deepEqual(items.map((i) => i.key), ['turns', 'tokens', 'time', 'toolFreeRepeat']);
  assert.deepEqual(items.map((i) => i.value), ['12/25', '18400 / 100000', '200 秒', '3 次']);
});

test('R08：无 tokenBudget → 只显示已用 token，不拼 /undefined 假值', () => {
  const items = goalUsageItems({ tokensUsed: 500 });
  assert.deepEqual(items.map((i) => i.key), ['tokens']);
  assert.equal(items[0]!.value, '500');
});

test('R08：缺字段的项不出现（不显示 0 占位假值）', () => {
  assert.deepEqual(goalUsageItems(null), []);
  assert.deepEqual(goalUsageItems(undefined), []);
  assert.deepEqual(goalUsageItems({}), []);
  assert.deepEqual(goalUsageItems({ tokensUsed: 42 }).map((i) => i.key), ['tokens']);
});

test('R08：没有 turnLabel 时用快照的 automaticModelTurns 兜底', () => {
  const items = goalUsageItems({ automaticModelTurns: 7 });
  assert.deepEqual(items.map((i) => i.value), ['7']);
});

// ===== R09：清除时序必须等 send 的 Promise 落定后再 cancel =====

test('R09：send 的 Promise 没落定前绝不调用 cancelStream（旧 nextTick 等不到）', async () => {
  const calls: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const task = runGoalClearSequence(
    async () => {
      calls.push('send:start');
      await gate;
      calls.push('send:end');
    },
    async () => {
      calls.push('cancel');
    },
  );
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(calls, ['send:start'], 'send 还没落定，cancelStream 不得先跑');
  release();
  await task;
  assert.deepEqual(calls, ['send:start', 'send:end', 'cancel']);
});

test('R09：send 失败 → 不调用 cancelStream', async () => {
  const calls: string[] = [];
  await assert.rejects(
    runGoalClearSequence(
      async () => {
        calls.push('send');
        throw new Error('send boom');
      },
      async () => {
        calls.push('cancel');
      },
    ),
  );
  assert.deepEqual(calls, ['send']);
});
