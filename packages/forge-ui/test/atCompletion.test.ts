import test from 'node:test';
import assert from 'node:assert/strict';

import { detectAtContext, filterAtFiles, detectMentionContext, filterMentionCandidates } from '../src/utils/atCompletion.ts';

// ===== detectAtContext：触发 / 不触发 =====

test('detectAtContext：行内 token @ 后输入 → 激活，filter 为 @ 后至光标', () => {
  const ctx = detectAtContext('看下 @edu', 7);
  assert.equal(ctx.active, true);
  if (ctx.active) {
    assert.equal(ctx.filter, 'edu');
    assert.equal(ctx.atStart, 3);
  }
});

test('detectAtContext：刚输入 @（空过滤）→ 激活，filter 空串', () => {
  const ctx = detectAtContext('看下 @', 4);
  assert.equal(ctx.active, true);
  if (ctx.active) assert.equal(ctx.filter, '');
});

test('detectAtContext：@ 前是 token 字符（邮箱）→ 不激活', () => {
  assert.equal(detectAtContext('邮箱 user@example.com', 19).active, false);
  assert.equal(detectAtContext('a@b', 3).active, false);
});

test('detectAtContext：token 内有空白（@ 后已空格）→ 不激活', () => {
  assert.equal(detectAtContext('看下 @edu 说明', 9).active, false);
});

test('detectAtContext：光标压在 @ 上 / 无 @ / 越界 → 不激活', () => {
  assert.equal(detectAtContext('看下 @', 3).active, false);
  assert.equal(detectAtContext('没有标记', 4).active, false);
  assert.equal(detectAtContext('abc', 99).active, false);
  assert.equal(detectAtContext('', 0).active, false);
});

// ===== filterAtFiles：过滤 + 排序 =====

const FILES = [
  'C:/proj/src/edu-community/index.ts',
  'C:/proj/edu-community.md',
  'C:/proj/src/readme.txt',
  'C:/proj/EDU.md',
];

test('filterAtFiles：basename 前缀 > basename 包含 > 路径包含，同级路径短者前', () => {
  const r = filterAtFiles(FILES, 'edu');
  assert.deepEqual(r, ['C:/proj/EDU.md', 'C:/proj/edu-community.md', 'C:/proj/src/edu-community/index.ts']);
});

test('filterAtFiles：空过滤串按原序（BFS 浅层优先）截前 limit 条', () => {
  const r = filterAtFiles(FILES, '', 2);
  assert.deepEqual(r, FILES.slice(0, 2));
});

test('filterAtFiles：无匹配返回空数组；limit 截断', () => {
  assert.deepEqual(filterAtFiles(FILES, 'zzz'), []);
  const many = Array.from({ length: 50 }, (_, i) => `C:/proj/f${i}.md`);
  assert.equal(filterAtFiles(many, 'f', 30).length, 30);
});

// ===== detectMentionContext：@ 成员（P4b） =====

test('detectMentionContext：半角 @ 与全角 ＠ 都触发，filter 为触发符后至光标', () => {
  const half = detectMentionContext('请 @阿', 4);
  assert.equal(half.active, true);
  if (half.active) assert.equal(half.filter, '阿');
  const full = detectMentionContext('请 ＠阿岚', 5);
  assert.equal(full.active, true);
  if (full.active) {
    assert.equal(full.filter, '阿岚');
    assert.equal(full.atStart, 2);
  }
});

test('detectMentionContext：中文直接接 @（无空格）仍触发', () => {
  const ctx = detectMentionContext('请@阿岚', 4);
  assert.equal(ctx.active, true);
  if (ctx.active) assert.equal(ctx.atStart, 1);
});

test('detectMentionContext：邮箱类（@ 前是 ASCII 名字字符）不触发', () => {
  assert.equal(detectMentionContext('user@example.com', 16).active, false);
  assert.equal(detectMentionContext('a@b', 3).active, false);
});

test('detectMentionContext：空白后新 token / 无触发符 / 越界 → 不激活', () => {
  assert.equal(detectMentionContext('@阿岚 然后', 6).active, false); // @ 后已有空格：新 token 无 @
  assert.equal(detectMentionContext('没有标记', 4).active, false);
  assert.equal(detectMentionContext('@阿岚', 0).active, false);
  assert.equal(detectMentionContext('abc', 99).active, false);
});

// ===== filterMentionCandidates：过滤 + 排序 =====

const MEMBERS = [{ name: '阿岚' }, { name: '小墨' }, { name: '阿岚二号' }];

test('filterMentionCandidates：名字包含（大小写不敏感），前缀优先、名字短者前', () => {
  assert.deepEqual(filterMentionCandidates(MEMBERS, '阿岚'), [{ name: '阿岚' }, { name: '阿岚二号' }]);
  assert.deepEqual(filterMentionCandidates(MEMBERS, '墨'), [{ name: '小墨' }]);
});

test('filterMentionCandidates：空过滤按原序；无匹配空数组；limit 截断', () => {
  assert.deepEqual(filterMentionCandidates(MEMBERS, ''), MEMBERS);
  assert.deepEqual(filterMentionCandidates(MEMBERS, 'zzz'), []);
  assert.equal(filterMentionCandidates(MEMBERS, '', 1).length, 1);
});
