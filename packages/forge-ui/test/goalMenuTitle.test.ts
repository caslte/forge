/**
 * 目标浮窗标题与「编辑目标」提交路径的单测（2026-11-03 用户截图故障）。
 *
 * 守护两个真实回归：
 * 1. **浮窗标题不能是原始状态串**。原来首行放 `active 27s · automatic 0/25`，
 *    用户看到的是一串机器状态，既不像标题也不像说明。
 * 2. **「编辑目标」不能发裸 `/goal edit`**。pi-goal 的 edit 必须自带目标全文
 *    （`Usage: /goal edit <goal_to_complete>`），它不会从已有状态回填 ——
 *    直接发裸命令只会得到一行 Usage 提示，这就是用户截图里的故障。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { goalMenuActions } from '../src/utils/goalPhase.ts';
import { goalMenuTitle } from '../src/utils/goalMenuTitle.ts';
import { parseGoalStatus } from '../src/utils/goalStatus.ts';

/**
 * 假 translator：把 i18n 键按中文测试词替换（等价于 zh-CN 字典）。
 * 用假 translator 而不是引真字典，是为了让断言锁在"标题结构"上，
 * 字典文案改字不必改测试。
 */
const t = ((key: string, params?: { turns: string }) => {
  if (key === 'input.goal.autoTurns') return `自动 ${params?.turns ?? ''}`;
  if (key === 'input.goal.menuLabel') return '目标';
  return key;
}) as Parameters<typeof goalMenuTitle>[1];

test('浮窗标题：运行中 = 「进行中」（不拼自动轮次）', () => {
  const view = parseGoalStatus('active 27s · automatic 3/25');
  assert.ok(view);
  const title = goalMenuTitle(view, t);
  assert.equal(title.includes('active'), false, '不能出现 pi-goal 的英文状态词');
  assert.equal(title.includes('automatic'), false, '不能出现 automatic 原文');
  assert.equal(title.includes('3/25'), false, '不能出现轮次计数');
  assert.equal(title, '进行中');
});

test('浮窗标题：各种轮次形态都不出现（0/25、12/∞、Unlimited、paused 12/25）', () => {
  for (const status of [
    'active 3m · automatic 0/25',
    'active 3m · automatic 12/∞',
    'active 3m · automatic Unlimited',
    'paused · automatic 12/25',
  ]) {
    const view = parseGoalStatus(status);
    assert.ok(view);
    const title = goalMenuTitle(view, t);
    assert.equal(/自动|automatic|\d+\/\d+|∞/.test(title), false, `${status} → ${title} 不应含轮次`);
  }
});

test('浮窗标题：无目标时回落为「目标」文案', () => {
  assert.equal(goalMenuTitle(null, t), '目标');
});

test('浮窗标题：暂停态显示「已暂停」，不带轮次', () => {
  const view = parseGoalStatus('paused · automatic 3/25');
  assert.ok(view);
  assert.equal(goalMenuTitle(view, t), '已暂停');
});

test('浮窗标题：带 token 预算时保留预算，但不带自动轮次', () => {
  const view = parseGoalStatus('active 18k/100k · automatic 3/25');
  assert.ok(view);
  const title = goalMenuTitle(view, t);
  assert.equal(title.startsWith('进行中'), true);
  assert.equal(title.includes('18k/100k'), true);
  assert.equal(title.includes('自动 3/25'), false);
});

test('浮窗标题：无目标时经 translator 渲染（英文界面不能出中文）', () => {
  const en = ((key: string) =>
    key === 'input.goal.menuLabel' ? 'Goal' : key) as Parameters<typeof goalMenuTitle>[1];
  assert.equal(goalMenuTitle(null, en), 'Goal');
});

test('「编辑目标」的命令是前缀（必须以空格结尾），由调用方拼全文', () => {
  const edit = goalMenuActions('active').find((a) => a.kind === 'edit');
  assert.ok(edit);
  assert.equal(edit.command, '/goal edit ');
  assert.equal(edit.command.endsWith(' '), true);
});

test('暂停 / 恢复 / 清除是完整命令（可直接发送）', () => {
  const byKind = (k: string) => goalMenuActions('active').find((a) => a.kind === k)?.command;
  assert.equal(byKind('pause'), '/goal pause');
  assert.equal(byKind('clear'), '/goal clear');
  const resume = goalMenuActions('paused').find((a) => a.kind === 'resume')?.command;
  assert.equal(resume, '/goal resume');
});
