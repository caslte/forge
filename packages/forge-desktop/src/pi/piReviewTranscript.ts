/**
 * 读 pi 会话转录 → 自动复盘用的「行」（契约 §3.6.9 的转录侧）。
 *
 * 与 `loadPiSessionHistory` 同一读取器（`SessionManager` + `getBranch()`）：转录格式
 * 归 pi 管，自己解析 JSONL 迟早被格式演进打翻。
 *
 * 与界面历史的差别只有一个，而且是**故意的**：界面上被折叠的 pi-goal 目标提示词，
 * 在这里被降级为「素材」而不是「用户原话」。它是模型自己生成的目标文本，
 * 当成用户说的就等于让模型把自己的话升级成用户的规则（信任边界被绕过）。
 *
 * 行的 `seq` = 该条目在分支里的下标（游标单位）。下标取自分支位置而非行序号，
 * 这样「跳过非消息条目」不会让游标错位。
 */

import fs from 'node:fs';

import { SessionManager } from '@earendil-works/pi-coding-agent';

import type { ReviewLine, ReviewWho } from '@forge/core';

import { collapseGoalPrompt, isGoalInjectedPrompt } from './goalPromptFilter.ts';
import { stripThinkingContent } from './thinkingFilter.ts';

/** 转录里一条消息的形状（只断言我们真正读的字段） */
type PiContentPart = {
  type?: string;
  text?: string;
};

type PiMessage = {
  role?: string;
  content?: string | PiContentPart[];
};

/** 一次最多读多少条目（防超长转录把内存吃满；超出时只读最近的一段） */
export const REVIEW_MAX_ENTRIES = 4_000;

/** 取消息正文（字符串或 parts 数组） */
function extractText(message: PiMessage): string {
  if (typeof message.content === 'string') return message.content;
  if (!Array.isArray(message.content)) return '';
  return message.content
    .filter((part) => part?.type === 'text' || typeof part?.text === 'string')
    .map((part) => part.text ?? '')
    .join('\n');
}

/**
 * 消息角色 → 复盘行角色。
 *
 * - `user` = 用户本人原话（唯一有规则权威）
 * - `assistant` = 模型自己的回复（素材）
 * - 其它（工具结果、系统消息等）= 素材
 */
function whoOf(role: string | undefined): ReviewWho {
  if (role === 'user') return 'user';
  if (role === 'assistant') return 'assistant';
  return 'tool';
}

/**
 * 读转录里可复盘的行。
 *
 * @param sessionFile 会话转录绝对路径（由 core 的 resolveSessionFile 给出）
 * @returns 行列表（按 seq 升序）；文件不存在 / 读不出 → 空数组
 */
export function readReviewLines(sessionFile: string): ReviewLine[] {
  let entries: readonly unknown[];
  try {
    if (!fs.existsSync(sessionFile) || fs.statSync(sessionFile).size === 0) return [];
    entries = SessionManager.open(sessionFile, undefined, undefined).getBranch();
  } catch {
    // 损坏 / 权限 / 格式变更：对复盘来说都是「读不到」，退化为空而不是抛错
    return [];
  }

  const lines: ReviewLine[] = [];
  const start = Math.max(0, entries.length - REVIEW_MAX_ENTRIES);
  for (let i = start; i < entries.length; i += 1) {
    const entry = entries[i] as { type?: string; message?: PiMessage } | undefined;
    if (entry?.type !== 'message') continue;
    const message = entry.message;
    if (!message?.role) continue;
    // system 是模型上下文（pi 每会话开头一条），不是对话内容
    if (message.role === 'system') continue;
    let text = stripThinkingContent(extractText(message));
    if (text.trim() === '') continue;
    let who = whoOf(message.role);
    if (who === 'user' && isGoalInjectedPrompt(text)) {
      // 目标提示词是模型生成的，不是用户说的：降级为素材
      text = collapseGoalPrompt(text);
      who = 'tool';
    }
    lines.push({ seq: i, who, text });
  }
  return lines;
}
