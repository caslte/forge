/**
 * pi-goal 设置文件（`<agentDir>/pi-goal.json`）的读写。
 *
 * 为什么 forge 直接改它的文件：pi-goal 没有暴露设置写入的 RPC / 命令，唯一入口就是
 * 这个 JSON（它自己的 `settings.ts:91-139` 也是这么读写的）。所以这里必须**完全
 * 按它的规矩来**，否则等于替用户改配置还改坏：
 *
 * 1. **读-改-写**：整份 JSON 读进来，只动 `continuationLimits` 下的两个键，
 *    其它键（`rpc`、以及它以后新增的）原样保留。
 * 2. **留空 = 删键**：`automaticTurns` 留空时删掉该键，让 pi-goal 回落到它自己的
 *    默认（25 轮）。写 `null` 在 pi-goal 里是「不限」——另一个语义，会让目标失去
 *    轮次熔断这层兜底。
 * 3. **非法值拒绝**：只接受正整数；0 / 负数 / 小数 / NaN 一律抛错且不动文件
 *    （写坏会让 pi-goal 把整个设置文件判为 invalid，用户的配置全部失效）。
 * 4. **原子写**：临时文件 + rename，中途崩溃不留半个 JSON。
 */

import fs from 'node:fs';
import path from 'node:path';

import { resolvePiAgentDir } from './piSessionPaths.ts';

/** pi-goal 设置文件名（其 `settings.ts:6` 的 `GOAL_SETTINGS_FILE`） */
export const PI_GOAL_SETTINGS_FILE = 'pi-goal.json';

/** forge 关心的两个字段；undefined = 沿用 pi-goal 默认 */
export interface GoalSettings {
  automaticTurns?: number;
  noProgressTurns?: number;
}

/**
 * 写入载荷。
 * 字段缺省（或 undefined）= 不改该键；显式 null = 删除该键（回落 pi-goal 默认）；number = 写入。
 */
export interface GoalSettingsPatch {
  automaticTurns?: number | null;
  noProgressTurns?: number | null;
}

/** 默认设置文件路径（生产 = `<userData>/agent/pi-goal.json`） */
export function resolveGoalSettingsPath(agentDir?: string): string {
  return path.join(resolvePiAgentDir(agentDir), PI_GOAL_SETTINGS_FILE);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 正安全整数校验（pi-goal 的 `ContinuationLimit` 只接受正整数或 null） */
function assertPositiveInt(value: number, field: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${field} 必须是正整数（收到 ${String(value)}）`);
  }
}

/**
 * 读设置。
 * 文件不存在 / 损坏 / 字段缺失一律返回 undefined（= 沿用 pi-goal 默认），不抛错 ——
 * 这是设置页的只读取数，一个坏文件不该把整页打挂。
 */
export function readGoalSettings(settingsPath?: string): GoalSettings {
  const file = settingsPath ?? resolveGoalSettingsPath();
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
  if (!isRecord(raw)) return {};
  const limits = raw.continuationLimits;
  if (!isRecord(limits)) return {};
  const automaticTurns = limits.automaticTurns;
  const noProgressTurns = limits.noProgressTurns;
  return {
    ...(typeof automaticTurns === 'number' && Number.isSafeInteger(automaticTurns) && automaticTurns > 0
      ? { automaticTurns }
      : {}),
    ...(typeof noProgressTurns === 'number' && Number.isSafeInteger(noProgressTurns) && noProgressTurns > 0
      ? { noProgressTurns }
      : {}),
  };
}

/**
 * 写设置（读-改-写，保留未知键）。
 * @param settingsPath 目标文件；省略用默认路径
 * @param patch 要写的字段；缺省 = 不改该键；显式 null = 删除该键（回落 pi-goal 默认）
 * @throws 任一字段非正整数时抛错，且**不改动文件**
 */
export function writeGoalSettings(patch: GoalSettingsPatch, settingsPath?: string): void {
  const file = settingsPath ?? resolveGoalSettingsPath();

  // 用 hasOwnProperty 区分「缺省 = 不改」和「显式 null = 删除该键」：
  // 不能拿 undefined 当删除信号 —— 只传一个字段时另一字段本来就是 undefined。
  const hasAutomaticTurns = Object.prototype.hasOwnProperty.call(patch, 'automaticTurns');
  const hasNoProgressTurns = Object.prototype.hasOwnProperty.call(patch, 'noProgressTurns');

  // 先校验全部，再动文件：避免"写了半个合法、后面抛错"导致文件处于半新半旧状态
  if (hasAutomaticTurns && patch.automaticTurns != null) assertPositiveInt(patch.automaticTurns, 'automaticTurns');
  if (hasNoProgressTurns && patch.noProgressTurns != null) assertPositiveInt(patch.noProgressTurns, 'noProgressTurns');

  // 读-改-写：未知键原样保留
  let existing: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (isRecord(parsed)) existing = parsed;
  } catch {
    // 不存在 / 损坏：从空对象起步（损坏文件也要能被设置页修复）
  }

  const limits = isRecord(existing.continuationLimits) ? { ...existing.continuationLimits } : {};

  if (hasAutomaticTurns) {
    if (patch.automaticTurns === null) delete limits.automaticTurns;
    else if (patch.automaticTurns !== undefined) limits.automaticTurns = patch.automaticTurns;
  }

  if (hasNoProgressTurns) {
    if (patch.noProgressTurns === null) delete limits.noProgressTurns;
    else if (patch.noProgressTurns !== undefined) limits.noProgressTurns = patch.noProgressTurns;
  }

  existing.continuationLimits = limits;

  fs.mkdirSync(path.dirname(file), { recursive: true });
  // 原子写：临时文件 + rename（同目录保证 rename 是原子的）
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(existing, null, 2)}\n`);
  fs.renameSync(tmp, file);
}
