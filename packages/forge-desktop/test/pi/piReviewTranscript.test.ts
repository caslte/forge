/**
 * FORGE-008 / P2c：转录读取（自动复盘的取数侧）。
 *
 * 用 pi 自己的 `SessionManager` 造一份**真转录**再读回来：手写 JSONL 只能证明我
 * 以为的格式，证明不了 pi 实际写的格式。
 *
 * 守护一条安全口径：pi-goal 注入的目标提示词是**模型生成的**，在复盘里必须降级为
 * 素材（不是用户原话）——否则模型能把自己的话升级成用户的规则。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { SessionManager } from '@earendil-works/pi-coding-agent';

import { readReviewLines } from '../../src/pi/piReviewTranscript.ts';

/** pi-goal 初始目标提示词的形状（`Goal mode is active.` 开头 + objective 标签） */
function goalPromptOf(objective: string): string {
  return [
    'Goal mode is active.',
    '',
    `<goal_objective>\n${objective}\n</goal_objective>`,
    '',
    '- Work until the goal is complete, then call goal_complete.',
  ].join('\n');
}

/** 造一份真转录，返回文件路径 */
function makeSession(
  appends: Array<{ role: 'user' | 'assistant'; content: string }>,
): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-transcript-'));
  const sessionDir = path.join(dir, 'sessions');
  fs.mkdirSync(sessionDir, { recursive: true });
  const manager = SessionManager.create(dir, sessionDir);
  for (const item of appends) {
    manager.appendMessage({
      role: item.role,
      content: item.content,
      timestamp: Date.now(),
    } as never);
  }
  const file = manager.getSessionFile();
  assert.ok(typeof file === 'string' && fs.existsSync(file), '应落出转录文件');
  return file;
}

test('U-RT-001 用户/助手消息各归其位，seq 是条目下标', () => {
  const file = makeSession([
    { role: 'user', content: '我要求以后都用中文回复' },
    { role: 'assistant', content: '好的，以后都用中文。' },
    { role: 'user', content: '另外我住在杭州' },
  ]);
  const lines = readReviewLines(file);
  assert.equal(lines.length, 3);
  assert.deepEqual(
    lines.map((line) => line.who),
    ['user', 'assistant', 'user'],
  );
  assert.equal(lines[0]!.text, '我要求以后都用中文回复');
  // seq 单调递增且严格等于条目下标（游标单位）
  assert.deepEqual(
    lines.map((line) => line.seq),
    [...lines.map((line) => line.seq)].sort((a, b) => a - b),
  );
  assert.equal(lines[0]!.seq, 0);
});

test('U-RT-002 pi-goal 注入的目标提示词降级为素材（不当用户原话）', () => {
  const goalPrompt = goalPromptOf('把登录页修好');
  const file = makeSession([
    { role: 'user', content: '帮我把登录页修好' },
    { role: 'user', content: goalPrompt },
    { role: 'assistant', content: '开始处理。' },
  ]);
  const lines = readReviewLines(file);
  assert.equal(lines.length, 3);
  assert.equal(lines[0]!.who, 'user', '真实用户消息仍是 user');
  assert.equal(lines[1]!.who, 'tool', '目标提示词是模型生成的，必须降级为素材');
  assert.match(lines[1]!.text, /^\/goal 把登录页修好/, '应折叠成一行 /goal 命令形态');
  assert.equal(lines[1]!.text.includes('goal_objective'), false, '不该把整段英文提示词带进复盘');
  assert.equal(lines[2]!.who, 'assistant');
});

test('U-RT-003 文件不存在 / 空文件 → 空数组（不抛错）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-transcript-'));
  assert.deepEqual(readReviewLines(path.join(dir, 'missing.jsonl')), []);
  const empty = path.join(dir, 'empty.jsonl');
  fs.writeFileSync(empty, '', 'utf8');
  assert.deepEqual(readReviewLines(empty), []);
});

test('U-RT-004 损坏文件 → 空数组（不抛错，复盘退化为无新内容）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-transcript-'));
  const broken = path.join(dir, 'broken.jsonl');
  fs.writeFileSync(broken, '{ 这不是 JSON\n', 'utf8');
  assert.deepEqual(readReviewLines(broken), []);
});

test('U-RT-005 空正文消息被跳过（不产生空行）', () => {
  const file = makeSession([
    { role: 'user', content: '有内容的一句' },
    { role: 'assistant', content: '   ' },
  ]);
  const lines = readReviewLines(file);
  assert.equal(lines.length, 1);
  assert.equal(lines[0]!.who, 'user');
});
