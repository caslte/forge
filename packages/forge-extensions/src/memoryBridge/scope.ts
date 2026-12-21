/**
 * 记忆作用域（P1b，契约 §1.3 / §3.6.1）。
 *
 * 三个作用域各自一个文件，路径由宿主给出（本模块只认「文件」这一个输入，
 * 不拼路径）：`<userData>` 的位置在 desktop 层（`main.ts` 钉 `PI_CODING_AGENT_DIR`），
 * 扩展层不该知道它。
 *
 * 为什么 scope 由宿主解析而不是扩展自己读 store：扩展跑在 pi 的会话里，拿不到
 * forge 的 `SessionRecord`；而 scope 一旦能从模型输入推导，模型就能借 prompt 注入
 * 别的会话的记忆（跨会话越权）。故 `sessionId → scope` 只能由宿主提供。
 */

/** 作用域种类 */
export type MemoryScopeKind = 'user' | 'bot' | 'group';

/**
 * 一个作用域（已解析到具体文件）。
 *
 * @param kind 作用域种类
 * @param file MEMORY.md 绝对路径
 * @param botId kind='bot' 时的 Bot（仅用于提示文案，不参与拼路径）
 * @param groupId kind='group' 时的群（同上）
 */
export interface MemoryScope {
  kind: MemoryScopeKind;
  file: string;
  botId?: string;
  groupId?: string;
}

/**
 * 各作用域字数上限（契约 §3.6.1 表）。
 *
 * - user 32000：现有文件 28785 字必须原地容纳，不能为了对齐去裁剪用户既有记忆；
 * - bot 8000 / group 12000：对齐 DS Bot `MEMORY_LIMITS`。
 */
export const MEMORY_SCOPE_CAPS: Readonly<Record<MemoryScopeKind, number>> = {
  user: 32_000,
  bot: 8_000,
  group: 12_000,
};

/**
 * 注入块的最小字数下限（契约 §3.6.3）。
 *
 * 对齐 pi-memory 现在实际注入的长期段上限 `CONTEXT_LONG_TERM_MAX_CHARS = 4000`，
 * 保证普通会话的记忆量不比今天少。
 */
export const RESIDENT_CHARS_FLOOR = 4_000;

/**
 * 计算常驻注入预算。
 *
 * `residentChars = clamp(2% × 模型上下文窗口, 4000, scopeCap)`
 * - 2% 是 DS Bot 口径（`memory-layers.md:30`）；
 * - 下限 4000 保「不比今天少」；
 * - 上限是作用域 cap（user 32000 / bot 8000 / group 12000）。
 *
 * 窗口未知（0 / 负数 / NaN）按 0 处理 → 落 4000 下限：宁可多注入已知的记忆，
 * 也不要因为拿不到模型信息就不注入。
 */
export function computeResidentChars(contextWindow: number, scopeCap: number): number {
  const window = Number.isFinite(contextWindow) && contextWindow > 0 ? contextWindow : 0;
  const byPercent = Math.floor(window * 0.02);
  const floored = Math.max(byPercent, RESIDENT_CHARS_FLOOR);
  return Math.min(floored, scopeCap);
}

/** 解析器：会话 ID → 作用域（宿主提供；返回 null = 该会话不注入） */
export type MemoryScopeResolver = (sessionId: string) => MemoryScope | null | undefined;
