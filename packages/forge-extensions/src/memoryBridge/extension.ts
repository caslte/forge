/**
 * memoryBridge 内联扩展（P1b，契约 §3.6.3）。
 *
 * 机制：pi 的 `before_agent_start` 在每轮开始前触发，返回的 `systemPrompt`
 * **只对本轮生效**（与 `canvasHint/extension.ts:39-46` 同款）。于是每轮把该会话
 * 作用域的 `MEMORY.md` 拼进系统提示，就是「常驻记忆」。
 *
 * 三条硬约束（契约定的，别改）：
 * 1. **快照按会话**：同段会话内该块逐字节稳定（首字节稳定，利于 prompt 缓存）；
 *    刷新时机 = session_start / compaction 后 / 本会话写入 / 文件 mtime 变化。
 *    不能像 pi-memory 那样用模块级单份快照（`pi-memory/index.ts:1550-1563` 是进程级
 *    一份，同进程多会话会串）。
 * 2. **超预算保留最新 + pinned**，块尾附「另有 N 条未注入」——不静默丢。
 * 3. **只读**：本扩展绝不写文件。写入是 P2 的 `remember/forget/recall` 工具与
 *    侧栏/归档的事（契约 §3.6.4）。
 *
 * 为什么自己解析 Markdown 而不依赖 P1a 的 memoryFormat：扩展层跑在 pi 会话里，
 * 而 `@forge/core` 的 memory 模块是宿主侧代码；跨包 import 会把 core 的 Node
 * 依赖（fs 之外的东西）拖进扩展的加载期。本模块只依赖 `node:fs`，格式解析做
 * **只读的子集**（够注入即可），权威解析仍在 core 的 memoryFormat（P1a）。
 */
import fs from 'node:fs';

import type { ExtensionAPI, InlineExtension } from '@earendil-works/pi-coding-agent';

import {
  computeResidentChars,
  MEMORY_SCOPE_CAPS,
  type MemoryScope,
  type MemoryScopeKind,
  type MemoryScopeResolver,
} from './scope.ts';

// 预算计算是「注入块怎么算」的一部分，与注入同文件导出更顺（scope.ts 里定义、
// 这里再导出，避免调用方为了一个纯函数多引一个模块）。
export { computeResidentChars, MEMORY_SCOPE_CAPS } from './scope.ts';
export type { MemoryScope, MemoryScopeKind, MemoryScopeResolver } from './scope.ts';

/**
 * 注入块的开头标记。
 *
 * 幂等判据：`systemPrompt.includes(MEMORY_BLOCK_HEADER)` 就认为已拼过。
 * pi 的 `event.systemPrompt` 是「本 handler 收到的链上当前值」，正常不会跨轮累积；
 * 但这条链由第三方框架维护，累积的后果是提示词无声膨胀且不报错，一行 `includes`
 * 换掉这个可能性是划算的（与 canvasHint 同一取舍）。
 */
const MEMORY_BLOCK_HEADER = '<!-- forge-memory -->';

/** 单条记忆（只读解析结果） */
interface MemoryEntry {
  /** 原始文本（不含 id 标记以外的处理） */
  text: string;
  /** 是否 pinned（超预算时优先保留） */
  pinned: boolean;
  /** 出现顺序（越大越新） */
  index: number;
}

/** 会话快照（key = sessionId） */
interface SessionSnapshot {
  /** 已拼好的注入块（不含 header，拼在 header 之后） */
  block: string;
  /** 快照来源文件的 mtimeMs（刷新判据） */
  mtimeMs: number;
  /** 快照来源文件大小（mtime 精度不足时兜底） */
  size: number;
}

/**
 * 解析 MEMORY.md 为条目列表（只读子集）。
 *
 * 兼容两种形态（契约 §3.6.2）：
 * - 新格式：`- 正文 [id: …; pinned: user]`，一行一条；
 * - 旧格式：`<!-- ts [sid] -->` 分段 + 段内 `#tag` 行 + `- ` 明细行，**整段算一条**
 *   （旧文件 28 段 / 188 明细，按段保留才不把一条拆成十几条）。
 */
function parseEntries(content: string): MemoryEntry[] {
  const entries: MemoryEntry[] = [];
  const lines = content.split(/\r?\n/);
  let index = 0;

  // 旧格式分段：遇到 `<!-- ... -->` 就把上一段收尾
  let legacyBuffer: string[] = [];
  const flushLegacy = (): void => {
    if (legacyBuffer.length === 0) return;
    const text = legacyBuffer.join('\n').trim();
    if (text !== '') {
      entries.push({ text, pinned: hasPinnedMarker(text), index: index++ });
    }
    legacyBuffer = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^<!--.*-->$/.test(trimmed)) {
      flushLegacy();
      continue;
    }
    if (trimmed === '') {
      // 空行在旧格式段内保留（段内换行有意义），但段首尾会被 trim 掉
      if (legacyBuffer.length > 0) legacyBuffer.push('');
      continue;
    }
    if (trimmed.startsWith('- ')) {
      // `- ` 行：新格式是独立条目；旧格式段内是明细行。
      // 判据看当前是否在旧格式段里（legacyBuffer 非空）——旧文件里 `- ` 明细
      // 一定跟在自己的 `#tag` 行后面。
      if (legacyBuffer.length > 0) {
        legacyBuffer.push(trimmed);
        continue;
      }
      entries.push({ text: trimmed, pinned: hasPinnedMarker(trimmed), index: index++ });
      continue;
    }
    // 其它行（`#tag` / 正文）：归入当前旧格式段
    legacyBuffer.push(trimmed);
  }
  flushLegacy();
  return entries;
}

/** 条目是否 pinned（`pinned: user` / `pinned: true` / `pinned`） */
function hasPinnedMarker(text: string): boolean {
  return /pinned\s*:\s*(?:user|true|1)\b/.test(text) || /\bpinned\b(?!\s*:)/.test(text);
}

/**
 * 按预算裁剪条目：保留 pinned + 最新的，直到放不下。
 *
 * 返回 `{ body, omitted }`；`omitted > 0` 时调用方附「另有 N 条未注入」。
 * 顺序：先放 pinned（旧→新），再从新到旧填剩余预算，最后**按原顺序**输出
 * （记忆的先后顺序本身是信息，重排会误导模型）。
 */
function fitToBudget(entries: MemoryEntry[], budget: number): { body: string; omitted: number } {
  const total = entries.reduce((sum, e) => sum + e.text.length + 1, 0);
  if (total <= budget) {
    return { body: entries.map((e) => e.text).join('\n'), omitted: 0 };
  }

  const chosen = new Set<number>();
  let used = 0;

  // ① pinned 优先（旧→新，保留用户显式置顶的上下文）
  for (const entry of entries) {
    if (!entry.pinned) continue;
    const cost = entry.text.length + 1;
    if (used + cost > budget) break;
    chosen.add(entry.index);
    used += cost;
  }

  // ② 剩余预算给最新条目（新→旧）
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    if (entry === undefined || chosen.has(entry.index)) continue;
    const cost = entry.text.length + 1;
    if (used + cost > budget) break;
    chosen.add(entry.index);
    used += cost;
  }

  const kept = entries.filter((e) => chosen.has(e.index));
  return {
    body: kept.map((e) => e.text).join('\n'),
    omitted: entries.length - kept.length,
  };
}

/**
 * 会话级快照表。
 *
 * 做成实例（不是模块级单例）：测试要能造两个独立实例，生产里由工厂持有一份。
 * 即便生产是单例，key 也是 sessionId——同进程多会话互不串。
 */
export class MemoryBridgeStore {
  private readonly snapshots = new Map<string, SessionSnapshot>();

  /**
   * 取某会话的注入块（带快照）。
   *
   * @param sessionId 会话 ID（快照键）
   * @param scope 已解析的作用域
   * @param contextWindow 模型上下文窗口（决定预算）
   * @returns 注入块文本；文件不存在/空文件返回空串
   */
  snapshot(sessionId: string, scope: MemoryScope, contextWindow: number): string {
    const stat = this.statOrNull(scope.file);
    if (stat === null) {
      // 文件不存在：删快照（否则文件后来出现时不刷新），返回空块
      this.snapshots.delete(sessionId);
      return '';
    }

    const cached = this.snapshots.get(sessionId);
    if (
      cached !== undefined &&
      cached.mtimeMs === stat.mtimeMs &&
      cached.size === stat.size
    ) {
      return cached.block;
    }

    const raw = this.readOrEmpty(scope.file);
    const budget = computeResidentChars(contextWindow, MEMORY_SCOPE_CAPS[scope.kind]);
    const { body, omitted } = fitToBudget(parseEntries(raw), budget);
    if (body === '') {
      this.snapshots.delete(sessionId);
      return '';
    }
    const block =
      omitted > 0
        ? `${body}\n（另有 ${omitted} 条未注入，可用 recall 查询）`
        : body;
    this.snapshots.set(sessionId, { block, mtimeMs: stat.mtimeMs, size: stat.size });
    return block;
  }

  /** 丢弃某会话快照（会话结束时调用；不调用也只是多占一点内存） */
  forget(sessionId: string): void {
    this.snapshots.delete(sessionId);
  }

  /** 直接读文件（绕过快照；供测试与将来「立即刷新」用） */
  read(scope: MemoryScope, contextWindow: number): string {
    return this.snapshot(`__direct__:${scope.file}`, scope, contextWindow);
  }

  private statOrNull(file: string): { mtimeMs: number; size: number } | null {
    try {
      const stat = fs.statSync(file);
      return { mtimeMs: stat.mtimeMs, size: stat.size };
    } catch {
      return null;
    }
  }

  private readOrEmpty(file: string): string {
    try {
      return fs.readFileSync(file, 'utf8');
    } catch (err) {
      // 读失败降级为空块：记忆不可读不该让会话起不来（契约 §5 性能/安全）
      console.warn(`[memoryBridge] 读取记忆文件失败，本轮不注入: ${file}`, err);
      return '';
    }
  }
}

/** 作用域的中文标签（注入块抬头用） */
function scopeLabel(kind: MemoryScopeKind): string {
  if (kind === 'user') return '我的长期记忆';
  if (kind === 'bot') return 'Bot 私有记忆';
  return '群共享记忆';
}

/** 拼注入块（header + 标签 + 正文） */
function buildBlock(kind: MemoryScopeKind, body: string): string {
  return [
    MEMORY_BLOCK_HEADER,
    `## ${scopeLabel(kind)}`,
    body,
  ].join('\n');
}

export interface ApplyMemoryBridgeOptions {
  sessionId: string;
  /** 会话 → 作用域；未提供 = 不注入（默认关闭，保旧调用兼容） */
  memoryScopeFor: MemoryScopeResolver | undefined;
  /** 模型上下文窗口（决定预算） */
  contextWindow: number;
  /** 快照表（生产由工厂持有一份；测试可注入） */
  store?: MemoryBridgeStore;
}

/**
 * 本轮注入（纯函数形态，便于单测与复用）。
 *
 * 幂等：`systemPrompt` 已含 header 就原样返回。
 */
export function applyMemoryBridge(
  systemPrompt: string,
  options: ApplyMemoryBridgeOptions,
): string {
  const base = systemPrompt ?? '';
  if (options.memoryScopeFor === undefined) return base;
  if (base.includes(MEMORY_BLOCK_HEADER)) return base;

  let scope: MemoryScope | null | undefined;
  try {
    scope = options.memoryScopeFor(options.sessionId);
  } catch (err) {
    // 解析器抛错不该让会话起不来
    console.warn(`[memoryBridge] 解析记忆作用域失败，本轮不注入: ${options.sessionId}`, err);
    return base;
  }
  if (scope === null || scope === undefined) return base;

  const store = options.store ?? defaultStore;
  const body = store.snapshot(options.sessionId, scope, options.contextWindow);
  if (body === '') return base;
  return `${base}\n\n${buildBlock(scope.kind, body)}`;
}

/** 生产用的默认快照表（同进程所有会话共用一份，按 sessionId 隔离） */
const defaultStore = new MemoryBridgeStore();

export interface CreateMemoryBridgeExtensionOptions {
  /** 会话 → 作用域；未提供 = 不注入 */
  scopeFor?: MemoryScopeResolver;
  /** 覆盖默认快照表（测试用） */
  store?: MemoryBridgeStore;
}

/**
 * InlineExtension 形态（`DefaultResourceLoaderOptions.extensionFactories` 直装）。
 *
 * 注意 `event.messageType !== 'user'` 时原样放过：custom 轮次（`pi.sendMessage`
 * 带 `triggerTurn`）是内部续跑，不是用户提问，注入记忆只会白烧 token。
 */
export function createMemoryBridgeExtension(
  options: CreateMemoryBridgeExtensionOptions = {},
): InlineExtension {
  const store = options.store ?? defaultStore;
  return {
    name: 'forge-memory-bridge',
    factory: (pi: ExtensionAPI) => {
      pi.on('before_agent_start', (event, ctx) => {
        if (event.messageType !== 'user') return {};
        const contextWindow = ctx.model?.contextWindow ?? 0;
        const sessionId = ctx.sessionManager.getSessionId();
        const next = applyMemoryBridge(event.systemPrompt, {
          sessionId,
          memoryScopeFor: options.scopeFor,
          contextWindow,
          store,
        });
        if (next === event.systemPrompt) return {};
        return { systemPrompt: next };
      });
      // compaction 后丢掉本会话快照：压缩会改上下文，但**记忆文件没变**，
      // 快照本来可复用；这里清掉是为了让「压缩后的第一轮」重新 stat 一次，
      // 覆盖「压缩期间文件被侧栏改了」的窗口（mtime 判据本会兜住，但压缩是
      // 显式边界，多一次 stat 的代价可忽略）。
      pi.on('session_compact', (_event, ctx) => {
        store.forget(ctx.sessionManager.getSessionId());
      });
    },
  };
}
