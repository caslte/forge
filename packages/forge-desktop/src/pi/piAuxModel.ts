/**
 * 独立模型调用通道（契约 §8.7）：给自动复盘用的一次性调用。
 *
 * 与会话里跑的模型调用**完全分开**：
 * - 不进对话转录（复盘读什么、写什么都不该出现在用户的会话历史里）；
 * - 不带工具（复盘只需要模型看一段素材、给一份 JSON；给它工具等于让后台任务
 *   在用户不知情时动文件）；
 * - 不触发工具审批（没有工具就没什么可审批的）；
 * - 用**当前会话的模型**（同源 `resolvePiModel`），费用记在同一个模型上。
 *
 * 实现走 pi 的 `ModelRuntime.completeSimple`：一次请求一次答复，不建会话、不落转录。
 */

import type { AssistantMessage } from '@earendil-works/pi-ai';

import { getPiModelRuntime, resolvePiModel } from './piModelResolver.ts';

/** 一次辅助调用的入参 */
export interface AuxModelRequest {
  /** forge 模型 ID（`resolvePiModel` 认这个） */
  model: string;
  /** 系统提示词 */
  system: string;
  /** 用户输入（一次） */
  user: string;
  /** pi models.json 路径（生产 = <userData>/agent/models.json） */
  modelsPath?: string;
  /** 输出上限（tokens）；缺省 2000 */
  maxTokens?: number;
  /** 中止信号 */
  signal?: AbortSignal;
}

/** 辅助调用失败（超时/限流/未配置/空答复都归它；调用方按失败处理 → 计入重试） */
export class AuxModelError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuxModelError';
  }
}

/** 取答复正文（拼所有 text 段；空则抛错） */
function textOf(message: AssistantMessage): string {
  const parts: string[] = [];
  for (const part of message.content) {
    if (part.type === 'text' && typeof part.text === 'string') parts.push(part.text);
  }
  const text = parts.join('\n').trim();
  if (text === '') throw new AuxModelError('模型没有返回任何内容');
  return text;
}

/**
 * 做一次独立模型调用并返回纯文本答复。
 *
 * @throws AuxModelError 模型未配置 / 调用失败 / 答复为空
 */
export async function completeAuxModel(request: AuxModelRequest): Promise<string> {
  const modelsPath = request.modelsPath;
  const runtime = await getPiModelRuntime(modelsPath);
  const model = await resolvePiModel(request.model, modelsPath);
  const message = await runtime.completeSimple(
    model,
    {
      systemPrompt: request.system,
      messages: [{ role: 'user', content: request.user, timestamp: Date.now() }],
    },
    {
      maxTokens: request.maxTokens ?? 2_000,
      ...(request.signal !== undefined ? { signal: request.signal } : {}),
    },
  );
  if (message.stopReason === 'error' || message.errorMessage !== undefined) {
    throw new AuxModelError(message.errorMessage ?? '模型调用失败');
  }
  return textOf(message);
}
