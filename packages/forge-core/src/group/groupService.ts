/**
 * 群服务（FORGE-006 / P2a，契约 §1.2 / §2.1）。
 *
 * 职责：群的增删改查与删除级联。纯 Node，不 import Electron / pi / Vue。
 *
 * 校验口径：
 * - `name` 全局唯一、非空 ≤60（1003 / 1001）；
 * - `notice` ≤2000（1001）；
 * - `adminBotId` 必须存在且 `engine='pi'`（群话题会话由它的引擎持有，1001）；
 * - `workDir` 必填、绝对且已存在目录（1001）；缺省/空串可用构造器注入的默认目录
 *   （<userData>/free-workspace），显式 null 或非法路径仍 1001；
 * - `members` 只接受已存在 Bot、去重、≤12（1011）；管理员自动计入。
 *
 * 删除级联（契约 §2.1 / §3.5）：群内话题置 archived、其会话 `archivedAt=now`、
 * 解除全部 `groupMembers`、删群记录；**群记忆文件保留**（服务层不碰文件）。
 */

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ForgeStore } from '../store/forgeStore.ts';
import type { BotRecord, GroupMemberRecord, GroupRecord, SessionRecord, TopicRecord } from '../types/forge-store.ts';

/** 群操作结果（错误码与 RPC 信封一致；1011 = 成员超限） */
export type GroupResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: 1001 | 1002 | 1003 | 1011; message: string };

/** 群名上限 / 公告上限 / 成员上限（契约 §1.2 / §2.1） */
export const GROUP_LIMITS = { name: 60, notice: 2000, members: 12 } as const;

/** 创建/更新群的入参（update 用 `groupId` 定位，其余字段缺省 = 不改） */
export interface GroupInput {
  groupId?: string;
  name?: string;
  notice?: string;
  adminBotId?: string;
  workDir?: string;
  members?: string[];
}

/** 群详情（含解析后的成员 Bot 记录） */
export interface GroupDetail {
  group: GroupRecord;
  members: BotRecord[];
  memberRecords: GroupMemberRecord[];
}

/** 删除级联结果（供 RPC 层发事件） */
export interface GroupDeleteData {
  groupId: string;
  /** 被置归档的话题（归档后的记录） */
  archivedTopics: TopicRecord[];
  /** 被置归档的会话（归档后的记录） */
  archivedSessions: SessionRecord[];
}

/** 群服务 */
export class GroupService {
  private readonly store: ForgeStore;
  private readonly now: () => Date;
  /**
   * 删群前的钩子（P4a，设计稿 §6.6）：群内话题会被级联归档，钩子负责先把在跑成员停掉。
   * @param groupId 待删群
   * @param topicIds 该群下将被归档的话题 id
   */
  private readonly beforeRemove: ((groupId: string, topicIds: string[]) => void | Promise<void>) | undefined;
  /** 工作目录缺省回落（FORGE-024：无项目时一步建群落到 <userData>/free-workspace） */
  private readonly defaultWorkDir: (() => string) | undefined;

  constructor(deps: {
    store: ForgeStore;
    now?: () => Date;
    beforeRemove?: (groupId: string, topicIds: string[]) => void | Promise<void>;
    defaultWorkDir?: () => string;
  }) {
    this.store = deps.store;
    this.now = deps.now ?? (() => new Date());
    this.beforeRemove = deps.beforeRemove;
    this.defaultWorkDir = deps.defaultWorkDir;
  }

  /** 群列表（store 已按 name 升序） */
  list(): GroupRecord[] {
    return this.store.listGroups();
  }

  /**
   * 群详情。
   * @param groupId 群 ID
   */
  get(groupId: string): GroupResult<GroupDetail> {
    const id = this.normalizeId(groupId);
    if (id === null) {
      return { ok: false, code: 1001, message: '参数错误：groupId 必须为非空字符串' };
    }
    const group = this.store.getGroup(id);
    if (group === null) {
      return { ok: false, code: 1002, message: `群不存在: ${id}` };
    }
    return { ok: true, data: this.detail(group) };
  }

  /** 创建群 */
  create(input: GroupInput): GroupResult<{ group: GroupRecord; members: BotRecord[] }> {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    const nameError = this.validateName(name, null);
    if (nameError !== null) return nameError;

    const noticeError = this.validateNotice(input.notice);
    if (noticeError !== null) return noticeError;

    const adminBotId = typeof input.adminBotId === 'string' ? input.adminBotId.trim() : '';
    const adminError = this.validateAdmin(adminBotId);
    if (adminError !== null) return adminError;

    // 缺省/空白才回落默认自由工作区；显式 null 或非法路径仍按 1001 拒绝
    const rawWorkDir = input.workDir;
    const workDir = this.normalizeWorkDir(
      rawWorkDir === undefined || (typeof rawWorkDir === 'string' && rawWorkDir.trim() === '')
        ? this.defaultWorkDir?.()
        : rawWorkDir,
    );
    if (workDir === null) {
      return { ok: false, code: 1001, message: 'workDir 必须是已存在的绝对目录' };
    }

    const memberIds = this.normalizeMembers(input.members, adminBotId);
    if (typeof memberIds === 'string') {
      return memberIds === 'LIMIT'
        ? { ok: false, code: 1011, message: `群成员不能超过 ${GROUP_LIMITS.members} 人` }
        : { ok: false, code: 1001, message: memberIds };
    }

    const groupId = this.normalizeId(input.groupId) ?? `group-${randomUUID().slice(0, 8)}`;
    if (this.store.getGroup(groupId) !== null) {
      return { ok: false, code: 1003, message: `群已存在: ${groupId}` };
    }
    const group: GroupRecord = {
      groupId,
      name,
      notice: typeof input.notice === 'string' ? input.notice : '',
      adminBotId,
      workDir,
      createdAt: this.now().toISOString(),
    };
    this.store.saveGroup(group);
    this.replaceMembers(groupId, memberIds);
    return { ok: true, data: { group, members: this.resolveMembers(groupId) } };
  }

  /** 更新群（字段缺省 = 不改） */
  update(input: GroupInput): GroupResult<{ group: GroupRecord; members: BotRecord[] }> {
    const groupId = this.normalizeId(input.groupId);
    if (groupId === null) {
      return { ok: false, code: 1001, message: '参数错误：groupId 必须为非空字符串' };
    }
    const current = this.store.getGroup(groupId);
    if (current === null) {
      return { ok: false, code: 1002, message: `群不存在: ${groupId}` };
    }

    let name = current.name;
    if (input.name !== undefined) {
      const next = typeof input.name === 'string' ? input.name.trim() : '';
      const nameError = this.validateName(next, groupId);
      if (nameError !== null) return nameError;
      name = next;
    }

    const noticeError = input.notice === undefined ? null : this.validateNotice(input.notice);
    if (noticeError !== null) return noticeError;

    let adminBotId = current.adminBotId;
    if (input.adminBotId !== undefined) {
      const next = typeof input.adminBotId === 'string' ? input.adminBotId.trim() : '';
      const adminError = this.validateAdmin(next);
      if (adminError !== null) return adminError;
      adminBotId = next;
    }

    let workDir = current.workDir;
    if (input.workDir !== undefined) {
      const next = this.normalizeWorkDir(input.workDir);
      if (next === null) {
        return { ok: false, code: 1001, message: 'workDir 必须是已存在的绝对目录' };
      }
      workDir = next;
    }

    let memberIds: string[] | null = null;
    if (input.members !== undefined) {
      const next = this.normalizeMembers(input.members, adminBotId);
      if (typeof next === 'string') {
        return next === 'LIMIT'
          ? { ok: false, code: 1011, message: `群成员不能超过 ${GROUP_LIMITS.members} 人` }
          : { ok: false, code: 1001, message: next };
      }
      memberIds = next;
    } else if (adminBotId !== current.adminBotId) {
      // 换管理员但没传 members：新管理员必须自动进入成员，否则该 Bot 在群里没有成员身份
      const currentIds = this.store.listGroupMembers(groupId).map((member) => member.botId);
      memberIds = currentIds.includes(adminBotId) ? currentIds : [adminBotId, ...currentIds];
      // 换管理员自动入群同样计入 ≤12，超限则拒绝且成员不变（Q2 复测 P1）
      if (memberIds.length > GROUP_LIMITS.members) {
        return { ok: false, code: 1011, message: `群成员不能超过 ${GROUP_LIMITS.members} 人` };
      }
    }

    const group: GroupRecord = {
      ...current,
      name,
      notice: input.notice === undefined ? current.notice : input.notice,
      adminBotId,
      workDir,
    };
    this.store.saveGroup(group);
    if (memberIds !== null) this.replaceMembers(groupId, memberIds);
    return { ok: true, data: { group, members: this.resolveMembers(groupId) } };
  }

  /**
   * 删除群并执行级联（契约 §3.5）。
   * @param groupId 群 ID
   */
  remove(groupId: string): GroupResult<GroupDeleteData> {
    const id = this.normalizeId(groupId);
    if (id === null) {
      return { ok: false, code: 1001, message: '参数错误：groupId 必须为非空字符串' };
    }
    if (this.store.getGroup(id) === null) {
      return { ok: false, code: 1002, message: `群不存在: ${id}` };
    }
    const nowIso = this.now().toISOString();
    const archivedTopics: TopicRecord[] = [];
    const archivedSessions: SessionRecord[] = [];

    // P4a：级联归档前先停掉群内在跑的成员（钩子按话题逐个处理）。
    if (this.beforeRemove !== undefined) {
      const topicIds = this.store.listTopics(id).map((t) => t.topicId);
      try {
        const res = this.beforeRemove(id, topicIds);
        if (res instanceof Promise) void res.catch(() => undefined);
      } catch (err) {
        console.warn(`[GroupService] beforeRemove hook failed: ${id}`, err);
      }
    }

    for (const topic of this.store.listTopics(id)) {
      if (topic.state !== 'archived') {
        const archived: TopicRecord = { ...topic, state: 'archived', archivedAt: nowIso };
        this.store.saveTopic(archived);
        archivedTopics.push(archived);
      }
      const session = this.store.getSession(topic.sessionId);
      if (session !== undefined && (session.archivedAt === undefined || session.archivedAt === null)) {
        const archivedSession: SessionRecord = { ...session, archivedAt: nowIso };
        this.store.saveSession(archivedSession);
        archivedSessions.push(archivedSession);
      }
    }

    for (const member of this.store.listGroupMembers(id)) {
      this.store.removeGroupMember(id, member.botId);
    }
    this.store.removeGroup(id);
    return { ok: true, data: { groupId: id, archivedTopics, archivedSessions } };
  }

  /** 组装群详情 */
  private detail(group: GroupRecord): GroupDetail {
    const memberRecords = this.store.listGroupMembers(group.groupId);
    const members: BotRecord[] = [];
    for (const record of memberRecords) {
      const bot = this.store.getBot(record.botId);
      if (bot !== null) members.push(bot);
    }
    return { group, members, memberRecords };
  }

  /** 解析群成员 Bot（按 groupMembers 顺序，跳过已删 Bot） */
  private resolveMembers(groupId: string): BotRecord[] {
    const members: BotRecord[] = [];
    for (const record of this.store.listGroupMembers(groupId)) {
      const bot = this.store.getBot(record.botId);
      if (bot !== null) members.push(bot);
    }
    return members;
  }

  /** 覆盖式写入成员关系（管理员自动计入，已存在的保留 joinedAt） */
  private replaceMembers(groupId: string, memberIds: string[]): void {
    const existing = new Map(
      this.store.listGroupMembers(groupId).map((record) => [record.botId, record.joinedAt]),
    );
    for (const record of this.store.listGroupMembers(groupId)) {
      if (!memberIds.includes(record.botId)) this.store.removeGroupMember(groupId, record.botId);
    }
    const nowIso = this.now().toISOString();
    for (const botId of memberIds) {
      this.store.saveGroupMember({
        groupId,
        botId,
        joinedAt: existing.get(botId) ?? nowIso,
      });
    }
  }

  /** 名称校验：非空 ≤60、全局唯一（排除 selfId） */
  private validateName(name: string, selfId: string | null): GroupResult<never> | null {
    if (name === '') {
      return { ok: false, code: 1001, message: '参数错误：name 必须为非空字符串' };
    }
    if (name.length > GROUP_LIMITS.name) {
      return { ok: false, code: 1001, message: `参数错误：群名不能超过 ${GROUP_LIMITS.name} 字` };
    }
    const duplicate = this.store.listGroups().find((group) => group.name === name && group.groupId !== selfId);
    if (duplicate !== undefined) {
      return { ok: false, code: 1003, message: `群名已被占用: ${name}` };
    }
    return null;
  }

  /** 公告校验：≤2000 */
  private validateNotice(notice: string | undefined): GroupResult<never> | null {
    if (notice === undefined) return null;
    if (typeof notice !== 'string') {
      return { ok: false, code: 1001, message: '参数错误：notice 必须为字符串' };
    }
    if (notice.length > GROUP_LIMITS.notice) {
      return { ok: false, code: 1001, message: `参数错误：群公告不能超过 ${GROUP_LIMITS.notice} 字` };
    }
    return null;
  }

  /** 管理员校验：存在且 engine='pi' */
  private validateAdmin(adminBotId: string): GroupResult<never> | null {
    if (adminBotId === '') {
      return { ok: false, code: 1001, message: '参数错误：adminBotId 必须为非空字符串' };
    }
    const bot = this.store.getBot(adminBotId);
    if (bot === null) {
      return { ok: false, code: 1002, message: `管理员 Bot 不存在: ${adminBotId}` };
    }
    if (bot.engine !== 'pi') {
      return { ok: false, code: 1001, message: '群管理员必须是 pi 引擎的 Bot' };
    }
    return null;
  }

  /** workDir 归一：绝对且存在的目录返回原值，否则 null */
  private normalizeWorkDir(value: string | undefined): string | null {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (trimmed === '' || !path.isAbsolute(trimmed)) return null;
    try {
      if (!fs.statSync(trimmed).isDirectory()) return null;
    } catch {
      return null;
    }
    return trimmed;
  }

  /**
   * 成员归一：去重、校验存在、≤12，管理员自动计入。
   * @returns 成员 ID 数组；字符串表示错误（'LIMIT' = 超限，其余为提示文案）
   */
  private normalizeMembers(members: unknown, adminBotId: string): string[] | string {
    const list = members === undefined || members === null ? [] : members;
    if (!Array.isArray(list)) return '参数错误：members 必须是 botId 数组';
    const ids: string[] = [];
    for (const raw of list) {
      if (typeof raw !== 'string' || raw.trim() === '') {
        return '参数错误：members 只能包含非空 botId 字符串';
      }
      const botId = raw.trim();
      if (!ids.includes(botId)) ids.push(botId);
    }
    if (!ids.includes(adminBotId)) ids.unshift(adminBotId);
    if (ids.length > GROUP_LIMITS.members) return 'LIMIT';
    for (const botId of ids) {
      if (this.store.getBot(botId) === null) return `Bot 不存在: ${botId}`;
    }
    return ids;
  }

  /** ID 归一（非空、≤64）；非法返回 null */
  private normalizeId(value: string | undefined): string | null {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (trimmed === '' || trimmed.length > 64) return null;
    return trimmed;
  }
}
