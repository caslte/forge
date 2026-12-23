/**
 * 「新会话 → 群话题 → ＋ 新建群」的纯逻辑（FORGE-022）。
 *
 * 单独成 TS 文件是为了可单测：项目没有组件测试库（无 @vue/test-utils/jsdom），
 * 交互走 E2E，校验/命名这类纯函数用 node:test 直接测。
 */
import type { BotOption } from '../botOrgApi';

/** 就地建群的校验错误键（文案在组件里按 i18n 渲染） */
export type NewGroupError =
  | 'admin-required'
  | 'members-required'
  | 'message-required'
  | 'workdir-required'
  | 'over-limit';

/** 表单草稿（校验用最小字段） */
export interface NewGroupDraft {
  adminBotId: string;
  memberIds: string[];
  firstMessage: string;
  workDir: string;
}

/** 群成员上限（与 groupService GROUP_LIMITS.members 一致；管理员计入） */
export const GROUP_MEMBER_LIMIT = 12;

/** 群名上限（与 groupService GROUP_LIMITS.name 一致；超了服务端 1001） */
export const GROUP_NAME_LIMIT = 60;

/** 管理员候选：必须是 pi 引擎（group/createGroup 的 validateAdmin） */
export function adminCandidates(bots: BotOption[]): BotOption[] {
  return bots.filter((b) => b.engine === 'pi');
}

/** 成员候选：除管理员外的全部 Bot（管理员由会话本身承担、自动计入群成员） */
export function memberCandidates(bots: BotOption[], adminBotId: string): BotOption[] {
  return bots.filter((b) => b.botId !== adminBotId);
}

/** 群成员总数（管理员自动计入，去重） */
export function memberTotal(adminBotId: string, memberIds: string[]): number {
  return new Set([adminBotId, ...memberIds].filter((id) => id !== '')).size;
}

/**
 * 校验：通过返回 null，否则返回错误键（顺序 = 界面提示优先级）。
 * `requireWorkDir=false` 用于无项目场景：workDir 省略，由服务端落到自由工作区默认。
 */
export function validateNewGroup(
  draft: NewGroupDraft,
  limit = GROUP_MEMBER_LIMIT,
  requireWorkDir = true,
): NewGroupError | null {
  if (draft.adminBotId === '') return 'admin-required';
  if (draft.memberIds.length === 0) return 'members-required';
  if (memberTotal(draft.adminBotId, draft.memberIds) > limit) return 'over-limit';
  if (draft.firstMessage.trim() === '') return 'message-required';
  if (requireWorkDir && draft.workDir.trim() === '') return 'workdir-required';
  return null;
}

/**
 * 群名自动生成：成员名拼（最多 3 个，其余「等 N 人」）。
 *
 * 必须 ≤60 字（服务端 groupService 对 >60 返回 1001，而界面上没有群名输入框，
 * 长 Bot 名会把建群卡死）：先为「等 N 人」后缀留预算，再逐个塞名字，塞不下就截断。
 */
export function autoGroupName(adminName: string, memberNames: string[], limit = GROUP_NAME_LIMIT): string {
  const names = [adminName, ...memberNames].filter((n) => n !== '');
  if (names.length === 0) return '新群';
  const suffix = names.length > 3 ? `等 ${names.length} 人` : '';
  const budget = Math.max(1, limit - suffix.length);
  let head = '';
  for (const name of names.slice(0, 3)) {
    const next = head === '' ? name : `${head}、${name}`;
    if (next.length > budget) break;
    head = next;
  }
  // 第一个名字就超预算：硬截断
  if (head === '') head = names[0]!.slice(0, budget);
  return `${head}${suffix}`.slice(0, limit);
}

/**
 * 群名去重：群名全局唯一（1003），已被占用就加（2）（3）…；
 * 加后缀前先给后缀留位置，保证结果 ≤60 字。
 */
export function uniqueGroupName(base: string, taken: string[], max = 5, limit = GROUP_NAME_LIMIT): string {
  const fit = (s: string): string => (s.length > limit ? s.slice(0, limit) : s);
  const first = fit(base);
  if (!taken.includes(first)) return first;
  for (let i = 2; i <= max + 1; i += 1) {
    const suffix = `（${i}）`;
    const candidate = `${base.slice(0, limit - suffix.length)}${suffix}`;
    if (!taken.includes(candidate)) return candidate;
  }
  const suffix = `（${Math.random().toString(36).slice(2, 6)}）`;
  return `${base.slice(0, limit - suffix.length)}${suffix}`;
}

/** 话题标题：第一句话压成单行，截 80（topic/createTopic 的 title 口径） */
export function topicTitleFrom(text: string): string {
  const line = text.replace(/\r\n|\r|\n/g, ' ').replace(/\s+/g, ' ').trim();
  return line.length > 80 ? line.slice(0, 80) : line;
}
