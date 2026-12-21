/**
 * 话题日志单测（U-P4-LOG，FORGE-016 / P4a，设计稿 §6.3）。
 *
 * 反向验证：去掉 per-topic 队列 → 并发 append 撞号用例红；去掉坏行 try/catch → 坏尾行用例抛错。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TopicLogService, isValidTopicId } from '../../src/topic/topicLog.ts';

function makeLog(): { log: TopicLogService; root: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-topic-log-'));
  return { log: new TopicLogService({ userDataDir: root }), root };
}

test('U-P4-LOG-001 seq 单调递增，跨实例续号（首读扫文件）', async () => {
  const { log, root } = makeLog();
  await log.append('topic-1', { role: 'user', text: 'a' });
  await log.append('topic-1', { role: 'admin', text: 'b' });
  // 新实例（模拟重启）从文件续号
  const log2 = new TopicLogService({ userDataDir: root });
  const res = await log2.append('topic-1', { role: 'member', text: 'c' });
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.entry.seq, 3);
  assert.deepEqual(log2.read('topic-1').entries.map((e) => e.seq), [1, 2, 3]);
});

test('U-P4-LOG-002 并发 append 串行：不撞号不丢行', async () => {
  const { log } = makeLog();
  await Promise.all(
    Array.from({ length: 20 }, (_, i) => log.append('topic-1', { role: 'user', text: `m${i}` })),
  );
  const read = log.read('topic-1');
  assert.equal(read.entries.length, 20);
  assert.deepEqual(read.entries.map((e) => e.seq), Array.from({ length: 20 }, (_, i) => i + 1));
});

test('U-P4-LOG-003 坏尾行容错：半截 JSON 忽略，其余可读', async () => {
  const { log, root } = makeLog();
  await log.append('topic-1', { role: 'user', text: 'ok' });
  fs.appendFileSync(path.join(root, 'topics', 'topic-1.jsonl'), '{"seq":2,"role":"us', 'utf8');
  const read = log.read('topic-1');
  assert.equal(read.entries.length, 1);
  assert.equal(read.entries[0]!.text, 'ok');
});

test('U-P4-LOG-004 afterSeq + limit + hasMore', async () => {
  const { log } = makeLog();
  for (let i = 0; i < 5; i += 1) {
    await log.append('topic-1', { role: 'user', text: `m${i}` });
  }
  const page1 = log.read('topic-1', 1, 2);
  assert.deepEqual(page1.entries.map((e) => e.seq), [2, 3]);
  assert.equal(page1.hasMore, true);
  assert.equal(page1.nextSeq, 3);
  const page2 = log.read('topic-1', page1.nextSeq, 2);
  assert.deepEqual(page2.entries.map((e) => e.seq), [4, 5]);
  assert.equal(page2.hasMore, false);
});

test('U-P4-LOG-005 topicId 校验：拒绝路径穿越', () => {
  assert.equal(isValidTopicId('topic-1'), true);
  assert.equal(isValidTopicId('../evil'), false);
  assert.equal(isValidTopicId('a/b'), false);
  assert.equal(isValidTopicId('a\\b'), false);
  assert.equal(isValidTopicId(''), false);
});
