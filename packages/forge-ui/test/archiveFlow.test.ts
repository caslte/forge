/**
 * 「完成并归档」对话框状态机单测（FORGE-019 / P5a，设计 v2 §8）。
 *
 * U-P5-FLOW-004/005/006/007/010/011/012：防重复、1008 保持、1007 收敛、
 * 成功完成、1002 回群页、60s 兜底与迟到响应丢弃、5000 行内 + 重拉校正。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { useArchiveFlow, countConclusion, type ArchiveFlowOutcome } from '../src/composables/useArchiveFlow.ts';

interface Clock {
  tick(ms: number): void;
  setTimeoutFn(fn: () => void, ms: number): unknown;
  clearTimeoutFn(handle: unknown): void;
}

function makeClock(): Clock {
  let now = 0;
  const timers: Array<{ at: number; fn: () => void }> = [];
  return {
    tick(ms) {
      now += ms;
      for (const timer of [...timers]) {
        if (timer.at <= now) {
          timers.splice(timers.indexOf(timer), 1);
          timer.fn();
        }
      }
    },
    setTimeoutFn(fn, ms) {
      const timer = { at: now + ms, fn };
      timers.push(timer);
      return timer;
    },
    clearTimeoutFn(handle) {
      const index = timers.indexOf(handle as { at: number; fn: () => void });
      if (index >= 0) timers.splice(index, 1);
    },
  };
}

function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

test('U-P5-FLOW-004 连点确认只调一次归档', async () => {
  const gate = deferred<ArchiveFlowOutcome>();
  let calls = 0;
  const flow = useArchiveFlow({
    archive: () => {
      calls += 1;
      return gate.promise;
    },
  });
  flow.open('topic-1');
  const first = flow.confirm();
  const second = flow.confirm();
  assert.equal(calls, 1);
  gate.resolve({ ok: true, memoryAppended: true });
  await Promise.all([first, second]);
  assert.equal(flow.state.value, 'done');
});

test('U-P5-FLOW-005 1008：保持 error、文本保留、带 reason', async () => {
  const flow = useArchiveFlow({
    archive: async () => ({ ok: false, code: 1008, message: '超长', reason: 'conclusion-too-long' }),
  });
  flow.open('topic-1');
  flow.conclusion.value = '我的结论';
  await flow.confirm();
  assert.equal(flow.state.value, 'error');
  assert.equal(flow.errorCode.value, 1008);
  assert.equal(flow.errorReason.value, 'conclusion-too-long');
  assert.equal(flow.conclusion.value, '我的结论');
  assert.equal(flow.needsRefresh.value, false, '1008 不需要重拉');
});

test('U-P5-FLOW-006 1007：收敛为关闭并给一次性提示', async () => {
  const flow = useArchiveFlow({ archive: async () => ({ ok: false, code: 1007, message: '已归档' }) });
  flow.open('topic-1');
  await flow.confirm();
  assert.equal(flow.state.value, 'idle');
  assert.equal(flow.notice.value, 'archived-elsewhere');
});

test('U-P5-FLOW-007 成功：done 且记录是否写记忆', async () => {
  const flow = useArchiveFlow({ archive: async () => ({ ok: true, memoryAppended: true }) });
  flow.open('topic-1');
  await flow.confirm();
  assert.equal(flow.state.value, 'done');
  assert.equal(flow.doneMemory.value, true);
});

test('U-P5-FLOW-010 1002：error 且建议回群页', async () => {
  const flow = useArchiveFlow({ archive: async () => ({ ok: false, code: 1002, message: '群不存在' }) });
  flow.open('topic-1');
  await flow.confirm();
  assert.equal(flow.state.value, 'error');
  assert.equal(flow.backToGroup.value, true);
});

test('U-P5-FLOW-011 60s 兜底：未到不可关，到点可关且迟到响应不回填', async () => {
  const clock = makeClock();
  const gate = deferred<ArchiveFlowOutcome>();
  const flow = useArchiveFlow({
    archive: () => gate.promise,
    slowAfterMs: 60_000,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });
  flow.open('topic-1');
  const pending = flow.confirm();
  assert.equal(flow.close(), false, '归档中未到 60s 不可关闭');
  clock.tick(60_000);
  assert.equal(flow.slow.value, true);
  assert.equal(flow.close(), true, '60s 后允许关闭');
  gate.resolve({ ok: true });
  await pending;
  assert.equal(flow.state.value, 'idle', '迟到响应不得把已关闭的对话框改成 done');
});

test('countConclusion：单行化并剥行首 `- `', () => {
  assert.equal(countConclusion('  - 第一行\n第二行  '), '第一行 第二行'.length);
});

test('U-P5-FLOW-012 5000：行内错误 + 请求重拉话题校正', async () => {
  const flow = useArchiveFlow({
    archive: async () => ({ ok: false, code: 5000, message: '归档失败：disk full' }),
  });
  flow.open('topic-1');
  await flow.confirm();
  assert.equal(flow.state.value, 'error', '不得停在 archiving');
  assert.equal(flow.errorCode.value, 5000);
  assert.equal(flow.errorMessage.value, '归档失败：disk full');
  assert.equal(flow.needsRefresh.value, true, '5000 必须触发重拉校正');
});
