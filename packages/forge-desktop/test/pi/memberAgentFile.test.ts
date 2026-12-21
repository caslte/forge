/**
 * FORGE-011 / P3c：成员子代理 agent 定义模板（契约 §1.3 / §3.6.4 / §3.6.6）。
 *
 * 真实落盘在 P4（`<userData>/agent/agents/bot-<botId>.md`）；本文件锁住模板口径：
 * 成员必须带 `exclude_extensions: pi-memory` 与 `disallowed_tools` 两道闸。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  MEMBER_AGENT_DISALLOWED_TOOLS,
  MEMBER_AGENT_EXCLUDED_EXTENSIONS,
  buildMemberAgentMarkdown,
  memberAgentType,
} from '../../src/pi/memberAgentFile.ts';

test('U-MA-001 成员 agent type 为 bot-<botId>', () => {
  assert.equal(memberAgentType('b1'), 'bot-b1');
});

test('U-MA-002 模板固定带 exclude_extensions: pi-memory 与 disallowed_tools', () => {
  const md = buildMemberAgentMarkdown({
    botId: 'b1',
    name: '开发一号',
    role: '负责模块开发',
    instructions: '你是成员，只做派给你的任务。',
    tools: ['read', 'ext:forge-memory/remember'],
  });
  assert.match(md, /^---\n/);
  assert.match(md, /name: bot-b1/);
  assert.match(md, /exclude_extensions: pi-memory/);
  assert.match(md, /disallowed_tools: .*memory_write/);
  assert.match(md, /disallowed_tools: .*goal_complete/);
  assert.match(md, /disallowed_tools: .*goal_blocked/);
  assert.match(md, /disallowed_tools: .*goal_wait/);
  assert.doesNotMatch(md, /goal_\*/, '不允许通配串：pi-subagents 不展开');
  assert.match(md, /disallowed_tools: .*ask_user_question/);
  assert.match(md, /tools: read,ext:forge-memory\/remember/);
  assert.match(md, /你是成员，只做派给你的任务。/);
  // frontmatter 只出现一次，body 在闭合 --- 之后
  assert.equal(md.split('---').length - 1, 2);
});

test('U-MA-003 不传 tools 时不写 tools 行；exclude 清单不可为空', () => {
  const md = buildMemberAgentMarkdown({ botId: 'b2', name: 'N', role: 'R', instructions: 'I' });
  assert.equal(/^tools:/m.test(md), false);
  assert.deepEqual(MEMBER_AGENT_EXCLUDED_EXTENSIONS, ['pi-memory']);
  assert.ok(MEMBER_AGENT_DISALLOWED_TOOLS.includes('scratchpad'));
});
