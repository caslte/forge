/**
 * 阶段2 C 包 R12：goal 终局工具 details 断链修复。
 *
 * 断链三处（修前全红）：
 * 1) useSessionConversation.onToolCompleted 只把 result.text 写进 msg.content，不存 result.details；
 * 2) MessageListItem.toToolEvent 不转发 details；
 * 3) ToolCallCard.hasDetail 不含 goalRows → .trow-detail 整块不出 DOM，明细 0 行。
 *
 * forge-ui 没有组件单测设施：第一段用 createRenderer 挂一个真实 useSessionConversation
 * 实例，走 tool.started → tool.completed 的真实事件回调；组件接线沿用 goalStage2AWiring
 * 的源码级接线断言（纯函数层已有 goalToolDetails.test.ts 7 例）。
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createRenderer } from 'vue';

import { useSessionConversation } from '../src/composables/useSessionConversation.ts';
import { goalToolRows } from '../src/utils/goalToolDetails.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (rel: string): string => readFileSync(path.resolve(HERE, '..', rel), 'utf8');

type Listener = (payload: unknown) => void;

/** 挂一个真实 useSessionConversation 实例：只替换 window.forge 的事件/调用外壳。 */
function mountConversation(sessionId: string): {
  conv: ReturnType<typeof useSessionConversation>;
  fire: (event: string, payload: unknown) => void;
  unmount: () => void;
} {
  const listeners = new Map<string, Listener[]>();
  (globalThis as unknown as { window: unknown }).window = {
    forge: {
      invoke: async (method: string) => {
        if (method === 'conversation/queryHistory') {
          return { code: 0, message: 'success', data: { messages: [] } };
        }
        return { code: 0, message: 'success', data: null };
      },
      on: (event: string, listener: Listener) => {
        const bucket = listeners.get(event) ?? [];
        bucket.push(listener);
        listeners.set(event, bucket);
        return () => {};
      },
      askUserQuestion: { onRequest: () => () => {} },
    },
  };
  const renderer = createRenderer<Record<string, unknown>, Record<string, unknown>>({
    patchProp: () => {},
    insert: () => {},
    remove: () => {},
    createElement: () => ({}),
    createText: () => ({}),
    createComment: () => ({}),
    setText: () => {},
    setElementText: () => {},
    parentNode: () => null,
    nextSibling: () => null,
  });
  let conv: ReturnType<typeof useSessionConversation> | null = null;
  const app = renderer.createApp({
    setup() {
      conv = useSessionConversation({
        getSessionId: () => sessionId,
        getStatusHint: () => undefined,
      });
      return () => null;
    },
  });
  app.mount({});
  const fire = (event: string, payload: unknown): void => {
    for (const listener of listeners.get(event) ?? []) listener(payload);
  };
  return { conv: conv!, fire, unmount: () => app.unmount() };
}

const GOAL_DETAILS_CASES = [
  {
    name: 'goal_complete',
    details: {
      goal: { text: '把登录页修好', automaticModelTurns: 12, tokenBudget: 100_000, tokensUsed: 18_400 },
      goal_id: 'g1',
      summary: '改完并补了测试',
    },
  },
  {
    name: 'goal_blocked',
    details: {
      goal: { text: '把登录页修好', automaticModelTurns: 12, tokenBudget: 100_000, tokensUsed: 18_400 },
      goal_id: 'g1',
      reason: '依赖的接口 500',
      evidence: '连续三次 GET /api/login 返回 500',
      repeated_turns: 3,
    },
  },
  {
    name: 'goal_wait',
    details: {
      goal: { text: '把登录页修好', automaticModelTurns: 12, tokenBudget: 100_000, tokensUsed: 18_400 },
      goal_id: 'g1',
      reason: '等 CI 结果',
      resume_after_ms: 60_000,
    },
  },
];

test('R12 复现：onToolCompleted 把 result.details 存到消息，三类终局工具都不断链', async () => {
  const { conv, fire, unmount } = mountConversation('r12-s1');
  // 等 onMounted 里的 loadHistory 落定（它会把 messages 覆盖成 []）
  await new Promise((r) => setTimeout(r, 50));

  for (let i = 0; i < GOAL_DETAILS_CASES.length; i++) {
    const c = GOAL_DETAILS_CASES[i]!;
    const id = `r12-te-${i}`;
    fire('tool.started', { toolEventId: id, sessionId: 'r12-s1', tool: { name: c.name, input: {} } });
    fire('tool.completed', {
      toolEventId: id,
      sessionId: 'r12-s1',
      tool: { name: c.name },
      result: { text: 'done', details: c.details },
    });
  }
  // applyToolTerminal 有 300ms 最短停留，等它落终态
  await new Promise((r) => setTimeout(r, 450));

  for (let i = 0; i < GOAL_DETAILS_CASES.length; i++) {
    const c = GOAL_DETAILS_CASES[i]!;
    const msg = conv.messages.value.find((m) => m.toolEventId === `r12-te-${i}`);
    assert.ok(msg, `${c.name}: 应找到 tool 消息`);
    assert.equal(msg.status, 'completed');
    assert.deepEqual(
      (msg as unknown as { details?: unknown }).details,
      c.details,
      `${c.name}: tool.completed.result.details 必须存到消息上（现在没存 → 卡片无明细）`,
    );
    assert.ok(goalToolRows(c.name, (msg as unknown as { details?: unknown }).details).length > 0, `${c.name}: details 应能归约出证据行`);
  }
  unmount();
});

function functionBody(src: string, signature: string): string {
  const start = src.indexOf(signature);
  assert.ok(start >= 0, `找不到 ${signature}`);
  const end = src.indexOf('\n}', start);
  return src.slice(start, end);
}

test('R12 接线：MessageListItem.toToolEvent 把消息上的 details 转发给 ToolCallCard', () => {
  const src = read('src/components/MessageListItem.vue');
  const body = functionBody(src, 'function toToolEvent');
  assert.match(body, /details\s*:/, 'toToolEvent 返回的 ToolEvent 没有转发 details（断链 2）');
  assert.match(body, /m[\s\S]{0,80}\.details/, 'toToolEvent 应读 ConversationMessage.details');
});

test('R12 接线：ToolCallCard.hasDetail 把 goalRows 算进可展开详情（断链 3）', () => {
  const src = read('src/components/ToolCallCard.vue');
  const m = src.match(/const hasDetail\s*=\s*computed\([\s\S]*?\)\s*;/);
  assert.ok(m, '找不到 hasDetail computed');
  assert.match(m[0], /goalRows/, 'hasDetail 不含 goalRows → 有 goal 证据行也整块不渲染');
  assert.match(m[0], /goalRows\.value\.length\s*>\s*0/, 'hasDetail 应以 goalRows.value.length > 0 放行详情区');
});
