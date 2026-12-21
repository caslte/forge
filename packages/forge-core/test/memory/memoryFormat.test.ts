/**
 * 记忆条目格式单测（契约 §3.6.2）。
 *
 * 覆盖：旧格式解析（`<!-- ts [sid] -->` 分段 + `#tag` + `- ` 明细）、id 稳定派生、
 * 新条目创建与序列化、解析/序列化往返、过期判定、元数据字段往返。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MEMORY_LIMITS,
  createEntry,
  deriveEntryId,
  isExpired,
  matchEntry,
  parseMemoryFile,
  serializeEntry,
  serializeMemoryFile,
  today,
  totalChars,
} from '../../src/memory/memoryFormat.ts';

const LEGACY_SAMPLE = [
  '<!-- 2026-09-25 10:37:14 [forge-3a] -->',
  '#preference 开发前先做原型 demo 确认',
  '- 在正式开发一个功能前，先做一个原型 demo',
  '- 适用于新功能、UI/交互',
  '',
  '<!-- 2026-09-29 11:13:12 [forge-ea] -->',
  '#preference 不要用阻塞式选择弹窗打断用户',
  '- 用户对 ask_user_question 弹窗敏感',
  '',
].join('\n');

test('U-MEM-011 旧格式段内空行与多个 #tag 属于同一条目（不按空行切分）', () => {
  const raw = [
    '<!-- 2026-10-01 09:00:00 [forge-x] -->',
    '#preference 甲',
    '- 甲明细',
    '',
    '#bug 乙',
    '- 乙明细',
    '',
    '<!-- 2026-10-02 09:00:00 [forge-y] -->',
    '#decision 丙',
    '',
  ].join('\n');
  const entries = parseMemoryFile(raw);
  assert.equal(entries.length, 2, '两个注释段 = 两个条目');
  assert.match(entries[0]?.text ?? '', /#preference 甲[\s\S]*#bug 乙/);
  const serialized = serializeMemoryFile(entries);
  const again = parseMemoryFile(serialized);
  assert.equal(again.length, 2);
  assert.equal(again[0]?.id, entries[0]?.id);
  assert.match(serialized, /<!-- 2026-10-01 09:00:00 \[forge-x\] -->/, '注释行不得丢失');
  assert.equal(again[0]?.comment, '<!-- 2026-10-01 09:00:00 [forge-x] -->');
});

test('U-MEM-012 混合格式：旧段后接新条目不得被吞进旧段（P0-1 回归）', () => {
  const raw = [
    '<!-- 2026-10-01 09:00:00 [forge-x] -->',
    '#preference 甲',
    '- 甲明细',
    '',
    '<!-- 2026-10-02 09:00:00 [forge-y] -->',
    '#decision 乙',
    '- 乙明细',
    '',
    '- 新条目 [id: aaaaaaaa; source: user; added: 2026-12-21]',
    '',
  ].join('\n');
  const entries = parseMemoryFile(raw);
  assert.equal(entries.length, 3, '旧段 2 条 + 新条目 1 条，新条目不得并入旧段');
  assert.equal(entries[2]?.id, 'aaaaaaaa');
  assert.equal(entries[2]?.source, 'user');
  assert.equal(entries[2]?.legacy, false);
  assert.equal(entries[1]?.text, '#decision 乙\n- 乙明细');
  // 往返稳定：条数、id、正文、注释都不变
  const again = parseMemoryFile(serializeMemoryFile(entries));
  assert.equal(again.length, 3);
  assert.deepEqual(
    again.map((entry) => [entry.id, entry.text, entry.comment]),
    entries.map((entry) => [entry.id, entry.text, entry.comment]),
  );
});

test('U-MEM-013 混合格式：旧段末尾空行后紧跟新条目（无注释头）也能分开', () => {
  const raw = [
    '<!-- 2026-10-01 09:00:00 [forge-x] -->',
    '#preference 甲',
    '- 甲明细 [id: 11111111; source: legacy]',
    '',
    '- 追加条目 [id: 22222222; source: user]',
    '',
  ].join('\n');
  const entries = parseMemoryFile(raw);
  assert.equal(entries.length, 2);
  assert.equal(entries[0]?.id, '11111111');
  assert.equal(entries[0]?.text, '#preference 甲\n- 甲明细');
  assert.equal(entries[1]?.id, '22222222');
  assert.equal(entries[1]?.text, '追加条目');
});

/** 旧段内「空行 + 末行明细」：首次写入会给末行补 `[id:]`，再解析不得拆条（P1-4） */
const LEGACY_TAIL_FIXTURE = [
  '<!-- 2026-10-01 09:00:00 [forge-x] -->',
  '#preference 甲',
  '- 第一条明细',
  '',
  '- 第二条明细',
  '',
].join('\n');

test('U-MEM-015 旧段内空行 + 末行明细：写入后 parse→serialize→parse 仍 1 条（P1-4）', () => {
  const first = parseMemoryFile(LEGACY_TAIL_FIXTURE);
  assert.equal(first.length, 1);
  const entry = first[0];
  assert.ok(entry);
  const once = serializeMemoryFile(first);
  const second = parseMemoryFile(once);
  assert.equal(second.length, 1, '首次写入后不得被拆成两条');
  assert.equal(second[0]?.id, entry.id);
  assert.equal(second[0]?.text, entry.text);
  assert.equal(second[0]?.comment, entry.comment);
  const twice = parseMemoryFile(serializeMemoryFile(second));
  assert.equal(twice.length, 1);
  assert.equal(twice[0]?.id, entry.id);
});

test('U-MEM-016 旧段内空行 + 末行缩进明细：同样不拆条（P1-4）', () => {
  const raw = [
    '<!-- 2026-10-01 09:00:00 [forge-x] -->',
    '#preference 甲',
    '- 第一条明细',
    '',
    '  - 缩进第二条明细',
    '',
  ].join('\n');
  const first = parseMemoryFile(raw);
  assert.equal(first.length, 1);
  const second = parseMemoryFile(serializeMemoryFile(first));
  assert.equal(second.length, 1);
  assert.equal(second[0]?.id, first[0]?.id);
  assert.equal(second[0]?.text, first[0]?.text);
});

test('U-MEM-017 正文口径不含 `- ` 前缀；300 字上限按正文计（P2）', () => {
  const entry = createEntry({ text: '- 带前缀的正文', source: 'user' });
  assert.equal(entry.text, '带前缀的正文');
  assert.equal(entry.id, deriveEntryId('带前缀的正文'));
  assert.match(serializeEntry(entry), /^- 带前缀的正文 \[id: /);
});

test('U-MEM-014 新条目含换行被拒绝（P1-2：一行一条）', () => {
  assert.throws(
    () => createEntry({ text: '第一行\n第二行', source: 'user' }),
    /不支持换行/,
  );
});

test('U-MEM-001 旧格式：注释分段 + #tag + 明细行解析为条目', () => {
  const entries = parseMemoryFile(LEGACY_SAMPLE);
  assert.equal(entries.length, 2);
  const [first, second] = entries;
  assert.ok(first);
  assert.ok(second);
  assert.equal(first.source, 'legacy');
  assert.equal(first.added, '2026-09-25');
  assert.equal(first.legacy, true);
  assert.equal(first.comment, '<!-- 2026-09-25 10:37:14 [forge-3a] -->');
  assert.match(first.text, /^#preference 开发前先做原型 demo 确认\n- 在正式开发一个功能前/);
  assert.equal(second.added, '2026-09-29');
});

test('U-MEM-002 旧格式：无 id 时按正文 sha1 前 8 位派生，重复解析稳定', () => {
  const a = parseMemoryFile(LEGACY_SAMPLE);
  const b = parseMemoryFile(LEGACY_SAMPLE);
  assert.equal(a[0]?.id.length, 8);
  assert.equal(a[0]?.id, b[0]?.id);
  assert.equal(a[0]?.id, deriveEntryId(a[0]?.text ?? ''));
  assert.match(a[0]?.id ?? '', /^[0-9a-f]{8}$/);
});

test('U-MEM-003 序列化往返：正文与 id 不变（旧条目保留注释与排版）', () => {
  const entries = parseMemoryFile(LEGACY_SAMPLE);
  const serialized = serializeMemoryFile(entries);
  assert.match(serialized, /<!-- 2026-09-25 10:37:14 \[forge-3a\] -->/);
  assert.match(serialized, /\[id: [0-9a-f]{8}; source: legacy; added: 2026-09-25\]/);
  const again = parseMemoryFile(serialized);
  assert.equal(again.length, entries.length);
  assert.deepEqual(
    again.map((entry) => [entry.id, entry.text]),
    entries.map((entry) => [entry.id, entry.text]),
  );
});

test('U-MEM-004 新条目：createEntry 补 id/added/source，序列化后可再解析', () => {
  const entry = createEntry({ text: '用户偏好用中文回复', source: 'user', pinned: 'user' });
  assert.equal(entry.legacy, false);
  assert.equal(entry.source, 'user');
  assert.equal(entry.added, today());
  assert.equal(entry.id, deriveEntryId(entry.text));
  const parsed = parseMemoryFile(serializeEntry(entry));
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0]?.id, entry.id);
  assert.equal(parsed[0]?.text, entry.text);
  assert.equal(parsed[0]?.source, 'user');
  assert.equal(parsed[0]?.pinned, 'user');
});

test('U-MEM-005 新条目空正文被拒绝', () => {
  assert.throws(() => createEntry({ text: '   ', source: 'user' }), /正文不能为空/);
});

test('U-MEM-006 until 过期判定：过去日期过期，未来日期不过期', () => {
  const expired = createEntry({ text: '临时规则', source: 'user', until: '2020-01-01' });
  const future = createEntry({ text: '长期规则', source: 'user', until: '2099-01-01' });
  const forever = createEntry({ text: '永久规则', source: 'user' });
  assert.equal(isExpired(expired), true);
  assert.equal(isExpired(future), false);
  assert.equal(isExpired(forever), false);
});

test('U-MEM-007 多字段元数据往返（by / until / topic）', () => {
  const entry = createEntry({
    text: '群规则：先定接口再写实现',
    source: 'archive',
    by: 'bot-1',
    until: '2099-12-31',
    topic: 'topic-9',
  });
  const parsed = parseMemoryFile(serializeEntry(entry))[0];
  assert.ok(parsed);
  assert.equal(parsed.by, 'bot-1');
  assert.equal(parsed.until, '2099-12-31');
  assert.equal(parsed.topic, 'topic-9');
  assert.equal(parsed.source, 'archive');
});

test('U-MEM-008 选择器匹配：id 精确 / 子串大小写不敏感', () => {
  const entry = createEntry({ text: 'Alpha 规则', source: 'user' });
  assert.equal(matchEntry(entry, { id: entry.id }), true);
  assert.equal(matchEntry(entry, { id: 'deadbeef' }), false);
  assert.equal(matchEntry(entry, { substring: 'alpha' }), true);
  assert.equal(matchEntry(entry, { substring: 'beta' }), false);
});

test('U-MEM-009 空文件与空白文件解析为空列表', () => {
  assert.deepEqual(parseMemoryFile(''), []);
  assert.deepEqual(parseMemoryFile('\n\n  \n'), []);
  assert.equal(serializeMemoryFile([]), '');
  assert.equal(totalChars([]), 0);
});

test('U-MEM-010 单条上限常量与契约一致（300 / 32000 / 8000 / 12000 / 20）', () => {
  assert.equal(MEMORY_LIMITS.entry, 300);
  assert.equal(MEMORY_LIMITS.user, 32000);
  assert.equal(MEMORY_LIMITS.bot, 8000);
  assert.equal(MEMORY_LIMITS.group, 12000);
  assert.equal(MEMORY_LIMITS.recall, 20);
});
