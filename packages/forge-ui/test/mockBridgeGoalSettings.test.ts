/**
 * mock-bridge 的 goal 设置通路（R13 / AC-CV-063）。
 *
 * 2026-12-18 复现：mock-bridge 只接了 goal/status，没接 goal/getSettings /
 * goal/saveSettings → invoke 落到 default 返回 data:null → GoalSettings.load 读
 * res.settings 直接抛 TypeError。浏览器 mock 下设置页整条路径走不通。
 */

import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { bridge } from '../src/mock-bridge.ts';

class MemoryStorage {
  private readonly data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, String(value));
  }
  removeItem(key: string): void {
    this.data.delete(key);
  }
  clear(): void {
    this.data.clear();
  }
}

beforeEach(() => {
  (globalThis as Record<string, unknown>).localStorage = new MemoryStorage();
});

test('R13 复现：goal/getSettings 必须返回 {settings}，不能 default 的 data:null', async () => {
  const r = await bridge.invoke('goal/getSettings', {});
  assert.equal(r.code, 0);
  assert.ok(r.data !== null && typeof r.data === 'object', 'data 不能是 null（GoalSettings.load 会抛）');
  assert.deepEqual((r.data as { settings: unknown }).settings, {});
});

test('R13：goal/saveSettings 回读一致，缺省不改、null 删除', async () => {
  const save1 = await bridge.invoke('goal/saveSettings', { automaticTurns: 40, noProgressTurns: 5 });
  assert.equal(save1.code, 0);
  assert.deepEqual((save1.data as { settings: unknown }).settings, { automaticTurns: 40, noProgressTurns: 5 });

  const save2 = await bridge.invoke('goal/saveSettings', { automaticTurns: 10 });
  assert.deepEqual((save2.data as { settings: unknown }).settings, { automaticTurns: 10, noProgressTurns: 5 });

  const got = await bridge.invoke('goal/getSettings', {});
  assert.deepEqual((got.data as { settings: unknown }).settings, { automaticTurns: 10, noProgressTurns: 5 });

  const save3 = await bridge.invoke('goal/saveSettings', { automaticTurns: null });
  assert.deepEqual((save3.data as { settings: unknown }).settings, { noProgressTurns: 5 });
});
