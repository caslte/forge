/**
 * 记忆存储单测（契约 §1.3 / §3.6.3 / §3.6.4）。
 *
 * 覆盖：三作用域路径、读写往返、mtime 冲突 1009、超上限 1008、满额溢流到 earlier.md、
 * pinned 不被移出、pinned 不可删、recall 过滤与上限、路径穿越防护、per-scope 串行写队列。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MemoryStore, type MemoryScope } from '../../src/memory/memoryStore.ts';
import { parseMemoryFile } from '../../src/memory/memoryFormat.ts';

/** 临时 userData 目录 */
function makeRoot(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'forge-memory-store-'));
}

/** 清理临时目录 */
function cleanup(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true });
}

/** 生成指定长度的正文 */
function textOf(length: number): string {
  return '记'.repeat(length);
}

const USER: MemoryScope = { kind: 'user' };
const BOT: MemoryScope = { kind: 'bot', botId: 'bot-1' };
const GROUP: MemoryScope = { kind: 'group', groupId: 'group-1' };

test('U-MEM-101 三作用域路径：user / bot / group 各自独立文件', async () => {
  const root = makeRoot();
  try {
    const store = new MemoryStore(root);
    const user = store.resolve(USER);
    const bot = store.resolve(BOT);
    const group = store.resolve(GROUP);
    assert.ok(user.ok && bot.ok && group.ok);
    assert.equal(user.data.filePath, path.join(root, 'agent', 'memory', 'MEMORY.md'));
    assert.equal(bot.data.filePath, path.join(root, 'memory', 'bots', 'bot-1', 'MEMORY.md'));
    assert.equal(group.data.filePath, path.join(root, 'memory', 'groups', 'group-1', 'MEMORY.md'));
  } finally {
    cleanup(root);
  }
});

test('U-MEM-102 读不存在的文件返回空内容与 mtime=null', async () => {
  const root = makeRoot();
  try {
    const store = new MemoryStore(root);
    const read = await store.read(USER);
    assert.ok(read.ok);
    assert.equal(read.data.text, '');
    assert.deepEqual(read.data.entries, []);
    assert.equal(read.data.mtimeMs, null);
    assert.equal(read.data.chars, 0);
  } finally {
    cleanup(root);
  }
});

test('U-MEM-103 写后读：条目落盘、mtime 回传、正文可再解析', async () => {
  const root = makeRoot();
  try {
    const store = new MemoryStore(root);
    const write = await store.write(USER, '- 用户偏好中文回复 [id: a1b2c3d4; source: user; added: 2026-12-21]\n');
    assert.ok(write.ok);
    assert.equal(write.data.entries.length, 1);
    assert.ok(typeof write.data.mtimeMs === 'number');
    const read = await store.read(USER);
    assert.ok(read.ok);
    assert.match(read.data.text, /用户偏好中文回复/);
    assert.equal(read.data.entries[0]?.id, 'a1b2c3d4');
  } finally {
    cleanup(root);
  }
});

test('U-MEM-104 mtime 冲突：外部改动后按旧 mtime 保存返回 1009', async () => {
  const root = makeRoot();
  try {
    const store = new MemoryStore(root);
    const first = await store.write(USER, '- 第一条 [id: 11111111; source: user]\n');
    assert.ok(first.ok);
    const stale = first.data.mtimeMs;
    // 外部改动（模拟另一进程/编辑器写入）
    fs.writeFileSync(path.join(root, 'agent', 'memory', 'MEMORY.md'), '- 外部改动 [id: 22222222]\n', 'utf8');
    fs.utimesSync(path.join(root, 'agent', 'memory', 'MEMORY.md'), new Date(), new Date(Date.now() + 5000));
    const conflict = await store.write(USER, '- 第二条 [id: 33333333; source: user]\n', {
      expectedMtimeMs: stale,
    });
    assert.equal(conflict.ok, false);
    assert.equal(!conflict.ok && conflict.code, 1009);
  } finally {
    cleanup(root);
  }
});

test('U-MEM-105 全量写超上限返回 1008（user 32000）', async () => {
  const root = makeRoot();
  try {
    const store = new MemoryStore(root);
    const lines: string[] = [];
    for (let i = 0; i < 120; i += 1) {
      lines.push(`- ${textOf(290)} [id: ${i.toString(16).padStart(8, '0')}; source: user]`);
    }
    const tooLong = await store.write(USER, `${lines.join('\n')}\n`);
    assert.equal(tooLong.ok, false);
    assert.equal(!tooLong.ok && tooLong.code, 1008);
    assert.match(!tooLong.ok ? tooLong.message : '', /32000/);
  } finally {
    cleanup(root);
  }
});

test('U-MEM-106 单条超 300 字写入返回 1008', async () => {
  const root = makeRoot();
  try {
    const store = new MemoryStore(root);
    const tooLong = await store.write(BOT, `- ${textOf(301)} [id: abcdef01; source: user]\n`);
    assert.equal(tooLong.ok, false);
    assert.equal(!tooLong.ok && tooLong.code, 1008);
    assert.match(!tooLong.ok ? tooLong.message : '', /300/);
  } finally {
    cleanup(root);
  }
});

test('U-MEM-107 append 满额：最旧非 pinned 移到 earlier.md，pinned 保留', async () => {
  const root = makeRoot();
  try {
    const store = new MemoryStore(root);
    const pinned = await store.append(BOT, {
      text: '钉扎：永远保留的规则',
      source: 'user',
      pinned: 'user',
    });
    assert.ok(pinned.ok);
    // bot 上限 8000：单条约 320 字 → 追加 30 条必然触发溢流
    for (let i = 0; i < 30; i += 1) {
      const appended = await store.append(BOT, { text: `${textOf(280)}#${i}`, source: 'user' });
      assert.ok(appended.ok);
    }
    const read = await store.read(BOT);
    assert.ok(read.ok);
    assert.ok(read.data.chars <= 8000, `chars=${read.data.chars} 应不超过 8000`);
    assert.ok(read.data.entries.some((entry) => entry.pinned === 'user'), 'pinned 条目必须保留');
    const earlierPath = path.join(root, 'memory', 'bots', 'bot-1', 'earlier.md');
    assert.ok(fs.existsSync(earlierPath), 'earlier.md 应已生成');
    assert.ok(parseMemoryFile(fs.readFileSync(earlierPath, 'utf8')).length > 0);
  } finally {
    cleanup(root);
  }
});

test('U-MEM-108 pinned 条目不可被 forget 删除', async () => {
  const root = makeRoot();
  try {
    const store = new MemoryStore(root);
    const pinned = await store.append(GROUP, {
      text: '群规：先定接口',
      source: 'user',
      pinned: 'user',
    });
    assert.ok(pinned.ok);
    const removed = await store.remove(GROUP, { substring: '群规' });
    assert.equal(removed.ok, false);
    assert.equal(!removed.ok && removed.code, 1002);
    const read = await store.read(GROUP);
    assert.ok(read.ok);
    assert.equal(read.data.entries.length, 1);
  } finally {
    cleanup(root);
  }
});

test('U-MEM-109 forget 按 id 删除普通条目', async () => {
  const root = makeRoot();
  try {
    const store = new MemoryStore(root);
    const first = await store.append(GROUP, { text: '临时记忆 A', source: 'user' });
    assert.ok(first.ok);
    const target = first.data.entries[0];
    assert.ok(target);
    const removed = await store.remove(GROUP, { id: target.id });
    assert.ok(removed.ok);
    assert.equal(removed.data.entries.length, 0);
  } finally {
    cleanup(root);
  }
});

test('U-MEM-110 recall：子串匹配、跳过过期、最多 20 条、新的在前', async () => {
  const root = makeRoot();
  try {
    const memory = new MemoryStore(root);
    for (let i = 0; i < 25; i += 1) {
      const appended = await memory.append(GROUP, { text: `接口约定 #${i}`, source: 'user' });
      assert.ok(appended.ok);
    }
    await memory.append(GROUP, { text: '接口约定 已过期', source: 'user', until: '2020-01-01' });
    const recalled = await memory.recall(GROUP, '接口约定');
    assert.ok(recalled.ok);
    assert.equal(recalled.data.total, 25);
    assert.equal(recalled.data.entries.length, 20);
    assert.match(recalled.data.entries[0]?.text ?? '', /#24/);
    assert.ok(!recalled.data.entries.some((entry) => entry.text.includes('已过期')));
  } finally {
    cleanup(root);
  }
});

test('U-MEM-111 路径穿越：非法 botId / groupId 被拒（1001）', async () => {
  const root = makeRoot();
  try {
    const store = new MemoryStore(root);
    for (const botId of ['../evil', '..\\evil', 'a/b', '']) {
      const resolved = store.resolve({ kind: 'bot', botId });
      assert.equal(resolved.ok, false, `botId=${JSON.stringify(botId)} 应被拒`);
      assert.equal(!resolved.ok && resolved.code, 1001);
    }
    const group = store.resolve({ kind: 'group', groupId: '../../x' });
    assert.equal(group.ok, false);
    assert.equal(!group.ok && group.code, 1001);
  } finally {
    cleanup(root);
  }
});

test('U-MEM-112 per-scope 串行队列：20 个并发 append 不丢条', async () => {
  const root = makeRoot();
  try {
    const store = new MemoryStore(root);
    await Promise.all(
      Array.from({ length: 20 }, (_, i) => store.append(USER, { text: `并发记忆 ${i}`, source: 'user' })),
    );
    const read = await store.read(USER);
    assert.ok(read.ok);
    assert.equal(read.data.entries.length, 20);
    const texts = read.data.entries.map((entry) => entry.text).sort();
    assert.equal(new Set(texts).size, 20);
  } finally {
    cleanup(root);
  }
});

test('U-MEM-114 append 正文含换行被拒（1001，P1-2）', async () => {
  const root = makeRoot();
  try {
    const store = new MemoryStore(root);
    const result = await store.append(USER, { text: '第一行\n第二行', source: 'user' });
    assert.equal(result.ok, false);
    assert.equal(!result.ok && result.code, 1001);
    assert.match(!result.ok ? result.message : '', /换行/);
    const read = await store.read(USER);
    assert.ok(read.ok);
    assert.equal(read.data.entries.length, 0);
  } finally {
    cleanup(root);
  }
});

/** 本机真实旧记忆文件（只读使用；测试只操作它的临时副本） */
const REAL_LEGACY_MEMORY = 'C:/Users/chenmo/AppData/Roaming/Electron/agent/memory/MEMORY.md';

test('U-MEM-116 旧段内空行 + 末行明细：append 响应条数 = 重读条数（P1-4）', async () => {
  const root = makeRoot();
  try {
    const target = path.join(root, 'agent', 'memory', 'MEMORY.md');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(
      target,
      [
        '<!-- 2026-10-01 09:00:00 [forge-x] -->',
        '#preference 甲',
        '- 第一条明细',
        '',
        '- 第二条明细',
        '',
      ].join('\n'),
      'utf8',
    );
    const store = new MemoryStore(root);
    const before = await store.read(USER);
    assert.ok(before.ok);
    assert.equal(before.data.entries.length, 1);
    const originalId = before.data.entries[0]?.id;
    assert.ok(originalId);

    const appended = await store.append(USER, { text: '追加新记忆', source: 'user' });
    assert.ok(appended.ok);
    assert.equal(appended.data.entries.length, 2);
    const reread = await store.read(USER);
    assert.ok(reread.ok);
    assert.equal(reread.data.entries.length, 2, 'append 响应条数必须等于重读条数');
    assert.equal(reread.data.entries[0]?.id, originalId, '旧段 id 不得变化');
    assert.equal(reread.data.entries[0]?.text, before.data.entries[0]?.text, '旧段正文不得被拆开');

    // 用原条目 id 删除：整段旧记忆一起消失，不会只删掉半段
    const removed = await store.remove(USER, { id: originalId });
    assert.ok(removed.ok);
    const after = await store.read(USER);
    assert.ok(after.ok);
    assert.equal(after.data.entries.length, 1);
    assert.equal(after.data.entries[0]?.text, '追加新记忆');
  } finally {
    cleanup(root);
  }
});

test('U-MEM-117 正文 300 字上限（不含 `- ` 前缀）：300 可写、301 返回 1008', async () => {
  const root = makeRoot();
  try {
    const store = new MemoryStore(root);
    const ok = await store.append(BOT, { text: textOf(300), source: 'user' });
    assert.ok(ok.ok, `300 字应可写：${!ok.ok ? ok.message : ''}`);
    const read = await store.read(BOT);
    assert.ok(read.ok);
    assert.equal(read.data.entries[0]?.text.length, 300);
    assert.ok(!(read.data.entries[0]?.text ?? '').startsWith('- '), '读回的正文不含 `- ` 前缀');
    const tooLong = await store.append(BOT, { text: textOf(301), source: 'user' });
    assert.equal(tooLong.ok, false);
    assert.equal(!tooLong.ok && tooLong.code, 1008);
  } finally {
    cleanup(root);
  }
});

test('U-MEM-115 真实旧记忆副本：append→read→remove→read 不污染旧条目（P0-1）', async (t) => {
  if (!fs.existsSync(REAL_LEGACY_MEMORY)) {
    t.skip('本机无真实旧记忆文件');
    return;
  }
  const root = makeRoot();
  try {
    const realBefore = fs.readFileSync(REAL_LEGACY_MEMORY);
    const target = path.join(root, 'agent', 'memory', 'MEMORY.md');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(REAL_LEGACY_MEMORY, target);
    const before = parseMemoryFile(fs.readFileSync(target, 'utf8'));
    assert.ok(before.length > 0);

    const store = new MemoryStore(root);
    const appended = await store.append(USER, { text: '回归探针：追加一条新记忆', source: 'user' });
    assert.ok(appended.ok, 'append 应成功');
    assert.equal(appended.data.entries.length, before.length + 1);

    const afterAppend = await store.read(USER);
    assert.ok(afterAppend.ok);
    assert.equal(afterAppend.data.entries.length, before.length + 1, '重读条数必须 +1');
    assert.deepEqual(
      afterAppend.data.entries.slice(0, before.length).map((entry) => entry.text),
      before.map((entry) => entry.text),
      '旧条目正文必须逐字不变',
    );
    assert.deepEqual(
      afterAppend.data.entries.slice(0, before.length).map((entry) => entry.comment),
      before.map((entry) => entry.comment),
      '旧条目注释行不得丢失',
    );
    const newId = afterAppend.data.entries[afterAppend.data.entries.length - 1]?.id;
    assert.ok(newId);

    const removed = await store.remove(USER, { id: newId });
    assert.ok(removed.ok);
    const afterRemove = await store.read(USER);
    assert.ok(afterRemove.ok);
    assert.equal(afterRemove.data.entries.length, before.length, '删除新条目后应回到原条数');
    assert.deepEqual(
      afterRemove.data.entries.map((entry) => entry.text),
      before.map((entry) => entry.text),
      '删除新条目不得连带删除旧内容',
    );
    assert.deepEqual(
      afterRemove.data.entries.map((entry) => entry.comment),
      before.map((entry) => entry.comment),
    );
    // 真实文件全程只读
    assert.deepEqual(fs.readFileSync(REAL_LEGACY_MEMORY), realBefore);
  } finally {
    cleanup(root);
  }
});

test('U-MEM-113 写入只落作用域文件，不碰其它作用域', async () => {
  const root = makeRoot();
  try {
    const store = new MemoryStore(root);
    await store.append(BOT, { text: 'Bot 私有', source: 'user' });
    await store.append(GROUP, { text: '群共享', source: 'user' });
    const user = await store.read(USER);
    const bot = await store.read(BOT);
    assert.ok(user.ok && bot.ok);
    assert.equal(user.data.entries.length, 0);
    assert.equal(bot.data.entries.length, 1);
    assert.ok(!bot.data.text.includes('群共享'));
  } finally {
    cleanup(root);
  }
});

// ===== 返工回归（QA 复测 P2a 副作用 / PM 追加口径）=====

/** 21 条 pinned 各 300 字（单条上限）→ 总 7725 ≤ 8000，留约 275 字空档 */
async function fillPinned(store: MemoryStore, count: number): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    const text = `${String(i).padStart(2, '0')}${'字'.repeat(298)}`; // 300 字
    const r = await store.append(BOT, { text, source: 'user', pinned: 'user' });
    assert.ok(r.ok, `第 ${i} 条 pinned 应写入成功`);
  }
}

test('U-MEM-118 全 pinned 满额追加 → 1008 且 MEMORY.md/earlier.md 字节不变', async () => {
  const root = makeRoot();
  try {
    const store = new MemoryStore(root);
    await fillPinned(store, 21);
    const resolved = store.resolve(BOT);
    assert.ok(resolved.ok);
    const memoryPath = resolved.data.filePath;
    const earlierPath = resolved.data.earlierPath;
    const beforeMemory = fs.readFileSync(memoryPath, 'utf8');
    const beforeEarlier = fs.existsSync(earlierPath) ? fs.readFileSync(earlierPath, 'utf8') : null;

    // 新条目 300 字（单条上限）：加进来 8037 字超上限，但其余全 pinned → 移无可移
    const added = await store.append(BOT, { text: '新'.repeat(300), source: 'user' });
    assert.equal(added.ok, false);
    assert.equal(!added.ok && added.code, 1008);
    assert.equal(fs.readFileSync(memoryPath, 'utf8'), beforeMemory, 'MEMORY.md 字节不变');
    assert.equal(
      fs.existsSync(earlierPath) ? fs.readFileSync(earlierPath, 'utf8') : null,
      beforeEarlier,
      'earlier.md 字节不变',
    );
  } finally {
    cleanup(root);
  }
});

test('U-MEM-119 仅一条旧非 pinned 可移但需移两条 → 1008（不移本次条目）', async () => {
  const root = makeRoot();
  try {
    const store = new MemoryStore(root);
    await fillPinned(store, 21);
    await store.append(BOT, { text: '旧', source: 'user' }); // 唯一可移的旧非 pinned（约 51 字）
    const added = await store.append(BOT, { text: '新'.repeat(300), source: 'user' });
    assert.equal(added.ok, false, '移掉唯一旧条目仍不够，不能移走本次写入的条目');
    assert.equal(!added.ok && added.code, 1008);
    const read = await store.read(BOT);
    assert.ok(read.ok);
    assert.equal(read.data.entries.some((e) => e.text === '新'.repeat(300)), false, '本次条目没落盘');
    assert.equal(read.data.entries.some((e) => e.text === '旧'), true, '旧条目不该被移走');
  } finally {
    cleanup(root);
  }
});

test('U-MEM-120 正常溢流只移最旧非 pinned，本次写入的条目留下', async () => {
  const root = makeRoot();
  try {
    const store = new MemoryStore(root);
    // 先填到接近 bot 上限，再写入一条 300 字标记条目，必然触发溢流
    for (let i = 0; ; i += 1) {
      const before = await store.read(BOT);
      assert.ok(before.ok);
      if (before.data.chars > 7_600) break;
      assert.ok(i < 100, '构造夹具失败');
      const r = await store.append(BOT, {
        text: `${textOf(280)}#${String(i).padStart(2, '0')}`,
        source: 'user',
      });
      assert.ok(r.ok);
    }
    const freshText = `本次新写入的条目${'字'.repeat(292)}`; // 300 字
    const fresh = await store.append(BOT, { text: freshText, source: 'user' });
    assert.ok(fresh.ok);
    assert.equal(fresh.ok && fresh.data.moved > 0, true, '应发生溢流');
    const read = await store.read(BOT);
    assert.ok(read.ok);
    assert.ok(read.data.entries.some((e) => e.text === freshText), '本次条目必须留在 MEMORY.md');
    const resolved = store.resolve(BOT);
    assert.ok(resolved.ok);
    const earlierText = fs.readFileSync(resolved.data.earlierPath, 'utf8');
    assert.ok(earlierText.includes('#00'), '最早那条应被移进 earlier.md');
    assert.ok(!earlierText.includes('本次新写入的条目'), '本次条目不该进 earlier.md');
  } finally {
    cleanup(root);
  }
});

test('U-MEM-121 append 恰好满额不溢流，多一字才溢流', async () => {
  const root = makeRoot();
  try {
    const store = new MemoryStore(root);
    for (let i = 0; i < 23; i += 1) {
      const r = await store.append(BOT, { text: textOf(280), source: 'user' });
      assert.ok(r.ok);
    }
    const filler = await store.append(BOT, { text: textOf(200), source: 'user' });
    assert.ok(filler.ok);
    const before = await store.read(BOT);
    assert.ok(before.ok);
    // 新条目多占 text.length + 50(元数据) + 2(分隔符)
    const exactLen = before.data.cap - before.data.chars - 52;
    assert.ok(exactLen >= 1 && exactLen <= 300, `边界长度应在合法区间，实际 ${exactLen}`);
    const exact = await store.append(BOT, { text: textOf(exactLen), source: 'user' });
    assert.ok(exact.ok);
    assert.equal(exact.ok && exact.data.moved, 0, '恰好满额不该溢流');
    const after = await store.read(BOT);
    assert.ok(after.ok);
    assert.equal(after.data.chars, after.data.cap, '总字数应恰好等于上限');
    const over = await store.append(BOT, { text: '超', source: 'user' });
    assert.ok(over.ok);
    assert.ok(over.ok && over.data.moved >= 1, '多一字应触发溢流');
  } finally {
    cleanup(root);
  }
});
