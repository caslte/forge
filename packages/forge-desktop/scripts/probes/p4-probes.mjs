/**
 * P4 探针（FORGE-016 / P4a）。
 *
 * 运行：node --experimental-strip-types scripts/probes/p4-probes.mjs
 *
 * P4-PRB-001（真实 spawn 后的成员工具清单）：
 *   本机没有模型凭据，**真实 spawn 跑不通 → 未验到**。这里只给替代证据：
 *   成员 agent 文件落盘后的 frontmatter/正文（exclude_extensions: pi-memory、
 *   disallowed_tools 含 goal_/todo/ask_user_question/memory_/scratchpad），
 *   以及模板解析结果。**不得把这段当作真实 spawn 实测**。
 * P4-PRB-002（回灌通道）：
 *   假 lease 验证 sendCustomMessage 的入参：customType/display/details、
 *   `triggerTurn: true`，且不产生 user 条目。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { ensureMemberAgentFile } from '../../src/pi/memberAgentRuntime.ts';
import { PiConversationAdapter } from '../../src/pi/piConversationAdapter.ts';

function parseFrontmatter(text) {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (match === null) return null;
  const out = {};
  for (const line of match[1].split('\n')) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return out;
}

// ── P4-PRB-001 ──────────────────────────────────────────────────────────────
const agentDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p4-prb-agent-'));
const ensured = ensureMemberAgentFile(agentDir, {
  botId: 'bot-probe',
  name: '探针成员',
  role: '成员',
  instructions: '只做核对。',
  color: 'blue',
});
assert.equal(ensured.ok, true, '成员 agent 文件应落盘');
const content = fs.readFileSync(ensured.filePath, 'utf8');
const fm = parseFrontmatter(content);
assert.ok(fm !== null, 'frontmatter 可解析');
assert.match(fm.exclude_extensions ?? '', /pi-memory/, '成员不装记忆扩展');
for (const tool of ['goal_', 'todo', 'ask_user_question', 'memory_', 'scratchpad']) {
  assert.match(fm.disallowed_tools ?? '', new RegExp(tool), `成员禁用 ${tool}`);
}
assert.match(content, /只做核对/, '成员职责在正文');
// 规则行在成员 prompt（不在 agent 文件正文）
const { buildMemberPrompt } = await import('@forge/core');
assert.match(buildMemberPrompt({ notice: '', memory: '', task: 't' }), /不得提问/, '成员规则在 prompt');
// 内容不变不重写
const second = ensureMemberAgentFile(agentDir, {
  botId: 'bot-probe',
  name: '探针成员',
  role: '成员',
  instructions: '只做核对。',
  color: 'blue',
});
assert.equal(second.ok && second.written, false, '内容未变不重写');
console.log('[P4-PRB-001] 未验到：真实 spawn 后的成员工具清单（本机无模型凭据，无法跑真实 spawn）。');
console.log(`[P4-PRB-001] 替代证据（loader 级）：${path.basename(ensured.filePath)} frontmatter exclude_extensions=pi-memory，disallowed_tools 含 goal_/todo/ask_user_question/memory_/scratchpad；内容未变不重写。`);

// ── P4-PRB-002 ──────────────────────────────────────────────────────────────
const captured = [];
let promptCalls = 0;
const fakeSession = {
  subscribe: () => () => undefined,
  prompt: async () => {
    promptCalls += 1;
  },
  abort: async () => undefined,
  isStreaming: false,
  sendCustomMessage: async (payload, options) => {
    captured.push({ payload, options });
  },
};
const adapter = new PiConversationAdapter(
  async () => ({
    session: fakeSession,
    dispose: () => undefined,
    events: undefined,
  }),
  {},
);
await adapter.sendMessage('probe-session', 'hi', { sessionId: 'probe-session' });
const ok = await adapter.sendCustomMessage(
  'probe-session',
  { customType: 'forge-topic-summary', content: '汇总正文', display: true, details: { batchId: 'b1' } },
  { triggerTurn: true },
);
assert.equal(ok, true, '回灌应成功');
assert.equal(captured.length, 1, '只调用一次');
assert.equal(captured[0].payload.customType, 'forge-topic-summary');
assert.equal(captured[0].payload.display, true);
assert.equal(captured[0].options.triggerTurn, true, '必须起轮');
assert.equal(promptCalls, 1, '回灌不产生新的 prompt 调用（只有 sendMessage 那一次）');
console.log('[P4-PRB-002] 通过：回灌走 sendCustomMessage(customType/display/details, {triggerTurn:true})，无新 user 条目。');
