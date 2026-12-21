/**
 * FORGE-008 / P2c 返工：桌面侧复盘装配（契约 §3.6.9 / §8.7）。
 *
 * 守护两条返工口径：
 * - 15s 中止信号透传给辅助模型调用（超时能真正 abort 底层请求）；
 * - review 条目的 by 全作用域：user='user' / bot=botId / group=管理员 botId。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { auxRequestOf, reviewByOf } from '../../src/pi/piMemoryReview.ts';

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
