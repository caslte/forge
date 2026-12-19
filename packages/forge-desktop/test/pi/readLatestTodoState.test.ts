/**
 * CV-S15 A-CV-021/022 取数核心：读会话转录里最后一条 rpiv-todo-state。
 *
 * 守护三个真实回归：
 * 1. rpiv-todo 每次状态变更都写一条 custom entry（last-write-wins）——取第一条会让
 *    面板永远停在启动那一步；
 * 2. 转录缺失 / 空 / 损坏 / 无 rpiv-todo-state → 返回 null，绝不抛错把 RPC 打挂；
 * 3. 输出形状对齐 UI TodoSnapshot（tasks + nextId），forge 只读不改插件源码。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { readLatestTodoState } from '../../src/pi/readLatestTodoState.ts';

function todoEntry(tasks: unknown, nextId: unknown, action = 'update'): Record<string, unknown> {
  return {
    type: 'custom',
    customType: 'rpiv-todo-state',
    timestamp: '2026-01-01T00:00:02Z',
    data: { action, params: {}, tasks, nextId },
  };
}

function writeTranscript(entries: Record<string, unknown>[]): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-todo-'));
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

test('A-CV-021：多条 rpiv-todo-state → 取最后一条（last-write-wins）', () => {
  const file = writeTranscript([
    todoEntry([{ id: 1, subject: '旧步骤', status: 'pending' }], 2),
    todoEntry(
      [
        { id: 1, subject: '旧步骤', status: 'completed' },
        { id: 2, subject: '当前步骤', status: 'in_progress', activeForm: '正在改' },
      ],
      3,
    ),
  ]);
  const snap = readLatestTodoState(file);
  assert.ok(snap);
  assert.equal(snap.tasks.length, 2);
  assert.equal(snap.tasks[1]?.subject, '当前步骤');
  assert.equal(snap.tasks[0]?.status, 'completed');
  assert.equal(snap.nextId, 3);
});

test('A-CV-021：读出的 completed 步骤不丢（不套显示层隐藏集）', () => {
  const file = writeTranscript([
    todoEntry(
      [
        { id: 2, subject: '已完成', status: 'completed' },
        { id: 1, subject: '待办', status: 'pending' },
      ],
      3,
    ),
  ]);
  const snap = readLatestTodoState(file);
  assert.ok(snap);
  assert.equal(snap.tasks.some((t) => t.status === 'completed'), true);
});

test('A-CV-022：转录不存在 / 空 / 无 rpiv-todo-state / 损坏 → null 不抛', () => {
  assert.equal(readLatestTodoState(path.join(os.tmpdir(), 'forge-todo-nope.jsonl')), null);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-todo-empty-'));
  const empty = path.join(dir, 'empty.jsonl');
  fs.writeFileSync(empty, '');
  assert.equal(readLatestTodoState(empty), null);

  const noTodo = writeTranscript([
    { type: 'custom', customType: 'goal-state', data: { goal: { id: 'g', text: 'x', status: 'active' } } },
  ]);
  assert.equal(readLatestTodoState(noTodo), null);

  const bad = writeTranscript([todoEntry('not-an-array', 3)]);
  assert.equal(readLatestTodoState(bad), null);
});

test('A-CV-022：非法任务项（缺 id / 非对象）被跳过，不污染快照', () => {
  const file = writeTranscript([
    todoEntry(
      [
        { id: 1, subject: '有效', status: 'pending' },
        { id: 'x', subject: '无数字 id', status: 'pending' },
        null,
      ],
      4,
    ),
  ]);
  const snap = readLatestTodoState(file);
  assert.ok(snap);
  assert.equal(snap.tasks.length, 1);
  assert.equal(snap.tasks[0]?.id, 1);
});
