/**
 * 目标设置 RPC 方法（goal 接入，2026-11-03）。
 *
 * 与 core 里其它 RPC 方法不同，这一组**不经过 forge-core**：设置文件是 pi-goal 的
 * 私有配置（`<agentDir>/pi-goal.json`），路径由 desktop 解析，core 保持纯 Node 且
 * 不认识 pi 的目录约定。这与 `piModelsFileAdapter` / `skillService` 同一处置方式 ——
 * core 定契约，desktop 注入实现。
 *
 * 方法名与信封沿用 forge 惯例：`<domain>/<camelVerb>` + `{code,message,data}`。
 */

import type { GoalSettings, GoalSettingsPatch } from './pi/piGoalSettings.ts';
import { readGoalSettings, resolveGoalSettingsPath, writeGoalSettings } from './pi/piGoalSettings.ts';

/** RPC 信封（与 core 的 RpcResult 同形，避免 desktop 依赖 core 的运行时） */
interface RpcResult {
  code: number;
  message: string;
  data: unknown;
}

/** 方法表（由 createForgeCore 合并进总表） */
export interface GoalSettingsMethods {
  methods: Record<string, (params: unknown) => RpcResult>;
}

export interface GoalSettingsMethodsDeps {
  /** pi agent 目录（生产 = `<userData>/agent`，由 main.ts 注入） */
  agentDir?: string;
}

function ok(data: unknown): RpcResult {
  return { code: 0, message: 'success', data };
}

function fail(code: number, message: string): RpcResult {
  return { code, message, data: null };
}

function readPatch(params: unknown): { patch: GoalSettingsPatch } | { error: string } {
  if (typeof params !== 'object' || params === null) {
    return { error: '参数错误：params 必须为对象' };
  }
  const raw = params as Record<string, unknown>;
  const patch: GoalSettingsPatch = {};

  // 三个分支：字段缺省 = 不改；显式 null = 删除该键（回落 pi-goal 默认）；数字 = 写入。
  // 必须用 hasOwnProperty：`field in raw` 会把原型链上的同名键也算进来。
  for (const field of ['automaticTurns', 'noProgressTurns'] as const) {
    if (!Object.prototype.hasOwnProperty.call(raw, field)) continue;
    const value = raw[field];
    if (value === null) {
      patch[field] = null;
      continue;
    }
    if (typeof value !== 'number') {
      return { error: `参数错误：${field} 必须是正整数或 null` };
    }
    patch[field] = value;
  }
  return { patch };
}

/**
 * 构造 goal 设置方法表。
 *
 * 两件事分开（读 / 写）而不是一个 save：设置页需要一个"当前值"来源来显示默认态
 * （文件里没有键 = 沿用 pi-goal 默认，UI 要能区分"没设置"和"设成了某个值"）。
 */
export function createGoalSettingsMethods(deps: GoalSettingsMethodsDeps = {}): GoalSettingsMethods {
  const settingsPath = resolveGoalSettingsPath(deps.agentDir);

  return {
    methods: {
      /** 读当前设置（缺失字段不出现在结果里 = 沿用 pi-goal 默认） */
      'goal/getSettings': (): RpcResult => {
        try {
          const settings: GoalSettings = readGoalSettings(settingsPath);
          return ok({ settings });
        } catch (err) {
          return fail(5000, `读取目标设置失败: ${err instanceof Error ? err.message : String(err)}`);
        }
      },

      /** 写设置（读-改-写保留未知键；字段为 null = 删除该键回落默认） */
      'goal/saveSettings': (params): RpcResult => {
        const parsed = readPatch(params);
        if ('error' in parsed) return fail(1001, parsed.error);
        try {
          writeGoalSettings(parsed.patch, settingsPath);
          // 回读一次：让 UI 直接拿到落盘后的真实值，不用自己猜"留空到底存了什么"
          const settings: GoalSettings = readGoalSettings(settingsPath);
          return ok({ settings });
        } catch (err) {
          // 非法值（0 / 负数 / 小数）在这里被 pi-goal 设置模块拒掉 → 1001 而不是 5000
          const message = err instanceof Error ? err.message : String(err);
          return fail(message.includes('正整数') ? 1001 : 5000, message);
        }
      },
    },
  };
}