/**
 * 群话题的提示词拼装（FORGE-016 / P4a，设计稿 §6.4 / §6.3，契约 §3.4 / §6-4）。
 *
 * 核心纯函数：
 * - `buildAdminIdentityBlock`：管理员群话题会话的**身份块**（≤4000）。只说「你是谁、
 *   群是谁、在哪干活」，**不含管理员私有记忆**（安全边界，哨兵用例盯着）。
 * - `buildBotIdentityBlock`：Bot 单聊的身份块（≤2000）：名字 / 角色 / 私有指令，
 *   **不含私有记忆**（记忆由 memoryBridge 注入）。
 * - `buildMemberPrompt`：成员 spawn 的 prompt（≤8000）。构成 = 群公告 + 群记忆 +
 *   任务正文 + 规则行；**职责/instructions 只在 agent `.md` body**，不在这里重复
 *   （契约 §8.3 的口径）。
 * - `extractPendingItems`：从成员结果里提取「未决项：…」行（契约 §6-4 的摘要口径）。
 *
 * 截断顺序固定：**群记忆 → 群公告 → 任务正文**；规则行永不截（截了成员就会瞎问）。
 */

/** 管理员身份块上限（契约 §8.3） */
export const ADMIN_IDENTITY_MAX = 4000;
/** Bot 单聊身份块上限（FORGE-021；每轮现算，防止私有指令无限膨胀） */
export const BOT_IDENTITY_MAX = 2000;
/** 成员 prompt 上限（契约 §3.4） */
export const MEMBER_PROMPT_MAX = 8000;
/** 群公告上限（契约 §1.3） */
export const GROUP_NOTICE_MAX = 2000;
/** 群记忆上限（契约 §3.6.2） */
export const GROUP_MEMORY_MAX = 12000;
/** 单成员结果在摘要里保留的字数（契约 §6-4） */
export const SUMMARY_RESULT_CHARS = 400;
/** 摘要总长上限 */
export const SUMMARY_MAX_CHARS = 6000;

/** 未决项行的前缀（成员结果末行约定） */
export const PENDING_ITEMS_PREFIX = '未决项：';
/** 未决项缺失时的标记 */
export const PENDING_ITEMS_MISSING = `${PENDING_ITEMS_PREFIX}未标注`;

/** 成员规则行（永不截断） */
export const MEMBER_RULES = [
  '- 不得提问；需要澄清或无法确定的地方，写进结果的「未决项」里，不要中断任务。',
  `- 结果的最后一行必须以「${PENDING_ITEMS_PREFIX}」开头列出未决项；没有未决项就写「${PENDING_ITEMS_PREFIX}无」。`,
].join('\n');

/**
 * 截断（带标注，便于模型与用户知道被截了）。
 *
 * **总长不超过 max**：标注也算在内。否则「削到刚好 room」会因标注多出十几个字，
 * 触发下一段被削（实测：群记忆削完仍超预算，群公告被削成空、任务正文跟着被削）。
 * max 太小放不下标注时返回空串（宁可不写，也不写一条只有标注的空段）。
 */
function truncate(text: string, max: number, label: string): string {
  if (text.length <= max) return text;
  if (max <= 0) return '';
  const note = `\n（${label}已截断，原文 ${text.length} 字）`;
  const keep = max - note.length;
  if (keep <= 0) return '';
  return `${text.slice(0, keep)}${note}`;
}

/**
 * 管理员身份块。
 *
 * @param input 群名 / 管理员 Bot 名 / 角色 / 工作目录
 */
export function buildAdminIdentityBlock(input: {
  groupName: string;
  adminName: string;
  adminRole?: string;
  workDir?: string;
}): string {
  const lines = [
    '<!-- forge-topic-context -->',
    `## 你的身份`,
    `你是群「${input.groupName}」的管理员 Bot「${input.adminName}」${
      input.adminRole !== undefined && input.adminRole !== '' ? `（${input.adminRole}）` : ''
    }。`,
    '本会话是群话题的**管理员会话**：你的发言面向群成员，成员结果会回灌给你由你汇总。',
  ];
  if (input.workDir !== undefined && input.workDir !== '') {
    lines.push(`工作目录：${input.workDir}（你与成员都在这里干活，成员不读项目 AGENTS.md）。`);
  }
  return truncate(lines.join('\n'), ADMIN_IDENTITY_MAX, '身份块');
}

/**
 * Bot 单聊身份块（FORGE-021，≤2000）。
 *
 * 与管理员身份块同一拆分口径：只说「你是谁」，私有记忆由 memoryBridge 另行注入
 * （本块不读记忆文件）。标记 `<!-- forge-bot-identity -->` 与群话题的
 * `<!-- forge-topic-context -->` 区分，两类会话不混。
 *
 * 空 role 不填、空 instructions 不出空段；私有指令超长按上限截断并标注。
 */
export function buildBotIdentityBlock(input: {
  name: string;
  role?: string;
  instructions?: string;
}): string {
  const role = input.role?.trim() ?? '';
  const lines = [
    '<!-- forge-bot-identity -->',
    '## 你的身份',
    `你是 Bot「${input.name}」${role !== '' ? `（${role}）` : ''}。`,
    '本会话是你的 Bot 单聊：用户直接与你对话。被问「你是谁」时，用上面的名字与角色回答，不要自称其他模型或产品。',
  ];
  const instructions = input.instructions?.trim() ?? '';
  if (instructions !== '') {
    lines.push('## 私有指令', instructions);
  }
  return truncate(lines.join('\n'), BOT_IDENTITY_MAX, '身份块');
}

/**
 * 群公告块（≤2000）。
 */
export function buildGroupNoticeBlock(notice: string): string {
  const text = notice.trim();
  if (text === '') return '';
  return `## 群公告\n${truncate(text, GROUP_NOTICE_MAX, '群公告')}`;
}

/**
 * 工作目录约定块（管理员注入的最后一段）。
 */
export function buildWorkDirConventionBlock(workDir: string): string {
  if (workDir === '') return '';
  return `## 工作目录约定\n- 群工作目录：${workDir}\n- 你与成员共用此目录；成员不读项目 AGENTS.md，约定以本块与群公告为准。`;
}

/**
 * 成员 prompt（≤8000）。
 *
 * 截断顺序：群记忆 → 群公告 → 任务正文；规则行永不截。
 * @param input 群公告 / 群记忆 / 任务正文
 */
export function buildMemberPrompt(input: {
  notice: string;
  memory: string;
  task: string;
}): string {
  const SEP = '\n\n';
  const fixed = `## 规则\n${MEMBER_RULES}`;

  // 各段先过自己的上限（群公告 ≤2000、群记忆 ≤12000）
  let noticeText = truncate(input.notice.trim(), GROUP_NOTICE_MAX, '群公告');
  let memoryText = truncate(input.memory.trim(), GROUP_MEMORY_MAX, '群记忆');
  const taskText = input.task.trim();

  const sections = (n: string, m: string, t: string): string[] =>
    [
      n === '' ? '' : `## 群公告\n${n}`,
      m === '' ? '' : `## 群共享记忆\n${m}`,
      t === '' ? '' : `## 任务\n${t}`,
      fixed,
    ].filter((part) => part !== '');

  const total = (parts: string[]): number =>
    parts.reduce((sum, p) => sum + p.length, 0) + SEP.length * Math.max(0, parts.length - 1);

  const budget = MEMBER_PROMPT_MAX - total(sections('', '', ''));
  let parts = sections(noticeText, memoryText, taskText);

  // 目标段可用字数：用 1 字占位段算总长（含段标题与分隔符），再把占位那 1 字还给正文。
  // 不算段标题会差出「## 群共享记忆\n」这 9 个字，刚削完仍超预算 → 下一段被误削。
  const roomFor = (n: string, m: string, t: string): number =>
    budget - total(sections(n, m, t)) + 1;

  if (total(parts) > budget) {
    // ① 先削群记忆（任务正文与规则优先级更高，公告次之）
    const room = roomFor(noticeText, 'X', taskText);
    memoryText = truncate(memoryText, Math.max(0, room), '群记忆');
    parts = sections(noticeText, memoryText, taskText);
    if (total(parts) > budget) {
      // ② 再削群公告
      const room2 = roomFor('X', memoryText, taskText);
      noticeText = truncate(noticeText, Math.max(0, room2), '群公告');
      parts = sections(noticeText, memoryText, taskText);
      if (total(parts) > budget) {
        // ③ 最后削任务正文（规则永不截）
        const room3 = roomFor(noticeText, memoryText, 'X');
        const clipped = truncate(taskText, Math.max(0, room3), '任务正文');
        parts = sections(noticeText, memoryText, clipped);
      }
    }
  }
  return parts.join(SEP);
}

/** 未决项只在结果末尾这么多行内认（正文中间整行不劫持） */
export const PENDING_SCAN_LINES = 20;

/**
 * 提取成员结果里的未决项清单。
 *
 * 口径（契约 §6-4 + 2026-12-22 修订）：**整行**以「未决项：」开头才算，只在结果
 * **末尾 `PENDING_SCAN_LINES` 行**里取**最后一行**匹配（成员可能中途提到过，最后一次才是最终口径）。
 * 正文中间一整行「未决项：…」不会被误取。没匹配到 → 「未决项：未标注」。
 *
 * @param result 成员结果正文
 */
export function extractPendingItems(result: string): string {
  const lines = result.split(/\r\n|\r|\n/);
  const from = Math.max(0, lines.length - PENDING_SCAN_LINES);
  for (let i = lines.length - 1; i >= from; i -= 1) {
    const line = lines[i]!.trim();
    if (line.startsWith(PENDING_ITEMS_PREFIX)) return line;
  }
  return PENDING_ITEMS_MISSING;
}

/**
 * 管理员一轮里只取**最终一条**非空 assistant 文本（写话题日志用）。
 *
 * 一个轮次可能产生多条 assistant 消息（工具中间文本 + 最终回答），全写是重复噪音。
 * 入参只应包含 assistant 文本（user/排队消息由调用方过滤，不参与）。
 */
export function pickFinalAdminText(texts: readonly string[]): string | null {
  for (let i = texts.length - 1; i >= 0; i -= 1) {
    const text = texts[i]!;
    if (text.trim() !== '') return text;
  }
  return null;
}

/**
 * 摘要里单个成员的段落。
 *
 * 口径（契约 §6-4）：`名字[状态] + 结果前 400 字 + 未决项清单`。
 */
export function buildMemberSummaryLine(input: {
  name: string;
  statusText: string;
  result: string;
}): string {
  const body = input.result.trim();
  const clipped = body.length > SUMMARY_RESULT_CHARS ? `${body.slice(0, SUMMARY_RESULT_CHARS)}…` : body;
  const pending = extractPendingItems(body);
  return `${input.name}[${input.statusText}] ${clipped === '' ? '（无输出）' : clipped}\n${pending}`;
}
