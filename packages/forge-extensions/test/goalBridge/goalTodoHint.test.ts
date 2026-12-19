/**
 * CV-S15 U-CV-036：目标模式 todo 引导（goalBridge before_agent_start）。
 *
 * 守护三个真实回归：
 * 1. pi-goal 自身提示词 0 处要求用 todo —— 引导必须由 forge 自有扩展注入；
 * 2. pi 1.10 起 before_agent_start 是 user/custom 联合事件，目标自动续跑是 custom 轮，
 *    引导必须在启动轮和续跑轮都注入（canvasHint 跳过 custom，这里不能照抄那一行）；
 * 3. 一轮只注入一次，非目标轮零注入，与 canvasHint 共存不互相吞。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  applyGoalTodoHint,
  GOAL_TODO_STANZA,
  isActiveGoalStatus,
  registerGoalTodoHint,
} from '../../src/goalBridge/goalTodoPrompt.ts';
import { GOAL_STATUS_CHANNEL } from '../../src/goalBridge/channels.ts';

const BASE = 'You are a coding agent.';

type Hook = (event: Record<string, unknown>) => Promise<{ systemPrompt?: string }>;

/** 极简 pi 假件：事件总线就一个 Map，够验证 hook 注册与触发。 */
function fakePi(): { hooks: Hook[]; emit(channel: string, payload: unknown): void; on(event: string, h: Hook): void } {
  const channels = new Map<string, Array<(p: unknown) => void>>();
  const hooks: Hook[] = [];
  return {
    hooks,
    on(event: string, h: Hook) {
      if (event === 'before_agent_start') hooks.push(h);
    },
    emit(channel: string, payload: unknown) {
      for (const h of channels.get(channel) ?? []) h(payload);
    },
    // 让扩展能订阅会话总线（GOAL_STATUS_CHANNEL）
    events: {
      on(channel: string, h: (p: unknown) => void) {
        const list = channels.get(channel) ?? [];
        list.push(h);
        channels.set(channel, list);
      },
    },
  } as never;
}

test('U-CV-036：活跃目标 → 系统提示追加一句大白话 todo 引导', () => {
  const out = applyGoalTodoHint(BASE, true);
  assert.ok(out.includes(GOAL_TODO_STANZA));
  assert.ok(out.includes('todo'));
  assert.ok(out.includes('3'));
});

test('U-CV-036：幂等 —— 已注入时重复调用不再追加', () => {
  const once = applyGoalTodoHint(BASE, true);
  assert.equal(applyGoalTodoHint(once, true), once);
});

test('U-CV-036：非目标轮原样返回，零注入', () => {
  assert.equal(applyGoalTodoHint(BASE, false), BASE);
  assert.equal(applyGoalTodoHint('', false), '');
});

test('U-CV-036：活跃判定只认真正运行中的目标（pi-goal 0.58.3 真实状态串）', () => {
  // 真实 formatStatus 输出：active 无预算 / 有预算剩余
  for (const active of [
    'active 3m',
    '82k tok left',
    '500 tok left',
    '1.5m tok left',
    // 旧格式兼容
    'active 3m · automatic 12/25',
    'active 18k/100k · automatic 12/25',
  ]) {
    assert.equal(isActiveGoalStatus(active), true, `${active} 应视为活跃`);
  }

  // 非活跃：暂停/受阻/等待/额度/预算/完成/未知一律不注入
  for (const inactive of [
    'paused',
    'paused · stalled',
    'paused prev limit',
    'paused auto 25/25',
    'paused · automatic 3/25',
    'waiting',
    'waiting review monitor · automatic 3/25',
    'blocked',
    'usage limit',
    'token limit',
    '20k tok over',
    'budget 100k/100k · automatic 12/25',
    'complete',
    '',
    '   ',
    'some-future-status',
  ]) {
    assert.equal(isActiveGoalStatus(inactive), false, `${inactive} 不应视为活跃`);
  }
  assert.equal(isActiveGoalStatus(undefined), false);
  assert.equal(isActiveGoalStatus(null), false);
});

test('U-CV-036：启动轮（user）目标态 → hook 注入引导', async () => {
  const pi = fakePi();
  registerGoalTodoHint(pi as never);
  pi.emit(GOAL_STATUS_CHANNEL, { key: 'goal', text: 'active 3m · automatic 12/25' });
  assert.equal(pi.hooks.length, 1);
  const res = await pi.hooks[0]!({ messageType: 'user', prompt: '继续', systemPrompt: BASE });
  assert.ok(res.systemPrompt?.includes(GOAL_TODO_STANZA));
});

test('U-CV-036：续跑轮（custom，无 prompt）目标态 → hook 仍注入（pi 1.10 联合事件关键）', async () => {
  const pi = fakePi();
  registerGoalTodoHint(pi as never);
  pi.emit(GOAL_STATUS_CHANNEL, { key: 'goal', text: 'active 3m · automatic 12/25' });
  const res = await pi.hooks[0]!({
    messageType: 'custom',
    message: { role: 'custom', content: '继续推进目标' },
    systemPrompt: BASE,
  });
  assert.ok(res.systemPrompt?.includes(GOAL_TODO_STANZA), 'custom 续跑轮必须也能拿到 todo 引导');
});

test('U-CV-036：非目标轮（无状态 / complete）→ hook 不返回 systemPrompt，零注入', async () => {
  const pi = fakePi();
  registerGoalTodoHint(pi as never);
  const hook = pi.hooks[0]!;
  assert.deepEqual(await hook({ messageType: 'user', prompt: 'hi', systemPrompt: BASE }), {});
  pi.emit(GOAL_STATUS_CHANNEL, { key: 'goal', text: 'complete' });
  assert.deepEqual(await hook({ messageType: 'user', prompt: 'hi', systemPrompt: BASE }), {});
});

test('U-CV-036：目标清除（text undefined）→ 后续轮次不再注入', async () => {
  const pi = fakePi();
  registerGoalTodoHint(pi as never);
  pi.emit(GOAL_STATUS_CHANNEL, { key: 'goal', text: 'active 3m' });
  pi.emit(GOAL_STATUS_CHANNEL, { key: 'goal', text: undefined });
  assert.deepEqual(await pi.hooks[0]!({ messageType: 'user', prompt: 'hi', systemPrompt: BASE }), {});
});

test('U-CV-036：0.58.3 非活跃串（paused/token limit/usage limit/blocked/waiting/tok over）→ user 与 custom 轮都零注入', async () => {
  const pi = fakePi();
  registerGoalTodoHint(pi as never);
  for (const status of [
    'paused',
    'paused · stalled',
    'paused auto 25/25',
    'blocked',
    'waiting',
    'usage limit',
    'token limit',
    '20k tok over',
    'complete',
  ]) {
    pi.emit(GOAL_STATUS_CHANNEL, { key: 'goal', text: status });
    assert.deepEqual(
      await pi.hooks[0]!({ messageType: 'user', prompt: 'hi', systemPrompt: BASE }),
      {},
      `${status} 的 user 轮不应注入`,
    );
    assert.deepEqual(
      await pi.hooks[0]!({ messageType: 'custom', message: {}, systemPrompt: BASE }),
      {},
      `${status} 的 custom 轮不应注入`,
    );
  }
});

test('U-CV-036：82k tok left（有预算仍运行）→ user 启动轮与 custom 续跑轮都注入', async () => {
  const pi = fakePi();
  registerGoalTodoHint(pi as never);
  pi.emit(GOAL_STATUS_CHANNEL, { key: 'goal', text: '82k tok left' });
  const user = await pi.hooks[0]!({ messageType: 'user', prompt: '继续', systemPrompt: BASE });
  assert.ok(user.systemPrompt?.includes(GOAL_TODO_STANZA));
  const custom = await pi.hooks[0]!({ messageType: 'custom', message: {}, systemPrompt: BASE });
  assert.ok(custom.systemPrompt?.includes(GOAL_TODO_STANZA));
});
