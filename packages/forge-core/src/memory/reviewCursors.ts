/**
 * 自动复盘游标（契约 §3.6.9「游标」）。
 *
 * 落点：`<userData>/memory/cursors.json`，按 sessionId 存「已复盘到第几条转录」。
 *
 * 口径三条，缺一条就会漏读或重读：
 * 1. **成功才推进**：复盘失败（模型超时/限流/解析失败）时游标不动，下次重试仍读
 *    同一段（避免漏读）；
 * 2. **只增不减**：游标是「读到哪儿了」的进度，回退会让同一段被反复复盘；
 * 3. **写盘后才更新缓存**：缓存永远不领先磁盘 —— 写失败时缓存不能已经前进，
 *    否则那段内容既没落盘也没待复盘，等于凭空消失。
 *
 * 全部变更经一条串行链：会话 A、B 同时复盘完时，后写的那次不会把前一次的新游标
 * 覆盖掉（旧值直接丢掉 = 漏读）。
 */

import fs from 'node:fs';
import path from 'node:path';

/** 游标表：sessionId → 已复盘到的转录条目下标（= 下一条要读的条目下标） */
export type ReviewCursorMap = Record<string, number>;

/** 复盘游标存储 */
export class ReviewCursors {
  /** 游标文件绝对路径 */
  private readonly filePath: string;
  /** 内存缓存（磁盘状态的镜像） */
  private cache: ReviewCursorMap | undefined;
  /** 变更串行链（所有写操作排队） */
  private chain: Promise<unknown> = Promise.resolve();

  /**
   * @param userDataDir 用户数据根（= `<userData>`；记忆根同一层）
   */
  constructor(userDataDir: string) {
    this.filePath = path.join(path.resolve(userDataDir), 'memory', 'cursors.json');
  }

  /** 游标文件路径（诊断/测试用） */
  get file(): string {
    return this.filePath;
  }

  /**
   * 读某会话的游标。
   * @returns 下一条要读的转录下标；无记录返回 undefined（= 该会话首次复盘）
   */
  async get(sessionId: string): Promise<number | undefined> {
    const map = await this.load();
    return map[sessionId];
  }

  /**
   * 推进游标（只增不减）。
   * @param sessionId 会话 ID
   * @param next 下一条要读的转录下标
   * @returns 是否真的写了盘（没前进 = false）
   */
  async advance(sessionId: string, next: number): Promise<boolean> {
    if (!Number.isInteger(next) || next < 0) return false;
    return this.mutate((draft) => {
      const current = draft[sessionId];
      if (current !== undefined && current >= next) return false;
      draft[sessionId] = next;
      return true;
    });
  }

  /**
   * 删除某会话的游标（会话删除时用；已归档会话不复盘，但游标保留以便回看）。
   * @returns 是否真的写了盘
   */
  async forget(sessionId: string): Promise<boolean> {
    return this.mutate((draft) => {
      if (!Object.hasOwn(draft, sessionId)) return false;
      delete draft[sessionId];
      return true;
    });
  }

  /** 全部游标快照（诊断/测试用） */
  async all(): Promise<ReviewCursorMap> {
    return { ...(await this.load()) };
  }

  /** 读盘（带缓存；损坏文件按空表处理） */
  private async load(): Promise<ReviewCursorMap> {
    if (this.cache !== undefined) return this.cache;
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        this.cache = {};
        return this.cache;
      }
      const map: ReviewCursorMap = {};
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof value === 'number' && Number.isInteger(value) && value >= 0) map[key] = value;
      }
      this.cache = map;
    } catch {
      this.cache = {};
    }
    return this.cache;
  }

  /**
   * 变更游标表：读最新缓存 → 改草稿 → 写盘 → 更新缓存。
   * 写盘失败则缓存不动（下次仍从旧状态继续）。
   */
  private async mutate(fn: (draft: ReviewCursorMap) => boolean): Promise<boolean> {
    const run = this.chain.then(async () => {
      const current = await this.load();
      const draft: ReviewCursorMap = { ...current };
      if (!fn(draft)) return false;
      try {
        fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
        const tmp = `${this.filePath}.tmp`;
        fs.writeFileSync(tmp, `${JSON.stringify(draft, null, 2)}\n`, 'utf8');
        fs.renameSync(tmp, this.filePath);
      } catch {
        // 写盘失败：缓存保持原状（内容没丢，下次重试）
        return false;
      }
      // 写盘成功后才更新缓存（缓存永不领先磁盘）
      this.cache = draft;
      return true;
    });
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}
