/**
 * goalSettingsMethods 方法级测试（R06 / AC-CV-063）。
 *
 * 2026-12-18 复现：goal/saveSettings({automaticTurns:10}) 只传一个字段时，
 * readPatch 把没传的 noProgressTurns 留成 undefined，writeGoalSettings 又把
 * undefined 当「删除该键」—— 原本的 noProgressTurns:5 被一起删掉。
 * 缺省必须是「不改」，只有显式 null 才是「删除该键」。
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { createGoalSettingsMethods } from '../src/goalSettingsMethods.ts';

interface RpcResult {
  code: number;
  message: string;
  data: unknown;
}

interface Store {
  agentDir: string;
  settingsFile: string;
  methods: Record<string, (params: unknown) => RpcResult>;
}

function makeStore(initial?: unknown): Store {
  const agentDir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-goal-settings-methods-'));
  const settingsFile = path.join(agentDir, 'pi-goal.json');
  if (initial !== undefined) fs.writeFileSync(settingsFile, JSON.stringify(initial, null, 2));
  return { agentDir, settingsFile, methods: createGoalSettingsMethods({ agentDir }).methods };
}

function readRaw(store: Store): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(store.settingsFile, 'utf8')) as Record<string, unknown>;
}

test('goal/getSettings：读磁盘当前值；缺失字段不出现在结果里', () => {
  const s = makeStore({ continuationLimits: { automaticTurns: 40, noProgressTurns: 5 } });
  const r = s.methods['goal/getSettings']!({});
  assert.equal(r.code, 0);
  assert.deepEqual(r.data, { settings: { automaticTurns: 40, noProgressTurns: 5 } });

  const empty = makeStore();
  assert.deepEqual(empty.methods['goal/getSettings']!({}).data, { settings: {} });
});

test('R06 复现：goal/saveSettings 只传 automaticTurns，不得删掉原 noProgressTurns', () => {
  const s = makeStore({ continuationLimits: { automaticTurns: 40, noProgressTurns: 5 } });
  const r = s.methods['goal/saveSettings']!({ automaticTurns: 10 });
  assert.equal(r.code, 0, JSON.stringify(r));
  assert.deepEqual(r.data, { settings: { automaticTurns: 10, noProgressTurns: 5 } });
  assert.deepEqual(readRaw(s).continuationLimits, { automaticTurns: 10, noProgressTurns: 5 });
});

test('R06 复现：goal/saveSettings 只传 noProgressTurns，不得删掉原 automaticTurns', () => {
  const s = makeStore({ continuationLimits: { automaticTurns: 40, noProgressTurns: 5 } });
  const r = s.methods['goal/saveSettings']!({ noProgressTurns: 7 });
  assert.equal(r.code, 0, JSON.stringify(r));
  assert.deepEqual(r.data, { settings: { automaticTurns: 40, noProgressTurns: 7 } });
  assert.deepEqual(readRaw(s).continuationLimits, { automaticTurns: 40, noProgressTurns: 7 });
});

test('R06 缺省 = 不改：空对象不删任何已有字段', () => {
  const s = makeStore({ continuationLimits: { automaticTurns: 40, noProgressTurns: 5 } });
  const r = s.methods['goal/saveSettings']!({});
  assert.equal(r.code, 0, JSON.stringify(r));
  assert.deepEqual(r.data, { settings: { automaticTurns: 40, noProgressTurns: 5 } });
  assert.deepEqual(readRaw(s).continuationLimits, { automaticTurns: 40, noProgressTurns: 5 });
});

test('R06 显式 null = 删除该键，且只删传的那个字段', () => {
  const s = makeStore({ continuationLimits: { automaticTurns: 40, noProgressTurns: 5 } });
  const r = s.methods['goal/saveSettings']!({ automaticTurns: null });
  assert.equal(r.code, 0, JSON.stringify(r));
  assert.deepEqual(r.data, { settings: { noProgressTurns: 5 } });
  assert.equal('automaticTurns' in (readRaw(s).continuationLimits as object), false);
  assert.equal((readRaw(s).continuationLimits as Record<string, unknown>).noProgressTurns, 5);

  const r2 = s.methods['goal/saveSettings']!({ noProgressTurns: null });
  assert.equal(r2.code, 0, JSON.stringify(r2));
  assert.deepEqual(r2.data, { settings: {} });
});

test('R06 非法值被拒（1001），文件保持原样', () => {
  const s = makeStore({ continuationLimits: { automaticTurns: 40, noProgressTurns: 5 } });
  const before = fs.readFileSync(s.settingsFile, 'utf8');
  for (const bad of [0, -1, 1.5, '10'] as unknown[]) {
    const r = s.methods['goal/saveSettings']!({ automaticTurns: bad });
    assert.equal(r.code, 1001, `bad=${String(bad)} → ${JSON.stringify(r)}`);
    assert.match(r.message, /正整数|参数错误/);
  }
  assert.equal(fs.readFileSync(s.settingsFile, 'utf8'), before);
});
