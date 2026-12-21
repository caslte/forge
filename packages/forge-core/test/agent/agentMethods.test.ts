/**
 * FORGE-005 / P1b：`agent/queryAgentList` RPC 契约。
 *
 * 守护：
 * - 只返回已接入引擎（v1 = 仅 pi），未接入引擎不出现在下拉里；
 * - 信封格式与其余模块一致（code 0 / message success / data）；
 * - 能力字段逐个下发（UI 据此隐藏 goal/todo/ask 入口）；
 * - 无参数、不读磁盘、不碰 store（纯内存表查询，任意时刻可调用）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createAgentApi } from '../../src/rpc/agentMethods.ts';

test('A-AG-001 agent/queryAgentList：v1 只返回 pi', () => {
  const api = createAgentApi();
  const result = api.methods['agent/queryAgentList']?.({});
  assert.ok(result);
  assert.equal(result.code, 0);
  assert.equal(result.message, 'success');
  const list = result.data as Array<Record<string, unknown>>;
  assert.equal(Array.isArray(list), true);
  assert.deepEqual(
    list.map((e) => e.engine),
    ['pi'],
  );
});

test('A-AG-002 agent/queryAgentList：每个引擎带齐六项能力与 label', () => {
  const api = createAgentApi();
  const result = api.methods['agent/queryAgentList']?.({});
  assert.ok(result && result.code === 0);
  const list = result.data as Array<Record<string, unknown>>;
  const pi = list[0];
  assert.ok(pi);
  assert.equal(pi.label, 'pi');
  assert.equal(pi.available, true);
  assert.equal(pi.goal, true);
  assert.equal(pi.todo, true);
  assert.equal(pi.askUser, true);
  assert.equal(pi.approval, true);
  assert.equal(pi.subagents, true);
});

test('A-AG-003 agent/queryAgentList：无参数也能调用（params 为 undefined）', () => {
  const api = createAgentApi();
  const result = api.methods['agent/queryAgentList']?.(undefined);
  assert.ok(result);
  assert.equal(result.code, 0);
});
