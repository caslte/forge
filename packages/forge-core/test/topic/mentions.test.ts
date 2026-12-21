/**
 * @ 提及解析单测（U-P4-MEN，FORGE-016 / P4a，设计稿 §6.1）。
 *
 * 反向验证：把 mentions.ts 的边界判断改回「任意字符」或去掉长名优先，对应用例必红。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMentions } from '../../src/topic/mentions.ts';

const CANDS = [
  { botId: 'bot-a', name: '阿岚' },
  { botId: 'bot-b', name: '阿岚二号' },
  { botId: 'bot-c', name: '老白' },
];

test('U-P4-MEN-001 最长名字优先：@阿岚二号 只命中二号，不再命中阿岚', () => {
  const hits = parseMentions('@阿岚二号 看下这个', CANDS);
  assert.deepEqual(hits.map((h) => h.botId), ['bot-b']);
});

test('U-P4-MEN-002 后边界：中文散文紧邻可命中，ASCII 词字符紧邻不命中', () => {
  // 「看一下」的「看」是汉字（不参与边界判定）→ 命中
  assert.deepEqual(parseMentions('@阿岚看一下', CANDS).map((h) => h.botId), ['bot-a']);
  // 「2」是 ASCII 词字符 → 不命中
  assert.deepEqual(parseMentions('@阿岚2 看一下', CANDS).map((h) => h.botId), []);
});

test('U-P4-MEN-003 前边界：句柄/邮箱形状不命中', () => {
  assert.deepEqual(parseMentions('abc@阿岚', CANDS), []);
  // 正常句子里前一个是中文标点 → 命中
  assert.deepEqual(parseMentions('你好，@阿岚。', CANDS).map((h) => h.botId), ['bot-a']);
});

test('U-P4-MEN-004 全角＠也认', () => {
  assert.deepEqual(parseMentions('＠老白 你来', CANDS).map((h) => h.botId), ['bot-c']);
});

test('U-P4-MEN-005 同一 Bot 多次 @ 只算一次', () => {
  const hits = parseMentions('@阿岚 先说，@阿岚 再补', CANDS);
  assert.deepEqual(hits.map((h) => h.botId), ['bot-a']);
});

test('U-P4-MEN-006 未知名字忽略', () => {
  assert.deepEqual(parseMentions('@小明 在吗', CANDS), []);
});

test('U-P4-MEN-007 负向：没有前导 @ 的纯名字不触发', () => {
  assert.deepEqual(parseMentions('请阿岚看一下这个 bug', CANDS), []);
});

test('U-P4-MEN-008 空候选 / 空文本安全', () => {
  assert.deepEqual(parseMentions('@阿岚', []), []);
  assert.deepEqual(parseMentions('', CANDS), []);
});
