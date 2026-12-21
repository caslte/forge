/**
 * FORGE-008 / P2c 返工：桌面侧复盘装配（契约 §3.6.9 / §8.7）。
 *
 * 守护两条返工口径：
 * - 15s 中止信号透传给辅助模型调用（超时能真正 abort 底层请求）；
 * - review 条目的 by 全作用域：user='user' / bot=botId / group=管理员 botId。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { MemoryStore, ReviewCursors } from '@forge/core';
import { SessionManager } from '@earendil-works/pi-coding-agent';

import {
  auxRequestOf,
  createPiMemoryReview,
  reviewByOf,
  type PiMemoryReviewDeps,
} from '../../src/pi/piMemoryReview.ts';

/** 与 createForgeCore 同参的装配依赖（不注入任何计时器 = 生产路径） */
function makeReviewDeps(overrides: Partial<PiMemoryReviewDeps> = {}): PiMemoryReviewDeps {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-pi-review-'));
  return {
    memory: new MemoryStore(root),
    cursors: new ReviewCursors(root),
    resolveScope: () => ({ ok: true, data: { scope: { kind: 'user' as const } } }),
    resolveSessionFile: () => undefined,
    resolveSessionModel: async () => 'm',
    modelsPath: '/p',
    isArchived: () => false,
    enabled: () => true,
    adminBotIdOf: () => undefined,
    ...overrides,
  };
}

/** 可控计时器：只登记不真等，验证装配层把计时器传下去了 */
class TimerProbe {
  private readonly timers = new Map<number, { fn: () => void; ms: number }>();
  private seq = 1;

  readonly setTimeoutFn = (fn: () => void, ms: number): number => {
    const id = this.seq++;
    this.timers.set(id, { fn, ms });
    return id;
  };

  readonly clearTimeoutFn = (handle: unknown): void => {
    this.timers.delete(handle as number);
  };

  has(ms: number): boolean {
    return [...this.timers.values()].some((timer) => timer.ms === ms);
  }

  get pending(): number {
    return this.timers.size;
  }

  async advance(ms: number): Promise<void> {
    for (const [id, timer] of [...this.timers.entries()]) {
      if (timer.ms > ms) continue;
      this.timers.delete(id);
      timer.fn();
    }
    for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve));
  }
}

/** 用 pi 自己的 SessionManager 造真转录（真格式，不手写 JSONL） */
function makeSession(content: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-pi-review-transcript-'));
  const sessionDir = path.join(dir, 'sessions');
  fs.mkdirSync(sessionDir, { recursive: true });
  const manager = SessionManager.create(dir, sessionDir);
  manager.appendMessage({ role: 'user', content, timestamp: Date.now() } as never);
  const file = manager.getSessionFile();
  assert.ok(typeof file === 'string' && fs.existsSync(file));
  return file;
}

test('U-RV-001 复盘条目 by 全作用域：user / bot / group', () => {
  assert.equal(reviewByOf({ kind: 'user' }, () => undefined), 'user');
  assert.equal(reviewByOf({ kind: 'bot', botId: 'bot-7' }, () => undefined), 'bot-7');
  assert.equal(
    reviewByOf({ kind: 'group', groupId: 'g-1' }, (id) => (id === 'g-1' ? 'admin-9' : undefined)),
    'admin-9',
    '群作用域应写管理员 botId',
  );
});

test('U-RV-002 15s 中止信号透传给辅助模型调用', () => {
  const controller = new AbortController();
  const withSignal = auxRequestOf({ system: 's', user: 'u', signal: controller.signal }, 'm', '/p');
  assert.equal(withSignal.signal, controller.signal, 'AbortSignal 必须透传到 completeAuxModel');
  const without = auxRequestOf({ system: 's', user: 'u' }, 'm', '/p');
  assert.equal(without.signal, undefined, '没有信号时不额外构造');
});

test('U-RV-003 生产装配不注入计时器：空闲 2s 后真起复盘', async () => {
  const review = createPiMemoryReview(makeReviewDeps());
  review.scheduleIdle('p1');
  assert.equal(review.lastOutcomeOf('p1'), undefined, '2s 前不该跑');
  await new Promise((resolve) => setTimeout(resolve, 2_100));
  assert.equal(review.lastOutcomeOf('p1')?.status, 'empty', '空闲后应真的起一次复盘（转录空 → empty）');
  review.dispose();
});

test('U-RV-004 装配层：失败后 30s 重试，noteActivity / dispose 能清计时器', async () => {
  const timer = new TimerProbe();
  const file = makeSession('记住一条规则');
  const review = createPiMemoryReview(
    makeReviewDeps({
      resolveSessionFile: () => file,
      resolveSessionModel: async () => undefined, // 没有模型 → complete 抛错 → 复盘 failed
      setTimeoutFn: timer.setTimeoutFn,
      clearTimeoutFn: timer.clearTimeoutFn,
    }),
  );
  await review.runNow('p1');
  assert.equal(review.lastOutcomeOf('p1')?.status, 'failed');
  assert.equal(timer.has(30_000), true, '失败后应排 30s 重试');

  review.noteActivity('p1');
  assert.equal(timer.pending, 0, 'noteActivity 应撤掉待跑计时');
  review.scheduleIdle('p1');
  assert.equal(timer.has(2_000), true, 'scheduleIdle 应排 2s');
  review.dispose();
  assert.equal(timer.pending, 0, 'dispose 应清掉所有计时器');
});

test('U-RV-005 装配层：15s 超时按 failed 走退避，游标不动', async () => {
  const timer = new TimerProbe();
  const file = makeSession('记住一条规则');
  const deps = makeReviewDeps({
    resolveSessionFile: () => file,
    resolveSessionModel: () => new Promise<string | undefined>(() => {}), // 永不返回
    setTimeoutFn: timer.setTimeoutFn,
    clearTimeoutFn: timer.clearTimeoutFn,
  });
  const review = createPiMemoryReview(deps);
  const running = review.runNow('p1');
  for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(timer.has(15_000), true, '模型调用应排 15s 超时');
  await timer.advance(15_000);
  const outcome = await running;
  assert.equal(outcome.status, 'failed');
  assert.match(outcome.reason ?? '', /超时/);
  assert.equal(await deps.cursors.get('p1'), 0, '超时时游标不动');
  assert.equal(timer.has(30_000), true, '超时后应排 30s 重试');
});
