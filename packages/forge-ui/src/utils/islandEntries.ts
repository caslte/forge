/**
 * 灵动岛行构建纯函数（生产实现①，2026-12-21）。
 *
 * 设计源：prototypes/goal-island-v8.html（用户拍板的最终稿）。岛只负责展示：
 * 按传入数据构建行、排序、判可见性；不存状态、不调度、不调 IPC。
 * 数据源与口径：目标走 goal/status（GoalStatusSnapshot），任务走 todoSnapshot.tasks
 * 全量（过滤 deleted、按 id 升序），请求走 ask/goal 的 request payload。
 */
import type { GoalStatusSnapshot } from '@forge/core';
import type { TodoSnapshot, TodoTask } from './todoPanel.ts';

export interface IslandGoalItem {
  /** 目标 id；读不到可为 null（仍按单目标显示） */
  id: string | null;
  /** 当前状态串（goalStatus 原始 text，如 "active 3m" / "paused" / "82k tok left"） */
  statusText: string;
  /** goal/status 快照（全文 + 用量）；null = 读不到（降级仍显示状态行） */
  goal: GoalStatusSnapshot | null;
}

/**
 * 行级执行者归属（2026-12-21 用户裁定）。
 *
 * 为什么不是「岛顶一排头像」：那只能说明「有人在干」，看不出谁在干哪一件。
 * 所以归属挂在行上——目标行标谁在跑这个目标，任务行标谁负责这组任务；
 * 请求行（ask / 目标裁决）不标：那是要用户处理的事，没有执行者。
 */
export type IslandRow =
  | { key: `ask:${string}`; kind: 'ask' }
  | { key: `goal-request:${string}`; kind: 'goal-request' }
  | { key: `goal:${string}`; kind: 'goal'; goal: IslandGoalItem; owner: IslandAvatar }
  | { key: 'task'; kind: 'task'; owner: IslandAvatar };

/** 行级执行者：请求行没有执行者（返回 null），目标/任务行归传入的执行者 */
export function rowOwner(row: IslandRow): IslandAvatar | null {
  return row.kind === 'goal' || row.kind === 'task' ? row.owner : null;
}

/**
 * 行顺序（v8）：ask → goal-request → goals（按传入顺序）→ task（仅任务行可见时）。
 * 每个请求最多一条；goals 允许 0..N；task 恒 0 或 1。
 */
export function buildIslandRows(input: {
  askRequest: { requestId: string } | null;
  goalRequest: { requestId: string } | null;
  goals: IslandGoalItem[];
  taskSnapshot: TodoSnapshot | null;
  /** 目标行/任务行的执行者；不传回退为当前引擎 1 枚（defaultIslandOwner） */
  owner?: IslandAvatar;
  /**
   * 任务行执行者覆盖（P4b 群话题）：宿主按会话活跃成员注入。
   * 不传 = 与 owner 相同（普通会话 / Bot 单聊行为不变）。目标行不受它影响（契约 §4）。
   */
  taskOwner?: IslandAvatar;
}): IslandRow[] {
  const owner = input.owner ?? defaultIslandOwner();
  const taskOwner = input.taskOwner ?? owner;
  const rows: IslandRow[] = [];
  if (input.askRequest !== null) rows.push({ key: `ask:${input.askRequest.requestId}`, kind: 'ask' });
  if (input.goalRequest !== null) {
    rows.push({ key: `goal-request:${input.goalRequest.requestId}`, kind: 'goal-request' });
  }
  for (const goal of input.goals) rows.push({ key: `goal:${goal.id ?? 'null'}`, kind: 'goal', goal, owner });
  if (summarizeIslandTasks(input.taskSnapshot).visible) rows.push({ key: 'task', kind: 'task', owner: taskOwner });
  return rows;
}

/** 任务全量投影：过滤 deleted、按 id 升序；不改原快照数组。 */
export function islandTasks(snapshot: TodoSnapshot | null): TodoTask[] {
  if (snapshot === null || !Array.isArray(snapshot.tasks)) return [];
  return snapshot.tasks
    .filter((t) => isRecord(t) && t.status !== 'deleted')
    .slice()
    .sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 任务行摘要与可见性：对齐 TodoPanel —— 全部完成自动隐藏，新任务再次出现。 */
export function summarizeIslandTasks(snapshot: TodoSnapshot | null): {
  tasks: TodoTask[];
  completed: number;
  total: number;
  allCompleted: boolean;
  visible: boolean;
} {
  const tasks = islandTasks(snapshot);
  const total = tasks.length;
  const completed = tasks.filter((t) => t.status === 'completed').length;
  const allCompleted = total > 0 && completed === total;
  return { tasks, completed, total, allCompleted, visible: total > 0 && !allCompleted };
}

/** 目标行可见性：空/null → 隐藏；trim 后等于 complete → 隐藏（完成态沿用 R04）。 */
export function goalRowVisible(statusText: string | null): boolean {
  if (statusText === null) return false;
  const t = statusText.trim();
  return t !== '' && t !== 'complete';
}

/**
 * goal/status 快照 → 岛目标行的状态串（B-12/E-06，FORGE-025）。
 *
 * 目标行原先只读 `goal.statusChanged` 的实时状态串：打开已有会话时 pi-goal 不会
 * 再推一次状态，而宿主已经从转录读到了 `goal/status` 快照。没有快照兜底，本地
 * 转录里有目标、岛却只剩任务行。带下划线的终局映射成 `parseGoalStatus` 认得的
 * head 前缀；空状态返回 null（不造假目标行）。
 */
export function goalStatusTextFromSnapshot(status: string | null | undefined): string | null {
  const raw = typeof status === 'string' ? status.trim() : '';
  if (raw === '') return null;
  if (raw === 'usage_limited') return 'usage';
  if (raw === 'budget_limited') return 'budget';
  return raw;
}

/**
 * 已运行时长格式化（与 v8 原型一致，只显示到分/秒；≥1h 省秒）。
 * 与 utils/formatElapsed.ts 的区别：后者是流式读秒（会显示 1h2m28s），
 * 岛上的「已运行」口径是 ≤1h 显示 m/s、≥1h 只显示 h/m（对齐原型台词 1m15s / 1h15m）。
 */
export function formatElapsed(seconds: number | undefined): string {
  if (seconds === undefined) return '';
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  const total = Math.floor(seconds);
  if (total < 60) return `${total}s`;
  const m = Math.floor(total / 60);
  const s = total % 60;
  if (m < 60) return s === 0 ? `${m}m` : `${m}m${s}s`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm === 0 ? `${h}h` : `${h}h${rm}m`;
}

/**
 * 「已运行」秒数：快照基数 + 取回后的本地增量（岛内每秒走秒，不刷 RPC）。
 *
 * 为什么不能直接用快照的 `timeUsedSeconds`：它只在 `goal/status` 刷新时变，
 * 而状态串不变就不会重拉 —— 目标刚启动时该值是 0，于是界面永远显示 0s。
 *
 * @param base 快照里的 timeUsedSeconds（可缺失 = 从 0 起算）
 * @param fetchedAtMs 快照取回时刻（ms）；null = 未知，不叠加增量
 * @param nowMs 当前时刻（ms）
 * @param running 目标是否处于运行态；false（暂停/完成/受阻…）时冻结在基数
 * @returns 秒数；base 缺失且非运行态 → undefined（不显示，避免凭空造 0）
 */
export function goalElapsedSeconds(
  base: number | undefined,
  fetchedAtMs: number | null,
  nowMs: number,
  running: boolean,
): number | undefined {
  const safeBase = base === undefined || !Number.isFinite(base) ? undefined : Math.max(0, base);
  if (!running) return safeBase === undefined ? undefined : Math.floor(safeBase);
  const start = safeBase ?? 0;
  // 时钟回拨（now < fetchedAt）时按 0 增量处理，绝不出现负数或倒跳
  const deltaSec = fetchedAtMs === null ? 0 : Math.max(0, (nowMs - fetchedAtMs) / 1000);
  return Math.floor(start + deltaSec);
}

/**
 * 执行者头像（DS Bot 式小圆头像，2026-12-21 用户要求）。
 *
 * 只描述「谁在做这个任务」：普通会话是当前引擎 1 枚；Bot 单聊是该 Bot；
 * 群话题是正在干活的成员。头像本身不承载状态机，工作态由 `working` 标注。
 */
export interface IslandAvatar {
  /** 稳定 id（列表 key 用） */
  id: string;
  /** 头像上的文字（1 个字符，见 avatarLabel） */
  label: string;
  /** 主题色（CSS 颜色值）；不传则用中性 token */
  color?: string;
  /** 是否正在干活（加状态环） */
  working?: boolean;
}

/**
 * 未传 owner 时的默认执行者：当前会话只有 pi 引擎 → 1 枚「π」头像。
 *
 * 引擎徽标来自 pi 生态的通用记号，不写死品牌色（颜色交给中性 token）。
 */
export function defaultIslandOwner(): IslandAvatar {
  return { id: 'engine-pi', label: 'π', working: true };
}

/** 头像文字：取名字首字符（中文取首字、英文取首字母）；空串兜底成「?」 */
export function avatarLabel(name: string): string {
  const trimmed = name.trim();
  if (trimmed === '') return '?';
  return Array.from(trimmed)[0] ?? '?';
}
