/**
 * 记忆作用域与注入预算（P1b，契约 §1.3 / §3.6.1 / §3.6.3）。
 *
 * **作用域类型与上限都不在本包定义**：唯一来源是 `@forge/core` 的 `MemoryScope` /
 * `MemoryStore.read()`（它返回 `cap`）。本包只保留两件自己的事：
 * - 注入预算公式 `residentChars = clamp(2% × 窗口, 4000, scopeCap)`（契约 §3.6.3）；
 * - 会话 → 作用域的解析器类型（解析实现由宿主注入，见下）。
 *
 * 为什么 scope 由宿主解析而不是扩展自己读 store：扩展跑在 pi 的会话里，拿不到 forge 的
 * `SessionRecord`；而 scope 一旦能从模型输入推导，模型就能借 prompt 注入别的会话的记忆
 * （跨会话越权）。故 `sessionId → scope` 只能由宿主（`createForgeCore`，经 P1a
 * `MemoryService.resolveScope`）提供。
 */
import { MEMORY_LIMITS, type MemoryScope, type MemoryScopeKind } from '@forge/core';

export type { MemoryScope, MemoryScopeKind } from '@forge/core';

/**
 * 各作用域字数上限（契约 §3.6.1 表）。
 *
 * 直接引用 `@forge/core` 的 `MEMORY_LIMITS`，不在本包写第二份常量：
 * user 32000 / bot 8000 / group 12000。实际注入时用的是 `MemoryStore.read()` 返回的
 * `cap`（同源），本表只用于「读取失败时的兜底」与测试断言。
 */
export const MEMORY_SCOPE_CAPS: Readonly<Record<MemoryScopeKind, number>> = {
  user: MEMORY_LIMITS.user,
  bot: MEMORY_LIMITS.bot,
  group: MEMORY_LIMITS.group,
};

/**
 * 注入块的字数下限（契约 §3.6.3）。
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
