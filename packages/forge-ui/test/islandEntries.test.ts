/**
 * 灵动岛行构建纯函数单测（生产实现①，2026-12-21）。
 * 设计源：prototypes/goal-island-v8.html；契约：island-impl-core-20261221.md §2.1。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  avatarLabel,
  buildIslandRows,
  defaultIslandOwner,
  formatElapsed,
  goalElapsedSeconds,
  goalRowVisible,
  goalStatusTextFromSnapshot,
  islandTasks,
  rowOwner,
  summarizeIslandTasks,
  type IslandGoalItem,
} from '../src/utils/islandEntries.ts';

const goal = (id: string | null, statusText = 'active 3m'): IslandGoalItem => ({
  id,
  statusText,
  goal: null,
});

test('buildIslandRows：ask → goal-request → goals(传入序) → task，key/kind 严格按契约', () => {
  const rows = buildIslandRows({
    askRequest: { requestId: 'ask-1' },
    goalRequest: { requestId: 'gr-1' },
    goals: [goal('g1'), goal('g2')],
    taskSnapshot: { tasks: [{ id: 1, subject: 'a', status: 'pending' }], nextId: 2 },
  });
  assert.deepEqual(
    rows.map((r) => `${r.key}|${r.kind}`),
    ['ask:ask-1|ask', 'goal-request:gr-1|goal-request', 'goal:g1|goal', 'goal:g2|goal', 'task|task'],
  );
});

test('buildIslandRows：无请求无任务时只有 goal 行；goal id 为 null 仍显示（key=goal:null）', () => {
  const rows = buildIslandRows({
    askRequest: null,
    goalRequest: null,
    goals: [goal(null)],
    taskSnapshot: null,
  });
  assert.deepEqual(rows.map((r) => r.key), ['goal:null']);
});

test('buildIslandRows：任务全完成时不出现 task 行（对齐 TodoPanel 自动隐藏）', () => {
  const rows = buildIslandRows({
    askRequest: null,
    goalRequest: null,
    goals: [],
    taskSnapshot: {
      tasks: [{ id: 1, subject: 'a', status: 'completed' }],
      nextId: 2,
    },
  });
  assert.deepEqual(rows, []);
});

test('goalRowVisible：空/null/complete 隐藏；其它状态串显示（含 0.58.3 形态）', () => {
  assert.equal(goalRowVisible(null), false);
  assert.equal(goalRowVisible(''), false);
  assert.equal(goalRowVisible('   '), false);
  assert.equal(goalRowVisible('complete'), false);
  assert.equal(goalRowVisible('  complete  '), false);
  assert.equal(goalRowVisible('active 3m'), true);
  assert.equal(goalRowVisible('82k tok left'), true);
  assert.equal(goalRowVisible('paused'), true);
  assert.equal(goalRowVisible('unknown status'), true);
});

test('islandTasks：过滤 deleted、按 id 升序，不改原快照', () => {
  const snapshot = {
    tasks: [
      { id: 3, subject: 'c', status: 'pending' as const },
      { id: 1, subject: 'a', status: 'completed' as const },
      { id: 2, subject: 'b', status: 'deleted' as const },
    ],
    nextId: 4,
  };
  const out = islandTasks(snapshot);
  assert.deepEqual(out.map((t) => t.id), [1, 3]);
  assert.equal(out.some((t) => t.status === 'deleted'), false);
  assert.equal(snapshot.tasks.length, 3, '不得改原数组');
  assert.deepEqual(islandTasks(null), []);
});

test('summarizeIslandTasks：计数 / allCompleted / visible（全完成隐藏、新任务重现）', () => {
  const mk = (tasks: Array<{ id: number; subject: string; status: 'pending' | 'in_progress' | 'completed' | 'deleted' }>) => ({ tasks, nextId: 9 });
  const mixed = summarizeIslandTasks(mk([
    { id: 1, subject: 'a', status: 'completed' },
    { id: 2, subject: 'b', status: 'in_progress' },
    { id: 3, subject: 'c', status: 'pending' },
  ]));
  assert.equal(mixed.completed, 1);
  assert.equal(mixed.total, 3);
  assert.equal(mixed.allCompleted, false);
  assert.equal(mixed.visible, true);

  const allDone = summarizeIslandTasks(mk([{ id: 1, subject: 'a', status: 'completed' }]));
  assert.equal(allDone.allCompleted, true);
  assert.equal(allDone.visible, false);

  const empty = summarizeIslandTasks(null);
  assert.equal(empty.total, 0);
  assert.equal(empty.visible, false);
  assert.deepEqual(empty.tasks, []);
});

test('formatElapsed：秒进位到分/时，未定义返回空串', () => {
  assert.equal(formatElapsed(undefined), '');
  assert.equal(formatElapsed(0), '0s');
  assert.equal(formatElapsed(59), '59s');
  assert.equal(formatElapsed(60), '1m');
  assert.equal(formatElapsed(75), '1m15s');
  assert.equal(formatElapsed(3600), '1h');
  assert.equal(formatElapsed(4532), '1h15m');
});

test('goalElapsedSeconds：运行态 = 快照基数 + 本地增量（每秒递增，不刷 RPC）', () => {
  const t0 = 1_000_000;
  // 快照 95s、取回于 t0；t0+5s 时显示 100s
  assert.equal(goalElapsedSeconds(95, t0, t0, true), 95);
  assert.equal(goalElapsedSeconds(95, t0, t0 + 1_000, true), 96);
  assert.equal(goalElapsedSeconds(95, t0, t0 + 5_400, true), 100);
  // 连续 3 次采样必须递增（用户反馈「一直是 0 秒」的回归点）
  const s1 = goalElapsedSeconds(0, t0, t0, true);
  const s2 = goalElapsedSeconds(0, t0, t0 + 3_000, true);
  const s3 = goalElapsedSeconds(0, t0, t0 + 6_000, true);
  assert.deepEqual([s1, s2, s3], [0, 3, 6]);
});

test('goalElapsedSeconds：非运行态冻结在基数（暂停/完成不再走秒）', () => {
  const t0 = 1_000_000;
  assert.equal(goalElapsedSeconds(95, t0, t0 + 60_000, false), 95);
  // 冻结时忽略 fetchedAt，时间再走也不变
  assert.equal(goalElapsedSeconds(95, null, t0 + 999_999, false), 95);
});

test('goalElapsedSeconds：基数缺失与时钟回拨的边界', () => {
  const t0 = 1_000_000;
  // 基数缺失 + 运行态：从 0 起算本地计时（不显示负数/不跳变）
  assert.equal(goalElapsedSeconds(undefined, t0, t0, true), 0);
  assert.equal(goalElapsedSeconds(undefined, t0, t0 + 2_000, true), 2);
  // 基数缺失 + 非运行态：不凭空造 0
  assert.equal(goalElapsedSeconds(undefined, t0, t0, false), undefined);
  // 时钟回拨：增量按 0 处理，绝不出现负数
  assert.equal(goalElapsedSeconds(95, t0, t0 - 5_000, true), 95);
  // 取回时刻未知：只用基数
  assert.equal(goalElapsedSeconds(95, null, t0 + 10_000, true), 95);
  // 脏数据（负数/NaN）：按 0 兜底
  assert.equal(goalElapsedSeconds(-5, t0, t0 + 1_000, true), 1);
  assert.equal(goalElapsedSeconds(Number.NaN, t0, t0 + 1_000, true), 1);
});

test('defaultIslandOwner：未传 owner 时回退为当前引擎 1 枚头像', () => {
  const av = defaultIslandOwner();
  assert.equal(av.label, 'π');
  assert.equal(av.id, 'engine-pi');
});

test('avatarLabel：头像上的文字取首字符（π / 英文首字母 / 中文首字）', () => {
  assert.equal(avatarLabel('π'), 'π');
  assert.equal(avatarLabel('pi'), 'p');
  assert.equal(avatarLabel('claude-code'), 'c');
  assert.equal(avatarLabel('小墨'), '小');
  // 空串兜底成占位符（不渲染空白圆）
  assert.equal(avatarLabel(''), '?');
  assert.equal(avatarLabel('   '), '?');
});

test('buildIslandRows：目标行/任务行带 owner，请求行不带（2026-12-21 行级归属）', () => {
  const owner = { id: 'bot-x', label: '小墨', working: true };
  const rows = buildIslandRows({
    askRequest: { requestId: 'ask-1' },
    goalRequest: { requestId: 'gr-1' },
    goals: [{ id: 'g-1', statusText: 'active 3m', goal: null }],
    taskSnapshot: {
      tasks: [
        { id: 1, subject: '第一步', status: 'in_progress', description: '' },
        { id: 2, subject: '第二步', status: 'pending', description: '' },
      ],
      version: 1,
    },
    owner,
  });
  const ask = rows.find((r) => r.kind === 'ask');
  const goalReq = rows.find((r) => r.kind === 'goal-request');
  const goal = rows.find((r) => r.kind === 'goal');
  const task = rows.find((r) => r.kind === 'task');
  // 请求行：那是要用户处理的事，没有执行者
  assert.equal(rowOwner(ask!), null);
  assert.equal(rowOwner(goalReq!), null);
  // 目标行/任务行：带传入的执行者
  assert.deepEqual(rowOwner(goal!), owner);
  assert.deepEqual(rowOwner(task!), owner);
});

test('buildIslandRows：未传 owner 时目标行/任务行回退为 π', () => {
  const rows = buildIslandRows({
    askRequest: null,
    goalRequest: null,
    goals: [{ id: 'g-1', statusText: 'active 3m', goal: null }],
    taskSnapshot: {
      tasks: [{ id: 1, subject: '第一步', status: 'in_progress', description: '' }],
      version: 1,
    },
  });
  for (const row of rows) {
    assert.equal(rowOwner(row)?.label, 'π');
  }
  // 无行时不渲染（头像随之消失）
  assert.equal(rows.length, 2);
});

test('buildIslandRows：taskOwner 只覆盖任务行，目标行仍用 owner（P4b 契约 §4）', () => {
  const admin = { id: 'bot-admin', label: '管理员', working: false };
  const member = { id: 'bot-m', label: '阿岚', working: true };
  const rows = buildIslandRows({
    askRequest: null,
    goalRequest: null,
    goals: [{ id: 'g-1', statusText: 'active 3m', goal: null }],
    taskSnapshot: {
      tasks: [{ id: 1, subject: '第一步', status: 'in_progress', description: '' }],
      version: 1,
    },
    owner: admin,
    taskOwner: member,
  });
  const goal = rows.find((r) => r.kind === 'goal');
  const task = rows.find((r) => r.kind === 'task');
  assert.deepEqual(rowOwner(goal!), admin);
  assert.deepEqual(rowOwner(task!), member);
});

test('goalStatusTextFromSnapshot：goal/status 兜底岛目标行（B-12/E-06）', () => {
  // 无快照/空状态 → null（不造假目标行）
  assert.equal(goalStatusTextFromSnapshot(null), null);
  assert.equal(goalStatusTextFromSnapshot(undefined), null);
  assert.equal(goalStatusTextFromSnapshot('  '), null);
  // pi-goal 的原始状态直接可解析
  assert.equal(goalStatusTextFromSnapshot('active'), 'active');
  assert.equal(goalStatusTextFromSnapshot('paused'), 'paused');
  assert.equal(goalStatusTextFromSnapshot('blocked'), 'blocked');
  assert.equal(goalStatusTextFromSnapshot('complete'), 'complete');
  // 带下划线的终局映射成状态串前缀（与 parseGoalStatus 的 head 口径一致）
  assert.equal(goalStatusTextFromSnapshot('usage_limited'), 'usage');
  assert.equal(goalStatusTextFromSnapshot('budget_limited'), 'budget');
  // 映射结果必须能被 goalRowVisible / parseGoalStatus 消费
  assert.equal(goalRowVisible(goalStatusTextFromSnapshot('active')), true);
  assert.equal(goalRowVisible(goalStatusTextFromSnapshot('complete')), false);
});
