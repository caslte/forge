/**
 * 自动复盘的桌面侧装配（契约 §3.6.9 / §8.7）。
 *
 * core 的 `MemoryReview` 是纯逻辑（调度、单飞、重试、提示词、应用），**不知道** pi
 * 的存在；本模块把四件事接上：
 * 1. 转录在哪：pi 会话 JSONL（`resolveSessionFile` → `readReviewLines`）；
 * 2. 模型怎么调：当前会话模型的一次性调用（`completeAuxModel`，无工具、不进转录）；
 * 3. 记忆写哪：P1a 的 `MemoryStore`（走 per-scope 串行写队列）；
 * 4. 什么时候不跑：归档会话、开关关闭。
 *
 * 单独成文件而不是塞进 `createForgeCore`：那里的装配行已经很长，复盘要接的端口
 * 也有五六个，集中在这里更好读、也更好单测。
 */

import { MemoryReview } from '@forge/core';
import type {
  MemoryScope,
  ReviewCompletePort,
  ReviewCursorMapPort,
  ReviewLine,
  ReviewMemoryPort,
} from '@forge/core';

import { completeAuxModel, type AuxModelRequest } from './piAuxModel.ts';
import { readReviewLines } from './piReviewTranscript.ts';

/** 作用域 → 复盘条目写入者（契约 §3.6.9：user='user' / bot=botId / group=管理员 botId） */
export function reviewByOf(
  scope: MemoryScope,
  adminBotIdOf: (groupId: string) => string | undefined,
): string | undefined {
  if (scope.kind === 'user') return 'user';
  if (scope.kind === 'bot') return scope.botId;
  return adminBotIdOf(scope.groupId);
}

/** 组装辅助调用参数：把 core 的 AbortSignal 透传下去（15s 超时能真正 abort 底层请求） */
export function auxRequestOf(
  request: { system: string; user: string; signal?: AbortSignal },
  model: string,
  modelsPath: string,
): AuxModelRequest {
  return {
    model,
    system: request.system,
    user: request.user,
    modelsPath,
    ...(request.signal !== undefined ? { signal: request.signal } : {}),
  };
}

/** 复盘装配依赖 */
export interface PiMemoryReviewDeps {
  /** 记忆读写端口（P1a MemoryStore） */
  memory: ReviewMemoryPort;
  /** 游标存储（P1c `ReviewCursors`） */
  cursors: ReviewCursorMapPort;
  /** 会话 → 作用域（P1a MemoryService.resolveScope） */
  resolveScope(sessionId: string): { ok: true; data: { scope: MemoryScope } } | { ok: false; code: number; message: string };
  /** 会话 → 转录文件路径（core 的 resolveSessionFile） */
  resolveSessionFile(sessionId: string): string | undefined;
  /** 会话 → 生效模型 ID（取不到 = 复盘失败，计入重试） */
  resolveSessionModel(sessionId: string): Promise<string | undefined>;
  /** pi models.json 路径 */
  modelsPath: string;
  /** 会话是否已归档（归档不复盘，契约 §3.6.9） */
  isArchived(sessionId: string): boolean;
  /** 开关 `memory.autoReview`（默认开） */
  enabled(): boolean;
  /** 群作用域的写入者：管理员 botId（契约 §3.6.9 by: <botId|user>） */
  adminBotIdOf(groupId: string): string | undefined;
  /** 计时器（生产不传 = core 用全局；测试可注入可控计时器） */
  setTimeoutFn?: (fn: () => void, ms: number) => unknown;
  clearTimeoutFn?: (handle: unknown) => void;
}

/**
 * 装配一个复盘器。
 *
 * @param deps 依赖（见 `PiMemoryReviewDeps`）
 * @param deps.memory 记忆读写端口
 * @returns 复盘器（`scheduleIdle` / `noteActivity` 驱动）
 */
export function createPiMemoryReview(deps: PiMemoryReviewDeps): MemoryReview {
  const transcript = {
    async readLines(sessionId: string): Promise<ReviewLine[]> {
      const file = deps.resolveSessionFile(sessionId);
      if (file === undefined) return [];
      return readReviewLines(file);
    },
  };
  const complete: ReviewCompletePort = {
    async complete(request): Promise<string> {
      const model = await deps.resolveSessionModel(request.sessionId);
      if (model === undefined || model === '') {
        throw new Error('会话没有可用模型，无法复盘');
      }
      return completeAuxModel(auxRequestOf(request, model, deps.modelsPath));
    },
  };
  // MemoryReview 的构造函数在 core 里；这里只做端口装配（便于单测用替身）
  return new MemoryReview({
    scopeFor: (sessionId) => {
      const resolved = deps.resolveScope(sessionId);
      return resolved.ok ? resolved.data.scope : null;
    },
    labelOf: (scope) => {
      if (scope.kind === 'user') return '用户本人';
      if (scope.kind === 'bot') return `Bot ${scope.botId}`;
      return `群 ${scope.groupId}`;
    },
    isArchived: (sessionId) => deps.isArchived(sessionId),
    byOf: (scope) => reviewByOf(scope, deps.adminBotIdOf),
    transcript,
    memory: deps.memory,
    complete,
    enabled: () => deps.enabled(),
    cursors: deps.cursors,
    setTimeoutFn: deps.setTimeoutFn,
    clearTimeoutFn: deps.clearTimeoutFn,
  });
}
