/**
 * pi-goal 通知文案的本地化（2026-11-03 用户反馈"右下角提示全是英文"）。
 *
 * pi-goal 的 `notifyTerminal` 只发英文（它的上游只服务 TUI，不区分 locale）。
 * forge 拿到的是纯字符串，所以只能在**展示层**做模式匹配翻译。
 *
 * 设计取舍：
 * 1. **模板化而非全文匹配**：pi-goal 的文案里嵌着目标文本、轮次数、token 数，
 *    整句比对永远匹配不上。按「固定前缀 + 参数」拆。
 * 2. **匹配不上就原样透出**：pi-goal 改版会加新文案，硬编码兜底会显示错误信息。
 *    宁可让用户看到英文原文，也不能给一个译错的提示（尤其是 blocked / 预算耗尽
 *    这类安全相关文案）。
 * 3. **原文保留**：翻译结果不吞掉英文原文，调用方可把它放进 toast 的 title/tooltip，
 *    排障时仍能搜到 pi-goal 的原始字符串。
 */

/** 一条通知的本地化结果 */
export interface LocalizedNotice {
  /** 本地化后的正文（匹配不上时 = 原文） */
  text: string;
  /** pi-goal 的英文原文（排障用，永远是原文） */
  raw: string;
  /** 是否命中了翻译模板（false = 原样透出） */
  translated: boolean;
}

/**
 * 模板表：`[正则, 生成函数]`。
 *
 * 正则都锚定在开头，且只捕获真正需要的参数；`${}` 里的内容可能是任意用户文本
 * （目标全文），所以用 `(.+)` 贪婪匹配到行尾。
 */
const PATTERNS: Array<[RegExp, (m: RegExpExecArray) => string]> = [
  // 启动
  [/^Goal started:\s*(.+?)\.\s*Automatic work pauses after (\d+) responses.*$/s, (m) => `目标已启动 ${m[1]}（自动续跑上限 ${m[2]} 轮）`],
  [/^Goal started:\s*(.+)$/s, (m) => `目标已启动 ${m[1]}`],
  // 暂停 / 恢复 / 清除 / 编辑
  // 注意：`resumed from paused` 的原文后面还跟一句说明（". The automatic-work counter will reset…"），
  // 目标文本与说明之间用句号分隔 —— 用非贪婪 + 可选句号尾巴，避免把说明也当成目标吞进去。
  [/^Goal paused:\s*(.+?)\s*$/s, (m) => `目标已暂停 ${m[1]}`],
  [/^Goal resumed from paused:\s*(.+?)(?:\.\s+The automatic-work counter.*)?$/s, (m) => `目标已恢复 ${m[1]}`],
  [/^Goal resumed from waiting:\s*(.+?)\s*$/s, (m) => `目标已恢复（等待结束）${m[1]}`],
  [/^Goal cleared:\s*(.+?)\s*$/s, (m) => `目标已清除 ${m[1]}`],
  [/^Goal kept:\s*(.+?)\s*$/s, (m) => `保留原目标 ${m[1]}`],
  [/^Goal updated:\s*(.+?)\s*$/s, (m) => `目标已更新 ${m[1]}`],
  // 自动续跑上限
  [
    /^Automatic-work limit reached:\s*(\d+)\s+of\s+(\d+)\s+responses.*$/s,
    (m) => `自动续跑已达上限（${m[1]}/${m[2]} 轮），进度已保存。可在目标标记上恢复。`,
  ],
  // 阻塞 / 等待
  [/^Goal blocked after agent error(?:\s*retries were exhausted)?(.*)$/s, (m) => `目标已受阻（模型调用失败）${m[1]?.trim() ? ` ${m[1].trim()}` : ''}。排查后可恢复重试。`],
  [/^Goal blocked after agent error retries were exhausted(.*)$/s, (m) => `目标已受阻（重试耗尽）${m[1]?.trim() ? ` ${m[1].trim()}` : ''}。排查后可恢复重试。`],
  [/^Goal waiting after provider retries were exhausted(.*)$/s, (m) => `目标已进入等待（服务商重试耗尽）${m[1]?.trim() ? ` ${m[1].trim()}` : ''}。可恢复重试。`],
  // 预算 / 工具
  [/^Goal token budget reached:\s*(.+)$/s, (m) => `目标 token 预算已用尽（${m[1]}）`],
  [/^Goal token budget is still reached:\s*(.+)$/s, (m) => `目标 token 预算仍然用尽（${m[1]}）`],
  [/^Goal tools are unavailable.*$/s, () => '目标工具不可用，已暂停。恢复工具后可继续。'],
  // 状态校验
  [/^No active goal\.\s*Use\s+\/goal\s+<objective>\s+to start one\.$/s, () => '当前没有目标，用「目标」入口设定一个'],
  [/^No active goal\.$/s, () => '当前没有目标'],
  [/^Goal is ([\w_]+); only active goals can be paused\.$/s, (m) => `目标当前是 ${m[1]} 状态，只有进行中的目标可以暂停`],
  [/^The active goal changed while confirmation was open\. Try again\.$/s, () => '确认期间目标已变化，请重试'],
  [/^Cannot start \/goal:\s*(.+)$/s, (m) => `无法启动目标 ${m[1]}`],
  [/^Cannot resume \/goal:\s*(.+)$/s, (m) => `无法恢复目标 ${m[1]}`],
];

/**
 * 把 pi-goal 的英文通知翻成本地化文案。
 *
 * **不要用全角冒号 `：` 做分隔**（2026-11-03 实测踩到）：
 * `ToastNotification.vue` 自己会在第一个 `：` 处把文案切成 label + value 两段，
 * 且要求 `label` 后剩余内容 ≤32 字。我们的文案若带 `目标已启动：xxx`，
 * 会被它再切一次，渲染成 `目标已启动` + `：` + `xxx` 三段，视觉上冒号被拆到下一行。
 * 所以这里统一用「空格 + 目标文本」或括号形式，避开它的切分规则。
 *
 * @param message pi-goal 的 notify 原文
 * @returns 本地化结果（未命中时 text = raw，translated = false）
 */
export function localizeGoalNotice(message: string): LocalizedNotice {
  const raw = typeof message === 'string' ? message : String(message ?? '');
  const trimmed = raw.trim();
  if (trimmed === '') return { text: raw, raw, translated: false };

  for (const [re, render] of PATTERNS) {
    const m = re.exec(trimmed);
    if (m !== null) return { text: render(m), raw, translated: true };
  }
  // 未命中：原样透出（宁可显示英文，也不能译错安全提示）
  return { text: raw, raw, translated: false };
}
