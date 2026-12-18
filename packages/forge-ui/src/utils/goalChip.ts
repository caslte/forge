/**
 * 目标标记的可见性判定（goal 接入，2026-11-03）。
 *
 * 单独抽成纯函数的原因：这条规则挂着两个互相冲突的诉求 ——
 * 「进行中的目标必须看得见」vs「完成后页面要干净」。写在组件里只能靠 e2e 验证，
 * 抽出来就能用表驱动把每种相位钉死。
 *
 * 用户 2026-11-03 原话：「默认会话不要目标模式，用户选择才有。目标执行完了，页面不要残留。」
 */

import { parseGoalStatus } from './goalStatus.ts';

/**
 * 是否渲染目标标记。
 * @param statusText pi-goal 的紧凑状态串（null / 空串 = 无目标）
 * @param goalMode 是否处于目标模式（已从 `+` 浮窗选中「目标」，等待输入）
 */
export function shouldShowGoalChip(statusText: string | null, goalMode: boolean): boolean {
  // 模式开着就得显示：那是用户主动进入的状态，标记是他退出的唯一入口
  if (goalMode) return true;
  const view = parseGoalStatus(statusText);
  if (view === null) return false;
  // 已完成 = 终局。pi-goal 会一直保留 `complete` 状态串，若照旧显示，
  // 标记就永久挂在工具行上，用户会以为目标还在跑。
  return view.state !== 'complete';
}

/**
 * 目标入口是否被拦住（`+` 浮窗→目标 / 斜杠命令选 goal）。
 *
 * 只有「还有活跃目标」才拦。pi-goal 的 complete 状态串会一直保留，但它已是
 * 终局、不再算活跃目标 —— 不能让用户卡在「完成后无法再建新目标」（P1-1）。
 */
export function isGoalEntryBlocked(statusText: string | null): boolean {
  const view = parseGoalStatus(statusText);
  if (view === null) return false;
  return view.state !== 'complete';
}
