/**
 * FORGE-008 / P2c：复盘游标（契约 §3.6.9「游标」）。
 *
 * 三条口径各一个用例：只增不减、成功才推进、写盘后才更新缓存。
 * 另外守护「跨实例可读」与「损坏文件按空表」——游标文件是跨重启的进度，
 * 读不出来时宁可重读也不能报错让整个复盘挂掉。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ReviewCursors } from '../../src/memory/reviewCursors.ts';

/** 临时根目录 */
function newRoot(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'forge-cursors-'));
}

test('U-RC-001 无记录返回 undefined（= 该会话首次复盘）', async () => {
  const cursors = new ReviewCursors(newRoot());
  assert.equal(await cursors.get('s1'), undefined);
});

test('U-RC-002 推进后读回；只增不减（回退被忽略）', async () => {
  const cursors = new ReviewCursors(newRoot());
  assert.equal(await cursors.advance('s1', 10), true);
  assert.equal(await cursors.get('s1'), 10);
  assert.equal(await cursors.advance('s1', 4), false, '回退不该写盘');
  assert.equal(await cursors.get('s1'), 10, '游标不该倒退');
  assert.equal(await cursors.advance('s1', 10), false, '相同值不算推进');
  assert.equal(await cursors.advance('s1', 11), true);
  assert.equal(await cursors.get('s1'), 11);
});

test('U-RC-003 非法值被拒（负数 / 非整数）', async () => {
  const cursors = new ReviewCursors(newRoot());
  assert.equal(await cursors.advance('s1', -1), false);
  assert.equal(await cursors.advance('s1', 1.5), false);
  assert.equal(await cursors.get('s1'), undefined);
});

test('U-RC-004 跨实例可读（重启后进度还在）', async () => {
  const root = newRoot();
  const first = new ReviewCursors(root);
  await first.advance('s1', 7);
  const second = new ReviewCursors(root);
  assert.equal(await second.get('s1'), 7, '新实例应读到磁盘上的游标');
});

test('U-RC-005 forget 删掉某会话（其它会话不受影响）', async () => {
  const root = newRoot();
  const cursors = new ReviewCursors(root);
  await cursors.advance('s1', 3);
  await cursors.advance('s2', 5);
  assert.equal(await cursors.forget('s1'), true);
  assert.equal(await cursors.get('s1'), undefined);
  assert.equal(await cursors.get('s2'), 5, '别的会话不该被一起删掉');
  assert.equal(await cursors.forget('s1'), false, '重复删不算变更');
});

test('U-RC-006 文件损坏按空表处理（不让复盘挂掉）', async () => {
  const root = newRoot();
  const cursors = new ReviewCursors(root);
  fs.mkdirSync(path.dirname(cursors.file), { recursive: true });
  fs.writeFileSync(cursors.file, '{ 这不是 JSON', 'utf8');
  assert.equal(await cursors.get('s1'), undefined);
  assert.equal(await cursors.advance('s1', 2), true, '坏文件应能被覆盖修复');
  assert.equal(await cursors.get('s1'), 2);
});

test('U-RC-007 文件里的非法值被忽略（只收非负整数）', async () => {
  const root = newRoot();
  const cursors = new ReviewCursors(root);
  fs.mkdirSync(path.dirname(cursors.file), { recursive: true });
  fs.writeFileSync(
    cursors.file,
    JSON.stringify({ good: 4, negative: -2, float: 1.5, text: 'x', nullish: null }),
    'utf8',
  );
  assert.deepEqual(await cursors.all(), { good: 4 });
});

test('U-RC-008 并发推进不互相覆盖（串行链）', async () => {
  const root = newRoot();
  const cursors = new ReviewCursors(root);
  await Promise.all([
    cursors.advance('s1', 1),
    cursors.advance('s2', 2),
    cursors.advance('s3', 3),
  ]);
  const all = await cursors.all();
  assert.deepEqual(all, { s1: 1, s2: 2, s3: 3 }, '三次并发写都该落盘，不该互相覆盖');
});
