/**
 * CV-S15 目标跟踪纯函数（U-CV-035 / U-CV-037 / U-CV-038）。
 *
 * 守护三个真实回归：
 * 1. 步骤读 tasks 全量、过滤 deleted、按 id 排序 —— 不套 selectVisibleTasks，
 *    否则上一轮已完成的步骤会被隐藏（「旧步骤消失」）。
 * 2. 步骤归属：新建/清除清空，编辑/恢复（goal id 轮换）保留，id 读失败保守保留。
 * 3. 实时工具快照优先级高于 RPC 恢复快照（重启恢复不能反覆盖新快照）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { TodoSnapshot, TodoTask } from '../src/utils/todoPanel.ts';
import {
  decideGoalStepOwnership,
  mergeGoalTodoSnapshots,
  projectGoalSteps,
} from '../src/utils/goalTodoTracker.ts';
import { goalChipLabel } from '../src/utils/goalChipLabel.ts';
import { parseGoalStatus } from '../src/utils/goalStatus.ts';

function task(id: number, status: TodoTask['status'], subject = `step-${id}`): TodoTask {
  return { id, status, subject };
}

function snap(tasks: TodoTask[], hidden: number[] = []): TodoSnapshot {
  return hidden.length > 0
    ? { tasks, nextId: tasks.length + 1, hiddenCompletedIds: hidden }
    : { tasks, nextId: tasks.length + 1 };
}

// ===== U-CV-035 步骤全量投影 =====

test('U-CV-035：跨轮已完成项仍显示（不套 selectVisibleTasks 隐藏集）', () => {
  const view = projectGoalSteps(
    snap([task(3, 'pending'), task(1, 'completed'), task(2, 'in_progress')], [1]),
  );
  assert.deepEqual(
    view.steps.map((s) => [s.id, s.status]),
    [[1, 'completed'], [2, 'in_progress'], [3, 'pending']],
  );
  assert.equal(view.completed, 1);
  assert.equal(view.total, 3);
  assert.equal(view.currentId, 2);
  assert.equal(view.progressPercent, Math.round((1 / 3) * 100));
});

test('U-CV-035：过滤 deleted 墓碑，且按 id 升序（不是按状态分段）', () => {
  const view = projectGoalSteps(
    snap([task(5, 'pending'), task(2, 'deleted'), task(4, 'completed'), task(1, 'pending')]),
  );
  assert.deepEqual(view.steps.map((s) => s.id), [1, 4, 5]);
  assert.equal(view.steps.some((s) => s.status === 'deleted'), false);
});

test('U-CV-035：null / 空 tasks / 畸形 tasks 都返回稳定空视图，不抛', () => {
  for (const input of [null, undefined, snap([]), { tasks: 'oops' } as never, { tasks: [null, 3] } as never]) {
    const view = projectGoalSteps(input);
    assert.deepEqual(view.steps, []);
    assert.equal(view.completed, 0);
    assert.equal(view.total, 0);
    assert.equal(view.currentId, null);
    assert.equal(view.progressPercent, 0);
  }
});

test('U-CV-035：全 completed → 完成数等于总数、进度 100%、无当前步', () => {
  const view = projectGoalSteps(snap([task(1, 'completed'), task(2, 'completed')]));
  assert.equal(view.completed, 2);
  assert.equal(view.total, 2);
  assert.equal(view.progressPercent, 100);
  assert.equal(view.currentId, null);
});

// ===== U-CV-037 步骤归属与代次重置 =====

test('U-CV-037：新建目标（id 轮换 + new）→ 清空步骤', () => {
  assert.deepEqual(
    decideGoalStepOwnership({ prevGoalId: 'goal-1', nextGoalId: 'goal-2', intent: 'new' }),
    { reset: true, goalId: 'goal-2' },
  );
});

test('U-CV-037：清除目标 → 清空步骤', () => {
  assert.deepEqual(
    decideGoalStepOwnership({ prevGoalId: 'goal-1', nextGoalId: null, intent: 'clear' }),
    { reset: true, goalId: null },
  );
});

test('U-CV-037：编辑/恢复同一目标（id 轮换但延续）→ 保留步骤', () => {
  assert.deepEqual(
    decideGoalStepOwnership({ prevGoalId: 'goal-1', nextGoalId: 'goal-2', intent: 'edit-resume' }),
    { reset: false, goalId: 'goal-2' },
  );
});

test('U-CV-037：goal id 读取失败（next=null 且非 clear）→ 保守保留，不误删', () => {
  assert.deepEqual(
    decideGoalStepOwnership({ prevGoalId: 'goal-1', nextGoalId: null, intent: 'unknown' }),
    { reset: false, goalId: 'goal-1' },
  );
});

test('U-CV-037：id 轮换但原因未知（可能是续跑换实例）→ 保守保留，不误清', () => {
  assert.deepEqual(
    decideGoalStepOwnership({ prevGoalId: 'goal-1', nextGoalId: 'goal-9', intent: 'unknown' }),
    { reset: false, goalId: 'goal-9' },
  );
});

test('U-CV-037：首次读到 id（prev=null）→ 无旧步骤可清，保留', () => {
  assert.deepEqual(
    decideGoalStepOwnership({ prevGoalId: null, nextGoalId: 'goal-1', intent: 'new' }),
    { reset: false, goalId: 'goal-1' },
  );
});

// ===== 重启恢复与实时快照合并 =====

test('实时 tool.completed 快照优先，旧 RPC 结果不得反覆盖', () => {
  const live = snap([task(1, 'in_progress')]);
  const rpc = snap([task(1, 'completed')]);
  assert.equal(mergeGoalTodoSnapshots(live, rpc, false), live);
});

test('重启/历史会话无实时快照 → 用 RPC 快照恢复；被代次清空标记挡住时不用', () => {
  const rpc = snap([task(1, 'completed')]);
  assert.equal(mergeGoalTodoSnapshots(null, rpc, false), rpc);
  assert.equal(mergeGoalTodoSnapshots(null, rpc, true), null);
});

// ===== U-CV-038 状态位只显状态词 =====

test('U-CV-038：任何相位的状态位文案都不含轮次分数；complete 隐藏由 shouldShowGoalChip 判', () => {
  for (const status of [
    'active 3m · automatic 12/25',
    'paused · automatic 0/25',
    'blocked · automatic 3/25',
    'waiting review · automatic 3/25',
    'budget 100k/100k · automatic 25/25',
    'complete',
  ]) {
    const view = parseGoalStatus(status);
    assert.ok(view);
    const label = goalChipLabel(view, '目标');
    assert.equal(/\d+\s*\/\s*\d+/.test(label), false, `${status} → ${label} 不该有轮次分数`);
  }
});
