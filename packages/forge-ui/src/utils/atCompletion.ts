/**
 * 输入框 @ 弹文件补全纯函数（CV-S01 扩展，v3.30：与附件 @路径行协议闭环）。
 *
 * 交互同斜杠命令浮窗（检测→过滤→键盘选择），区别：
 * - 触发：行内任意位置的 `@` token（不限行首；`@` 前必须有空白/行首，邮箱不触发）
 * - 选中：`@filter` token 从文本移除，文件进待发区（addPaths），发送时由
 *   onSend 统一拼成 @路径行 —— 不内联插入路径，展示层零歧义。
 * - 纯 TS 零依赖（Node type stripping 可直跑，先例 utils/slashCommand.ts）。
 */

/** 激活态：光标所在 token 以 `@` 开头，`@` 至光标无空白 */
export interface ActiveAtContext {
  active: true;
  /** 过滤串：`@` 后至光标的文本（空串 = 刚输入 `@`，列全量候选） */
  filter: string;
  /** `@` 字符位置（= 待移除区间起点） */
  atStart: number;
}

/** 未激活态 */
export interface InactiveAtContext {
  active: false;
}

export type AtContext = ActiveAtContext | InactiveAtContext;

const INACTIVE: InactiveAtContext = { active: false };

/**
 * 检测光标处是否处于 @ 补全上下文：
 * - 光标前最近的空白之后为 token；token 首字符必须是 `@`；
 * - `@` 前一个字符必须是空白或行首（`a@b` 邮箱类不触发）；
 * - 非字符串/光标越界等一律不激活。
 */
export function detectAtContext(text: string, caret: number): AtContext {
  if (typeof text !== 'string' || text === '') return INACTIVE;
  if (typeof caret !== 'number' || !Number.isFinite(caret) || !Number.isInteger(caret)) return INACTIVE;
  if (caret < 0 || caret > text.length) return INACTIVE;
  let atStart = caret;
  while (atStart > 0 && !/\s/.test(text[atStart - 1] ?? '')) atStart -= 1;
  if (text[atStart] !== '@') return INACTIVE;
  if (atStart === caret) return INACTIVE; // 光标压在 @ 上（其前），命令尚未进入光标左侧
  const before = atStart > 0 ? (text[atStart - 1] ?? '') : '';
  if (before !== '' && !/\s/.test(before)) return INACTIVE; // 前面是 token 内字符：邮箱等
  return { active: true, filter: text.slice(atStart + 1, caret), atStart };
}

/** 成员 @ 触发符：半角与全角 */
const MENTION_TRIGGERS = new Set(['@', '＠']);

/**
 * 检测光标处是否处于「@ 成员」上下文（P4b）。
 *
 * 与文件 @ 补全的区别：中文场景 `请@阿岚` 的 `@` 前没有空白，不能复用「回退到空白」
 * 的 token 规则。这里从光标往前找**同一 token 内最近的 @/＠**，并要求它前一个字符
 * 不是 ASCII 名字字符（字母/数字/下划线）——邮箱 `a@b` 不触发，中文与标点可以。
 *
 * @param text 输入全文
 * @param caret 光标位置
 */
export function detectMentionContext(text: string, caret: number): AtContext {
  if (typeof text !== 'string' || text === '') return INACTIVE;
  if (!Number.isInteger(caret) || caret < 0 || caret > text.length) return INACTIVE;
  let atStart = -1;
  for (let i = caret - 1; i >= 0; i -= 1) {
    const ch = text[i] ?? '';
    if (/\s/.test(ch)) break; // token 边界
    if (MENTION_TRIGGERS.has(ch)) {
      atStart = i;
      break;
    }
  }
  if (atStart < 0) return INACTIVE;
  if (atStart === caret) return INACTIVE;
  const before = atStart > 0 ? (text[atStart - 1] ?? '') : '';
  if (before !== '' && /[A-Za-z0-9_]/.test(before)) return INACTIVE; // 邮箱等
  return { active: true, filter: text.slice(atStart + 1, caret), atStart };
}

/**
 * 过滤 @ 成员候选：名字包含过滤串（大小写不敏感），前缀优先、名字短者前。
 *
 * @param candidates 候选（名字唯一由建 Bot 的重名校验保证）
 * @param filter 过滤串
 * @param limit 上限
 */
export function filterMentionCandidates<T extends { name: string }>(
  candidates: T[],
  filter: string,
  limit = 30,
): T[] {
  if (!Array.isArray(candidates)) return [];
  const q = (typeof filter === 'string' ? filter : '').trim().toLowerCase();
  if (q === '') return candidates.slice(0, limit);
  const scored: Array<{ item: T; rank: number }> = [];
  for (const item of candidates) {
    const name = item.name.toLowerCase();
    if (!name.includes(q)) continue;
    scored.push({ item, rank: name.startsWith(q) ? 0 : 1 });
  }
  scored.sort((a, b) => a.rank - b.rank || a.item.name.length - b.item.name.length || (a.item.name < b.item.name ? -1 : 1));
  return scored.slice(0, limit).map((s) => s.item);
}

/**
 * 按过滤串过滤 + 排序候选文件（大小写不敏感）：
 * basename 前缀 > basename 包含 > 路径包含；同级路径短者前。
 * 空过滤串按原序（BFS 浅层优先）截前 limit 条；无匹配返回 []。
 */
export function filterAtFiles(files: string[], filter: string, limit = 30): string[] {
  if (!Array.isArray(files)) return [];
  const q = (typeof filter === 'string' ? filter : '').toLowerCase();
  if (q === '') return files.slice(0, limit);
  const scored: Array<{ p: string; rank: number }> = [];
  for (const p of files) {
    if (typeof p !== 'string' || p === '') continue;
    const lp = p.toLowerCase();
    if (!lp.includes(q)) continue;
    const base = (lp.split(/[\\/]/).pop() ?? '');
    const rank = base.startsWith(q) ? 0 : base.includes(q) ? 1 : 2;
    scored.push({ p, rank });
  }
  scored.sort((a, b) => a.rank - b.rank || a.p.length - b.p.length || (a.p < b.p ? -1 : 1));
  return scored.slice(0, limit).map((s) => s.p);
}
