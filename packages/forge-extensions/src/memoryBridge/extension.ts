/**
 * memoryBridge 内联扩展（P1b，契约 §3.6.3）。
 *
 * 机制：pi 的 `before_agent_start` 在每轮开始前触发，返回的 `systemPrompt`
 * **只对本轮生效**（与 `canvasHint/extension.ts:39-46` 同款）。于是每轮把该会话
 * 作用域的 `MEMORY.md` 拼进系统提示，就是「常驻记忆」。
 *
 * **解析与读盘都不在本包做**（P1b 返工后的口径）：唯一来源是 `@forge/core` 的
 * `MemoryStore.read(scope)` —— 它用 `memoryFormat.parseMemoryFile` 解析，返回
 * `entries`（正文已剥 `- ` 前缀与行尾元数据）、`mtimeMs`、`chars`、`cap`。
 * 本包此前自带一份只读 Markdown 解析子集，与 P1a 的旧/新混合格式边界不一致
 * （旧段会吞掉后续新条目），已删除。
 *
 * 三条硬约束（契约定的，别改）：
 * 1. **快照按会话**：同段会话内该块逐字节稳定（首字节稳定，利于 prompt 缓存）；
 *    刷新判据 = `mtimeMs` + 条目数 + 字数（任一变化即重建）。不能像 pi-memory 那样
 *    用模块级单份快照（`pi-memory/index.ts:1550-1563` 是进程级一份，多会话会串）。
 * 2. **超预算保留最新 + pinned**，块尾附「另有 N 条未注入」——不静默丢；
 *    一条都放不下时也输出该提示。
 * 3. **注入侧只读**：注入块这条链路绝不写文件。写入是 P2 的 `remember/forget/recall`
 *    工具（同一扩展内注册，走 store 的 per-scope 串行写队列）。
 */
import type { ExtensionAPI, InlineExtension } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import {
  isExpired,
  type MemoryEntry,
  type MemoryReadData,
  type MemoryResult,
  type MemoryScope,
} from '@forge/core';

import {
  computeResidentChars,
  MEMORY_SCOPE_CAPS,
  type MemoryScopeKind,
  type MemoryScopeResolver,
} from './scope.ts';

import {
  FORGET_TOOL_NAME,
  RECALL_TOOL_NAME,
  REMEMBER_TOOL_NAME,
  runForget,
  runRecall,
  runRemember,
  type MemoryToolPort,
  type MemoryToolResult,
} from './tools.ts';

// 预算计算与作用域常量是「注入块怎么算」的一部分，与注入同文件导出更顺
// （scope.ts 里定义、这里再导出，避免调用方为一个纯函数多引一个模块）。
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

/**
 * 附加系统块（P4a：群话题的管理员身份 / 群公告 / 工作目录约定）。
 *
 * `after` 决定它排在记忆块的哪一侧：
 * - 缺省 = **记忆块之前**（身份块 → 群公告）；
 * - `'memory'` = **记忆块之后**（工作目录约定）。
 * 契约 §3.4 的顺序：身份块 → 群公告 → 群记忆 → 工作目录约定。
 */
export interface SystemBlock {
  text: string;
  after?: 'memory';
}

/** 附加块来源（每轮现算的回调：群公告改了要立即生效） */
export type ExtraSystemBlocksProvider = (
  sessionId: string,
) => Promise<SystemBlock[]> | SystemBlock[];

/**
 * 记忆读取端口（结构同 P1a `MemoryStore.read`）。
 *
 * 只声明本模块用到的那一个方法：注入侧不需要写能力，声明全量接口会让
 * 「谁能传进来」变宽（例如传一个能写的 store 也通过类型检查）。
 */
export interface MemoryBridgeReader {
  read(scope: MemoryScope): Promise<MemoryResult<MemoryReadData>>;
}

/** 会话快照（key = sessionId） */
interface SessionSnapshot {
  /** 已拼好的注入块（不含 header，拼在 header 之后） */
  block: string;
  /** 快照来源的 mtimeMs（`null` = 文件不存在） */
  mtimeMs: number | null;
  /** 条目数（mtime 精度不足时兜底） */
  entryCount: number;
  /** 序列化后字数（同上） */
  chars: number;
}

/**
 * 单条记忆渲染为注入块里的一行。
 *
 * 新格式条目 `text` 不含行首 `- `（P1a 正文口径），注入时补回，保持 Markdown 列表可读；
 * 旧格式段是多行原文（`#tag` + `- 明细`），原样输出，再补前缀会破坏其排版。
 */
function renderEntry(entry: MemoryEntry): string {
  return entry.legacy ? entry.text : `- ${entry.text}`;
}

/**
 * 按预算裁剪条目：保留 pinned + 最新的，直到放不下。
 *
 * 返回 `{ body, omitted }`；`omitted > 0` 时调用方附「另有 N 条未注入」。
 * 顺序：先放 pinned（旧→新），再从新到旧填剩余预算，最后**按原顺序**输出
 * （记忆的先后顺序本身是信息，重排会误导模型）。
 */
function fitToBudget(entries: MemoryEntry[], budget: number): { body: string; omitted: number } {
  const lines = entries.map(renderEntry);
  const total = lines.reduce((sum, line) => sum + line.length + 1, 0);
  if (total <= budget) {
    return { body: lines.join('\n'), omitted: 0 };
  }

  const chosen = new Set<number>();
  let used = 0;

  // ① pinned 优先（旧→新，保留用户显式置顶的上下文）
  entries.forEach((entry, i) => {
    if (entry.pinned === undefined) return;
    const cost = (lines[i]?.length ?? 0) + 1;
    if (used + cost > budget) return;
    chosen.add(i);
    used += cost;
  });

  // ② 剩余预算给最新条目（新→旧）
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    if (chosen.has(i)) continue;
    const cost = (lines[i]?.length ?? 0) + 1;
    if (used + cost > budget) break;
    chosen.add(i);
    used += cost;
  }

  const kept = lines.filter((_, i) => chosen.has(i));
  return { body: kept.join('\n'), omitted: entries.length - kept.length };
}

/**
 * 会话级快照表。
 *
 * 做成实例（不是模块级单例）：测试要能造两个独立实例，生产里由工厂持有一份。
 * 即便生产是单例，key 也是 sessionId——同进程多会话互不串。
 */
export class MemoryBridgeStore {
  private readonly snapshots = new Map<string, SessionSnapshot>();
  private readonly reader: MemoryBridgeReader;

  constructor(reader: MemoryBridgeReader) {
    this.reader = reader;
  }

  /**
   * 取某会话的注入块（带快照）。
   *
   * @param sessionId 会话 ID（快照键）
   * @param scope 已解析的作用域
   * @param contextWindow 模型上下文窗口（决定预算）
   * @returns 注入块文本；文件不存在 / 无条目 / 读取失败返回空串
   */
  async snapshot(sessionId: string, scope: MemoryScope, contextWindow: number): Promise<string> {
    const data = await this.readOrNull(scope);
    if (data === null) {
      this.snapshots.delete(sessionId);
      return '';
    }

    const cached = this.snapshots.get(sessionId);
    if (
      cached !== undefined &&
      cached.mtimeMs === data.mtimeMs &&
      cached.entryCount === data.entries.length &&
      cached.chars === data.chars
    ) {
      return cached.block;
    }

    // 预算：窗口 × 2%（下限 4000）与作用域 cap 取小；cap 由 store 给出（同源）
    const scopeCap = data.cap > 0 ? data.cap : MEMORY_SCOPE_CAPS[scope.kind];
    const budget = computeResidentChars(contextWindow, scopeCap);
    // 过期条目直接不注入（契约 §3.6.2：第一版只过滤，不清理文件）
    const entries = data.entries.filter((entry) => !isExpired(entry));
    const { body, omitted } = fitToBudget(entries, budget);
    // 一条都放不下（例如单条就超预算）也要给出提示：静默返回空块会让用户
    // 以为「记忆里没东西」，实际是超预算被截掉了。
    const hint = `（另有 ${omitted} 条未注入，可用 recall 查询）`;
    const block = body === '' ? (omitted > 0 ? hint : '') : omitted > 0 ? `${body}\n${hint}` : body;
    if (block === '') {
      this.snapshots.delete(sessionId);
      return '';
    }
    this.snapshots.set(sessionId, {
      block,
      mtimeMs: data.mtimeMs,
      entryCount: data.entries.length,
      chars: data.chars,
    });
    return block;
  }

  /** 丢弃某会话快照（压缩后 / 会话结束时调用） */
  forget(sessionId: string): void {
    this.snapshots.delete(sessionId);
  }

  /** 读失败降级为 null（记忆不可读不该让会话起不来，契约 §5 性能/安全） */
  private async readOrNull(scope: MemoryScope): Promise<MemoryReadData | null> {
    try {
      const result = await this.reader.read(scope);
      if (!result.ok) {
        console.warn(`[memoryBridge] 读取记忆失败（${scope.kind}），本轮不注入: ${result.message}`);
        return null;
      }
      return result.data;
    } catch (err) {
      console.warn(`[memoryBridge] 读取记忆异常（${scope.kind}），本轮不注入`, err);
      return null;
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
  return [MEMORY_BLOCK_HEADER, `## ${scopeLabel(kind)}`, body].join('\n');
}

export interface ApplyMemoryBridgeOptions {
  sessionId: string;
  /** 会话 → 作用域；未提供 = 不注入（默认关闭，保旧调用兼容） */
  memoryScopeFor: MemoryScopeResolver | undefined;
  /** 模型上下文窗口（决定预算） */
  contextWindow: number;
  /** 记忆读取端口；未提供 = 不注入 */
  read: MemoryBridgeReader | undefined;
  /** 快照表（生产由工厂持有一份；测试可注入） */
  store?: MemoryBridgeStore;
  /** 附加系统块（P4a）：已解析好的块（顺序由 after 决定） */
  extraBlocks?: SystemBlock[];
}

/**
 * 本轮注入（纯函数形态，便于单测与复用）。
 *
 * 幂等：`systemPrompt` 已含 header 就原样返回。
 *
 * 块顺序：**base → 附加块(前置) → 记忆块 → 附加块(后置)**（契约 §3.4）。
 */
export async function applyMemoryBridge(
  systemPrompt: string,
  options: ApplyMemoryBridgeOptions,
): Promise<string> {
  const base = systemPrompt ?? '';
  const extra = options.extraBlocks ?? [];
  const before = extra.filter((b) => b.after !== 'memory' && b.text !== '').map((b) => b.text);
  const after = extra.filter((b) => b.after === 'memory' && b.text !== '').map((b) => b.text);
  if (options.memoryScopeFor === undefined || options.read === undefined) {
    // 没配记忆端口时也注入附加块（群话题的身份块不依赖记忆）
    if (before.length === 0 && after.length === 0) return base;
    return [base, ...before, ...after].filter((part) => part !== '').join('\n\n');
  }
  if (base.includes(MEMORY_BLOCK_HEADER)) return base;

  let scope: MemoryScope | null | undefined;
  try {
    scope = options.memoryScopeFor(options.sessionId);
  } catch (err) {
    // 解析器抛错不该让会话起不来
    console.warn(`[memoryBridge] 解析记忆作用域失败，本轮不注入: ${options.sessionId}`, err);
    return base;
  }
  if (scope === null || scope === undefined) {
    if (before.length === 0 && after.length === 0) return base;
    return [base, ...before, ...after].filter((part) => part !== '').join('\n\n');
  }

  const store = options.store ?? new MemoryBridgeStore(options.read);
  const body = await store.snapshot(options.sessionId, scope, options.contextWindow);
  const memoryPart = body === '' ? '' : buildBlock(scope.kind, body);
  return [base, ...before, memoryPart, ...after].filter((part) => part !== '').join('\n\n');
}

export interface CreateMemoryBridgeExtensionOptions {
  /** 会话 → 作用域；未提供 = 不注入 */
  scopeFor?: MemoryScopeResolver;
  /** 记忆读取端口（生产 = P1a `MemoryStore`）；未提供 = 不注入 */
  read?: MemoryBridgeReader;
  /**
   * 记忆写端口（生产 = P1a `MemoryStore`）。
   *
   * **未提供 = 不注册 `remember/forget/recall`**：写能力必须显式授予，
   * 半套配置（能注入不能写）等于模型看得到记忆却改不了，容易被误当成 bug。
   */
  write?: MemoryToolPort;
  /** 覆盖默认快照表（测试用） */
  store?: MemoryBridgeStore;
  /**
   * 附加系统块来源（P4a：群话题的管理员身份块 / 群公告 / 工作目录约定）。
   *
   * 是**回调**而不是静态数组：群公告随时可能改，静态数组会在建会话时冻结内容。
   */
  extraSystemBlocks?: ExtraSystemBlocksProvider;
}

/** 记忆工具的入参 schema（TypeBox；作用域不在入参里，服务端锁死） */
const RememberParamsSchema = Type.Object({
  text: Type.String({
    maxLength: 300,
    description:
      '要记住的那句话（单行，≤300 字）。写清楚「是谁的什么事实/偏好/规则」，别写只对当前任务有用的细节。',
  }),
  until: Type.Optional(
    Type.String({
      description: '可选：这条记忆的过期日（YYYY-MM-DD）。临时约束才填；长期事实不要填。',
    }),
  ),
});

const ForgetParamsSchema = Type.Object({
  id: Type.Optional(
    Type.String({ description: '要忘掉的那条记忆的 id（recall 的结果里带）。' }),
  ),
  text: Type.Optional(
    Type.String({ description: '要忘掉的那条记忆的正文片段（子串匹配；没有 id 时用它）。' }),
  ),
});

const RecallParamsSchema = Type.Object({
  query: Type.String({ description: '要找的记忆的关键词（子串匹配）。' }),
  limit: Type.Optional(Type.Number({ minimum: 1, maximum: 20, description: '最多返回几条（默认 20）。' })),
});

/**
 * 注册 `remember` / `forget` / `recall` 三个工具。
 *
 * 作用域由**宿主**按当前会话推导（`scopeFor`），入参里没有 scope 字段 —— 模型
 * 只能写自己当前会话的那一层（普通会话=user / Bot 单聊=bot / 群话题=group）。
 */
function registerMemoryTools(pi: ExtensionAPI, options: CreateMemoryBridgeExtensionOptions): void {
  const scopeFor = options.scopeFor;
  const memory = options.write;
  if (scopeFor === undefined || memory === undefined) return;
  const deps = { scopeFor, memory };
  const sessionIdOf = (ctx: { sessionManager: { getSessionId(): string } }): string =>
    ctx.sessionManager.getSessionId();

  pi.registerTool({
    name: REMEMBER_TOOL_NAME,
    label: 'Remember',
    description: `把一条长期该记住的事写进当前会话的记忆（用户层 / Bot 层 / 群层由系统按当前会话决定，不能指定）。

用于：用户的长期偏好、硬性约束、明确要求「以后都这样」的事。只记长期有效的，别记只对当前任务有用的细节、代码库里现成能查到的信息、或密钥口令。一条一行，≤300 字。`,
    parameters: RememberParamsSchema,
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const result: MemoryToolResult = await runRemember(deps, sessionIdOf(ctx), params);
      return result;
    },
  });

  pi.registerTool({
    name: FORGET_TOOL_NAME,
    label: 'Forget',
    description: `忘掉当前会话记忆里的一条（按 id 或正文片段）。钉扎的条目删不掉，会明确告诉你没删掉。`,
    parameters: ForgetParamsSchema,
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const result: MemoryToolResult = await runForget(deps, sessionIdOf(ctx), params);
      return result;
    },
  });

  pi.registerTool({
    name: RECALL_TOOL_NAME,
    label: 'Recall',
    description: `在当前会话的记忆里按关键词找条目（子串匹配，最多 20 条）。返回带 id，可用于 forget 或 change。`,
    parameters: RecallParamsSchema,
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const result: MemoryToolResult = await runRecall(deps, sessionIdOf(ctx), params);
      return result;
    },
  });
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
  // 快照表：注入的 store 优先（测试）；否则用注入的 read 造一个；都没有 = 不注入
  const store =
    options.store ??
    (options.read === undefined ? undefined : new MemoryBridgeStore(options.read));
  return {
    name: 'forge-memory-bridge',
    factory: (pi: ExtensionAPI) => {
      // 记忆写工具（P2）：写端口与作用域解析器都齐了才注册
      registerMemoryTools(pi, options);
      pi.on('before_agent_start', async (event, ctx) => {
        if (event.messageType !== 'user') return {};
        const sessionId = ctx.sessionManager.getSessionId();
        // 附加块每轮现算（P4a：群公告改了要立即生效）
        let extraBlocks: SystemBlock[] = [];
        if (options.extraSystemBlocks !== undefined) {
          try {
            extraBlocks = await options.extraSystemBlocks(sessionId);
          } catch (err) {
            console.warn(`[memoryBridge] 附加系统块获取失败，本轮不注入`, err);
            extraBlocks = [];
          }
        }
        if (store === undefined && extraBlocks.length === 0) return {};
        const next = await applyMemoryBridge(event.systemPrompt, {
          sessionId,
          memoryScopeFor: options.scopeFor,
          contextWindow: ctx.model?.contextWindow ?? 0,
          read: options.read,
          store,
          extraBlocks,
        });
        if (next === event.systemPrompt) return {};
        return { systemPrompt: next };
      });
      // compaction 后丢掉本会话快照：让压缩后的第一轮重新读一次，
      // 覆盖「压缩期间记忆文件被侧栏改了」的窗口（mtime 判据本会兜住，
      // 但压缩是显式边界，多一次读的代价可忽略）。
      pi.on('session_compact', (_event, ctx) => {
        store?.forget(ctx.sessionManager.getSessionId());
      });
    },
  };
}
