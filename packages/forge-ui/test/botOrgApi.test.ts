/**
 * botOrgApi 单测（FORGE-010 / P3b）。
 *
 * 只测纯逻辑：错误码 → 中文文案映射（UI 一律不弹裸码）、列表型结果的空数据防护。
 * 交互路径（建 Bot、建群、话题、右栏、归档只读）由 e2e/botOrg.spec.ts 覆盖。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { errorMessage, asList, asObject } from '../src/botOrgApi.ts';

test('U-BO-001 1003 重名 → 中文提示，不回显裸码', () => {
  const msg = errorMessage(1003);
  assert.match(msg, /已经存在/);
  assert.doesNotMatch(msg, /1003/);
});

test('U-BO-002 1011 成员超限 → 中文提示并说明上限 12', () => {
  const msg = errorMessage(1011);
  assert.match(msg, /成员/);
  assert.match(msg, /12/);
  assert.doesNotMatch(msg, /1011/);
});

test('U-BO-003 1002 带服务端场景细节时优先展示（如「请先移交管理员」）', () => {
  assert.match(errorMessage(1002, '请先移交管理员'), /请先移交管理员/);
  // 无细节时用统一文案
  assert.match(errorMessage(1002), /不存在|管理员/);
});

test('U-BO-004 1001 带服务端细节时优先展示，否则统一「输入有误」', () => {
  assert.match(errorMessage(1001, 'workDir 必须是已存在的绝对目录'), /workDir/);
  assert.match(errorMessage(1001), /输入有误/);
});

test('U-BO-005 1007/1008/1009 各有明确中文提示', () => {
  assert.match(errorMessage(1007), /归档/);
  assert.match(errorMessage(1008), /上限/);
  assert.match(errorMessage(1009), /重读|改过/);
});

test('U-BO-006 未知码 → 兜底文案，不暴露数字', () => {
  const msg = errorMessage(9999);
  assert.doesNotMatch(msg, /9999/);
  assert.ok(msg.length > 0);
});

test('U-BO-007 空数据防护：data 为 null/undefined 时列表按空列表、对象按 null 处理', () => {
  // 后端方法存在但返回 data:null（浏览器 mock 未 seed 的默认分支）不得让整页崩掉
  assert.deepEqual(asList(null), []);
  assert.deepEqual(asList(undefined), []);
  assert.deepEqual(asList([1, 2]), [1, 2]);
  assert.equal(asObject(null), null);
  assert.equal(asObject(undefined), null);
  assert.deepEqual(asObject({ a: 1 }), { a: 1 });
});
