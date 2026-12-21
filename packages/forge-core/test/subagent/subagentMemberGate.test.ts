/**
 * 子代理门控排除单测（U-P4-GATE，FORGE-016 / P4a，设计稿 §6.5 / PM 裁定 E14）。
 *
 * 口径：群话题成员**不参与**管理员会话的 done 门控，也不被新一轮孤儿清理删掉；
 * 但仍出现在子代理列表里。
 *
 * 反向验证：去掉 activeCount 的成员排除 → GATE-001 红；去掉 removeActive 的排除 → GATE-002 红。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SubagentService } from '../../src/subagent/subagentService.ts';

function makeService(): {
  service: SubagentService;
  events: Array<{ sessionId: string; event: string; payload: unknown }>;
} {
  const events: Array<{ sessionId: string; event: string; payload: unknown }> = [];
  const service = new SubagentService({
    sink: {
      emit: (sessionId, event, payload) => {
        events.push({ sessionId, event, payload });
      },
    },
  });
  return { service, events };
}

test('U-P4-GATE-001 成员在跑不阻塞 done：主轮结束即发 done', () => {
  const { service, events } = makeService();
  const sid = 'sess-1';
  service.markMemberAgent(sid, 'ag-member');
  service.ingest(sid, { agentId: 'ag-member', status: 'running' });
  service.notifyMainTurnStart(sid);
  service.notifyMainTurnEnd(sid);
  const done = events.filter((e) => e.event === 'conversation.statusChanged');
  assert.equal(done.length, 1, '成员还在跑，但管理员主轮已结束 → done');
});

test('U-P4-GATE-002 新一轮清孤儿不删在跑成员；成员仍在列表里', () => {
  const { service } = makeService();
  const sid = 'sess-1';
  service.markMemberAgent(sid, 'ag-member');
  service.ingest(sid, { agentId: 'ag-member', status: 'running' });
  service.notifyMainTurnStart(sid);
  const list = service.queryList(sid);
  assert.equal(list.ok, true);
  if (list.ok) assert.equal(list.data.length, 1, '成员仍在子代理列表');
});

test('U-P4-GATE-003 真实顺序：先 ingest（agentType=bot-*）后 mark，也不拖 done 门控', () => {
  const { service, events } = makeService();
  const sid = 'sess-1';
  // 回执窗口：事件先到，mark 还没发生
  service.ingest(sid, { agentId: 'ag-early', agentType: 'bot-bot-1', status: 'running' });
  service.notifyMainTurnStart(sid);
  service.notifyMainTurnEnd(sid);
  const done = events.filter((e) => e.event === 'conversation.statusChanged');
  assert.equal(done.length, 1, '仅凭 agentType 就必须排除 done 门控');
});
