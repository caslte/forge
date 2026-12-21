/**
 * 记忆条目格式（契约 §3.6.2）。
 *
 * 职责：`MEMORY.md` 的解析 / 序列化 / 条目 id 派生 / 旧格式兼容。纯函数、无 IO，
 * 供 memoryStore（落盘）与 memoryBridge（注入）共用。
 *
 * 条目格式（对齐 DS Bot / Agent Memory Repo）：
 * ```
 * - 正文 [id: 7f3a1c02; source: user|bot|archive|legacy|review; by: <botId>; added: 2026-12-21; pinned: user; until: 2027-01-01]
 * ```
 * 字段除 `id` 外均可缺省；`until` 过期条目不再注入（第一版只过滤不清理）。
 *
 * 旧格式兼容（`<userData>/agent/memory/MEMORY.md` 现状）：
 * ```
 * <!-- 2026-09-25 10:37:14 [forge-3a] -->
 * #preference 标题
 * - 明细行
 *   - 二级明细
 * ```
 * `<!-- ... -->` 作条目分隔（注释归下一条目），`#tag` 与 `- ` 行拼成正文，
 * `added` 取注释时间戳，无 `id` 用 `sha1(正文)` 前 8 位派生，无 `source` 视为 `legacy`。
 * 序列化保持原排版，只在条目末行追加 `[id: …; …]`，便于人工阅读与 diff。
 */

import { createHash } from 'node:crypto';

/** 条目来源（`legacy` = 旧文件迁移而来，`review` = 自动复盘写入，P2b） */
export type MemorySource = 'user' | 'bot' | 'archive' | 'legacy' | 'review';

/** 记忆层限制（契约 §3.6.1 / §3.6.4，对齐 DS Bot `MEMORY_LIMITS`） */
export const MEMORY_LIMITS = {
  /** 单条正文字数上限（旧条目不受此限，只约束新写入） */
  entry: 300,
  /** user 层常驻上限（现有旧文件 28785 字必须原地容纳） */
  user: 32000,
  /** Bot 私有层上限 */
  bot: 8000,
  /** 群共享层上限 */
  group: 12000,
  /** recall 单次返回条数上限 */
  recall: 20,
} as const;

/** 一条记忆 */
export interface MemoryEntry {
  /** 稳定 id（8 位十六进制；旧条目由正文 sha1 派生） */
  id: string;
  /** 正文（多行时保留原始换行；已剥掉行尾 `[id: …]` 元数据） */
  text: string;
  source?: MemorySource;
  /** 写入者 Bot（Bot/群作用域用） */
  by?: string;
  /** 添加日期（YYYY-MM-DD） */
  added?: string;
  /** 钉扎标记（`user` = 用户钉扎，永不被移出） */
  pinned?: string;
  /** 过期日（YYYY-MM-DD）；过期条目不再注入 */
  until?: string;
  /** 来源话题（归档沉淀用） */
  topic?: string;
  /** 是否旧格式条目（不受单条 300 字限制） */
  legacy: boolean;
  /** 旧格式分段注释原文（`<!-- … -->`），序列化时还原 */
  comment?: string;
}

/** 条目元数据（解析出的 `[id: …]` 内容） */
interface EntryMeta {
  id: string;
  source?: MemorySource;
  by?: string;
  added?: string;
  pinned?: string;
  until?: string;
  topic?: string;
}

/** 行尾元数据匹配：`[id: xxxxxxxx; source: …; …]` */
const META_TAIL_RE = /\[id:\s*([0-9a-zA-Z_-]+)([^\]]*)\]\s*$/;

/** 旧格式分段注释匹配：`<!-- 2026-09-25 10:37:14 [forge-3a] -->` */
const SECTION_COMMENT_RE = /^<!--(.*)-->$/;

/** 旧格式注释里的时间戳（取前 10 位日期） */
const COMMENT_DATE_RE = /(\d{4}-\d{2}-\d{2})/;

/** 条目正文字数（按 UTF-16 单元计，与既有 28785 字统计口径一致） */
export function textChars(text: string): number {
  return text.length;
}

/**
 * 由正文派生稳定 id（sha1 前 8 位）。
 * 旧条目无 id：重复解析同一正文必须得到同一 id（契约 §3.6.2）。
 */
export function deriveEntryId(text: string): string {
  return createHash('sha1').update(text, 'utf8').digest('hex').slice(0, 8);
}

/**
 * 构造新条目（补 id / added / source），并校验正文非空。
 * @param input 正文与元数据；`added` 缺省取今天（本地日期 YYYY-MM-DD）
 * @returns 新条目（legacy=false）
 * @throws Error 正文为空，或正文含换行（新格式一行一条，落盘后再解析会被拆碎）
 */
export function createEntry(input: {
  text: string;
  source: MemorySource;
  by?: string;
  added?: string;
  pinned?: string;
  until?: string;
  topic?: string;
}): MemoryEntry {
  const raw = input.text.trim();
  if (raw === '') {
    throw new Error('记忆条目正文不能为空');
  }
  if (raw.includes('\n') || raw.includes('\r')) {
    throw new Error('记忆条目不支持换行：一行一条（多行请拆成多条）');
  }
  // 正文口径不含行首 `- `：落盘时才补（`serializeEntry`），300 字上限按正文计
  const text = stripBulletPrefix(raw);
  return {
    id: deriveEntryId(text),
    text,
    source: input.source,
    by: input.by,
    added: input.added ?? today(),
    pinned: input.pinned,
    until: input.until,
    topic: input.topic,
    legacy: false,
  };
}

/** 新格式条目正文规范形态：以 `- ` 开头（契约 `- 正文 [id: …]`） */
function canonicalText(text: string): string {
  return text.startsWith('- ') ? text : `- ${text}`;
}

/** 今天（本地日期，YYYY-MM-DD） */
export function today(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = `${now.getMonth() + 1}`.padStart(2, '0');
  const d = `${now.getDate()}`.padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** 条目是否已过期（`until` 早于今天；无 `until` 永不过期） */
export function isExpired(entry: MemoryEntry, now: Date = new Date()): boolean {
  if (entry.until === undefined || entry.until === '') return false;
  return entry.until < today(now);
}

/** 条目的序列化形态（含行尾元数据），用于字数统计与落盘 */
export function serializeEntry(entry: MemoryEntry): string {
  const meta = formatMeta(entry);
  if (entry.comment !== undefined) {
    const lines = entry.text.split('\n');
    lines[lines.length - 1] = `${lines[lines.length - 1]} ${meta}`;
    return [entry.comment, ...lines].join('\n');
  }
  return `${canonicalText(entry.text)} ${meta}`;
}

/**
 * 序列化整份记忆文件：条目间以空行分隔，文件尾补一个换行。
 * 旧条目保持「注释行 + 正文行」原排版，仅末行追加元数据。
 */
export function serializeMemoryFile(entries: MemoryEntry[]): string {
  if (entries.length === 0) return '';
  return `${entries.map((entry) => serializeEntry(entry)).join('\n\n')}\n`;
}

/** 全部条目序列化后的总字数（作用域上限的计量口径） */
export function totalChars(entries: MemoryEntry[]): number {
  if (entries.length === 0) return 0;
  return entries.reduce((sum, entry) => sum + serializeEntry(entry).length, 0) + 2 * (entries.length - 1) + 1;
}

/**
 * 解析整份记忆文件（兼容新旧两种格式）。
 * @param raw 文件全文（可为空串）
 * @returns 条目列表（顺序与文件一致）
 */
export function parseMemoryFile(raw: string): MemoryEntry[] {
  const entries: MemoryEntry[] = [];
  if (raw.trim() === '') return entries;
  const lines = raw.split(/\r?\n/);
  let current: { comment?: string; lines: string[] } | null = null;
  const flush = (): void => {
    if (current === null) return;
    const body = trimBlankLines(current.lines).join('\n');
    if (body.trim() !== '') {
      entries.push(buildEntry(body, current.comment));
    }
    current = null;
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();
    const comment = SECTION_COMMENT_RE.exec(trimmed);
    if (comment !== null) {
      flush();
      current = { comment: trimmed, lines: [] };
      continue;
    }
    if (current !== null && current.comment !== undefined) {
      // 旧格式段：注释才是条目起点。段内空行默认保留（真实旧文件里空行后常跟
      // 另一个 `#tag` 小节），但「空行 + 下一行不是 #tag」= 段已结束：
      // 其后若为无注释头的新格式条目（`- 正文 [id: …]`），必须另起一条，
      // 否则会被吞进上一条旧记忆（P0-1）。
      if (trimmed === '') {
        const nextIdx = nextNonBlankIndex(lines, i + 1);
        const next = nextIdx === null ? null : (lines[nextIdx] ?? '').trim();
        // 只有「下一行确实是一条新格式条目」才断段；普通续行（正文/缩进说明）仍归本段。
        // 例外（P1-4）：旧段末行在首次序列化时会被追加 `[id: …]`，下次解析看起来就像
        // 独立新条目。把它（连同中间空行）并入本段、剥掉元数据后按正文派生 id，
        // 与候选行 meta id 相等即认定是本段自己的末行，不断段。
        const mergedTail =
          nextIdx === null ? null : [...current.lines, ...lines.slice(i, nextIdx + 1)];
        if (next !== null && isStandaloneEntryLine(next) && (mergedTail === null || !isSectionTail(mergedTail))) {
          flush();
        } else {
          current.lines.push(line);
        }
        continue;
      }
      current.lines.push(line);
      continue;
    }
    if (trimmed === '') {
      flush();
      continue;
    }
    if (current === null) {
      current = { lines: [line] };
      continue;
    }
    // 新格式条目 = 单行（无注释分段）：遇到下一行就另起一条
    flush();
    current = { lines: [line] };
  }
  flush();
  return entries;
}

/** 向后找第一条非空行的下标；没有返回 null */
function nextNonBlankIndex(lines: string[], from: number): number | null {
  for (let i = from; i < lines.length; i += 1) {
    if ((lines[i] ?? '').trim() !== '') return i;
  }
  return null;
}

/**
 * 该行是否是一条独立的新格式条目（`- 正文 [id: …]`）。
 * 旧格式正文里没有行尾 `[id:]` 元数据，故用它区分「旧段续行」与「新条目」。
 */
function isStandaloneEntryLine(trimmed: string): boolean {
  return /^-\s.*\[id:\s*[0-9a-zA-Z_-]+[^\]]*\]\s*$/.test(trimmed);
}

/**
 * 在条目列表里匹配选择器（`forget` 用）。
 * @param entry 待匹配条目
 * @param selector `id` 精确匹配，或 `substring` 正文包含（大小写不敏感）
 */
export function matchEntry(entry: MemoryEntry, selector: { id?: string; substring?: string }): boolean {
  if (selector.id !== undefined && selector.id !== '') {
    return entry.id === selector.id;
  }
  if (selector.substring !== undefined && selector.substring.trim() !== '') {
    return entry.text.toLowerCase().includes(selector.substring.trim().toLowerCase());
  }
  return false;
}

/** 拼装行尾元数据（字段顺序固定，便于 diff） */
function formatMeta(entry: MemoryEntry): string {
  const parts = [`id: ${entry.id}`];
  if (entry.source !== undefined) parts.push(`source: ${entry.source}`);
  if (entry.by !== undefined && entry.by !== '') parts.push(`by: ${entry.by}`);
  if (entry.added !== undefined && entry.added !== '') parts.push(`added: ${entry.added}`);
  if (entry.pinned !== undefined && entry.pinned !== '') parts.push(`pinned: ${entry.pinned}`);
  if (entry.until !== undefined && entry.until !== '') parts.push(`until: ${entry.until}`);
  if (entry.topic !== undefined && entry.topic !== '') parts.push(`topic: ${entry.topic}`);
  return `[${parts.join('; ')}]`;
}

/** 由正文 + 分段注释构造条目（解析内部用） */
function buildEntry(body: string, comment?: string): MemoryEntry {
  const { text, meta } = splitTrailingMeta(body);
  // 正文口径：新格式条目不含行首 `- `（写盘时才补），旧格式段原样保留
  const bodyText = comment === undefined ? stripBulletPrefix(text) : text;
  const commentDate = comment === undefined ? undefined : COMMENT_DATE_RE.exec(comment)?.[1];
  const source = meta?.source ?? (comment === undefined ? undefined : 'legacy');
  return {
    id: meta?.id ?? deriveEntryId(bodyText),
    text: bodyText,
    source,
    by: meta?.by,
    added: meta?.added ?? commentDate,
    pinned: meta?.pinned,
    until: meta?.until,
    topic: meta?.topic,
    legacy: source === 'legacy',
    comment,
  };
}

/** 去掉新格式条目正文的行首 `- `（正文口径不含前缀，`createEntry` 同口径） */
export function stripBulletPrefix(text: string): string {
  return text.startsWith('- ') ? text.slice(2) : text;
}

/** 取一行行尾元数据里的 id；没有返回 null */
function trailingMetaId(line: string): string | null {
  const match = META_TAIL_RE.exec(line.trim());
  return match?.[1] ?? null;
}

/**
 * 空行后的候选行是否其实是**当前旧段自己的末行**（P1-4）。
 * 旧段末行首次序列化时会被追加 `[id: …]`，之后看起来就像独立新条目；
 * 剥掉行尾元数据后按正文派生 id，若正好等于候选行的 meta id，说明它是本段的末行。
 * @param mergedLines 本段已有行 + 中间空行 + 候选行
 */
function isSectionTail(mergedLines: string[]): boolean {
  const lastLine = mergedLines[mergedLines.length - 1] ?? '';
  const metaId = trailingMetaId(lastLine);
  if (metaId === null) return false;
  const body = trimBlankLines(mergedLines).join('\n');
  const { text } = splitTrailingMeta(body);
  return deriveEntryId(text) === metaId;
}

/** 剥掉末行 `[id: …]` 元数据，返回正文与元数据 */
function splitTrailingMeta(body: string): { text: string; meta: EntryMeta | null } {
  const lines = body.split('\n');
  const last = lines[lines.length - 1] ?? '';
  const match = META_TAIL_RE.exec(last);
  if (match === null) return { text: body, meta: null };
  const id = match[1];
  if (id === undefined) return { text: body, meta: null };
  const fields: Record<string, string> = {};
  for (const part of (match[2] ?? '').split(';')) {
    const field = /^\s*([a-zA-Z]+)\s*:\s*(.+?)\s*$/.exec(part);
    const key = field?.[1];
    const value = field?.[2];
    if (key !== undefined && value !== undefined) fields[key] = value;
  }
  lines[lines.length - 1] = last.slice(0, match.index).trimEnd();
  return {
    text: trimBlankLines(lines).join('\n'),
    meta: {
      id,
      source: fields.source as MemorySource | undefined,
      by: fields.by,
      added: fields.added,
      pinned: fields.pinned,
      until: fields.until,
      topic: fields.topic,
    },
  };
}

/** 去掉首尾空行（保留中间空行） */
function trimBlankLines(lines: string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && (lines[start] ?? '').trim() === '') start += 1;
  while (end > start && (lines[end - 1] ?? '').trim() === '') end -= 1;
  return lines.slice(start, end);
}
