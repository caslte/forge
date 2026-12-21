/**
 * 成员 agent 文件的运行时落盘（FORGE-016 / P4a，设计稿 §6.2）。
 *
 * 契约 §1.3：Bot 的 agent 定义落 `<userData>/agent/agents/bot-<botId>.md`
 * （pi-subagents frontmatter + body）。内容由 P3c 的 `buildMemberAgentMarkdown` 生成，
 * 本模块只负责「什么时候写、写到哪、别重复写」。
 *
 * 为什么要「内容变了才写」：每次派活都重写会让文件 mtime 一直变，pi-subagents 的
 * loader 可能因 mtime 变化重新解析；同时也避免并发派活时两个写入互相覆盖
 * （写同一个文件 → 用 tmp + rename 原子替换）。
 *
 * **不写职责之外的任何东西**：frontmatter 的 `exclude_extensions: pi-memory` 与
 * `disallowed_tools`（goal/todo/ask_user/记忆工具）由 P3c 模板固定，这里不重写逻辑。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import {
  buildMemberAgentMarkdown,
  memberAgentType,
  type MemberAgentInput,
} from './memberAgentFile.ts';

/** 落盘结果 */
export type EnsureMemberAgentResult =
  | { ok: true; filePath: string; written: boolean }
  | { ok: false; message: string };

/**
 * 确保成员的 agent 文件存在且内容最新。
 *
 * @param agentDir pi 的 agent 目录（= `<userData>/agent`）
 * @param input Bot 信息（id / 名字 / 角色 / 职责 / 颜色）
 */
export function ensureMemberAgentFile(
  agentDir: string,
  input: Omit<MemberAgentInput, 'instructions'> & { instructions: string },
): EnsureMemberAgentResult {
  const dir = path.join(path.resolve(agentDir), 'agents');
  const filePath = path.join(dir, `${memberAgentType(input.botId)}.md`);
  const content = buildMemberAgentMarkdown(input);
  try {
    fs.mkdirSync(dir, { recursive: true });
    const existing = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : null;
    if (existing === content) {
      return { ok: true, filePath, written: false };
    }
    // 原子替换：先写 tmp 再 rename（并发派活不会写到半截文件）
    const tmp = `${filePath}.tmp-${createHash('md5').update(content).digest('hex').slice(0, 8)}`;
    fs.writeFileSync(tmp, content, 'utf8');
    fs.renameSync(tmp, filePath);
    return { ok: true, filePath, written: true };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}
