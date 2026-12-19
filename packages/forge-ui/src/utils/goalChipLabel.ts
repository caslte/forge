/**
 * 目标标记文案（2026-11-03 实测修正；2026-12-18 口径调整）。
 *
 * 守护的真实回归：真机点「暂停」后 pi-goal 确实回了 `Goal paused: …`、状态串变成
 * `paused · automatic 0/25`，但**标记上仍显示 `0/25`** —— 因为旧逻辑是「轮次优先」，
 * 把状态吞掉了。用户看不出目标已经停了，以为还在跑（这正是"暂停感觉不对"的来源）。
 *
 * 规则：**所有相位一律显示状态词**（进行中 / 已暂停 / 受阻 / 等待中 / 预算用尽 / 已完成）。
 * 2026-11-03 时 active 仍显示轮次；用户 2026-12-18 明确要求不再看 `0/25`，后台照常计数，
 * 故 active 也回落状态词「进行中」。状态是"要不要我处理"的信息，永远优先于进度数字。
 */

import type { GoalBadgeView } from './goalStatus';

/** 状态优先：所有相位都显示状态词，不展示自动轮次 */
export function goalChipLabel(view: GoalBadgeView | null, goalLabel: string): string {
  if (view === null) return goalLabel;
  return view.label;
}
