/**
 * AC-CV-061 / BC-CV-009：清除目标后 cancelStream 失败或 statusChanged 迟到，
 * 不得把已清除的目标状态位复活；只有「新目标启动」才能解除抑制。
 *
 * 修前：useGoalState.applyGoalStatus 无条件写状态位；没有清除意图入口，
 * 迟到的旧 `active ...` 事件会把状态位重新挂回来。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  applyGoalStatus,
  goalStatusOf,
  markGoalClearing,
  markGoalStarting,
} from '../src/composables/useGoalState.ts';
import { runGoalClearSequence } from '../src/utils/goalPhase.ts';

const OLD = 'active 12s · automatic 1/25';
const NEW = 'active 0s · automatic 0/25';

let seq = 0;
function sid(): string {
  seq += 1;
  return `cv061-guard-${Date.now()}-${seq}`;
}

test('AC-CV-061：点清除立即撤下状态位（cancelStream 未落定/失败也不回来）', () => {
  const s = sid();
  applyGoalStatus(s, OLD);
  assert.equal(goalStatusOf(s), OLD);

  markGoalClearing(s);
  assert.equal(goalStatusOf(s), null, '清除后状态位必须立即消失');

  // cancelStream 可能还没落定或失败：没有调用任何 applyGoalStatus(null)，
  // 迟到的旧 active 事件也不得把它复活。
  applyGoalStatus(s, OLD);
  assert.equal(goalStatusOf(s), null);
});

test('AC-CV-061：clear 的 null 事件之后，迟到的旧 active 事件仍被抑制', () => {
  const s = sid();
  applyGoalStatus(s, OLD);
  markGoalClearing(s);
  applyGoalStatus(s, null); // pi-goal 的清除事件
  applyGoalStatus(s, OLD); // 迟到旧事件
  assert.equal(goalStatusOf(s), null);
});

test('AC-CV-061：cancelStream 失败（reject）后，迟到的旧状态已清除不复活', async () => {
  const s = sid();
  applyGoalStatus(s, OLD);
  markGoalClearing(s);
  await assert.rejects(
    runGoalClearSequence(
      async () => undefined, // /goal clear 发送已落定
      async () => {
        throw new Error('cancelStream boom');
      },
    ),
    /cancelStream boom/,
  );
  applyGoalStatus(s, OLD); // 取消失败后迟到的旧状态事件
  assert.equal(goalStatusOf(s), null);
});

test('AC-CV-061：重复清除幂等，迟到事件不会把抑制解掉', () => {
  const s = sid();
  applyGoalStatus(s, OLD);
  markGoalClearing(s);
  markGoalClearing(s);
  applyGoalStatus(s, OLD);
  assert.equal(goalStatusOf(s), null);
});

test('AC-CV-061：新目标启动后解除抑制，新状态正常显示（即使文本与旧目标相同）', () => {
  const s = sid();
  applyGoalStatus(s, OLD);
  markGoalClearing(s);
  applyGoalStatus(s, OLD); // 旧事件被挡
  assert.equal(goalStatusOf(s), null);

  markGoalStarting(s);
  applyGoalStatus(s, NEW);
  assert.equal(goalStatusOf(s), NEW);

  // 内容相同也算新目标的状态（抑制解除，不靠“文本是否变化”猜代际）
  markGoalClearing(s);
  markGoalStarting(s);
  applyGoalStatus(s, OLD);
  assert.equal(goalStatusOf(s), OLD);
});

test('AC-CV-061：抑制按会话隔离，A 清除不影响 B 的状态位', () => {
  const a = sid();
  const b = sid();
  applyGoalStatus(a, OLD);
  applyGoalStatus(b, OLD);
  markGoalClearing(a);
  applyGoalStatus(b, NEW);
  assert.equal(goalStatusOf(a), null);
  assert.equal(goalStatusOf(b), NEW);
});
