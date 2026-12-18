/**
 * 目标标记文案（2026-11-03 实测修正）。
 *
 * 守护的真实回归：真机点「暂停」后 pi-goal 确实回了 `Goal paused: …`、状态串变成
 * `paused · automatic 0/25`，但**标记上仍显示 `0/25`** —— 因为旧逻辑是「轮次优先」，
 * 把状态吞掉了。用户看不出目标已经停了，以为还在跑（这正是"暂停感觉不对"的来源）。
 *
 * 规则：**只有 active 显示轮次**，其它相位一律显示状态词（已暂停 / 受阻 / 已完成）。
 * 轮次是进度信息，状态是"要不要我处理"的信息，后者永远优先。
 */

import type { GoalBadgeView } from './goalStatus';

/** 轮次优先还是状态优先 */
export function goalChipLabel(view: GoalBadgeView | null, goalLabel: string): string {
  if (view === null) return goalLabel;
  // 运行中才值得看轮次；停下来的目标，用户要知道它为什么停
  if (view.state === 'active' && view.turnLabel !== '') return view.turnLabel;
  return view.label;
}
