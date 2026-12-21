/**
 * Bot 服务（FORGE-006 / P2a，契约 §1.2 / §2.1）。
 *
 * 职责：Bot 的增删改查与删除级联。纯 Node，不 import Electron / pi / Vue。
 *
 * 校验口径（契约 §2.1）：
 * - `name` 全局唯一（重名 1003）；空名 / 超长 / 非法字符 1001；
 * - `engine` 缺省 `pi`，必须是能力表里 `available` 的引擎（v1 仅 pi），否则 1001；
 * - `workDir` 可选：填了必须是**已存在的绝对目录**（1001），`null` = 清空（Bot 单聊回落 free-workspace）；
 * - 换引擎时若该 Bot 是任一群管理员且新引擎非 pi → 1001（群话题编排依赖 pi 扩展）。
 *
 * 删除级联（契约 §2.1「删 Bot 的级联」）：
 * - 是群管理员 → 拒绝（1002 +「请先移交管理员」）；
 * - 是群成员 → 解除 `groupMembers` 关系；
 * - 该 Bot 的 `kind='bot'` 会话 → 置 `archivedAt`（只读留档，不删转录）；
 * - 私有记忆文件 → 保留不删（服务层不碰文件）；
 * - 群历史消息 → 保留（服务层不碰话题日志）。
 */

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ForgeStore } from '../store/forgeStore.ts';
import type { BotRecord, GroupRecord } from '../types/forge-store.ts';
import { AGENT_ENGINES, isAgentEngineId } from '../agent/capabilities.ts';

/** Bot 操作结果（判别联合；错误码与 RPC 信封一致） */
export type BotResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: 1001 | 1002 | 1003; message: string };

/** Bot 名称上限（与群名同量级；契约未硬性规定，取 60） */
const BOT_NAME_MAX = 60;

/** 创建/更新 Bot 的入参（update 用 `botId` 定位，其余字段缺省 = 不改） */
export interface BotInput {
  botId?: string;
  name?: string;
  role?: string;
  color?: string;
  engine?: string;
  model?: string | null;
  thinking?: string | null;
  instructions?: string;
  /** 缺省 = 不改；显式 null = 清空（Bot 单聊回落 free-workspace） */
  workDir?: string | null;
}

/** 删除级联结果（供 RPC 层发事件） */
export interface BotDeleteData {
  botId: string;
  /** 被解除成员关系的群 */
  removedFromGroupIds: string[];
  /** 被置归档的 Bot 会话 */
  archivedSessionIds: string[];
}

/** 删 Bot 前的钩子（P4a，设计稿 §6.6 / QA P2-4） */
export type BotRemoveHook = (botId: string) => void | Promise<void>;

/** Bot 服务 */
export class BotService {
  private readonly store: ForgeStore;
  private readonly now: () => Date;
  /** 删 Bot 前的钩子：停掉该 Bot 在跑成员（不置归档锁、不动其他成员与批次） */
  private readonly beforeRemove: BotRemoveHook | undefined;

  constructor(deps: { store: ForgeStore; now?: () => Date; beforeRemove?: BotRemoveHook }) {
    this.store = deps.store;
    this.now = deps.now ?? (() => new Date());
    this.beforeRemove = deps.beforeRemove;
  }

  /** Bot 列表（store 已按 name 升序） */
  list(): BotRecord[] {
    return this.store.listBots();
  }

  /**
   * 创建 Bot。
   * @param input name 必填；botId 缺省自动生成 `bot-<8hex>`
   */
  create(input: BotInput): BotResult<{ bot: BotRecord }> {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    const nameError = this.validateName(name, null);
    if (nameError !== null) return nameError;

    const engine = this.normalizeEngine(input.engine);
    if (engine === null) {
      return { ok: false, code: 1001, message: `引擎未接入或不可用: ${String(input.engine ?? '')}` };
    }
    // create 语义：workDir 缺省 = 不填（Bot 单聊回落 free-workspace）
    const workDir = this.normalizeWorkDir(input.workDir === undefined ? null : input.workDir);
    if (workDir === undefined) {
      return { ok: false, code: 1001, message: 'workDir 必须是已存在的绝对目录' };
    }

    const botId = this.normalizeId(input.botId) ?? `bot-${randomUUID().slice(0, 8)}`;
    if (this.store.getBot(botId) !== null) {
      return { ok: false, code: 1003, message: `Bot 已存在: ${botId}` };
    }
    const nowIso = this.now().toISOString();
    const bot: BotRecord = {
      botId,
      name,
      role: typeof input.role === 'string' ? input.role.trim() : '',
      color: typeof input.color === 'string' ? input.color.trim() : '',
      engine,
      model: typeof input.model === 'string' && input.model.trim() !== '' ? input.model.trim() : null,
      thinking:
        typeof input.thinking === 'string' && input.thinking.trim() !== ''
          ? input.thinking.trim()
          : null,
      instructions: typeof input.instructions === 'string' ? input.instructions : '',
      workDir,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.store.saveBot(bot);
    return { ok: true, data: { bot } };
  }

  /**
   * 更新 Bot（字段缺省 = 不改）。
   * @param input botId 必填
   */
  update(input: BotInput): BotResult<{ bot: BotRecord }> {
    const botId = this.normalizeId(input.botId);
    if (botId === null) {
      return { ok: false, code: 1001, message: '参数错误：botId 必须为非空字符串' };
    }
    const current = this.store.getBot(botId);
    if (current === null) {
      return { ok: false, code: 1002, message: `Bot 不存在: ${botId}` };
    }

    let name = current.name;
    if (input.name !== undefined) {
      const next = typeof input.name === 'string' ? input.name.trim() : '';
      const nameError = this.validateName(next, botId);
      if (nameError !== null) return nameError;
      name = next;
    }

    let engine = current.engine;
    if (input.engine !== undefined) {
      const requested = `${input.engine}`.trim();
      // 群管理员保护先行：群话题编排依赖 pi 扩展，换任何非 pi 引擎都要先移交管理员。
      // 放在「引擎是否已接入」之前，报错才对得上用户的真实原因。
      if (requested !== '' && requested !== 'pi' && this.isGroupAdmin(botId)) {
        return {
          ok: false,
          code: 1001,
          message: '该 Bot 是群管理员，群话题依赖 pi 引擎，不能换成其它引擎（请先移交管理员）',
        };
      }
      const next = this.normalizeEngine(input.engine);
      if (next === null) {
        return { ok: false, code: 1001, message: `引擎未接入或不可用: ${String(input.engine)}` };
      }
      engine = next;
    }

    let workDir = current.workDir ?? null;
    if (input.workDir !== undefined) {
      const next = this.normalizeWorkDir(input.workDir);
      if (next === undefined) {
        return { ok: false, code: 1001, message: 'workDir 必须是已存在的绝对目录' };
      }
      workDir = next;
    }

    const bot: BotRecord = {
      ...current,
      name,
      engine,
      workDir,
      role: input.role === undefined ? current.role : typeof input.role === 'string' ? input.role.trim() : '',
      color:
        input.color === undefined ? current.color : typeof input.color === 'string' ? input.color.trim() : '',
      model:
        input.model === undefined
          ? current.model
          : typeof input.model === 'string' && input.model.trim() !== ''
            ? input.model.trim()
            : null,
      thinking:
        input.thinking === undefined
          ? current.thinking
          : typeof input.thinking === 'string' && input.thinking.trim() !== ''
            ? input.thinking.trim()
            : null,
      instructions:
        input.instructions === undefined ? current.instructions : typeof input.instructions === 'string' ? input.instructions : '',
      updatedAt: this.now().toISOString(),
    };
    this.store.saveBot(bot);
    return { ok: true, data: { bot } };
  }

  /**
   * 删除 Bot 并执行级联（契约 §2.1）。
   * @param botId 待删 Bot
   */
  remove(botId: string): BotResult<BotDeleteData> {
    const id = this.normalizeId(botId);
    if (id === null) {
      return { ok: false, code: 1001, message: '参数错误：botId 必须为非空字符串' };
    }
    if (this.store.getBot(id) === null) {
      return { ok: false, code: 1002, message: `Bot 不存在: ${id}` };
    }
    const adminOf = this.adminGroupOf(id);
    if (adminOf !== null) {
      return {
        ok: false,
        code: 1002,
        message: `该 Bot 是群「${adminOf.name}」的管理员，请先移交管理员再删除`,
      };
    }

    const removedFromGroupIds = this.store
      .listGroupMembers()
      .filter((member) => member.botId === id)
      .map((member) => member.groupId);
    // P4a：删 Bot 前停掉该 Bot 在跑的成员（只停它的，不动别人的与批次）。
    // 钩子在**解除成员关系之前**调用——解除后宿主就查不到这个 Bot 了。
    if (this.beforeRemove !== undefined) {
      try {
        const res = this.beforeRemove(id);
        if (res instanceof Promise) void res.catch(() => undefined);
      } catch (err) {
        console.warn(`[BotService] beforeRemove hook failed: ${id}`, err);
      }
    }
    for (const groupId of removedFromGroupIds) {
      this.store.removeGroupMember(groupId, id);
    }

    const nowIso = this.now().toISOString();
    const archivedSessionIds: string[] = [];
    for (const session of this.store.listSessions()) {
      if ((session.kind ?? 'single') !== 'bot' || session.botId !== id) continue;
      if (session.archivedAt !== undefined && session.archivedAt !== null) continue;
      this.store.saveSession({ ...session, archivedAt: nowIso });
      archivedSessionIds.push(session.sessionId);
    }

    this.store.removeBot(id);
    return { ok: true, data: { botId: id, removedFromGroupIds, archivedSessionIds } };
  }

  /** 名称校验：非空、≤60、全局唯一（排除 selfId） */
  private validateName(name: string, selfId: string | null): BotResult<never> | null {
    if (name === '') {
      return { ok: false, code: 1001, message: '参数错误：name 必须为非空字符串' };
    }
    if (name.length > BOT_NAME_MAX) {
      return { ok: false, code: 1001, message: `参数错误：name 不能超过 ${BOT_NAME_MAX} 字` };
    }
    const duplicate = this.store.listBots().find((bot) => bot.name === name && bot.botId !== selfId);
    if (duplicate !== undefined) {
      return { ok: false, code: 1003, message: `Bot 名称已被占用: ${name}` };
    }
    return null;
  }

  /** 引擎归一：缺省 pi；非已接入引擎返回 null */
  private normalizeEngine(engine: string | undefined): string | null {
    if (engine === undefined || engine === null || `${engine}`.trim() === '') return 'pi';
    const id = `${engine}`.trim();
    if (!isAgentEngineId(id)) return null;
    return AGENT_ENGINES[id].available ? id : null;
  }

  /**
   * workDir 归一：undefined 入参 = 不改；null / 空白 = 清空（返回 null）；
   * 非空必须是绝对且存在的目录（否则返回 undefined 表示非法）。
   */
  private normalizeWorkDir(value: string | null | undefined): string | null | undefined {
    if (value === undefined) return undefined;
    if (value === null) return null;
    const trimmed = `${value}`.trim();
    if (trimmed === '') return null;
    if (!path.isAbsolute(trimmed)) return undefined;
    try {
      if (!fs.statSync(trimmed).isDirectory()) return undefined;
    } catch {
      return undefined;
    }
    return trimmed;
  }

  /** ID 归一（非空字符串，≤64，去掉首尾空白）；非法返回 null */
  private normalizeId(value: string | undefined): string | null {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (trimmed === '' || trimmed.length > 64) return null;
    return trimmed;
  }

  /** 该 Bot 作为管理员的群（无返回 null） */
  private adminGroupOf(botId: string): GroupRecord | null {
    return this.store.listGroups().find((group) => group.adminBotId === botId) ?? null;
  }

  /** 该 Bot 是否是任一群管理员 */
  private isGroupAdmin(botId: string): boolean {
    return this.adminGroupOf(botId) !== null;
  }
}
