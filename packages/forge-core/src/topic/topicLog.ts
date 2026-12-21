/**
 * 话题消息流日志（FORGE-016 / P4a，设计稿 §6.3，契约 §3.2）。
 *
 * 落点：`<userData>/topics/<topicId>.jsonl`，append-only，一行一条 JSON。
 *
 * 为什么它是**唯一显示源**（不用 pi 转录）：pi 的历史加载器只认 user/assistant/tool
 * 条目，自定义 entry 会被跳过（契约 §3.2 实测）。所以话题流必须自己落一份。
 *
 * 三条硬约束：
 * 1. **seq 单调递增**：首读扫文件最大 seq 续号；同话题 append 串行（per-topic 队列），
 *    并发写不会撞号。
 * 2. **坏尾行容错**：进程崩在写一半时末行可能是残缺 JSON，读取时跳过不抛错。
 * 3. **topicId 必须是合法 id**：只允许字母数字与 `-_`，防 `..`、路径分隔符穿越
 *    （topicId 来自请求，是外部输入）。
 */
import fs from 'node:fs';
import path from 'node:path';

/** 话题日志条目（契约 §3.2 的字段集） */
export interface TopicLogEntry {
  /** 话题内单调序号（从 1 开始） */
  seq: number;
  /** 写入时间（ISO8601） */
  ts: string;
  /** 角色：user=用户、admin=管理员（含注入汇总）、member=群成员 */
  role: 'user' | 'admin' | 'member';
  /** 说话者 Bot（member 必有；user/admin 可缺） */
  botId?: string;
  /** 子代理 id（member 必有） */
  agentId?: string;
  /** 正文 */
  text: string;
  /** 来源会话（成员来自自己的会话） */
  sourceSessionId?: string;
  /** true = 系统注入（成员结果汇总），不是真人发言 */
  injected?: boolean;
}

/** 读取结果 */
export interface TopicLogReadResult {
  entries: TopicLogEntry[];
  /** 已返回的最大 seq（增量续读的游标） */
  nextSeq: number;
  /** 还有更多（被 limit 截断） */
  hasMore: boolean;
}

/** 追加结果 */
export type TopicLogAppendResult =
  | { ok: true; entry: TopicLogEntry }
  | { ok: false; code: 1001 | 1002; message: string };

/** topicId 合法字符：字母数字与 `-_`（防路径穿越） */
const TOPIC_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** 默认读取条数 */
const DEFAULT_LIMIT = 100;
/** 单次读取上限 */
const MAX_LIMIT = 500;

/**
 * topicId 校验（防 `..`、路径分隔符、绝对路径）。
 * @param topicId 待校验的 id
 * @returns 合法返回 true
 */
export function isValidTopicId(topicId: unknown): boolean {
  return typeof topicId === 'string' && TOPIC_ID_RE.test(topicId);
}

/** 话题日志服务 */
export class TopicLogService {
  private readonly rootDir: string;
  private readonly now: () => Date;
  /** per-topic 串行队列（append 与 read 的 seq 分配都要排队） */
  private readonly queues = new Map<string, Promise<unknown>>();
  /** 每个话题的下一个 seq（读文件续号后缓存） */
  private readonly nextSeqCache = new Map<string, number>();

  constructor(deps: { userDataDir: string; now?: () => Date }) {
    this.rootDir = path.resolve(deps.userDataDir);
    this.now = deps.now ?? (() => new Date());
  }

  /** 话题日志目录 */
  private dir(): string {
    return path.join(this.rootDir, 'topics');
  }

  /** 话题日志文件路径（topicId 已校验） */
  private fileOf(topicId: string): string {
    return path.join(this.dir(), `${topicId}.jsonl`);
  }

  /**
   * 追加一条日志。
   *
   * seq 分配与写盘在同一条 per-topic 串行链上：并发 append 不会撞号。
   * @param topicId 话题 id
   * @param entry 不含 seq/ts 的条目内容
   */
  append(
    topicId: string,
    entry: Omit<TopicLogEntry, 'seq' | 'ts'>,
  ): Promise<TopicLogAppendResult> {
    if (!isValidTopicId(topicId)) {
      return Promise.resolve({ ok: false, code: 1001, message: '参数错误：topicId 非法' });
    }
    return this.enqueue(topicId, async () => {
      const seq = await this.nextSeq(topicId);
      const full: TopicLogEntry = { ...entry, seq, ts: this.now().toISOString() };
      try {
        fs.mkdirSync(this.dir(), { recursive: true });
        fs.appendFileSync(this.fileOf(topicId), `${JSON.stringify(full)}\n`, 'utf8');
      } catch (err) {
        return {
          ok: false as const,
          code: 1002 as const,
          message: `写话题日志失败: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
      this.nextSeqCache.set(topicId, seq + 1);
      return { ok: true as const, entry: full };
    });
  }

  /**
   * 读取日志（按 seq 升序）。
   *
   * @param topicId 话题 id
   * @param afterSeq 只返回 seq > afterSeq 的条目（缺省 = 全部）
   * @param limit 单次上限（默认 100，最大 500）
   */
  read(topicId: string, afterSeq?: number, limit?: number): TopicLogReadResult {
    if (!isValidTopicId(topicId)) {
      return { entries: [], nextSeq: 0, hasMore: false };
    }
    const file = this.fileOf(topicId);
    if (!fs.existsSync(file)) {
      return { entries: [], nextSeq: 0, hasMore: false };
    }
    let raw: string;
    try {
      raw = fs.readFileSync(file, 'utf8');
    } catch {
      return { entries: [], nextSeq: 0, hasMore: false };
    }
    const from = typeof afterSeq === 'number' && Number.isFinite(afterSeq) ? afterSeq : 0;
    const cap = normalizeLimit(limit);
    const entries: TopicLogEntry[] = [];
    let maxSeq = 0;
    for (const line of raw.split('\n')) {
      if (line.trim() === '') continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue; // 坏尾行（写了一半）跳过，不抛错
      }
      const entry = toEntry(parsed);
      if (entry === null) continue;
      if (entry.seq > maxSeq) maxSeq = entry.seq;
      if (entry.seq > from) entries.push(entry);
    }
    entries.sort((a, b) => a.seq - b.seq);
    // 缓存续号游标（append 接着写时不必再扫文件）
    if (maxSeq > 0) {
      const cached = this.nextSeqCache.get(topicId);
      if (cached === undefined || cached <= maxSeq) this.nextSeqCache.set(topicId, maxSeq + 1);
    }
    const hasMore = entries.length > cap;
    const page = hasMore ? entries.slice(0, cap) : entries;
    const nextSeq = page.length > 0 ? page[page.length - 1]!.seq : from;
    return { entries: page, nextSeq, hasMore };
  }

  /** 话题日志是否已存在（用于「话题不存在」判定） */
  exists(topicId: string): boolean {
    return isValidTopicId(topicId) && fs.existsSync(this.fileOf(topicId));
  }

  /** 下一个 seq（首次读文件续号） */
  private async nextSeq(topicId: string): Promise<number> {
    const cached = this.nextSeqCache.get(topicId);
    if (cached !== undefined) return cached;
    // read() 会把缓存置为 maxSeq+1；它的 nextSeq 是分页游标（最后一条的 seq），
    // 不能直接当续号用，否则会覆盖已有的同号条目。
    const read = this.read(topicId);
    const afterRead = this.nextSeqCache.get(topicId);
    const next = afterRead ?? (read.nextSeq > 0 ? read.nextSeq + 1 : 1);
    this.nextSeqCache.set(topicId, next);
    return next;
  }

  /** per-topic 串行队列 */
  private enqueue<T>(topicId: string, task: () => Promise<T>): Promise<T> {
    const prev = this.queues.get(topicId) ?? Promise.resolve();
    const next = prev.then(task, task);
    // 队列本身不留未处理 rejection（失败由调用方拿到）
    this.queues.set(
      topicId,
      next.catch(() => undefined),
    );
    return next;
  }
}

/** limit 归一（默认 100，最大 500） */
function normalizeLimit(limit: number | undefined): number {
  if (typeof limit !== 'number' || !Number.isFinite(limit)) return DEFAULT_LIMIT;
  const n = Math.floor(limit);
  if (n <= 0) return DEFAULT_LIMIT;
  return Math.min(n, MAX_LIMIT);
}

/** 解析后的条目是否合法（必要字段齐） */
function toEntry(value: unknown): TopicLogEntry | null {
  if (typeof value !== 'object' || value === null) return null;
  const rec = value as Record<string, unknown>;
  if (typeof rec.seq !== 'number' || !Number.isFinite(rec.seq)) return null;
  if (rec.role !== 'user' && rec.role !== 'admin' && rec.role !== 'member') return null;
  if (typeof rec.text !== 'string') return null;
  const entry: TopicLogEntry = {
    seq: rec.seq,
    ts: typeof rec.ts === 'string' ? rec.ts : '',
    role: rec.role,
    text: rec.text,
  };
  if (typeof rec.botId === 'string') entry.botId = rec.botId;
  if (typeof rec.agentId === 'string') entry.agentId = rec.agentId;
  if (typeof rec.sourceSessionId === 'string') entry.sourceSessionId = rec.sourceSessionId;
  if (rec.injected === true) entry.injected = true;
  return entry;
}
