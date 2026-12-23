/**
 * 提示词 / 注入 / 摘要单测（U-P4-INJ，FORGE-016 / P4a，设计稿 §6.3 / §6.4）。
 *
 * 安全边界：管理员私有记忆绝不进群话题 systemPrompt 或成员 prompt（哨兵反向用例）。
 * 反向验证：把 buildMemberPrompt 的截断顺序改成先截任务正文 → 对应用例红；
 * 把 extractPendingItems 改成「包含即取」→ 引用句用例红。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BOT_IDENTITY_MAX,
  buildAdminIdentityBlock,
  buildBotIdentityBlock,
  buildMemberPrompt,
  buildMemberSummaryLine,
  extractPendingItems,
  MEMBER_PROMPT_MAX,
  MEMBER_RULES,
  PENDING_ITEMS_MISSING,
  pickFinalAdminText,
} from '../../src/topic/topicPrompt.ts';

test('U-P4-INJ-001 管理员身份块：含群名/管理员/工作目录，且不含私有记忆哨兵', () => {
  const block = buildAdminIdentityBlock({
    groupName: '升级群',
    adminName: '阿岚',
    adminRole: '管理员',
    workDir: 'D:/work/p',
  });
  assert.match(block, /升级群/);
  assert.match(block, /阿岚/);
  assert.match(block, /D:\/work\/p/);
  // 私有记忆由宿主拼，不在身份块里；哨兵串不应出现
  assert.doesNotMatch(block, /PRIVATE-SENTINEL/);
});

test('U-P4-INJ-002 成员 prompt：公告 + 群记忆 + 任务 + 规则，合计 ≤8000', () => {
  const prompt = buildMemberPrompt({
    notice: '本周升级',
    memory: '- 旧结论',
    task: '核对表行数',
  });
  assert.match(prompt, /本周升级/);
  assert.match(prompt, /旧结论/);
  assert.match(prompt, /核对表行数/);
  assert.match(prompt, /不得提问/);
  assert.ok(prompt.length <= MEMBER_PROMPT_MAX);
  assert.ok(prompt.includes(MEMBER_RULES));
});

test('U-P4-INJ-003 截断顺序：超长时先截群记忆，规则行永不截', () => {
  const prompt = buildMemberPrompt({
    notice: 'N'.repeat(1900),
    memory: 'M'.repeat(12000),
    task: 'T'.repeat(3000),
  });
  assert.ok(prompt.length <= MEMBER_PROMPT_MAX);
  assert.ok(prompt.includes(MEMBER_RULES), '规则行必须完整保留');
  assert.match(prompt, /群记忆已截断/);
  // 任务正文尽量保留（未被截时不应出现任务截断标注）
  assert.doesNotMatch(prompt, /任务正文已截断/);
});

test('U-P4-INJ-004 未决项提取：整行匹配 + 取最后一行；正文引用句与中间整行都不劫持', () => {
  assert.equal(extractPendingItems('干了活\n未决项：需确认权限'), '未决项：需确认权限');
  assert.equal(extractPendingItems('干了活\n未决项：无'), '未决项：无');
  // 引用句不是「整行以未决项：开头」→ 不误取
  assert.equal(extractPendingItems('文档里说「未决项：这一行」要写\n未决项：无'), '未决项：无');
  // 中间一整行「未决项：…」也不劫持：只认末尾 20 行
  const middle = ['开头', '未决项：中间旧口径', ...Array.from({ length: 25 }, (_, i) => `第${i}行`), '未决项：最终'].join('\n');
  assert.equal(extractPendingItems(middle), '未决项：最终');
  assert.equal(extractPendingItems('没有这行'), PENDING_ITEMS_MISSING);
});

test('U-BOT-ID-001 Bot 身份块：含名字/角色/私有指令与标记', () => {
  const block = buildBotIdentityBlock({
    name: '祐',
    role: '全栈工程师',
    instructions: '先看失败测试，再做最小修复。',
  });
  assert.match(block, /^<!-- forge-bot-identity -->/);
  assert.match(block, /你是 Bot「祐」（全栈工程师）/);
  assert.match(block, /先看失败测试，再做最小修复。/);
  // 群话题身份是另一条链路，不得混入
  assert.doesNotMatch(block, /forge-topic-context/);
});

test('U-BOT-ID-002 Bot 身份块：空 role 不填空括号，空 instructions 不出空段，身份仍在', () => {
  const block = buildBotIdentityBlock({ name: '祐', role: '', instructions: '' });
  assert.match(block, /你是 Bot「祐」/);
  assert.doesNotMatch(block, /（）/);
  assert.doesNotMatch(block, /## 私有指令/);
});

test('U-BOT-ID-003 Bot 身份块：私有指令超长时截断并标注，总长 ≤ 上限', () => {
  const block = buildBotIdentityBlock({
    name: '祐',
    role: '全栈',
    instructions: 'X'.repeat(5000),
  });
  assert.ok(block.length <= BOT_IDENTITY_MAX, `实际 ${block.length}`);
  assert.match(block, /已截断/);
  assert.match(block, /你是 Bot「祐」（全栈）/);
});

test('U-P4-INJ-005 摘要单行：名字[状态] + 前 400 字 + 未决项', () => {
  const line = buildMemberSummaryLine({
    name: '老白',
    statusText: '完成',
    result: `${'x'.repeat(500)}\n未决项：无`,
  });
  assert.match(line, /^老白\[完成\]/);
  assert.match(line, /未决项：无/);
  // 结果段被截到 400 字 + 省略号
  assert.ok(line.split('\n')[0]!.length <= '老白[完成] '.length + 401);
});

test('U-P4-INJ-010 管理员一轮多条 assistant 只取最终一条（排队 user 不参与）', () => {
  assert.equal(pickFinalAdminText(['工具中间文本', '最终回答']), '最终回答');
  assert.equal(pickFinalAdminText(['只有一条']), '只有一条');
  assert.equal(pickFinalAdminText(['中间', '  ']), '中间', '空文本跳过');
  assert.equal(pickFinalAdminText([]), null);
});
