/**
 * 「新会话 → 群话题 → ＋ 新建群」纯逻辑单测（FORGE-022）。
 *
 * 组件交互由 E2E 覆盖（项目无组件测试库）；这里钉校验顺序、群名生成/去重、
 * 话题标题口径。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  adminCandidates,
  autoGroupName,
  memberCandidates,
  memberTotal,
  topicTitleFrom,
  uniqueGroupName,
  validateNewGroup,
} from '../src/components/newGroupInline.ts';

const bot = (botId: string, name: string, engine = 'pi') =>
  ({ botId, name, role: '', engine }) as never;

test('U-NSG-001 管理员候选只列 pi 引擎；成员候选排除管理员', () => {
  const bots = [bot('b1', '甲', 'pi'), bot('b2', '乙', 'codex'), bot('b3', '丙', 'pi')];
  assert.deepEqual(adminCandidates(bots).map((b) => b.botId), ['b1', 'b3']);
  assert.deepEqual(memberCandidates(bots, 'b1').map((b) => b.botId), ['b2', 'b3']);
});

test('U-NSG-002 成员总数含管理员且去重', () => {
  assert.equal(memberTotal('a', []), 1);
  assert.equal(memberTotal('a', ['m1']), 2);
  assert.equal(memberTotal('a', ['a', 'm1', 'm1']), 2);
});

test('U-NSG-003 校验顺序：管理员 → 成员 → 上限 → 第一句话 → 工作目录', () => {
  const base = { adminBotId: '', memberIds: [] as string[], firstMessage: '', workDir: '' };
  assert.equal(validateNewGroup(base), 'admin-required');
  assert.equal(validateNewGroup({ ...base, adminBotId: 'a' }), 'members-required');
  assert.equal(
    validateNewGroup({ ...base, adminBotId: 'a', memberIds: Array.from({ length: 12 }, (_, i) => `m${i}`) }),
    'over-limit',
  );
  assert.equal(validateNewGroup({ ...base, adminBotId: 'a', memberIds: ['m1'] }), 'message-required');
  assert.equal(
    validateNewGroup({ ...base, adminBotId: 'a', memberIds: ['m1'], firstMessage: '你好' }),
    'workdir-required',
  );
  assert.equal(
    validateNewGroup({ ...base, adminBotId: 'a', memberIds: ['m1'], firstMessage: '你好', workDir: 'C:/w' }),
    null,
  );
});

test('U-NSG-004 群名自动生成：最多 3 个名字，其余「等 N 人」', () => {
  assert.equal(autoGroupName('管理员', ['甲']), '管理员、甲');
  assert.equal(autoGroupName('管理员', ['甲', '乙', '丙', '丁']), '管理员、甲、乙等 5 人');
  assert.equal(autoGroupName('', []), '新群');
});

test('U-NSG-005 群名去重：占用则加（2）（3）', () => {
  assert.equal(uniqueGroupName('甲、乙', []), '甲、乙');
  assert.equal(uniqueGroupName('甲、乙', ['甲、乙']), '甲、乙（2）');
  assert.equal(uniqueGroupName('甲、乙', ['甲、乙', '甲、乙（2）']), '甲、乙（3）');
});

test('U-NSG-007 长 Bot 名：群名 ≤60 字（含「等 N 人」后缀），不撞服务端 1001', () => {
  const long = 'x'.repeat(60);
  assert.equal(autoGroupName(long, ['甲']).length, 60);
  // 4 个名字带「等 4 人」后缀，总长仍 ≤60
  const many = autoGroupName(long, ['甲', '乙', '丙']);
  assert.ok(many.length <= 60, many.length + '');
  assert.ok(many.endsWith('等 4 人'), many);
});

test('U-NSG-008 长群名去重：加（2）后缀后仍 ≤60 字', () => {
  const long = 'x'.repeat(60);
  const next = uniqueGroupName(long, [long]);
  assert.ok(next.length <= 60, next.length + '');
  assert.ok(next.endsWith('（2）'), next);
});

test('U-NSG-009 无项目场景：不校验工作目录（省略由服务端回落自由工作区），其余校验仍生效', () => {
  const base = { adminBotId: 'a', memberIds: ['m1'], firstMessage: '你好', workDir: '' };
  assert.equal(validateNewGroup(base, undefined, false), null);
  assert.equal(validateNewGroup({ ...base, adminBotId: '' }, undefined, false), 'admin-required');
  assert.equal(validateNewGroup({ ...base, memberIds: [] }, undefined, false), 'members-required');
  assert.equal(validateNewGroup({ ...base, firstMessage: '' }, undefined, false), 'message-required');
});

test('U-NSG-006 话题标题：压成单行并截 80', () => {
  assert.equal(topicTitleFrom(' 第一行\n第二行  '), '第一行 第二行');
  const long = 'x'.repeat(120);
  assert.equal(topicTitleFrom(long).length, 80);
});
