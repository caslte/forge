/**
 * 成员子代理的 agent 定义模板（契约 §1.3 / §3.6.4 / §3.6.6，FORGE-011 / P3c）。
 *
 * Bot 的 agent 文件落点：`<userData>/agent/agents/bot-<botId>.md`（pi-subagents frontmatter + body）。
 * **P4 才写文件**（运行时生成 Bot agent）；本模块先把口径固化成可执行模板：
 * P4 建 Bot 运行时调用 `buildMemberAgentMarkdown` 落盘即可，不再各写一份。
 *
 * 为什么必须有 `exclude_extensions: pi-memory`：
 * 子会话用 pi-subagents **自己的** loader（`agent-runner.js:848-880`），forge 工厂的
 * `extensionsOverride` 对它不生效，否则成员会加载 pi-memory 并拿到 `memory_*` 工具。
 * 该字段按 canonical name 匹配（`agent-runner.js:781-810`），P3c 已实测生效
 * （`scripts/probe-exclude-extensions.mjs`：12 扩展/7 个记忆工具 → 11 扩展/0 工具）。
 *
 * `disallowed_tools` 是第二道兜底：即便某天 exclude 失效，记忆、目标、待办、提问工具也不下放给成员。
 */

/** 成员子代理要排除的扩展（canonical name，契约 §3.6.6） */
export const MEMBER_AGENT_EXCLUDED_EXTENSIONS: readonly string[] = ['pi-memory'];

/**
 * 成员禁止使用的工具（契约 §3.6.4 :189）。
 *
 * 全部为**精确名**：pi-subagents 的 disallowed_tools 不做通配展开
 * （`custom-agents.ts` 字面量收集，`agent-runner` 用 `Set.has(name)` 精确匹配），
 * 所以 pi-goal 的三个工具必须逐项写全（`GOAL_TOOL_NAMES`：goal_complete / goal_blocked / goal_wait）。
 */
export const MEMBER_AGENT_DISALLOWED_TOOLS: readonly string[] = [
  'goal_complete',
  'goal_blocked',
  'goal_wait',
  'ask_user_question',
  'todo',
  'memory_write',
  'memory_read',
  'memory_forget',
  'memory_restore',
  'memory_search',
  'memory_status',
  'scratchpad',
];

/** 生成成员 agent 文件的入参 */
export interface MemberAgentInput {
  /** Bot ID（agent type = `bot-<botId>`） */
  botId: string;
  /** 展示名 */
  name: string;
  /** 角色一句话（frontmatter description） */
  role: string;
  /** 成员职责与约束（body） */
  instructions: string;
  /** `tools:` 白名单（按成员实际需要由调用方给；不传则沿用 pi 默认） */
  tools?: readonly string[];
  /** 颜色（可选，pi-subagents 支持） */
  color?: string;
}

/** 成员 agent 的 type 名（pi-subagents 的 `name:` / `type`） */
export function memberAgentType(botId: string): string {
  return `bot-${botId}`;
}

/** CSV 字段：逗号分隔、去空、去重保序 */
function csv(values: readonly string[]): string {
  return [...new Set(values.map((v) => v.trim()).filter((v) => v !== ''))].join(',');
}

/**
 * 生成成员 agent 的 `.md` 全文（frontmatter + body）。
 *
 * frontmatter 固定带 `exclude_extensions` 与 `disallowed_tools` 两道闸；body 是成员职责。
 */
export function buildMemberAgentMarkdown(input: MemberAgentInput): string {
  const lines: string[] = ['---'];
  lines.push(`name: ${memberAgentType(input.botId)}`);
  lines.push(`display_name: ${JSON.stringify(input.name)}`);
  lines.push(`description: ${JSON.stringify(input.role)}`);
  if (input.color !== undefined && input.color !== '') lines.push(`color: ${input.color}`);
  if (input.tools !== undefined && input.tools.length > 0) lines.push(`tools: ${csv(input.tools)}`);
  lines.push(`disallowed_tools: ${csv(MEMBER_AGENT_DISALLOWED_TOOLS)}`);
  lines.push(`exclude_extensions: ${csv(MEMBER_AGENT_EXCLUDED_EXTENSIONS)}`);
  lines.push('---', '');
  lines.push(input.instructions.trim(), '');
  return lines.join('\n');
}
