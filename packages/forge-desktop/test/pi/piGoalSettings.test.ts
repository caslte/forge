/**
 * pi-goal 设置的读写（goal 接入，2026-11-03）。
 *
 * 守护的真实回归（每一条都对应一个会静默出错的写法）：
 * 1. **未知键必须保留** —— pi-goal 自己也是这么写的；forge 用「读-改-写」把整个文件
 *    重写一遍，一旦丢掉它未来加的键（比如已经在用但 forge 还不认识的 `rpc`），
 *    等于替用户改配置还改坏了。
 * 2. **留空 ≠ 写 null** —— `automaticTurns` 留空时应当**删掉这个键**，让 pi-goal
 *    回落到它自己的默认（25 轮）。写成 `null` 在 pi-goal 里是「不限」—— 那是另一个
 *    语义，会让目标失去轮次熔断这层兜底。
 * 3. **非法值必须拒绝**（0 / 负数 / 非整数 / NaN）—— pi-goal 的 `ContinuationLimit`
 *    只接受正整数或 null，写坏它会让整个设置文件被判 invalid，用户的配置全部失效。
 * 4. **原子写**：先写临时文件再 rename，中途崩溃不留半个 JSON。
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { readGoalSettings, writeGoalSettings } from '../../src/pi/piGoalSettings.ts';

function tempSettings(initial?: unknown): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-goal-settings-'));
  const file = path.join(dir, 'pi-goal.json');
  if (initial !== undefined) fs.writeFileSync(file, JSON.stringify(initial, null, 2));
  return file;
}

test('文件不存在 → 两个字段都是 undefined（= 沿用 pi-goal 默认）', () => {
  const file = tempSettings();
  const s = readGoalSettings(file);
  assert.equal(s.automaticTurns, undefined);
  assert.equal(s.noProgressTurns, undefined);
});

test('读到已有值', () => {
  const file = tempSettings({ continuationLimits: { automaticTurns: 40, noProgressTurns: 5 } });
  const s = readGoalSettings(file);
  assert.equal(s.automaticTurns, 40);
  assert.equal(s.noProgressTurns, 5);
});

test('写入正整数：只改 continuationLimits，其它键原样保留', () => {
  const file = tempSettings({
    rpc: { enabled: true },
    continuationLimits: { automaticTurns: 25, noProgressTurns: 3 },
    futureKey: { keep: 'me' },
  });
  writeGoalSettings({ automaticTurns: 50, noProgressTurns: 4 }, file);
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(raw.rpc, { enabled: true });
  assert.deepEqual(raw.futureKey, { keep: 'me' });
  assert.equal(raw.continuationLimits.automaticTurns, 50);
  assert.equal(raw.continuationLimits.noProgressTurns, 4);
});

test('显式 null = 删除该键，让 pi-goal 回落默认（不是写 null 的「不限」）', () => {
  const file = tempSettings({ continuationLimits: { automaticTurns: 25, noProgressTurns: 3 } });
  writeGoalSettings({ automaticTurns: null, noProgressTurns: 3 }, file);
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal('automaticTurns' in raw.continuationLimits, false);
  assert.equal(raw.continuationLimits.noProgressTurns, 3);
});

test('缺省字段 = 不改该键：只传一个字段不得删另一个字段（R06）', () => {
  const file = tempSettings({ continuationLimits: { automaticTurns: 25, noProgressTurns: 3 } });
  writeGoalSettings({ automaticTurns: 50 }, file);
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(raw.continuationLimits.automaticTurns, 50);
  assert.equal(raw.continuationLimits.noProgressTurns, 3);
});

test('缺省 / undefined 都不删键，只有显式 null 才删', () => {
  const file = tempSettings({ continuationLimits: { automaticTurns: 25, noProgressTurns: 3 } });
  writeGoalSettings({ automaticTurns: undefined, noProgressTurns: 4 }, file);
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(raw.continuationLimits.automaticTurns, 25);
  assert.equal(raw.continuationLimits.noProgressTurns, 4);
  writeGoalSettings({ automaticTurns: null }, file);
  const after = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal('automaticTurns' in after.continuationLimits, false);
  assert.equal(after.continuationLimits.noProgressTurns, 4);
});

test('非法值被拒绝且文件保持原样（0 / 负数 / 小数 / NaN）', () => {
  const file = tempSettings({ continuationLimits: { automaticTurns: 25, noProgressTurns: 3 } });
  const before = fs.readFileSync(file, 'utf8');
  for (const bad of [0, -1, 1.5, Number.NaN]) {
    assert.throws(
      () => writeGoalSettings({ automaticTurns: bad as number, noProgressTurns: 3 }, file),
      /正整数/,
      `${bad} 应被拒绝`,
    );
  }
  assert.equal(fs.readFileSync(file, 'utf8'), before, '非法写入不得改动文件');
});

test('文件损坏 → 读返回空设置，不抛错（UI 显示默认值）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-goal-broken-'));
  const file = path.join(dir, 'pi-goal.json');
  fs.writeFileSync(file, '{ not json');
  const s = readGoalSettings(file);
  assert.equal(s.automaticTurns, undefined);
  assert.equal(s.noProgressTurns, undefined);
});

test('写入后读回一致（round-trip）', () => {
  const file = tempSettings();
  writeGoalSettings({ automaticTurns: 12, noProgressTurns: 2 }, file);
  const s = readGoalSettings(file);
  assert.equal(s.automaticTurns, 12);
  assert.equal(s.noProgressTurns, 2);
});
