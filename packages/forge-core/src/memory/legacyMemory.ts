/**
 * 旧记忆（只读）入口（契约 §3.6.6 旧数据行，FORGE-011 / P3c）。
 *
 * pi-memory 退出后，它写下的旧文件原地留档：`SCRATCHPAD.md`、`daily/`、`recovery/`。
 * 本模块只做**只读**列举与读取，供设置页「旧记忆（只读）」查看；不导入、不改写、不删除。
 *
 * 边界（安全要求，任务卡 §2/§5）：
 * - 根固定 `<userData>/agent/memory/`，只允许 `SCRATCHPAD.md`、`daily/**`、`recovery/**`；
 *   `MEMORY.md` 不在此列（它是新系统正在用的作用域文件，不是旧记忆）。
 * - 入参是**相对路径**；拒绝绝对路径、`..` 穿越、符号链接逃逸（resolve + realpath 双重校验）。
 * - 单文件读取上限 512KB，超出返回 1008。
 */

import fs from 'node:fs';
import path from 'node:path';

/** 旧记忆种类 */
export type LegacyMemoryKind = 'scratchpad' | 'daily' | 'recovery';

/** 列表项 */
export interface LegacyMemoryItem {
  /** 相对根目录的路径（正斜杠） */
  path: string;
  /** 文件名 */
  name: string;
  kind: LegacyMemoryKind;
  /** 字节数 */
  size: number;
  /** 修改时间（毫秒） */
  mtime: number;
}

/** 读取结果 */
export interface LegacyMemoryReadData {
  path: string;
  text: string;
  mtime: number;
  size: number;
}

/** 判别联合结果（与 RPC 信封的错误码一致） */
export type LegacyMemoryResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: number; message: string };

/** 单文件读取上限：512KB */
export const LEGACY_MEMORY_MAX_BYTES = 512 * 1024;

/** 旧记忆根（相对 userData）：agent/memory */
export function legacyMemoryRoot(userDataDir: string): string {
  return path.join(path.resolve(userDataDir), 'agent', 'memory');
}

/** 把入参路径归一为根内相对路径（正斜杠）；越界/非法返回 null */
function normalizeRelative(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const value = raw.replace(/\\/g, '/').trim();
  if (value.includes('\0')) return null;
  // 绝对路径（含 Windows 盘符）一律拒绝：入参只能是根内相对路径
  if (path.isAbsolute(value) || /^[A-Za-z]:/.test(value)) return null;
  const parts = value.split('/').filter((p) => p !== '' && p !== '.');
  if (parts.length === 0 || parts.some((p) => p === '..')) return null;
  return parts.join('/');
}

/** 相对路径 → 允许的种类（白名单） */
function kindOf(relative: string): LegacyMemoryKind | null {
  if (relative === 'SCRATCHPAD.md') return 'scratchpad';
  if (relative.startsWith('daily/')) return 'daily';
  if (relative.startsWith('recovery/')) return 'recovery';
  return null;
}

/**
 * 校验目标真实路径落在根内（防符号链接逃逸）。
 * @returns 绝对路径；越界返回 null
 */
function insideRoot(root: string, relative: string): string | null {
  const target = path.resolve(root, relative);
  try {
    const realRoot = fs.realpathSync(root);
    const realTarget = fs.realpathSync(target);
    const rel = path.relative(realRoot, realTarget);
    if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) return null;
    return realTarget;
  } catch {
    return null;
  }
}

/**
 * 列旧记忆文件（只读）。
 * @param userDataDir `<userData>` 根
 */
export function listLegacyMemory(userDataDir: string): LegacyMemoryResult<{ items: LegacyMemoryItem[] }> {
  const root = legacyMemoryRoot(userDataDir);
  const items: LegacyMemoryItem[] = [];
  const walk = (dir: string, kind: LegacyMemoryKind): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, kind);
        continue;
      }
      if (!entry.isFile()) continue;
      let stat: fs.Stats;
      try {
        stat = fs.statSync(full);
      } catch {
        continue;
      }
      const relative = path.relative(root, full).replace(/\\/g, '/');
      items.push({ path: relative, name: entry.name, kind, size: stat.size, mtime: stat.mtimeMs });
    }
  };
  const scratchpad = path.join(root, 'SCRATCHPAD.md');
  try {
    if (fs.statSync(scratchpad).isFile()) {
      const stat = fs.statSync(scratchpad);
      items.push({ path: 'SCRATCHPAD.md', name: 'SCRATCHPAD.md', kind: 'scratchpad', size: stat.size, mtime: stat.mtimeMs });
    }
  } catch {
    // 不存在：不列
  }
  walk(path.join(root, 'daily'), 'daily');
  walk(path.join(root, 'recovery'), 'recovery');
  items.sort((a, b) => a.path.localeCompare(b.path));
  return { ok: true, data: { items } };
}

/**
 * 读一个旧记忆文件（只读）。
 * @param userDataDir `<userData>` 根
 * @param rawPath 根内相对路径
 */
export function readLegacyMemory(
  userDataDir: string,
  rawPath: unknown,
): LegacyMemoryResult<LegacyMemoryReadData> {
  const relative = normalizeRelative(rawPath);
  if (relative === null) {
    return { ok: false, code: 1001, message: '参数错误：path 必须是记忆根内的相对路径' };
  }
  if (kindOf(relative) === null) {
    return { ok: false, code: 1001, message: '参数错误：只允许 SCRATCHPAD.md、daily/、recovery/ 下的文件' };
  }
  const root = legacyMemoryRoot(userDataDir);
  const real = insideRoot(root, relative);
  if (real === null) {
    return { ok: false, code: 1001, message: '参数错误：路径越界或文件不存在' };
  }
  let stat: fs.Stats;
  try {
    stat = fs.statSync(real);
  } catch {
    return { ok: false, code: 1001, message: '参数错误：文件不存在' };
  }
  if (!stat.isFile()) {
    return { ok: false, code: 1001, message: '参数错误：不是普通文件' };
  }
  if (stat.size > LEGACY_MEMORY_MAX_BYTES) {
    return {
      ok: false,
      code: 1008,
      message: `文件过大（${stat.size} 字节），上限 ${LEGACY_MEMORY_MAX_BYTES} 字节`,
    };
  }
  let text: string;
  try {
    text = fs.readFileSync(real, 'utf8');
  } catch (err) {
    return { ok: false, code: 1001, message: `读取失败：${err instanceof Error ? err.message : String(err)}` };
  }
  return { ok: true, data: { path: relative, text, mtime: stat.mtimeMs, size: stat.size } };
}
