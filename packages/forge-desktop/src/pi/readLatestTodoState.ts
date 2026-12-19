/**
 * 读会话转录里最后一条 rpiv-todo 步骤快照（CV-S15 / conversation/getTodoSnapshot 取数核心）。
 *
 * 为什么读转录：rpiv-todo 把每次状态变更都追加一条 `rpiv-todo-state` custom entry
 * （`todo.ts:91` → `pi.appendEntry(STATE_ENTRY_TYPE, toolResult.details)`，形状见其
 * `tool/types.ts:67` 的 TaskDetails），这是它的持久真源、last-write-wins。
 * forge **只读**，不另造步骤存储、不改插件源码 —— 与 readLatestGoalState 读 goal-state 同款。
 *
 * 与 loadPiSessionHistory 共用 SessionManager + getBranch()，不手解 JSONL ——
 * 转录格式归 pi 管，自己解析迟早被格式演进打翻。
 *
 * 失败语义：文件不存在 / 空 / 损坏 / 无 rpiv-todo-state / 最后一条结构非法 → null
 * （= 无步骤），绝不抛错 —— 这是 UI 只读取数，一个坏转录不该把整条 RPC 打挂。
 */

import fs from 'node:fs';

import { SessionManager } from '@earendil-works/pi-coding-agent';

/** rpiv-todo Task 的面板投影（字段名与插件一致，不做语义重命名） */
export interface PiTodoTask {
  id: number;
  subject: string;
  status: 'pending' | 'in_progress' | 'completed' | 'deleted';
  activeForm?: string;
  blockedBy?: number[];
  owner?: string;
}

/** 对齐 UI TodoSnapshot 的形状（只取 forge 展示会用到的字段） */
export interface PiTodoSnapshot {
  tasks: PiTodoTask[];
  nextId: number;
}

const TASK_STATUSES: ReadonlySet<string> = new Set(['pending', 'in_progress', 'completed', 'deleted']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toTask(raw: unknown): PiTodoTask | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== 'number' || !Number.isFinite(raw.id)) return null;
  if (typeof raw.status !== 'string' || !TASK_STATUSES.has(raw.status)) return null;
  const task: PiTodoTask = {
    id: raw.id,
    subject: typeof raw.subject === 'string' ? raw.subject : '',
    status: raw.status as PiTodoTask['status'],
  };
  if (typeof raw.activeForm === 'string') task.activeForm = raw.activeForm;
  if (Array.isArray(raw.blockedBy) && raw.blockedBy.every((v) => typeof v === 'number')) {
    task.blockedBy = raw.blockedBy as number[];
  }
  if (typeof raw.owner === 'string') task.owner = raw.owner;
  return task;
}

/** TaskDetails → 面板快照；结构非法返回 null（降级，不抛）。 */
function toTodoSnapshot(raw: unknown): PiTodoSnapshot | null {
  if (!isRecord(raw) || !Array.isArray(raw.tasks)) return null;
  if (typeof raw.nextId !== 'number' || !Number.isFinite(raw.nextId)) return null;
  const tasks: PiTodoTask[] = [];
  for (const item of raw.tasks) {
    const task = toTask(item);
    if (task !== null) tasks.push(task);
  }
  return { tasks, nextId: raw.nextId };
}

/**
 * 读最后一条 rpiv-todo-state 快照。
 * @param sessionFile 会话转录绝对路径（由 core 的 resolveSessionFile 给出）
 * @returns 最后一条有效快照；无步骤 / 读不出 → null
 */
export function readLatestTodoState(sessionFile: string): PiTodoSnapshot | null {
  let entries: readonly unknown[];
  try {
    if (!fs.existsSync(sessionFile) || fs.statSync(sessionFile).size === 0) return null;
    entries = SessionManager.open(sessionFile, undefined, undefined).getBranch();
  } catch {
    return null;
  }

  // 从尾部倒着找：最后一条 rpiv-todo-state 即当前步骤快照，命中即停（last-write-wins）。
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i] as { type?: string; customType?: string; data?: unknown } | undefined;
    if (entry?.type !== 'custom' || entry.customType !== 'rpiv-todo-state') continue;
    return toTodoSnapshot(entry.data);
  }
  return null;
}
