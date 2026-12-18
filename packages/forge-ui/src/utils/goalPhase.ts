/**
 * 目标相位与操作条目推导（goal 接入，2026-11-03）。
 *
 * 为什么单独一层：pi-goal 的 `status` 是它私有状态机的取值，UI 需要的是
 * "这一格画成什么样"（相位）+ "能给用户哪些动作"（条目）。两者之间必须有一张
 * **显式的**映射表，否则 status 一改版 UI 就静默错位。
 *
 * 三条判断（都有真实后果，别随手改）：
 * 1. `usage_limited` / `budget_limited` 必须归「需用户介入」—— 它们是**已停止**的终局，
 *    显示成普通进行中会让用户以为还在跑，白等。
 * 2. 操作条目随相位走：active 给暂停、paused/blocked 给恢复，**不同时给**（会点错）。
 * 3. complete / unknown 只给「清除」：状态已终局或不明，此时发起写入是赌博
 *    （pi-goal 对 complete 目标本来也拒绝除清除外的写入）。
 *
 * 所有动作都只是**斜杠命令文本**，由 pi-goal 自己解析执行 —— forge 不复制状态机，
 * 这样 edit 会 rotate goal_id、resume 会重置安全计数这些语义永远跟上游一致。
 */

import type { GoalVisualState } from './goalStatus.ts';

/** 状态位的相位（决定颜色与呼吸动效） */
export type GoalSlotPhase =
  | 'active'
  | 'paused'
  | 'blocked'
  | 'complete'
  | 'needs-user'
  | 'unknown';

/** 浮窗里的一个动作 */
export interface GoalMenuAction {
  kind: 'edit' | 'pause' | 'resume' | 'clear';
  /** i18n 键（文案在组件层用 t() 解析；这里不写死中文，否则英文界面也会出中文） */
  labelKey: 'input.goal.action.edit' | 'input.goal.action.pause' | 'input.goal.action.resume' | 'input.goal.action.clear';
  /** 注入输入框的斜杠命令原文 */
  command: string;
}

/**
 * pi-goal status → UI 相位。
 * @param status pi-goal 的 `ActiveGoal.status` 原文
 */
export function goalSlotPhase(status: string): GoalSlotPhase {
  switch (status) {
    case 'active':
      return 'active';
    case 'paused':
      return 'paused';
    case 'blocked':
      return 'blocked';
    case 'complete':
      return 'complete';
    // 「额度用尽 / 预算用尽」是已停止的终局，但**不是用户主动暂停** ——
    // 归入需介入，纹理上用警示色，与 blocked 同族。
    case 'usage_limited':
    case 'budget_limited':
      return 'needs-user';
    // 等待外部事件不是「终局」：目标还在，必须给「恢复」入口（P1-2）
    case 'waiting':
      return 'needs-user';
    default:
      return 'unknown';
  }
}

/**
 * 相位 → 可执行动作（按展示顺序）。
 * @param phase 状态位的相位
 */
export function goalMenuActions(phase: GoalSlotPhase): GoalMenuAction[] {
  const edit: GoalMenuAction = {
    kind: 'edit',
    labelKey: 'input.goal.action.edit',
    // 注意：`/goal edit` 后面**必须跟目标全文**，裸命令只会得到
    // `Usage: /goal edit <goal_to_complete>`（pi-goal 不会从状态里回填）。
    // 所以这里的 command 只是前缀，真正的提交由输入框把全文拼上。
    command: '/goal edit ',
  };
  const pause: GoalMenuAction = { kind: 'pause', labelKey: 'input.goal.action.pause', command: '/goal pause' };
  const resume: GoalMenuAction = { kind: 'resume', labelKey: 'input.goal.action.resume', command: '/goal resume' };
  const clear: GoalMenuAction = { kind: 'clear', labelKey: 'input.goal.action.clear', command: '/goal clear' };

  switch (phase) {
    case 'active':
      return [edit, pause, clear];
    case 'paused':
    case 'blocked':
    case 'needs-user':
      return [edit, resume, clear];
    // 终局与未知：只保留能安全收敛的动作
    case 'complete':
    case 'unknown':
      return [clear];
  }
}

/**
 * GoalBadgeView.state（parseGoalStatus 的 UI 词）→ GoalSlotPhase。
 * GoalTools 的相位映射入口 —— 旧实现的手写三元链漏了 waiting，直接掉 unknown（P1-2）。
 */
export function goalBadgeStatePhase(state: GoalVisualState | null | undefined): GoalSlotPhase {
  switch (state) {
    case 'active':
      return goalSlotPhase('active');
    case 'paused':
      return goalSlotPhase('paused');
    case 'blocked':
      return goalSlotPhase('blocked');
    case 'complete':
      return goalSlotPhase('complete');
    case 'usage':
      return goalSlotPhase('usage_limited');
    case 'budget':
      return goalSlotPhase('budget_limited');
    case 'waiting':
      return goalSlotPhase('waiting');
    default:
      return 'unknown';
  }
}

/** 用量摘要要读的 GoalStatusSnapshot 字段（只列展示用得到的，结构同 core 的 GoalStatusSnapshot） */
export interface GoalUsageSnapshot {
  automaticModelTurns?: number | null;
  tokensUsed?: number | null;
  tokenBudget?: number | null;
  timeUsedSeconds?: number | null;
  toolFreeRepeatCount?: number | null;
}

/** 用量摘要的一行 */
export interface GoalUsageItem {
  key: 'turns' | 'tokens' | 'time' | 'toolFreeRepeat';
  label: string;
  value: string;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * 用量摘要（AC-CV-062 / P1-5 返工）：把 pi-goal 的 GoalStatusSnapshot 字段格式化。
 * 只展示不计算：缺字段的项整行不出现（不显示 0/假值）；有值才渲染。
 *
 * @param snapshot goal/status 返回的 GoalStatusSnapshot
 * @param turnLabel 状态串解析出的轮次文本（`12/25`，含 pi-goal 自己的上限）
 */
export function goalUsageItems(
  snapshot: GoalUsageSnapshot | null | undefined,
  turnLabel?: string | null,
): GoalUsageItem[] {
  if (snapshot === null || snapshot === undefined) return [];
  const items: GoalUsageItem[] = [];

  const turnText = typeof turnLabel === 'string' ? turnLabel.trim() : '';
  const turns = finiteNumber(snapshot.automaticModelTurns);
  if (turnText !== '') items.push({ key: 'turns', label: '自动轮次', value: turnText });
  else if (turns !== null) items.push({ key: 'turns', label: '自动轮次', value: String(turns) });

  const used = finiteNumber(snapshot.tokensUsed);
  if (used !== null) {
    const budget = finiteNumber(snapshot.tokenBudget);
    items.push({ key: 'tokens', label: 'token', value: budget === null ? String(used) : `${used} / ${budget}` });
  }

  const seconds = finiteNumber(snapshot.timeUsedSeconds);
  if (seconds !== null) items.push({ key: 'time', label: '已运行时长', value: `${seconds} 秒` });

  const repeat = finiteNumber(snapshot.toolFreeRepeatCount);
  if (repeat !== null) items.push({ key: 'toolFreeRepeat', label: '无进展熔断', value: `${repeat} 次` });

  return items;
}

/**
 * 清除目标的串行时序（P1-6 返工）。
 * Vue 的 emit('send') 返回 void，await nextTick() 等不到 conversation/sendMessage
 * 的 Promise —— 这里必须 await send() 落定之后才允许调 cancelStream。
 */
export async function runGoalClearSequence(
  send: () => void | Promise<unknown>,
  cancel: () => void | Promise<unknown>,
): Promise<void> {
  await send();
  await cancel();
}
