/**
 * @ 提及解析（FORGE-016 / P4a，设计稿 §6.1）。
 *
 * 口径（契约 §3.1 / PM 裁定 C9）：
 * - **必须前导 `@`**（半角 `@` 与全角 `＠` 都认）；纯名字不触发（「请阿岚看一下」不算）。
 * - 前后都有边界：前一个字符不能是「名字字符」，后一个字符不能是「名字字符」
 *   （否则「小阿岚」会命中「阿岚」）。
 * - **名字最长优先**，且匹配过的区间不再二次匹配（「阿岚二号」命中后，「阿岚」不再命中）。
 * - 同名去重（同一 Bot 只算一次）。
 * - 候选由调用方给（话题参与成员），解析器不认 Bot、只认名字。
 *
 * 纯函数，无 IO，便于单测（含负向用例）。
 */

/** @ 提及命中 */
export interface MentionMatch {
  /** 候选的 botId */
  botId: string;
  /** 候选名（用于展示） */
  name: string;
  /** 命中在原文中的起始下标（含 @） */
  start: number;
  /** 命中结束下标（不含） */
  end: number;
}

/** 可参与 @ 的候选（群话题参与成员） */
export interface MentionCandidate {
  botId: string;
  name: string;
}

/** @ 前缀（半角 + 全角） */
const AT_PREFIXES = ['@', '＠'] as const;

/**
 * 边界字符判定：**只认 ASCII 词字符**（字母、数字、下划线、连字符）。
 *
 * 为什么不是「所有 Unicode 字母」：中文/日文汉字在正则里也是 `\p{L}`，若按它判边界，
 * `@阿岚看一下` 会因后一个字符「看」是汉字而被拒——可这恰恰是最常见的写法。
 * 口径定为：**CJK 是散文（不参与边界判定），ASCII 词字符才算词的延续**。
 * 于是：
 * - `@阿岚看一下` → 命中（后继「看」不是 ASCII 词字符）；
 * - `@阿岚2` → 不命中（后继「2」是 ASCII 词字符，疑似另一个词）；
 * - `abc@阿岚` → 不命中（前驱「c」是 ASCII 词字符，疑似邮箱/句柄）。
 */
function isWordChar(ch: string): boolean {
  return /[A-Za-z0-9_\-]/.test(ch);
}

/** 去掉首尾空白后的名字（空名不进候选） */
function normalizeName(name: string): string {
  return name.trim();
}

/**
 * 解析文本中的 @ 提及。
 *
 * @param text 用户消息原文
 * @param candidates 可 @ 的候选（话题参与成员；空数组 = 无可派成员）
 * @returns 命中列表（按出现顺序；同一 botId 只出现一次，保留首次命中）
 */
export function parseMentions(text: string, candidates: MentionCandidate[]): MentionMatch[] {
  if (typeof text !== 'string' || text === '') return [];
  const usable = candidates
    .map((c) => ({ botId: c.botId, name: normalizeName(c.name) }))
    .filter((c) => c.name !== '');
  if (usable.length === 0) return [];

  // 名字最长优先：排序稳定（同名按原顺序），命中区间不二次匹配
  const ordered = [...usable].sort((a, b) => b.name.length - a.name.length);

  const taken: Array<[number, number]> = [];
  const hits: MentionMatch[] = [];
  const seenBots = new Set<string>();

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (!AT_PREFIXES.includes(ch as (typeof AT_PREFIXES)[number])) continue;

    // 前边界：@ 前一个字符不能是 ASCII 词字符（否则「abc@阿岚」这类句柄/邮箱也会命中）
    const prev = i > 0 ? text[i - 1]! : '';
    if (prev !== '' && isWordChar(prev)) continue;

    for (const cand of ordered) {
      const after = text.slice(i + 1);
      if (!after.startsWith(cand.name)) continue;
      const end = i + 1 + cand.name.length;
      // 后边界：名字后一个字符不能是 ASCII 词字符。注意汉字**不是**词字符：
      // 「@阿岚组」会命中（组是汉字），「@阿岚2」不命中（2 是 ASCII 词字符）。
      const next = end < text.length ? text[end]! : '';
      if (next !== '' && isWordChar(next)) continue;
      // 已被更长的名字占用的区间不再命中
      if (taken.some(([s, e]) => i < e && end > s)) continue;
      if (seenBots.has(cand.botId)) break;

      taken.push([i, end]);
      seenBots.add(cand.botId);
      hits.push({ botId: cand.botId, name: cand.name, start: i, end });
      i = end - 1; // 跳过已消费的名字
      break;
    }
  }

  return hits;
}
