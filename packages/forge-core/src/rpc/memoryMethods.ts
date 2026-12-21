/**
 * 记忆 RPC 方法层（契约 §2.1）。
 *
 * 职责：把 MemoryService 包装成传输无关的方法映射（method -> handler），统一返回
 * `{ code, message, data }` 信封，与 projectMethods / sessionMethods 同款。纯 Node。
 *
 * 方法：
 * - `memory/read`      sessionId                      → { text, mtime, chars, cap, scope }
 * - `memory/write`     sessionId, text, mtime?        → 同上（全量覆盖，mtime 不符 1009）
 * - `memory/append`    sessionId, text                → 追加一条（满额移最旧到 earlier.md）
 * - `memory/remove`    sessionId, id | substring      → 删除条目（pinned 不可删）
 * - `memory/recall`    sessionId, query, limit?       → { entries, total, scope }
 * - `bot/getMemory` / `bot/saveMemory`                botId, text?（侧栏别名转发）
 * - `group/getMemory` / `group/saveMemory`            groupId, text?（侧栏别名转发）
 * - `memory/listLegacy`                               → { items } 旧记忆只读列表（P3c）
 * - `memory/readLegacy`    path                       → { path, text, mtime, size }（只读，512KB 上限）
 * - `memory/getSettings`                              → { autoReview }
 * - `memory/setSettings`   autoReview                 → { autoReview }（即时生效）
 *
 * 错误码：1001 参数 / 1002 会话或作用域不存在 / 1008 超字数 / 1009 文件已被外部改动。
 * 作用域由服务端按 sessionId 锁死，入参**不接受** scope（安全边界，契约 §3.6.4）。
 */

import type { MemoryEntry } from '../memory/memoryFormat.ts';
import {
  LEGACY_MEMORY_MAX_BYTES,
  listLegacyMemory,
  readLegacyMemory,
} from '../memory/legacyMemory.ts';
import type {
  MemoryReadData,
  MemoryScope,
  MemoryWriteData,
} from '../memory/memoryStore.ts';
import type { MemoryService } from '../memory/memoryService.ts';
import type { RpcResult } from './projectMethods.ts';

/** 成功信封 */
function ok<T>(data: T): RpcResult<T> {
  return { code: 0, message: 'success', data };
}

/** 失败信封（data 恒为 null） */
function fail(code: number, message: string): RpcResult<null> {
  return { code, message, data: null };
}

/** params 是否为普通对象 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** 取非空字符串参数；缺失/非字符串/空白返回 null */
function requireString(params: unknown, key: string): string | null {
  if (!isRecord(params)) return null;
  const value = params[key];
  if (typeof value !== 'string' || value.trim() === '') return null;
  return value;
}

/** 取可选字符串参数（允许空串：全量覆盖清空记忆） */
function optionalString(params: unknown, key: string): string | null {
  if (!isRecord(params)) return null;
  const value = params[key];
  return typeof value === 'string' ? value : null;
}

/** 取可选数值参数 */
function optionalNumber(params: unknown, key: string): number | null {
  if (!isRecord(params)) return null;
  const value = params[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** 记忆 RPC 的可选装配（P3c 新增入口） */
export interface MemoryApiDeps {
  /** `<userData>` 根：旧记忆只读入口从 `<userData>/agent/memory` 起 */
  userDataDir?: string;
  /** 自动复盘开关（生产 = forge-store settings + MemoryReview 即时生效） */
  autoReview?: {
    get(): boolean;
    set(enabled: boolean): void;
  };
}

/** RPC 回传的读取视图（契约字段名 `mtime`） */
interface MemoryView {
  text: string;
  mtime: number | null;
  chars: number;
  cap: number;
  scope: MemoryScope;
  entries?: MemoryEntry[];
  moved?: number;
}

/** 读取/写入结果 → RPC 视图 */
function toView(data: MemoryReadData | MemoryWriteData, scope: MemoryScope): MemoryView {
  const view: MemoryView = {
    text: data.text,
    mtime: data.mtimeMs,
    chars: data.chars,
    cap: data.cap,
    scope,
  };
  if ('moved' in data) view.moved = data.moved;
  return view;
}

/** 记忆 RPC 方法层 */
export class MemoryApi {
  /** 方法映射：方法名 -> handler(params) -> 统一信封 */
  readonly methods: Record<string, (params: unknown) => Promise<RpcResult>>;
  private readonly service: MemoryService;
  private readonly deps: MemoryApiDeps;

  constructor(service: MemoryService, deps: MemoryApiDeps = {}) {
    this.service = service;
    this.deps = deps;
    this.methods = {
      'memory/read': (params) => this.read(params),
      'memory/write': (params) => this.write(params),
      'memory/append': (params) => this.append(params),
      'memory/remove': (params) => this.remove(params),
      'memory/recall': (params) => this.recall(params),
      'bot/getMemory': (params) => this.readBot(params),
      'bot/saveMemory': (params) => this.writeBot(params),
      'group/getMemory': (params) => this.readGroup(params),
      'group/saveMemory': (params) => this.writeGroup(params),
      'memory/listLegacy': (params) => this.listLegacy(params),
      'memory/readLegacy': (params) => this.readLegacy(params),
      'memory/getSettings': (params) => this.getSettings(params),
      'memory/setSettings': (params) => this.setSettings(params),
    };
  }

  /** 通用调用包装：结果映射为信封；意外异常捕获为 5000 */
  private async call<T>(
    method: string,
    fn: () => Promise<{ ok: true; data: T } | { ok: false; code: number; message: string }>,
  ): Promise<RpcResult> {
    try {
      const result = await fn();
      if (result.ok) return ok(result.data);
      return fail(result.code, result.message);
    } catch (err) {
      console.error(`[${method}] internal error`, err);
      return fail(5000, 'internal error');
    }
  }

  /** memory/read：按会话读取记忆 */
  private read(params: unknown): Promise<RpcResult> {
    const sessionId = requireString(params, 'sessionId');
    if (sessionId === null) return Promise.resolve(fail(1001, '参数错误：sessionId 必须为非空字符串'));
    return this.call('memory/read', async () => {
      const result = await this.service.readSession(sessionId);
      if (!result.ok) return result;
      return { ok: true as const, data: toView(result.data, result.data.scope) };
    });
  }

  /** memory/write：按会话全量覆盖（mtime 不符返回 1009） */
  private write(params: unknown): Promise<RpcResult> {
    const sessionId = requireString(params, 'sessionId');
    if (sessionId === null) return Promise.resolve(fail(1001, '参数错误：sessionId 必须为非空字符串'));
    const text = optionalString(params, 'text');
    if (text === null) return Promise.resolve(fail(1001, '参数错误：text 必须为字符串'));
    const mtime = optionalNumber(params, 'mtime');
    return this.call('memory/write', async () => {
      const result = await this.service.writeSession(sessionId, text, mtime);
      if (!result.ok) return result;
      return { ok: true as const, data: toView(result.data, result.data.scope) };
    });
  }

  /** memory/append：按会话追加一条 */
  private append(params: unknown): Promise<RpcResult> {
    const sessionId = requireString(params, 'sessionId');
    if (sessionId === null) return Promise.resolve(fail(1001, '参数错误：sessionId 必须为非空字符串'));
    const text = requireString(params, 'text');
    if (text === null) return Promise.resolve(fail(1001, '参数错误：text 必须为非空字符串'));
    return this.call('memory/append', async () => {
      const result = await this.service.appendSession(sessionId, {
        text,
        source: 'user',
        pinned: isRecord(params) && params.pinned === 'user' ? 'user' : undefined,
        until: isRecord(params) && typeof params.until === 'string' ? params.until : undefined,
      });
      if (!result.ok) return result;
      return { ok: true as const, data: toView(result.data, result.data.scope) };
    });
  }

  /** memory/remove：按 id 或正文子串删除（pinned 不可删） */
  private remove(params: unknown): Promise<RpcResult> {
    const sessionId = requireString(params, 'sessionId');
    if (sessionId === null) return Promise.resolve(fail(1001, '参数错误：sessionId 必须为非空字符串'));
    const id = isRecord(params) && typeof params.id === 'string' ? params.id : undefined;
    const substring =
      isRecord(params) && typeof params.substring === 'string' ? params.substring : undefined;
    if ((id ?? '') === '' && (substring ?? '') === '') {
      return Promise.resolve(fail(1001, '参数错误：需要 id 或 substring'));
    }
    return this.call('memory/remove', async () => {
      const result = await this.service.removeSession(sessionId, { id, substring });
      if (!result.ok) return result;
      return { ok: true as const, data: toView(result.data, result.data.scope) };
    });
  }

  /** memory/recall：正文子串召回（≤20 条） */
  private recall(params: unknown): Promise<RpcResult> {
    const sessionId = requireString(params, 'sessionId');
    if (sessionId === null) return Promise.resolve(fail(1001, '参数错误：sessionId 必须为非空字符串'));
    const query = requireString(params, 'query');
    if (query === null) return Promise.resolve(fail(1001, '参数错误：query 必须为非空字符串'));
    const limit = optionalNumber(params, 'limit') ?? undefined;
    return this.call('memory/recall', async () => {
      const result = await this.service.recallSession(sessionId, query, limit);
      if (!result.ok) return result;
      return {
        ok: true as const,
        data: { entries: result.data.entries, total: result.data.total, scope: result.data.scope },
      };
    });
  }

  /** bot/getMemory：Bot 侧栏读取 */
  private readBot(params: unknown): Promise<RpcResult> {
    const botId = requireString(params, 'botId');
    if (botId === null) return Promise.resolve(fail(1001, '参数错误：botId 必须为非空字符串'));
    return this.call('bot/getMemory', async () => {
      const result = await this.service.readBot(botId);
      if (!result.ok) return result;
      return { ok: true as const, data: toView(result.data, result.data.scope) };
    });
  }

  /** bot/saveMemory：Bot 侧栏全量覆盖 */
  private writeBot(params: unknown): Promise<RpcResult> {
    const botId = requireString(params, 'botId');
    if (botId === null) return Promise.resolve(fail(1001, '参数错误：botId 必须为非空字符串'));
    const text = optionalString(params, 'text');
    if (text === null) return Promise.resolve(fail(1001, '参数错误：text 必须为字符串'));
    const mtime = optionalNumber(params, 'mtime');
    return this.call('bot/saveMemory', async () => {
      const result = await this.service.writeBot(botId, text, mtime);
      if (!result.ok) return result;
      return { ok: true as const, data: toView(result.data, result.data.scope) };
    });
  }

  /** group/getMemory：群侧栏读取（按群不按话题） */
  private readGroup(params: unknown): Promise<RpcResult> {
    const groupId = requireString(params, 'groupId');
    if (groupId === null) return Promise.resolve(fail(1001, '参数错误：groupId 必须为非空字符串'));
    return this.call('group/getMemory', async () => {
      const result = await this.service.readGroup(groupId);
      if (!result.ok) return result;
      return { ok: true as const, data: toView(result.data, result.data.scope) };
    });
  }

  /** group/saveMemory：群侧栏全量覆盖 */
  private writeGroup(params: unknown): Promise<RpcResult> {
    const groupId = requireString(params, 'groupId');
    if (groupId === null) return Promise.resolve(fail(1001, '参数错误：groupId 必须为非空字符串'));
    const text = optionalString(params, 'text');
    if (text === null) return Promise.resolve(fail(1001, '参数错误：text 必须为字符串'));
    const mtime = optionalNumber(params, 'mtime');
    return this.call('group/saveMemory', async () => {
      const result = await this.service.writeGroup(groupId, text, mtime);
      if (!result.ok) return result;
      return { ok: true as const, data: toView(result.data, result.data.scope) };
    });
  }

  /** memory/listLegacy：旧记忆（SCRATCHPAD / daily / recovery）只读列表 */
  private listLegacy(_params: unknown): Promise<RpcResult> {
    const root = this.deps.userDataDir;
    if (root === undefined) return Promise.resolve(fail(5000, 'internal error：旧记忆入口未装配'));
    const result = listLegacyMemory(root);
    if (!result.ok) return Promise.resolve(fail(result.code, result.message));
    return Promise.resolve(ok(result.data));
  }

  /** memory/readLegacy：读一个旧记忆文件（只读、512KB 上限、白名单 + realpath） */
  private readLegacy(params: unknown): Promise<RpcResult> {
    const root = this.deps.userDataDir;
    if (root === undefined) return Promise.resolve(fail(5000, 'internal error：旧记忆入口未装配'));
    const rawPath = isRecord(params) ? params.path : undefined;
    if (typeof rawPath !== 'string' || rawPath.trim() === '') {
      return Promise.resolve(fail(1001, '参数错误：path 必须为非空字符串'));
    }
    const result = readLegacyMemory(root, rawPath);
    if (!result.ok) return Promise.resolve(fail(result.code, result.message));
    // 只读：不回传任何写入句柄，也不改文件
    return Promise.resolve(ok(result.data));
  }

  /** memory/getSettings：自动复盘开关（默认开） */
  private getSettings(_params: unknown): Promise<RpcResult> {
    const port = this.deps.autoReview;
    if (port === undefined) return Promise.resolve(fail(5000, 'internal error：设置入口未装配'));
    return Promise.resolve(ok({ autoReview: port.get() }));
  }

  /** memory/setSettings：写自动复盘开关并即时生效（非布尔 1001） */
  private setSettings(params: unknown): Promise<RpcResult> {
    const port = this.deps.autoReview;
    if (port === undefined) return Promise.resolve(fail(5000, 'internal error：设置入口未装配'));
    if (!isRecord(params) || typeof params.autoReview !== 'boolean') {
      return Promise.resolve(fail(1001, '参数错误：autoReview 必须为布尔值'));
    }
    port.set(params.autoReview);
    return Promise.resolve(ok({ autoReview: params.autoReview }));
  }
}

/**
 * 创建 MemoryApi 实例（工厂）。
 * @param service 记忆服务
 * @param deps 可选装配（旧记忆只读入口 / 自动复盘开关）
 */
export function createMemoryApi(service: MemoryService, deps: MemoryApiDeps = {}): MemoryApi {
  return new MemoryApi(service, deps);
}
