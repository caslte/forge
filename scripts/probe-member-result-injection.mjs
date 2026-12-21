/**
 * §8.6 成员结果回灌通道实测（FORGE-007 / P2b）。
 *
 * 要回答的问题：宿主（不是模型自己）能不能把「成员执行结果」塞进管理员会话，
 * 且**不占用用户消息位**，并能让管理员接着跑一轮汇总？
 *
 * 实测口径：pi 1.10 + `registerFauxProvider`（本地假 provider，零网络、零 token），
 * 在系统临时目录建真实 `AgentSession`，逐个验证三条通道：
 *   A. `sendCustomMessage({triggerTurn:false})`：只落一条 `custom` 条目，不起轮次；
 *   B. `sendCustomMessage({triggerTurn:true})`：落 `custom` 条目 + 起一轮（模型真被调）；
 *   C. `followUp(text)`：对照项——落的是 **user** 消息（占用户消息位），不适合回灌。
 *
 * 运行：node scripts/probe-member-result-injection.mjs
 * 结论（2026-12-21 实测，见交付说明与 docs/api/02_session.md §10）：
 *   首选 A/B 通道 = `sendCustomMessage`（非用户条目、可触发下一轮），followUp 只能用于
 *   用户自己排队的消息，不能当回灌通道。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { createAgentSession } = await import('@earendil-works/pi-coding-agent');
const { registerFauxProvider, fauxAssistantMessage } = await import('@earendil-works/pi-ai/compat');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-probe-inject-'));
const cwd = path.join(tmp, 'cwd');
const agentDir = path.join(tmp, 'agent');
fs.mkdirSync(cwd, { recursive: true });
fs.mkdirSync(agentDir, { recursive: true });

const result = { tmp, steps: {}, conclusion: null };

try {
  const faux = registerFauxProvider({
    models: [{ id: 'faux-probe', name: 'faux-probe', contextWindow: 128000, maxTokens: 4096 }],
  });
  faux.setResponses([
    fauxAssistantMessage('已汇总：成员 A 完成登录改造'),
    fauxAssistantMessage('第二轮：已收到'),
    fauxAssistantMessage('第三轮：已收到'),
  ]);

  const { session } = await createAgentSession({
    cwd,
    agentDir,
    model: faux.getModel(),
    thinkingLevel: 'off',
    tools: [],
  });

  const roleCounts = () => {
    const counts = {};
    for (const message of session.messages) {
      counts[message.role] = (counts[message.role] ?? 0) + 1;
    }
    return counts;
  };

  // A. 注入非用户条目，不起轮次
  const beforeA = { roles: roleCounts(), calls: faux.state.callCount };
  await session.sendCustomMessage(
    {
      customType: 'forge-member-result',
      content: '成员 A：登录改造完成，改动 src/auth.ts',
      display: true,
      details: { botId: 'bot-1', agentId: 'agent-1' },
    },
    { triggerTurn: false },
  );
  const lastA = session.messages.at(-1);
  result.steps.A = {
    before: beforeA,
    after: { roles: roleCounts(), calls: faux.state.callCount },
    lastRole: lastA?.role ?? null,
    lastCustomType: lastA?.customType ?? null,
    startedTurn: (roleCounts().assistant ?? 0) > (beforeA.roles.assistant ?? 0),
    userCountUnchanged: (roleCounts().user ?? 0) === (beforeA.roles.user ?? 0),
  };

  // B. 注入非用户条目并触发下一轮（管理员据此汇总）
  const beforeB = { roles: roleCounts(), calls: faux.state.callCount };
  await session.sendCustomMessage(
    {
      customType: 'forge-member-result',
      content: '成员 B：接口联调完成',
      display: true,
      details: { botId: 'bot-2' },
    },
    { triggerTurn: true },
  );
  await session.waitForIdle();
  const afterB = { roles: roleCounts(), calls: faux.state.callCount };
  const assistantB = [...session.messages].reverse().find((m) => m.role === 'assistant');
  const assistantText = (message) => {
    const content = message?.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content
        .map((block) => (typeof block === 'string' ? block : block?.text ?? ''))
        .join('');
    }
    return '';
  };
  result.steps.B = {
    before: beforeB,
    after: afterB,
    startedTurn: (afterB.roles.assistant ?? 0) > (beforeB.roles.assistant ?? 0),
    userCountUnchanged: (afterB.roles.user ?? 0) === (beforeB.roles.user ?? 0),
    assistantText: assistantText(assistantB),
  };

  // C. 对照：followUp 是 user 消息（不适合当回灌通道）
  // followUp 只在「有轮次在跑」时排队投递；这里先排队，再用已实测可用的
  // sendCustomMessage(triggerTurn:true) 起一轮，让队列被消费，看它最终以什么角色落进转录。
  const beforeC = { roles: roleCounts(), calls: faux.state.callCount };
  let followUpError = null;
  try {
    await session.followUp('成员 C：文档补完');
  } catch (err) {
    followUpError = err instanceof Error ? err.message : String(err);
  }
  const queuedAfterFollowUp = {
    pending: session.pendingMessageCount ?? null,
    followUp: typeof session.getFollowUpMessages === 'function'
      ? [...session.getFollowUpMessages()]
      : null,
  };
  await session.sendCustomMessage(
    { customType: 'forge-turn-trigger', content: '请汇总', display: false },
    { triggerTurn: true },
  );
  await session.waitForIdle();
  const afterC = { roles: roleCounts(), calls: faux.state.callCount };
  const userTexts = session.messages
    .filter((m) => m.role === 'user')
    .map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)));
  result.steps.C = {
    before: beforeC,
    after: afterC,
    followUpError,
    queuedAfterFollowUp,
    userMessages: userTexts,
    becameUserMessage: userTexts.some((text) => text.includes('成员 C')),
  };

  result.conclusion = {
    channel: 'sendCustomMessage(customType, { triggerTurn: true })',
    nonUserEntry: result.steps.B.userCountUnchanged === true,
    canTriggerTurn: result.steps.B.startedTurn === true,
    followUpIsUserRole: result.steps.C.becameUserMessage === true,
  };

  await session.shutdown?.();
  faux.unregister();
} catch (err) {
  result.error = err instanceof Error ? `${err.message}\n${err.stack}` : String(err);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
  result.tmpCleaned = !fs.existsSync(tmp);
}

console.log(JSON.stringify(result, null, 2));
if (result.error !== undefined) {
  process.exitCode = 1;
}
