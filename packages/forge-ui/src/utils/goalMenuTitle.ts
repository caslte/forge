/**
 * 目标浮窗标题（人话版）。
 *
 * 为什么不直接用 pi-goal 的状态串当标题：那是给 TUI 状态栏设计的紧凑机器串
 * （`active 27s · automatic 0/25`），放在浮窗第一行既不像标题也不像说明 ——
 * 用户 2026-11-03 截图指出这一点。
 *
 * 这里只做「状态词翻译 + 预算摘要」，**不改语义**：预算数字原样来自状态串
 * （`parseGoalStatus` 已解析），forge 不自己算、不自己编上限。
 * 自动轮次（`automatic 0/25`）2026-12-18 起不再展示 —— 用户明确不看这个数字，
 * 后台计数、上限判断、设置页配置全部不变，只是不出现在浮窗标题里。
 *
 * 文案全部经 `t` 注入而不是写死中文：这个模块要被英文界面复用，
 * 硬编码会让英文用户看到中文（上一次 `goalMenuActions` 就踩过这个坑）。
 */

import type { GoalBadgeView } from './goalStatus';

/** 文案渲染器（组件层传 i18n 的 `t`；null 时回落到纯数字摘要） */
export type GoalTitleTranslator = (key: 'input.goal.autoTurns' | 'input.goal.menuLabel', params?: { turns: string }) => string;

/** 已解析视图（来自 parseGoalStatus） */
export interface GoalTitleInput {
  label: string;
  turnLabel: string;
  budgetLabel: string | null;
}

/**
 * 生成浮窗标题。
 * @param view parseGoalStatus 的结果；null = 无目标（回落为「目标」）
 * @param t 文案渲染器
 * @returns 形如「进行中 · 18k/100k」（带预算时）；无预算就是「进行中」
 */
export function goalMenuTitle(
  view: GoalTitleInput | GoalBadgeView | null,
  t: GoalTitleTranslator,
): string {
  if (view === null) return t('input.goal.menuLabel');
  const parts = [view.label];
  if (view.budgetLabel !== null && view.budgetLabel !== '') parts.push(view.budgetLabel);
  return parts.join(' · ');
}
