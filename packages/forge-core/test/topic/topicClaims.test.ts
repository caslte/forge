/**
 * 认领表单测（U-P4-CLAIM，FORGE-016 / P4a，契约 §2.1）。
 *
 * 反向验证：把 normalizeClaimPath 去掉小写归一 → 大小写/分隔符用例红；
 * 把 detectClaimConflicts 的「其它 bot」判断去掉 → 自己认领也算冲突，用例红。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  detectClaimConflicts,
  mergeClaims,
  normalizeClaimPath,
  releaseClaims,
} from '../../src/topic/topicClaims.ts';

test('U-P4-CLAIM-001 路径归一：normalize + 小写，a/b 与 a\\b 视为同一文件', () => {
  assert.equal(normalizeClaimPath('a/b.ts'), normalizeClaimPath('a\\b.ts'));
  assert.equal(normalizeClaimPath('SRC/A.TS'), normalizeClaimPath('src/a.ts'));
});

test('U-P4-CLAIM-002 冲突：其它 bot 已认领 → 命中；自己的不算', () => {
  const existing = [{ path: 'src/a.ts', botId: 'bot-1', claimedAt: 'x' }];
  assert.deepEqual(detectClaimConflicts(existing, [{ botId: 'bot-1', paths: ['src/a.ts'] }]), []);
  const conflicts = detectClaimConflicts(existing, [{ botId: 'bot-2', paths: ['src/A.TS'] }]);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0]!.botId, 'bot-1');
});

test('U-P4-CLAIM-003 合并：同 bot 重复认领忽略、已有条目更新 claimedAt', () => {
  const existing = [{ path: 'src/a.ts', botId: 'bot-1', claimedAt: 'old' }];
  const merged = mergeClaims(existing, [{ botId: 'bot-1', paths: ['src/a.ts', 'src/b.ts'] }], 'new');
  assert.equal(merged.length, 2);
  assert.equal(merged.find((c) => c.path === 'src/a.ts')!.claimedAt, 'new');
  assert.equal(merged.find((c) => c.path === 'src/b.ts')!.claimedAt, 'new');
});

test('U-P4-CLAIM-004 不传 claims：不做冲突检查（调用方传空数组即纯派活）', () => {
  const existing = [{ path: 'src/a.ts', botId: 'bot-1', claimedAt: 'x' }];
  assert.deepEqual(detectClaimConflicts(existing, []), []);
});

test('U-P4-CLAIM-005 释放：按 botId 整组删除，别人的保留', () => {
  const existing = [
    { path: 'a', botId: 'bot-1', claimedAt: 'x' },
    { path: 'b', botId: 'bot-1', claimedAt: 'x' },
    { path: 'c', botId: 'bot-2', claimedAt: 'x' },
  ];
  assert.deepEqual(releaseClaims(existing, 'bot-1').map((c) => c.botId), ['bot-2']);
});

test('U-P4-CLAIM-006 空白路径忽略，不写空条目', () => {
  assert.deepEqual(mergeClaims([], [{ botId: 'bot-1', paths: ['  ', ''] }], 'x'), []);
});
