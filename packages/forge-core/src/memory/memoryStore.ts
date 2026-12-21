/**
 * 记忆存储（契约 §1.3 / §3.6.3 / §3.6.4）。
 *
 * 职责：三作用域 `MEMORY.md` 的读写、字数上限与满额溢流、`mtime` 冲突检测、
 * **per-scope 串行写队列**（读-改-写原子）。纯 Node，不 import Electron / pi。
 *
 * 路径（唯一权威是文件，不建表）：
 * - user  ：`<userData>/agent/memory/MEMORY.md`（原地沿用旧文件）
 * - bot   ：`<userData>/memory/bots/<botId>/MEMORY.md`
 * - group ：`<userData>/memory/groups/<groupId>/MEMORY.md`（按群不按话题）
 * - 溢流  ：同目录 `earlier.md`（满额时移出的最旧非 pinned 条目）
 *
 * 错误码（契约 §2.1）：1001 参数 / 1002 作用域不存在或未匹配到条目 /
 * 1008 超字数 / 1009 文件已被外部改动。
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  MEMORY_LIMITS,
  createEntry,
  isExpired,
  matchEntry,
  parseMemoryFile,
  serializeEntry,
  serializeMemoryFile,
  stripBulletPrefix,
  textChars,
  totalChars,
  type MemoryEntry,
  type MemorySource,
} from './memoryFormat.ts';

/** 作用域 */
export type MemoryScope =
  | { kind: 'user' }
  | { kind: 'bot'; botId: string }
  | { kind: 'group'; groupId: string };

/** 作用域种类 */
export type MemoryScopeKind = MemoryScope['kind'];

/** 判别联合结果（错误码与 RPC 信封一致） */
export type MemoryResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: number; message: string };

/** 读取结果 */
export interface MemoryReadData {
  /** 原始文件全文（文件不存在为空串） */
  text: string;
  entries: MemoryEntry[];
  /** 序列化后总字数（上限计量口径） */
  chars: number;
  /** 文件 mtime（毫秒）；文件不存在为 null */
  mtimeMs: number | null;
  /** 记忆文件绝对路径（仅供日志/诊断，RPC 不回传） */
  filePath: string;
  /** 作用域上限 */
  cap: number;
}

/** 写入结果 */
export interface MemoryWriteData extends MemoryReadData {
  /** 本次写入额外移出到 earlier.md 的条目数 */
  moved: number;
}

/** 写入/删除时可选的并发与元数据 */
export interface MemoryWriteOptions {
  /** 期望的 mtime（右栏读到的值）；不一致返回 1009。不传则不校验 */
  expectedMtimeMs?: number | null;
}

/** 追加条目的输入 */
export interface MemoryAppendInput extends MemoryWriteOptions {
  text: string;
  source: MemorySource;
  by?: string;
  pinned?: string;
  until?: string;
  topic?: string;
  added?: string;
}

/** 删除选择器：`id` 精确或 `substring` 正文包含 */
export interface MemoryRemoveSelector {
  id?: string;
  substring?: string;
}

/** 就地改写一条条目的输入（自动复盘的 `change` 用；保留原 id） */
export interface MemoryReplaceInput {
  /** 目标条目 id */
  id: string;
  /** 新正文（单行，≤300 字；口径同 append） */
  text: string;
  /** 覆盖来源（缺省不改） */
  source?: MemorySource;
  /** 覆盖写入者（缺省不改） */
  by?: string;
  /** 覆盖过期日（`''` = 清除） */
  until?: string;
}

/** 作用域 ID 合法字符集（botId / groupId 只允许安全字符，杜绝路径穿越） */
const SCOPE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** 记忆文件与溢流文件名 */
const MEMORY_FILE = 'MEMORY.md';
const EARLIER_FILE = 'earlier.md';

/** 作用域 → 上限（契约 §3.6.1） */
function capOf(kind: MemoryScopeKind): number {
  if (kind === 'user') return MEMORY_LIMITS.user;
  if (kind === 'bot') return MEMORY_LIMITS.bot;
  return MEMORY_LIMITS.group;
}

/** 作用域稳定键（串行队列的 key） */
export function scopeKey(scope: MemoryScope): string {
  if (scope.kind === 'user') return 'user';
  if (scope.kind === 'bot') return `bot:${scope.botId}`;
  return `group:${scope.groupId}`;
}

/**
 * 记忆存储。
 *
 * 所有写方法（write / append / remove）都经 per-scope 串行队列执行：同一作用域
 * 同一时刻只有一个「读-改-写」事务，复盘、`remember/forget`、右栏保存互不覆盖
 * （契约 §3.6.4 并发写）。
 */
export class MemoryStore {
  /** 记忆根目录（生产 = `<userData>`；测试注入临时目录） */
  private readonly rootDir: string;
  /** per-scope 写队列：key → 队尾 promise */
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(userDataDir: string) {
    this.rootDir = path.resolve(userDataDir);
  }

  /** 记忆根目录 */
  get root(): string {
    return this.rootDir;
  }

  /**
   * 读取某作用域的记忆。
   * @param scope 作用域
   * @returns 全文 / 条目 / 字数 / mtime / 路径 / 上限
   */
  async read(scope: MemoryScope): Promise<MemoryResult<MemoryReadData>> {
    const target = this.resolve(scope);
    if (!target.ok) return target;
    return { ok: true, data: this.readSync(target.data) };
  }

  /**
   * 全量覆盖写入（右栏保存）：先校验条目与上限，再比对 mtime，最后原子落盘。
   * @param scope 作用域
   * @param text 新的文件全文
   * @param options 期望 mtime（被外部改动时返回 1009）
   */
  async write(
    scope: MemoryScope,
    text: string,
    options: MemoryWriteOptions = {},
  ): Promise<MemoryResult<MemoryWriteData>> {
    const target = this.resolve(scope);
    if (!target.ok) return target;
    const resolved = target.data;
    return this.runExclusive(resolved.filePath, async () => {
      const entries = parseMemoryFile(text);
      const invalid = this.validateEntries(entries);
      if (invalid !== null) return invalid;
      const chars = totalChars(entries);
      if (chars > resolved.cap) {
        return {
          ok: false,
          code: 1008,
          message: `记忆超出上限：${chars} 字 > ${resolved.cap} 字，请先删减`,
        };
      }
      const conflict = this.checkMtime(resolved.filePath, options.expectedMtimeMs);
      if (conflict !== null) return conflict;
      const serialized = serializeMemoryFile(entries);
      this.writeFileSync(resolved.filePath, serialized);
      return {
        ok: true,
        data: {
          text: serialized,
          entries,
          chars: totalChars(entries),
          mtimeMs: this.mtimeOf(resolved.filePath),
          filePath: resolved.filePath,
          cap: resolved.cap,
          moved: 0,
        },
      };
    });
  }

  /**
   * 追加一条记忆（`remember` 工具 / 归档沉淀 / 自动复盘）。
   * 满额时把最旧的非 pinned 条目移到 `earlier.md`，**不拒绝写入**。
   * @param scope 作用域
   * @param input 正文与元数据
   */
  async append(scope: MemoryScope, input: MemoryAppendInput): Promise<MemoryResult<MemoryWriteData>> {
    const target = this.resolve(scope);
    if (!target.ok) return target;
    const resolved = target.data;
    const text = input.text?.trim() ?? '';
    if (text === '') {
      return { ok: false, code: 1001, message: '参数错误：text 必须为非空字符串' };
    }
    // 新格式条目一行一条：正文带换行落盘后会被解析成多条碎片（P1-2），直接拒绝
    if (text.includes('\n') || text.includes('\r')) {
      return {
        ok: false,
        code: 1001,
        message: '参数错误：单条记忆不支持换行，请拆成多条追加',
      };
    }
    return this.runExclusive(resolved.filePath, async () => {
      const conflict = this.checkMtime(resolved.filePath, input.expectedMtimeMs);
      if (conflict !== null) return conflict;
      const current = this.readSync(resolved);
      const entry = createEntry({
        text,
        source: input.source,
        by: input.by,
        pinned: input.pinned,
        until: input.until,
        topic: input.topic,
        added: input.added,
      });
      if (textChars(entry.text) > MEMORY_LIMITS.entry) {
        return {
          ok: false,
          code: 1008,
          message: `单条记忆超出 ${MEMORY_LIMITS.entry} 字上限（当前 ${textChars(entry.text)} 字）`,
        };
      }
      const entries = [...current.entries, entry];
      // 本次写入的条目受保护：溢流只能移走本次未触碰的旧条目（契约 §3.6.4 / PM 追加）
      const toMove = this.planOverflow(entries, resolved.cap, new Set([entry]));
      if (toMove === null) {
        return {
          ok: false,
          code: 1008,
          message: `记忆超出上限且没有可移出的旧条目（其余均已钉扎或为本次写入），上限 ${resolved.cap} 字`,
        };
      }
      const kept = entries.filter((candidate) => !toMove.includes(candidate));
      const serialized = serializeMemoryFile(kept);
      this.commitOverflow(resolved, toMove, serialized);
      return {
        ok: true,
        data: {
          text: serialized,
          entries: kept,
          chars: totalChars(kept),
          mtimeMs: this.mtimeOf(resolved.filePath),
          filePath: resolved.filePath,
          cap: resolved.cap,
          moved: toMove.length,
        },
      };
    });
  }

  /**
   * 删除条目（`forget` 工具）。`pinned` 条目不可删。
   * @param scope 作用域
   * @param selector id 或正文子串
   * @returns 删除后的写入结果（`moved` 恒 0）
   */
  async remove(
    scope: MemoryScope,
    selector: MemoryRemoveSelector,
  ): Promise<MemoryResult<MemoryWriteData>> {
    const target = this.resolve(scope);
    if (!target.ok) return target;
    const resolved = target.data;
    if ((selector.id ?? '') === '' && (selector.substring ?? '').trim() === '') {
      return { ok: false, code: 1001, message: '参数错误：需要 id 或 substring' };
    }
    return this.runExclusive(resolved.filePath, async () => {
      const current = this.readSync(resolved);
      const kept: MemoryEntry[] = [];
      let removed = 0;
      for (const entry of current.entries) {
        if (matchEntry(entry, selector)) {
          if (entry.pinned !== undefined && entry.pinned !== '') continue;
          removed += 1;
          continue;
        }
        kept.push(entry);
      }
      if (removed === 0) {
        return { ok: false, code: 1002, message: '未找到可删除的记忆条目（pinned 条目不可删）' };
      }
      const serialized = serializeMemoryFile(kept);
      this.writeFileSync(resolved.filePath, serialized);
      return {
        ok: true,
        data: {
          text: serialized,
          entries: kept,
          chars: totalChars(kept),
          mtimeMs: this.mtimeOf(resolved.filePath),
          filePath: resolved.filePath,
          cap: resolved.cap,
          moved: 0,
        },
      };
    });
  }

  /**
   * 就地改写一条条目（自动复盘的 `change`）。
   *
   * **保留原 id**：条目 id 是「记忆被谁引用」的锚（侧栏、后续 change/remove 都按 id
   * 指名），改写正文不该换锚 —— 换 id 等于让「已改」变成「新增一条 + 删掉旧的」。
   *
   * `pinned` 条目不可改（与 remove 同口径：钉扎 = 用户明确保留）。
   * @param scope 作用域
   * @param input 目标 id 与新正文
   */
  async replace(
    scope: MemoryScope,
    input: MemoryReplaceInput,
  ): Promise<MemoryResult<MemoryWriteData>> {
    const target = this.resolve(scope);
    if (!target.ok) return target;
    const resolved = target.data;
    const id = input.id?.trim() ?? '';
    if (id === '') {
      return { ok: false, code: 1001, message: '参数错误：id 必须为非空字符串' };
    }
    const text = input.text?.trim() ?? '';
    if (text === '') {
      return { ok: false, code: 1001, message: '参数错误：text 必须为非空字符串' };
    }
    if (text.includes('\n') || text.includes('\r')) {
      return {
        ok: false,
        code: 1001,
        message: '参数错误：单条记忆不支持换行，请拆成多条追加',
      };
    }
    return this.runExclusive(resolved.filePath, async () => {
      const current = this.readSync(resolved);
      const idx = current.entries.findIndex((entry) => entry.id === id);
      const target0 = idx === -1 ? undefined : current.entries[idx];
      if (target0 === undefined) {
        return { ok: false, code: 1002, message: `记忆条目不存在: ${id}` };
      }
      if (target0.pinned !== undefined && target0.pinned !== '') {
        return { ok: false, code: 1004, message: '钉扎的记忆不可改写' };
      }
      const body = stripBulletPrefix(text);
      if (textChars(body) > MEMORY_LIMITS.entry) {
        return {
          ok: false,
          code: 1008,
          message: `单条记忆超出 ${MEMORY_LIMITS.entry} 字上限（当前 ${textChars(body)} 字）`,
        };
      }
      const next: MemoryEntry = {
        ...target0,
        text: body,
        source: input.source ?? target0.source,
        by: input.by ?? target0.by,
        ...(input.until !== undefined ? { until: input.until === '' ? undefined : input.until } : {}),
      };
      const entries = [...current.entries];
      entries[idx] = next;
      // 本次改写的条目同样受保护，不能被当作溢流对象移走
      const toMove = this.planOverflow(entries, resolved.cap, new Set([next]));
      if (toMove === null) {
        return {
          ok: false,
          code: 1008,
          message: `记忆超出上限且没有可移出的旧条目（其余均已钉扎或为本次写入），上限 ${resolved.cap} 字`,
        };
      }
      const kept = entries.filter((candidate) => !toMove.includes(candidate));
      const serialized = serializeMemoryFile(kept);
      this.commitOverflow(resolved, toMove, serialized);
      return {
        ok: true,
        data: {
          text: serialized,
          entries: kept,
          chars: totalChars(kept),
          mtimeMs: this.mtimeOf(resolved.filePath),
          filePath: resolved.filePath,
          cap: resolved.cap,
          moved: toMove.length,
        },
      };
    });
  }

  /**
   * 召回：正文子串匹配（大小写不敏感），跳过过期条目，最多 20 条（新的在前）。
   * @param scope 作用域
   * @param query 查询词（非空）
   * @param limit 条数上限（1..20，缺省 20）
   */
  async recall(
    scope: MemoryScope,
    query: string,
    limit: number = MEMORY_LIMITS.recall,
  ): Promise<MemoryResult<{ entries: MemoryEntry[]; total: number }>> {
    const target = this.resolve(scope);
    if (!target.ok) return target;
    const keyword = query?.trim().toLowerCase() ?? '';
    if (keyword === '') {
      return { ok: false, code: 1001, message: '参数错误：query 必须为非空字符串' };
    }
    const max = Math.min(Math.max(1, Math.floor(limit)), MEMORY_LIMITS.recall);
    const current = this.readSync(target.data);
    const matched = current.entries
      .filter((entry) => !isExpired(entry) && entry.text.toLowerCase().includes(keyword))
      .reverse();
    return { ok: true, data: { entries: matched.slice(0, max), total: matched.length } };
  }

  /**
   * 解析作用域 → 文件路径与上限（含路径穿越防护）。
   * @param scope 作用域
   * @returns 路径信息；ID 非法或越界返回 1001
   */
  resolve(
    scope: MemoryScope,
  ): MemoryResult<{ filePath: string; earlierPath: string; cap: number }> {
    if (scope === null || typeof scope !== 'object') {
      return { ok: false, code: 1001, message: '参数错误：作用域缺失' };
    }
    if (scope.kind === 'user') {
      const dir = path.join(this.rootDir, 'agent', 'memory');
      return { ok: true, data: this.withCap(dir, scope.kind) };
    }
    if (scope.kind === 'bot') {
      if (!SCOPE_ID_RE.test(scope.botId ?? '')) {
        return { ok: false, code: 1001, message: '参数错误：botId 非法' };
      }
      const dir = path.join(this.rootDir, 'memory', 'bots', scope.botId);
      const guard = this.assertInsideRoot(dir);
      if (guard !== null) return guard;
      return { ok: true, data: this.withCap(dir, scope.kind) };
    }
    if (scope.kind === 'group') {
      if (!SCOPE_ID_RE.test(scope.groupId ?? '')) {
        return { ok: false, code: 1001, message: '参数错误：groupId 非法' };
      }
      const dir = path.join(this.rootDir, 'memory', 'groups', scope.groupId);
      const guard = this.assertInsideRoot(dir);
      if (guard !== null) return guard;
      return { ok: true, data: this.withCap(dir, scope.kind) };
    }
    return { ok: false, code: 1001, message: '参数错误：未知作用域种类' };
  }

  /** 组装路径 + 上限 */
  private withCap(dir: string, kind: MemoryScopeKind): { filePath: string; earlierPath: string; cap: number } {
    return {
      filePath: path.join(dir, MEMORY_FILE),
      earlierPath: path.join(dir, EARLIER_FILE),
      cap: capOf(kind),
    };
  }

  /** 目录必须落在记忆根内（防 `..` / 绝对路径注入） */
  private assertInsideRoot(dir: string): MemoryResult<never> | null {
    const normalized = path.resolve(dir);
    const prefix = `${this.rootDir}${path.sep}`;
    if (normalized !== this.rootDir && !normalized.startsWith(prefix)) {
      return { ok: false, code: 1001, message: '参数错误：作用域路径越界' };
    }
    return null;
  }

  /** 同步读取（队列内使用） */
  private readSync(target: { filePath: string; cap: number }): MemoryReadData {
    let raw = '';
    let mtimeMs: number | null = null;
    try {
      raw = fs.readFileSync(target.filePath, 'utf8');
      mtimeMs = fs.statSync(target.filePath).mtimeMs;
    } catch {
      raw = '';
      mtimeMs = null;
    }
    const entries = parseMemoryFile(raw);
    return {
      text: raw,
      entries,
      chars: totalChars(entries),
      mtimeMs,
      filePath: target.filePath,
      cap: target.cap,
    };
  }

  /** 校验新写入条目：非旧条目的正文 ≤300 字 */
  private validateEntries(entries: MemoryEntry[]): MemoryResult<never> | null {
    for (const entry of entries) {
      if (entry.legacy) continue;
      const chars = textChars(entry.text);
      if (chars > MEMORY_LIMITS.entry) {
        return {
          ok: false,
          code: 1008,
          message: `单条记忆超出 ${MEMORY_LIMITS.entry} 字上限（id=${entry.id}，${chars} 字）`,
        };
      }
    }
    return null;
  }

  /** mtime 冲突检测：调用方带了期望值且与当前不一致 → 1009 */
  private checkMtime(filePath: string, expected: number | null | undefined): MemoryResult<never> | null {
    if (expected === undefined || expected === null) return null;
    const current = this.mtimeOf(filePath);
    if (current === null) return null; // 文件被删：按新建处理，不算冲突
    if (Math.abs(current - expected) < 1) return null;
    return {
      ok: false,
      code: 1009,
      message: '记忆文件已被外部修改，请重新读取后再保存',
    };
  }

  /** 读取文件 mtime（毫秒）；不存在返回 null */
  private mtimeOf(filePath: string): number | null {
    try {
      return fs.statSync(filePath).mtimeMs;
    } catch {
      return null;
    }
  }

  /**
   * 满额溢流规划（纯计算，不写文件）：只从**本次未触碰**的非 pinned 条目里按最旧移出。
   *
   * 先完整规划再落盘 —— 若移无可移（其余全 pinned，或只剩本次写入/改写的那条）返回 null，
   * 调用方报 1008，earlier.md 与 MEMORY.md 一个字节都不动。
   */
  private planOverflow(
    entries: MemoryEntry[],
    cap: number,
    touched: ReadonlySet<MemoryEntry>,
  ): MemoryEntry[] | null {
    if (totalChars(entries) <= cap) return [];
    const remaining = [...entries];
    const toMove: MemoryEntry[] = [];
    for (const entry of entries) {
      if (totalChars(remaining) <= cap) break;
      if (entry.pinned !== undefined && entry.pinned !== '') continue;
      if (touched.has(entry)) continue;
      const idx = remaining.indexOf(entry);
      if (idx === -1) continue;
      remaining.splice(idx, 1);
      toMove.push(entry);
    }
    return totalChars(remaining) > cap ? null : toMove;
  }

  /** 规划确认后落盘：先写 earlier.md，再写 MEMORY.md */
  private commitOverflow(
    target: { filePath: string; earlierPath: string },
    toMove: MemoryEntry[],
    serialized: string,
  ): void {
    for (const entry of toMove) this.appendEarlier(target.earlierPath, entry);
    this.writeFileSync(target.filePath, serialized);
  }

  /** 追加到 earlier.md（溢流留档） */
  private appendEarlier(earlierPath: string, entry: MemoryEntry): void {
    fs.mkdirSync(path.dirname(earlierPath), { recursive: true });
    fs.appendFileSync(earlierPath, `${serializeEntry(entry)}\n`, 'utf8');
  }

  /** 原子写（tmp + rename） */
  private writeFileSync(filePath: string, content: string): void {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, content, 'utf8');
    fs.renameSync(tmpPath, filePath);
  }

  /**
   * per-scope 串行队列：同一文件路径的写事务按提交顺序执行。
   * 前一个任务失败不阻塞后续任务（错误由各自调用方接收）。
   */
  private runExclusive<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(key) ?? Promise.resolve();
    const run = previous.then(task, task);
    this.queues.set(
      key,
      run.then(
        () => undefined,
        () => undefined,
      ),
    );
    return run;
  }
}
