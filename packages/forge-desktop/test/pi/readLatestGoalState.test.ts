/**
 * pi-goal 目标状态读取（goal/status RPC 的取数核心）。
 *
 * 守护的真实回归：
 * 1. pi-goal 每次状态变化都往会话转录追加一条 `goal-state` custom entry
 *    （`runtime.ts:1168` → `pi.appendEntry("goal-state", {goal})`），必须取**最后一条** ——
 *    取第一条会让面板永远停在启动那一刻。
 * 2. 清除目标时它写 `{goal: null}`，必须当作"无目标"而不是"读到了半个目标"。
 * 3. 历史版本写过 `goals-state`（已废弃的多目标队列），不能认错类型。
 * 4. 转录可能不存在 / 为空 / 有损坏行 —— 返回 null，绝不抛错把 RPC 打挂。
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { readLatestGoalState } from '../../src/pi/readLatestGoalState.ts';

/** 造一条 pi-goal 的 goal-state entry（形状对齐 pi-goal persistence.ts 的 ActiveGoal） */
function goalEntry(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'custom',
    customType: 'goal-state',
    timestamp: '2026-01-01T00:00:02Z',
    data: {
      goal: {
        id: 'goal-1',
        text: '把登录页在 375 宽度下的错位修掉',
        status: 'active',
        startedAt: 1_700_000_000_000,
        updatedAt: 1_700_000_120_000,
        iteration: 3,
        tokensUsed: 18_400,
        tokenBudget: 100_000,
        timeUsedSeconds: 200,
        baselineTokens: 0,
        automaticModelTurns: 12,
        toolFreeRepeatCount: 0,
        ...overrides,
      },
    },
  };
}

/**
 * 写一个临时转录文件。
 *
 * 两条 pi 格式约束（踩过）：
 * 1. 首行必须是 `{type:'session'}` 头，否则 SessionManager 不认这个文件；
 * 2. **每条 entry 必须有 id + parentId** —— pi 按 `parentId` 串成树，
 *    `getBranch()` 取的是从叶子回溯到根的那条链。缺 id/parentId 的 entry
 *    会被接成"每条都是孤根"，`getBranch()` 只回最后一个根，前面的全丢。
 */
function writeTranscript(entries: Record<string, unknown>[]): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-goal-'));
  const file = path.join(dir, 'forge-session.jsonl');
  const header = { type: 'session', version: 3, id: 's1', timestamp: '2026-01-01T00:00:00Z', cwd: dir };
  let parentId: string | null = null;
  const chained = entries.map((entry, i) => {
    const id = `e${i}`;
    const withTree = { id, parentId, ...entry };
    parentId = id;
    return withTree;
  });
  fs.writeFileSync(file, [header, ...chained].map((e) => JSON.stringify(e)).join('\n') + '\n');
  return file;
}

test('文件不存在 → null（不抛错）', () => {
  assert.equal(readLatestGoalState(path.join(os.tmpdir(), 'forge-nope-does-not-exist.jsonl')), null);
});

test('转录里没有 goal-state → null（无目标）', () => {
  const file = writeTranscript([{ type: 'message', message: { role: 'user', content: 'hi' } }]);
  assert.equal(readLatestGoalState(file), null);
});

test('多条 goal-state 取最后一条（不是第一条）', () => {
  const file = writeTranscript([
    goalEntry({ id: 'goal-old', iteration: 1 }),
    { type: 'message', message: { role: 'user', content: '继续' } },
    goalEntry({ id: 'goal-new', iteration: 9, status: 'paused' }),
  ]);
  const state = readLatestGoalState(file);
  assert.ok(state, '应读到目标');
  assert.equal(state!.id, 'goal-new');
  assert.equal(state!.iteration, 9);
  assert.equal(state!.status, 'paused');
});

test('goal 为 null（pi-goal 清除目标）→ null', () => {
  const file = writeTranscript([goalEntry(), { type: 'custom', customType: 'goal-state', data: { goal: null } }]);
  assert.equal(readLatestGoalState(file), null);
});

test('忽略已废弃的 goals-state 旧格式', () => {
  const file = writeTranscript([
    { type: 'custom', customType: 'goals-state', data: { goals: [{ id: 'legacy' }] } },
  ]);
  assert.equal(readLatestGoalState(file), null);
});

test('goal 缺关键字段 → null（不返回半个目标）', () => {
  const file = writeTranscript([{ type: 'custom', customType: 'goal-state', data: { goal: { id: 'x' } } }]);
  assert.equal(readLatestGoalState(file), null);
});

test('原样透出面板需要的字段（forge 不重新解释 pi-goal 语义）', () => {
  const file = writeTranscript([
    goalEntry({ waiting: { reason: '等 CI 结果', resumeAt: 1_700_000_600_000 } }),
  ]);
  const state = readLatestGoalState(file);
  assert.ok(state);
  assert.equal(state!.text, '把登录页在 375 宽度下的错位修掉');
  assert.equal(state!.automaticModelTurns, 12);
  assert.equal(state!.tokenBudget, 100_000);
  assert.equal(state!.tokensUsed, 18_400);
  assert.equal(state!.timeUsedSeconds, 200);
  assert.equal(state!.toolFreeRepeatCount, 0);
  assert.deepEqual(state!.waiting, { reason: '等 CI 结果', resumeAt: 1_700_000_600_000 });
});

test('空文件 → null', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-goal-empty-'));
  const file = path.join(dir, 'empty.jsonl');
  fs.writeFileSync(file, '');
  assert.equal(readLatestGoalState(file), null);
});
