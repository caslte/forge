/**
 * pi-goal 终局工具的卡片内容归约（goal 接入，2026-11-03）。
 *
 * 守护的真实回归：此前只把工具名翻成中文，卡片正文是空的 —— 用户知道"目标受阻"，
 * 但看不到为什么受阻、卡了几轮、证据是什么，而这些 pi-goal 全都给了。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { goalToolRows, stripGoalToolResultPrefix } from '../src/utils/goalToolDetails.ts';

const goal = {
  text: '把登录页修好',
  automaticModelTurns: 12,
  tokenBudget: 100_000,
  tokensUsed: 18_400,
};

/** 取行里的值（按 labelKey） */
function valueOf(rows: ReturnType<typeof goalToolRows>, key: string): string | undefined {
  return rows.find((r) => r.labelKey === key)?.value;
}

test('非 goal 工具 / 空 details → 空数组（卡片退化为现状，不报错）', () => {
  assert.deepEqual(goalToolRows('read_file', { anything: 1 }), []);
  assert.deepEqual(goalToolRows('goal_complete', null), []);
  assert.deepEqual(goalToolRows('goal_complete', 'not an object'), []);
});

test('goal_complete：目标全文 + 轮次 + token + 完成摘要', () => {
  const rows = goalToolRows('goal_complete', { goal, goal_id: 'g1', summary: '改完了并补了测试' });
  assert.equal(valueOf(rows, 'tool.goalObjective'), '把登录页修好');
  assert.equal(valueOf(rows, 'tool.goalTurns'), '12');
  assert.equal(valueOf(rows, 'tool.goalTokens'), '18400 / 100000');
  assert.equal(valueOf(rows, 'tool.goalSummary'), '改完了并补了测试');
});

test('goal_blocked：原因 + 证据 + 连续轮次（缺一不可，用户据此判断要不要介入）', () => {
  const rows = goalToolRows('goal_blocked', {
    goal,
    reason: '依赖的接口 500',
    evidence: '连续三次 GET /api/login 返回 500',
    repeated_turns: 3,
  });
  assert.equal(valueOf(rows, 'tool.goalBlockedReason'), '依赖的接口 500');
  assert.equal(valueOf(rows, 'tool.goalBlockedEvidence'), '连续三次 GET /api/login 返回 500');
  assert.equal(valueOf(rows, 'tool.goalBlockedRepeated'), '3');
});

test('goal_wait：原因 + 唤醒时间（绝对时间优先）', () => {
  const resumeAt = Date.UTC(2026, 10, 3, 2, 0, 0);
  const rows = goalToolRows('goal_wait', {
    goal,
    reason: '等 CI 结果',
    resume_after_ms: 60_000,
    resume_at: resumeAt,
  });
  assert.equal(valueOf(rows, 'tool.goalWaitReason'), '等 CI 结果');
  // 有绝对时间就不显示相对毫秒（两者同时给会让用户不知道该看哪个）
  assert.equal(valueOf(rows, 'tool.goalWaitResumeAt') !== undefined, true);
  assert.equal(valueOf(rows, 'tool.goalWaitAfter'), undefined);
});

test('goal_wait：只有相对毫秒时回落显示毫秒', () => {
  const rows = goalToolRows('goal_wait', { goal, reason: '等待', resume_after_ms: 30_000 });
  assert.equal(valueOf(rows, 'tool.goalWaitAfter'), '30000 ms');
  assert.equal(valueOf(rows, 'tool.goalWaitResumeAt'), undefined);
});

test('字段缺失时不出空行（不渲染 "原因：（空）" 这种垃圾）', () => {
  const rows = goalToolRows('goal_blocked', { goal, reason: '   ' });
  assert.equal(valueOf(rows, 'tool.goalBlockedReason'), undefined);
  assert.equal(valueOf(rows, 'tool.goalObjective'), '把登录页修好');
});

test('goal 里缺 tokenBudget 时不拼 "18400 / undefined"', () => {
  const rows = goalToolRows('goal_complete', {
    goal: { text: 'x', automaticModelTurns: 1, tokensUsed: 100 },
    summary: 'done',
  });
  assert.equal(valueOf(rows, 'tool.goalTokens'), undefined);
});

// 目标完成输出中文化（2026-12-19）：工具行摘要不再显示 Goal complete/blocked/waiting 英文前缀
test('stripGoalToolResultPrefix：三个 goal 终局工具去掉英文前缀，只留中文内容', () => {
  assert.equal(stripGoalToolResultPrefix('goal_complete', 'Goal complete: 已交付'), '已交付');
  assert.equal(stripGoalToolResultPrefix('goal_blocked', 'Goal blocked: 接口变更'), '接口变更');
  assert.equal(stripGoalToolResultPrefix('goal_wait', 'Goal waiting: 等审批'), '等审批');
});

test('stripGoalToolResultPrefix：大小写不敏感、允许多空格；无前缀与非 goal 工具原样返回', () => {
  assert.equal(stripGoalToolResultPrefix('GOAL_COMPLETE', '  goal   complete :   已交付  '), '已交付');
  assert.equal(stripGoalToolResultPrefix('goal_complete', '已交付'), '已交付');
  assert.equal(stripGoalToolResultPrefix('goal_complete', ''), '');
  assert.equal(stripGoalToolResultPrefix('read_file', 'Goal complete: 保留英文'), 'Goal complete: 保留英文');
});
