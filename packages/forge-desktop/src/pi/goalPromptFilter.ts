/**
 * pi-goal 注入提示词的识别与折叠（2026-11-03，第二版：覆盖全部 7 种形态）。
 *
 * 现象：切回历史会话时，聊天记录里冒出整段英文提示词。第一版只识别了「初始目标」
 * 一种开头，于是**续跑 / 恢复 / 编辑后**的提示词照样漏出来（用户截图：整段
 * `- If the goal is incomplete at the end of a turn…` 和
 * `The user explicitly resumed the blocked /goal…`）。
 *
 * 来源：pi-goal 用 `pi.sendUserMessage(prompt)` 把这些提示词作为**普通 user 消息**
 * 写进会话转录，entry 里没有 source / customType 可判（实测整条只有
 * `{type,id,parentId,timestamp,message:{role,content,timestamp}}`），只能靠内容特征。
 *
 * pi-goal `prompts.ts` 一共 7 个构造函数，各自的固定开头：
 * - buildGoalPrompt          → `Goal mode is active.`
 * - buildObjectiveUpdatedPrompt → `The active /goal objective was updated.`
 * - buildResumePrompt        → `The user explicitly resumed the … /goal.`
 * - buildWaitingResumePrompt → `The active /goal was waiting for an external event`
 * - buildGoalSystemPrompt    → `Active /goal:`（系统提示，通常不进转录）
 * - buildGoalContextPrompt   → `Active /goal context:`（custom_message，不进气泡）
 * - buildContinuePrompt      → `Continue the active /goal until it is complete:`
 *
 * 识别策略：**开头必须命中上述任一前缀，且正文含 `<goal_objective>` 标签**。
 * 两个条件缺一不可 —— 只认前缀会误伤用户自己说 "Continue the active /goal…"；
 * 只认标签会误伤用户讨论这个标签本身。
 */

/** pi-goal 提示词的固定开头（trim 后前缀匹配） */
const GOAL_PROMPT_HEADS: readonly string[] = [
  'Goal mode is active.',
  'The active /goal objective was updated.',
  'The user explicitly resumed the',
  'The active /goal was waiting for an external event',
  'Active /goal:',
  'Active /goal context:',
  'Continue the active /goal until it is complete:',
];

/** objective 标签（pi-goal 用 XML 标签包裹用户目标，便于模型区分数据与指令） */
const OBJECTIVE_RE = /<goal_objective>\s*([\s\S]*?)\s*<\/goal_objective>/i;

/**
 * 判断一条历史消息是否为 pi-goal 注入的目标提示词。
 *
 * @param content 消息正文
 * @returns 命中返回 true
 */
export function isGoalInjectedPrompt(content: string): boolean {
  if (typeof content !== 'string') return false;
  const text = content.trimStart();
  if (text === '') return false;
  // 条件一：开头命中已知前缀之一
  if (!GOAL_PROMPT_HEADS.some((head) => text.startsWith(head))) return false;
  // 条件二：含 objective 标签（这一条只有 pi-goal 会写）
  return OBJECTIVE_RE.test(text);
}

/**
 * 从注入提示词里抽出用户目标，用于折叠后的摘要行。
 * @returns 目标全文；抽不到返回 null
 */
export function extractGoalObjective(content: string): string | null {
  const m = OBJECTIVE_RE.exec(content);
  if (m === null) return null;
  const objective = (m[1] ?? '').trim();
  return objective === '' ? null : objective;
}

/**
 * 把注入提示词折叠成 `/goal <objective>` 命令形态。
 *
 * 历史回放走 MessageCard → extractCommandFromMessage 的命令气泡渲染：只有行首
 * `/goal` 才会被识别成 Goal 命令并渲染图标/Goal 标签，与实时发送保持一致。
 * 旧的 `目标已启动：<objective>` 是普通文案，切回会话时样式会退化成普通气泡。
 * 抽不到目标时给安全占位 `/goal （目标内容未记录）` —— 仍是合法 /goal 命令，
 * 既有 Goal 图标又不显示英文长提示词，不能变空白。
 */
export function collapseGoalPrompt(content: string): string {
  const objective = extractGoalObjective(content);
  return objective === null ? '/goal （目标内容未记录）' : `/goal ${objective}`;
}
