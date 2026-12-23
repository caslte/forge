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

test('U-NSG-006 话题标题：压成单行并截 80', () => {
  assert.equal(topicTitleFrom(' 第一行\n第二行  '), '第一行 第二行');
  const long = 'x'.repeat(120);
  assert.equal(topicTitleFrom(long).length, 80);
});
