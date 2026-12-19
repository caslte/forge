/**
 * pi-goal 三个终局工具的卡片内容归约（goal 接入，2026-11-03）。
 *
 * 之前只把工具名翻成中文（`goal_complete` → 「目标完成」），用户看到一张只有标题的空卡片，
 * 而 pi-goal 明明在 `details` 里给了全部证据：
 * - `goal_complete` → `{ goal, goal_id, summary }`（完成了什么、凭什么说是完成）
 * - `goal_blocked`  → `{ goal, goal_id, reason, evidence, repeated_turns }`（卡在哪、证据、连续几轮）
 * - `goal_wait`     → `{ goal, goal_id, reason, resume_after_ms?, resume_at? }`（等什么、何时醒）
 *
 * 这些是**目标为什么结束**的唯一解释，藏起来等于让用户只能自己去翻会话日志。
 *
 * 设计取舍：只归约成「标签 + 值」的行，不在卡片里做富渲染 —— 证据/摘要可能是长文本，
 * ToolCallCard 的既有语言是行式（label + 等宽/plain 文本），跟着它走比另造一套安全。
 */

/**
 * 卡片上的一行（labelKey 走 i18n；用 `MessageKey` 收窄，避免 t() 运行时拿到不存在的键）
 */
export interface GoalToolRow {
  labelKey:
    | 'tool.goalObjective'
    | 'tool.goalTurns'
    | 'tool.goalTokens'
    | 'tool.goalSummary'
    | 'tool.goalBlockedReason'
    | 'tool.goalBlockedEvidence'
    | 'tool.goalBlockedRepeated'
    | 'tool.goalWaitReason'
    | 'tool.goalWaitResumeAt'
    | 'tool.goalWaitAfter';
  value: string;
}

/** pi-goal 的 goal 对象里我们展示的字段（其余不出现） */
interface GoalLike {
  text?: unknown;
  automaticModelTurns?: unknown;
  tokenBudget?: unknown;
  tokensUsed?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 三个 goal 终局工具（目标完成输出中文化，2026-12-19） */
const GOAL_TERMINAL_TOOLS = new Set(['goal_complete', 'goal_blocked', 'goal_wait']);

/** 工具行摘要里的英文结果前缀（大小写不敏感，允许多空格） */
const GOAL_RESULT_PREFIX_RE = /^\s*Goal\s+(?:complete|blocked|waiting)\s*:\s*/i;

/**
 * 去掉工具行摘要的英文结果前缀（Goal complete:/blocked:/waiting:），只留中文内容。
 * 只对三个 goal 终局工具生效；非 goal 工具原样返回，避免误伤别人的摘要。
 */
export function stripGoalToolResultPrefix(toolName: string, summary: string): string {
  if (!GOAL_TERMINAL_TOOLS.has(toolName.toLowerCase())) return summary;
  return summary.replace(GOAL_RESULT_PREFIX_RE, '').trim();
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** 目标全文 + 轮次（三个工具共用的基础行） */
function goalRows(goal: unknown): GoalToolRow[] {
  if (!isRecord(goal)) return [];
  const g: GoalLike = goal;
  const rows: GoalToolRow[] = [];
  const text = str(g.text);
  if (text !== null) rows.push({ labelKey: 'tool.goalObjective', value: text });
  const turns = num(g.automaticModelTurns);
  if (turns !== null) {
    rows.push({ labelKey: 'tool.goalTurns', value: String(turns) });
  }
  const budget = num(g.tokenBudget);
  const used = num(g.tokensUsed);
  if (budget !== null && used !== null) {
    rows.push({ labelKey: 'tool.goalTokens', value: `${used} / ${budget}` });
  }
  return rows;
}

/** `resume_at`（epoch ms）→ 本地时间串；无法解析则原样返回毫秒数 */
function formatResumeAt(value: unknown): string | null {
  const ms = num(value);
  if (ms === null) return null;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return String(ms);
  return date.toLocaleString();
}

/**
 * 把 goal 系列工具的 details 归约为卡片行。
 *
 * @param toolName 工具名（大小写不敏感）
 * @param details pi 工具返回的 details
 * @returns 要展示的行；非 goal 工具 / 无 details → 空数组（卡片退化为现状）
 */
export function goalToolRows(toolName: string, details: unknown): GoalToolRow[] {
  if (!isRecord(details)) return [];
  const name = toolName.toLowerCase();

  switch (name) {
    case 'goal_complete': {
      const rows = goalRows(details.goal);
      const summary = str(details.summary);
      if (summary !== null) rows.push({ labelKey: 'tool.goalSummary', value: summary });
      return rows;
    }
    case 'goal_blocked': {
      const rows = goalRows(details.goal);
      const reason = str(details.reason);
      if (reason !== null) rows.push({ labelKey: 'tool.goalBlockedReason', value: reason });
      const evidence = str(details.evidence);
      if (evidence !== null) rows.push({ labelKey: 'tool.goalBlockedEvidence', value: evidence });
      const repeated = num(details.repeated_turns);
      if (repeated !== null) {
        rows.push({ labelKey: 'tool.goalBlockedRepeated', value: String(repeated) });
      }
      return rows;
    }
    case 'goal_wait': {
      const rows = goalRows(details.goal);
      const reason = str(details.reason);
      if (reason !== null) rows.push({ labelKey: 'tool.goalWaitReason', value: reason });
      // 优先显示绝对时间（用户能对上表），没有则显示相对毫秒
      const at = formatResumeAt(details.resume_at);
      if (at !== null) rows.push({ labelKey: 'tool.goalWaitResumeAt', value: at });
      else {
        const after = num(details.resume_after_ms);
        if (after !== null) rows.push({ labelKey: 'tool.goalWaitAfter', value: `${after} ms` });
      }
      return rows;
    }
    default:
      return [];
  }
}
