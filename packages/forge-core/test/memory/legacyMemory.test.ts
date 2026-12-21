/**
 * FORGE-011 / P3c：旧记忆只读入口（契约 §3.6.6 旧数据行）。
 *
 * 守护的安全边界：
 * - 只允许 `<userData>/agent/memory/` 下的 SCRATCHPAD.md、daily/**、recovery/**；
 * - 拒绝绝对路径、`..` 穿越、其它文件（含新系统在用的 MEMORY.md）；
 * - 只读：读取前后字节 hash 不变；
 * - 单文件 512KB 上限（1008）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

import {
  LEGACY_MEMORY_MAX_BYTES,
  listLegacyMemory,
  readLegacyMemory,
} from '../../src/memory/legacyMemory.ts';

function makeRoot(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'forge-legacy-'));
}
function cleanup(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true });
}
function write(root: string, rel: string, text: string): string {
  const file = path.join(root, 'agent', 'memory', rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
  return file;
}
function sha(file: string): string {
  return createHash('sha1').update(fs.readFileSync(file)).digest('hex');
}

test('U-LM-001 列出 SCRATCHPAD.md、daily/、recovery/，不含 MEMORY.md', () => {
  const root = makeRoot();
  try {
    write(root, 'SCRATCHPAD.md', '草稿');
    write(root, 'daily/2026-12-20.md', '日记');
    write(root, 'recovery/snap-1.md', '恢复');
    write(root, 'MEMORY.md', '正在用的记忆');
    const listed = listLegacyMemory(root);
    assert.ok(listed.ok);
    assert.deepEqual(
      listed.data.items.map((i) => i.path).sort(),
      ['SCRATCHPAD.md', 'daily/2026-12-20.md', 'recovery/snap-1.md'],
    );
    const kinds = new Map(listed.data.items.map((i) => [i.path, i.kind]));
    assert.equal(kinds.get('SCRATCHPAD.md'), 'scratchpad');
    assert.equal(kinds.get('daily/2026-12-20.md'), 'daily');
  } finally {
    cleanup(root);
  }
});

test('U-LM-002 读旧文件成功且只读（字节不变）', () => {
  const root = makeRoot();
  try {
    const file = write(root, 'daily/2026-12-20.md', '今天的记录');
    const before = sha(file);
    const read = readLegacyMemory(root, 'daily/2026-12-20.md');
    assert.ok(read.ok);
    assert.equal(read.data.text, '今天的记录');
    assert.equal(read.data.path, 'daily/2026-12-20.md');
    assert.equal(sha(file), before);
  } finally {
    cleanup(root);
  }
});

test('U-LM-003 越界与非法路径一律 1001', () => {
  const root = makeRoot();
  try {
    write(root, 'daily/x.md', 'x');
    write(root, '../escape.md', 'x');
    for (const bad of [
      '../escape.md',
      'daily/../../escape.md',
      'C:\\Windows\\win.ini',
      '/etc/passwd',
      'MEMORY.md',
      'other.txt',
      '',
      'daily',
    ]) {
      const r = readLegacyMemory(root, bad);
      assert.equal(r.ok, false, `${JSON.stringify(bad)} 应被拒`);
      assert.equal(!r.ok && r.code, 1001, `${JSON.stringify(bad)} 应 1001`);
    }
  } finally {
    cleanup(root);
  }
});

test('U-LM-004 超过 512KB 返回 1008', () => {
  const root = makeRoot();
  try {
    write(root, 'recovery/big.md', 'a'.repeat(LEGACY_MEMORY_MAX_BYTES + 1));
    const r = readLegacyMemory(root, 'recovery/big.md');
    assert.equal(r.ok, false);
    assert.equal(!r.ok && r.code, 1008);
  } finally {
    cleanup(root);
  }
});

test('U-LM-005 空目录/不存在时列表为空，不抛错', () => {
  const root = makeRoot();
  try {
    const listed = listLegacyMemory(root);
    assert.ok(listed.ok);
    assert.deepEqual(listed.data.items, []);
  } finally {
    cleanup(root);
  }
});
