/**
 * CV-S15 U-CV-036：目标模式的 todo 拆步引导（forge 自有 goalBridge 扩展）。
 *
 * 为什么必须加：pi-goal 的 7 段提示词**0 处**要求模型用 todo（调研报告 §2），
 * 靠它原生引导不会稳定拆步骤；而 rpiv-todo 的 guidance 在用户 HOME 配置里，
 * 不在 agentDir 隔离内、升级会覆盖。故照 canvasHint 的 before_agent_start 范式，
 * 在 forge 自己的 goalBridge 扩展里按会话注入一句，非目标轮零注入。
 *
 * pi 1.10 注意：before_agent_start 的 event 是 user/custom 联合类型 —— 目标
 * 自动续跑是 custom 轮（无 prompt 字段）。这里**不**像 canvasHint 那样跳过 custom，
 * 而是启动轮与续跑轮都注入（幂等，一轮只追加一次）。
 */
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

import { GOAL_STATUS_CHANNEL, type GoalStatusPayload } from './channels.ts';

/** 大白话引导：用户明确要的「先拆 3–8 步、做一步标一步、别最后一次性全标完成」。 */
export const GOAL_TODO_STANZA = [
  '目标模式下，先用 todo 工具把目标拆成 3–8 个具体步骤（每步一句话、能单独验收），',
  '然后做一步标一步：开始一步就把它标成 in_progress，做完立刻标 completed，同一时刻只留一个 in_progress。',
  '不要等全部做完才一次性把所有步骤标完成 —— 用户要随时看到做到哪一步了。',
].join('');

/**
 * 状态串是否表示「目标真正在运行」（决定是否注入拆步引导）。
 *
 * 以 pi-goal 0.58.3 的真实 formatStatus 输出为准（runtime.ts:1526-1548）：
 * 只有 `active …`（无预算活跃 / 旧格式）与 `… tok left`（有预算且仍有剩余）算运行中；
 * `paused*`、`blocked`、`waiting`、`usage limit`、`token limit`、`… tok over`、
 * `complete`、空串与未知形态一律 false —— 这些轮次注入引导只会干扰用户。
 */
export function isActiveGoalStatus(text: string | undefined | null): boolean {
  if (typeof text !== 'string') return false;
  const trimmed = text.trim();
  if (trimmed === '') return false;
  const head = (trimmed.split('·')[0] ?? '').trim();
  if (/^active\b/i.test(head)) return true;
  if (/^\d+(?:\.\d+)?[km]?\s+tok\s+left$/i.test(head)) return true;
  return false;
}

/** 幂等注入：活跃目标时追加一段，已有则不重复；非目标轮原样返回。 */
export function applyGoalTodoHint(systemPrompt: string, active: boolean): string {
  const base = systemPrompt ?? '';
  if (!active || base.includes(GOAL_TODO_STANZA)) return base;
  return `${base}\n\n${GOAL_TODO_STANZA}`;
}

/**
 * 注册目标 todo 引导钩子（每会话一份扩展实例，状态互不串）。
 *
 * 活跃态来自会话总线的 GOAL_STATUS_CHANNEL（pi-goal 的 setStatus 原文）：
 * - 目标启动时 updateStatus 先于 sendOwnedGoalPrompt（调研 §2 已确认），启动轮就能拿到 active；
 * - 续跑轮是 custom 事件，状态仍是 active，照常注入；
 * - 状态变 complete / text undefined（清除）后不再注入。
 */
export function registerGoalTodoHint(pi: ExtensionAPI): void {
  let active = false;
  pi.events.on(GOAL_STATUS_CHANNEL, (raw: unknown) => {
    if (!raw || typeof raw !== 'object') return;
    const payload = raw as Partial<GoalStatusPayload>;
    if (typeof payload.key !== 'string' || payload.key !== 'goal') return;
    active = isActiveGoalStatus(payload.text);
  });

  pi.on('before_agent_start', async (event) => {
    if (!active) return {};
    return { systemPrompt: applyGoalTodoHint(event.systemPrompt, true) };
  });
}
