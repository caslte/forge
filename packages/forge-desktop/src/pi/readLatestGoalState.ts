/**
 * 读会话转录里最后一条 pi-goal 目标状态（goal 面板 / 状态位的取数核心）。
 *
 * 为什么读转录而不是另找通道：pi-goal 每次状态变化都往会话转录追加一条
 * `goal-state` custom entry（`runtime.ts:1168` → `pi.appendEntry("goal-state", {goal})`，
 * 形状见其 `persistence.ts:64` 的 `serializeGoalState`）。那是它的**持久真源**，
 * 里面有面板需要的全部字段（目标全文、轮次、token 预算与用量、耗时、熔断计数、等待原因），
 * 而 `ctx.ui.setStatus` 的状态串只够画一行徽标。
 *
 * 与 `loadPiSessionHistory` 用同一个读取器（`SessionManager` + `getBranch()`）：
 * 不手写 JSONL 解析 —— 转录格式归 pi 管，自己解析迟早被格式演进打翻。
 *
 * 失败语义：文件不存在 / 空 / 损坏 / 无 goal-state 一律返回 `null`（= 无目标），
 * 绝不抛错 —— 这是 UI 的只读取数，一个坏转录不该把整条 RPC 打挂。
 */

import fs from 'node:fs';

import { SessionManager } from '@earendil-works/pi-coding-agent';

/** pi-goal `ActiveGoal` 的面板投影（字段名与 pi-goal 一致，不做语义重命名） */
export interface PiGoalState {
  /** 目标全文（pi-goal 的 `text`，可达 4000 字） */
  text: string;
  /** pi-goal 的状态机取值（原文透出，forge 不重新解释） */
  status: string;
  /** 目标标识；pi-goal 在 resume/edit 时会换新的 */
  id: string;
  /** 每轮自增的显示计数 */
  iteration: number;
  /** 已用自动轮次（徽标 / 面板的「12/25」） */
  automaticModelTurns: number;
  /** token 预算；未设置时为 undefined = 不限 */
  tokenBudget?: number;
  tokensUsed: number;
  timeUsedSeconds: number;
  /** 连续无进展计数（熔断用） */
  toolFreeRepeatCount: number;
  /** 等待外部事件时的原因与唤醒时间 */
  waiting?: { reason: string; resumeAt?: number };
}

/** 转录里一条 pi-goal 状态记录的形状（只断言我们真正读的字段） */
type GoalStateEntry = {
  type?: string;
  customType?: string;
  data?: { goal?: unknown };
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * 把 `ActiveGoal` 归一成面板投影。
 * 关键字段缺失（id / text / status）即视为不可用 —— 返回 null 比返回半个目标安全：
 * 半个目标会让面板显示空白标题，用户以为目标坏了。
 */
function toGoalState(raw: unknown): PiGoalState | null {
  if (!isRecord(raw)) return null;
  const id = typeof raw.id === 'string' && raw.id !== '' ? raw.id : undefined;
  const text = typeof raw.text === 'string' && raw.text !== '' ? raw.text : undefined;
  const status = typeof raw.status === 'string' && raw.status !== '' ? raw.status : undefined;
  if (id === undefined || text === undefined || status === undefined) return null;

  const waitingRaw = raw.waiting;
  const waiting =
    isRecord(waitingRaw) && typeof waitingRaw.reason === 'string'
      ? {
          reason: waitingRaw.reason,
          ...(num(waitingRaw.resumeAt) !== undefined ? { resumeAt: num(waitingRaw.resumeAt)! } : {}),
        }
      : undefined;

  const tokenBudget = num(raw.tokenBudget);

  return {
    id,
    text,
    status,
    iteration: num(raw.iteration) ?? 0,
    automaticModelTurns: num(raw.automaticModelTurns) ?? 0,
    ...(tokenBudget !== undefined ? { tokenBudget } : {}),
    tokensUsed: num(raw.tokensUsed) ?? 0,
    timeUsedSeconds: num(raw.timeUsedSeconds) ?? 0,
    toolFreeRepeatCount: num(raw.toolFreeRepeatCount) ?? 0,
    ...(waiting !== undefined ? { waiting } : {}),
  };
}

/**
 * 读目标状态。
 * @param sessionFile 会话转录绝对路径（由 core 的 resolveSessionFile 给出）
 * @returns 最后一条 `goal-state` 的目标；无目标 / 读不出 → null
 */
export function readLatestGoalState(sessionFile: string): PiGoalState | null {
  let entries: readonly unknown[];
  try {
    if (!fs.existsSync(sessionFile) || fs.statSync(sessionFile).size === 0) return null;
    entries = SessionManager.open(sessionFile, undefined, undefined).getBranch();
  } catch {
    // 损坏 / 权限 / 格式变更：对用户都是"读不出"，退化为无目标而不是报错
    return null;
  }

  // 从尾部倒着找：目标状态是"最后一条有效即当前"，正序全扫是白做功
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i] as GoalStateEntry | undefined;
    if (entry?.type !== 'custom' || entry.customType !== 'goal-state') continue;
    // 命中 pipeline 里最新的一条 goal-state：goal=null 表示已清除，后面的旧记录不可再用
    return toGoalState(entry.data?.goal);
  }
  return null;
}
