/**
 * 记忆写工具：`remember` / `forget` / `recall`（契约 §3.6.4）。
 *
 * **作用域锁死**（安全边界，不是提示词约定）：工具入参**不接受** scope，作用域只能
 * 由宿主按当前会话推导（普通会话=user / Bot 单聊=bot / 群话题=group）。模型因此
 * 跨不了 Bot、跨不了群 —— 这是服务端行为，不是靠提示词请求模型自觉。
 *
 * 工具名不带 `memory_` 前缀：旧的 pi-memory 同名工具在 P3 前仍在（名字不冲突，
 * 但别混用；P3 会清掉旧插件）。
 *
 * 成员子代理禁用这三个工具（契约 §3.6.4）：子代理跑在自己的 loader 里，forge 的
 * `extensionsOverride` 对它不生效 —— 第一版靠「成员 spawn 提示不授予写权限」与
 * `exclude_extensions` 兜底，见 P2b 交付说明。
 */

import { MEMORY_LIMITS, type MemoryEntry, type MemoryResult, type MemoryScope, type MemoryWriteData } from '@forge/core';

/** 工具名（与 pi-memory 的旧工具名不冲突） */
export const REMEMBER_TOOL_NAME = 'remember';
export const FORGET_TOOL_NAME = 'forget';
export const RECALL_TOOL_NAME = 'recall';

/** 会话 → 作用域（宿主提供；null = 该会话没有记忆作用域） */
export type MemoryToolScopeResolver = (sessionId: string) => MemoryScope | null | undefined;

/** 记忆写端口（`MemoryStore` 结构兼容；只暴露工具要用的三个方法） */
export interface MemoryToolPort {
  append(
    scope: MemoryScope,
    input: { text: string; source: 'user' | 'bot'; by?: string; until?: string },
  ): Promise<MemoryResult<MemoryWriteData>>;
  remove(
    scope: MemoryScope,
    selector: { id?: string; substring?: string },
  ): Promise<MemoryResult<MemoryWriteData>>;
  recall(
    scope: MemoryScope,
    query: string,
    limit?: number,
  ): Promise<MemoryResult<{ entries: MemoryEntry[]; total: number }>>;
}

/** 工具依赖 */
export interface MemoryToolDeps {
  /** 会话 → 作用域 */
  scopeFor: MemoryToolScopeResolver;
  /** 记忆写端口 */
  memory: MemoryToolPort;
}

/** 工具结果（与 pi 的 `AgentToolResult` 结构兼容） */
export interface MemoryToolResult {
  content: Array<{ type: 'text'; text: string }>;
  details: Record<string, unknown>;
}

/** remember 入参 */
export interface RememberParams {
  text: string;
  until?: string;
}

/** forget 入参 */
export interface ForgetParams {
  id?: string;
  text?: string;
}

/** recall 入参 */
export interface RecallParams {
  query: string;
  limit?: number;
}

/** 作用域 → 条目来源标签（user 层的模型写入记 user；bot/group 层记 bot） */
function sourceOf(scope: MemoryScope): 'user' | 'bot' {
  return scope.kind === 'user' ? 'user' : 'bot';
}

/** 作用域 → 写入者（bot 层写 botId；user/group 层不写） */
function byOf(scope: MemoryScope): string | undefined {
  return scope.kind === 'bot' ? scope.botId : undefined;
}

/** 失败结果 */
function fail(message: string, details: Record<string, unknown> = {}): MemoryToolResult {
  return { content: [{ type: 'text', text: message }], details: { ...details, error: message } };
}

/**
 * 记一条记忆。
 *
 * 满额不拒绝：store 会把最旧的非钉扎条目移到 `earlier.md`（契约 §3.6.4「不拒绝」）。
 * 模型**不能**给自己钉扎 —— 钉扎是用户的动作。
 */
export async function runRemember(
  deps: MemoryToolDeps,
  sessionId: string,
  params: RememberParams,
): Promise<MemoryToolResult> {
  const scope = deps.scopeFor(sessionId);
  if (scope === null || scope === undefined) {
    return fail('本会话没有可写的记忆作用域。');
  }
  const text = (params.text ?? '').trim();
  if (text === '') {
    return fail('要记的内容不能为空。');
  }
  if (text.includes('\n') || text.includes('\r')) {
    return fail('单条记忆不支持换行，请拆成多条分别记录。');
  }
  if (text.length > MEMORY_LIMITS.entry) {
    return fail(`单条记忆超出 ${MEMORY_LIMITS.entry} 字上限（当前 ${text.length} 字），请写短一点或拆成多条。`);
  }
  const result = await deps.memory.append(scope, {
    text,
    source: sourceOf(scope),
    ...(byOf(scope) !== undefined ? { by: byOf(scope) } : {}),
    ...(typeof params.until === 'string' && params.until.trim() !== '' ? { until: params.until.trim() } : {}),
  });
  if (!result.ok) {
    return fail(`记不下来：${result.message}`);
  }
  const moved = result.data.moved ?? 0;
  return {
    content: [
      {
        type: 'text',
        text:
          moved > 0
            ? `已记住（${text.length} 字）。记忆已满，最旧的 ${moved} 条被移到留档文件。`
            : `已记住（${text.length} 字）。`,
      },
    ],
    details: { ok: true, chars: result.data.chars, moved, cap: result.data.cap },
  };
}

/** 忘掉一条记忆（按 id 或正文子串；钉扎的条目删不掉） */
export async function runForget(
  deps: MemoryToolDeps,
  sessionId: string,
  params: ForgetParams,
): Promise<MemoryToolResult> {
  const scope = deps.scopeFor(sessionId);
  if (scope === null || scope === undefined) {
    return fail('本会话没有可写的记忆作用域。');
  }
  const id = typeof params.id === 'string' ? params.id.trim() : '';
  const text = typeof params.text === 'string' ? params.text.trim() : '';
  if (id === '' && text === '') {
    return fail('要给条目的 id，或给出要忘掉的那段文字。');
  }
  const result = await deps.memory.remove(scope, {
    ...(id !== '' ? { id } : {}),
    ...(text !== '' ? { substring: text } : {}),
  });
  if (!result.ok) {
    return fail(`没忘掉：${result.message}`);
  }
  const before = result.data.entries.length;
  return {
    content: [{ type: 'text', text: '已忘掉。' }],
    details: { ok: true, remaining: before },
  };
}

/** 召回记忆（正文子串匹配，最多 20 条） */
export async function runRecall(
  deps: MemoryToolDeps,
  sessionId: string,
  params: RecallParams,
): Promise<MemoryToolResult> {
  const scope = deps.scopeFor(sessionId);
  if (scope === null || scope === undefined) {
    return fail('本会话没有可读的记忆作用域。');
  }
  const query = (params.query ?? '').trim();
  if (query === '') {
    return fail('要找什么？给一段关键词。');
  }
  const result = await deps.memory.recall(scope, query, params.limit);
  if (!result.ok) {
    return fail(`没找到：${result.message}`);
  }
  const entries = result.data.entries;
  if (entries.length === 0) {
    return {
      content: [{ type: 'text', text: `没有匹配「${query}」的记忆。` }],
      details: { ok: true, total: 0, entries: [] },
    };
  }
  return {
    content: [
      {
        type: 'text',
        text: entries.map((entry) => `- [${entry.id}] ${entry.text}`).join('\n'),
      },
    ],
    details: {
      ok: true,
      total: result.data.total,
      entries: entries.map((entry) => ({ id: entry.id, text: entry.text })),
    },
  };
}
