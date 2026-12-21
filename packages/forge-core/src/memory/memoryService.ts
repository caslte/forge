/**
 * 记忆服务（契约 §2.1 / §3.6.4）：把「会话」映射到「记忆作用域」，再委托 memoryStore。
 *
 * 作用域由**服务端锁死**，入参不接受 scope（契约 §3.6.4 安全边界）：
 * - 普通会话（`kind='single'`）→ user 层
 * - Bot 单聊（`kind='bot'`）→ bot 层（`session.botId`）
 * - 群话题（`kind='group-topic'`）→ group 层（`session.topicId` → `topics.groupId`，按群不按话题）
 *
 * Bot / 群侧栏入口（`bot/getMemory` / `group/getMemory` 等）按 ID 直取，但 ID 必须是
 * store 里已存在的记录（防止拼出任意路径）。
 */

import type { BotRecord, GroupRecord, SessionRecord, TopicRecord } from '../types/forge-store.ts';
import {
  MemoryStore,
  type MemoryAppendInput,
  type MemoryReadData,
  type MemoryRemoveSelector,
  type MemoryResult,
  type MemoryScope,
  type MemoryWriteData,
} from './memoryStore.ts';

/** 本服务依赖的 store 读取面（ForgeStore 结构兼容） */
export interface MemorySessionStore {
  getSession(sessionId: string): SessionRecord | undefined;
  getTopic(topicId: string): TopicRecord | null;
  getBot(botId: string): BotRecord | null;
  getGroup(groupId: string): GroupRecord | null;
}

/** 带作用域的读取结果（RPC 回传 `scope` 供 UI 显示当前层） */
export interface MemoryScopeReadData extends MemoryReadData {
  scope: MemoryScope;
}

/** 带作用域的写入结果 */
export interface MemoryScopeWriteData extends MemoryWriteData {
  scope: MemoryScope;
}

/** 记忆服务 */
export class MemoryService {
  private readonly store: MemorySessionStore;
  private readonly memory: MemoryStore;

  constructor(deps: { store: MemorySessionStore; memoryStore: MemoryStore }) {
    this.store = deps.store;
    this.memory = deps.memoryStore;
  }

  /**
   * 解析会话 → 记忆作用域。
   * @param sessionId 会话 ID
   * @returns 作用域；会话不存在 / 缺少 botId/topicId / 话题丢失返回 1002
   */
  resolveScope(sessionId: string): MemoryResult<{ scope: MemoryScope; session: SessionRecord }> {
    if (typeof sessionId !== 'string' || sessionId.trim() === '') {
      return { ok: false, code: 1001, message: '参数错误：sessionId 必须为非空字符串' };
    }
    const session = this.store.getSession(sessionId);
    if (session === undefined) {
      return { ok: false, code: 1002, message: `会话不存在: ${sessionId}` };
    }
    const kind = session.kind ?? 'single';
    if (kind === 'single') {
      return { ok: true, data: { scope: { kind: 'user' }, session } };
    }
    if (kind === 'bot') {
      const botId = session.botId ?? '';
      if (botId === '') {
        return { ok: false, code: 1002, message: `Bot 会话缺少 botId: ${sessionId}` };
      }
      return { ok: true, data: { scope: { kind: 'bot', botId }, session } };
    }
    if (kind === 'group-topic') {
      const topicId = session.topicId ?? '';
      if (topicId === '') {
        return { ok: false, code: 1002, message: `群话题会话缺少 topicId: ${sessionId}` };
      }
      const topic = this.store.getTopic(topicId);
      if (topic === null) {
        return { ok: false, code: 1002, message: `话题不存在: ${topicId}` };
      }
      return { ok: true, data: { scope: { kind: 'group', groupId: topic.groupId }, session } };
    }
    return { ok: false, code: 1002, message: `未知会话种类: ${String(kind)}` };
  }

  /** 按会话读取记忆（普通会话=user / Bot 单聊=bot / 群话题=group） */
  async readSession(sessionId: string): Promise<MemoryResult<MemoryScopeReadData>> {
    const resolved = this.resolveScope(sessionId);
    if (!resolved.ok) return resolved;
    const read = await this.memory.read(resolved.data.scope);
    if (!read.ok) return read;
    return { ok: true, data: { ...read.data, scope: resolved.data.scope } };
  }

  /** 按会话全量覆盖写（右栏保存；`expectedMtimeMs` 不一致返回 1009） */
  async writeSession(
    sessionId: string,
    text: string,
    expectedMtimeMs?: number | null,
  ): Promise<MemoryResult<MemoryScopeWriteData>> {
    const resolved = this.resolveScope(sessionId);
    if (!resolved.ok) return resolved;
    const write = await this.memory.write(resolved.data.scope, text, { expectedMtimeMs });
    if (!write.ok) return write;
    return { ok: true, data: { ...write.data, scope: resolved.data.scope } };
  }

  /** 按会话追加一条（`remember` 工具 / 归档沉淀入口） */
  async appendSession(
    sessionId: string,
    input: Omit<MemoryAppendInput, 'expectedMtimeMs'>,
  ): Promise<MemoryResult<MemoryScopeWriteData>> {
    const resolved = this.resolveScope(sessionId);
    if (!resolved.ok) return resolved;
    const append = await this.memory.append(resolved.data.scope, input);
    if (!append.ok) return append;
    return { ok: true, data: { ...append.data, scope: resolved.data.scope } };
  }

  /** 按会话删除条目（`forget`；pinned 不可删） */
  async removeSession(
    sessionId: string,
    selector: MemoryRemoveSelector,
  ): Promise<MemoryResult<MemoryScopeWriteData>> {
    const resolved = this.resolveScope(sessionId);
    if (!resolved.ok) return resolved;
    const removed = await this.memory.remove(resolved.data.scope, selector);
    if (!removed.ok) return removed;
    return { ok: true, data: { ...removed.data, scope: resolved.data.scope } };
  }

  /** 按会话召回（`recall`；正文子串匹配，≤20 条） */
  async recallSession(
    sessionId: string,
    query: string,
    limit?: number,
  ): Promise<MemoryResult<{ entries: MemoryReadData['entries']; total: number; scope: MemoryScope }>> {
    const resolved = this.resolveScope(sessionId);
    if (!resolved.ok) return resolved;
    const recalled = await this.memory.recall(resolved.data.scope, query, limit);
    if (!recalled.ok) return recalled;
    return { ok: true, data: { ...recalled.data, scope: resolved.data.scope } };
  }

  /** Bot 侧栏：按 botId 读取（botId 必须在 store 内存在） */
  async readBot(botId: string): Promise<MemoryResult<MemoryScopeReadData>> {
    if (this.store.getBot(botId) === null) {
      return { ok: false, code: 1002, message: `Bot 不存在: ${botId}` };
    }
    const scope: MemoryScope = { kind: 'bot', botId };
    const read = await this.memory.read(scope);
    if (!read.ok) return read;
    return { ok: true, data: { ...read.data, scope } };
  }

  /** Bot 侧栏：按 botId 全量覆盖写 */
  async writeBot(
    botId: string,
    text: string,
    expectedMtimeMs?: number | null,
  ): Promise<MemoryResult<MemoryScopeWriteData>> {
    if (this.store.getBot(botId) === null) {
      return { ok: false, code: 1002, message: `Bot 不存在: ${botId}` };
    }
    const scope: MemoryScope = { kind: 'bot', botId };
    const write = await this.memory.write(scope, text, { expectedMtimeMs });
    if (!write.ok) return write;
    return { ok: true, data: { ...write.data, scope } };
  }

  /** 群侧栏：按 groupId 读取（群记忆按群不按话题） */
  async readGroup(groupId: string): Promise<MemoryResult<MemoryScopeReadData>> {
    if (this.store.getGroup(groupId) === null) {
      return { ok: false, code: 1002, message: `群不存在: ${groupId}` };
    }
    const scope: MemoryScope = { kind: 'group', groupId };
    const read = await this.memory.read(scope);
    if (!read.ok) return read;
    return { ok: true, data: { ...read.data, scope } };
  }

  /** 群侧栏：按 groupId 全量覆盖写 */
  async writeGroup(
    groupId: string,
    text: string,
    expectedMtimeMs?: number | null,
  ): Promise<MemoryResult<MemoryScopeWriteData>> {
    if (this.store.getGroup(groupId) === null) {
      return { ok: false, code: 1002, message: `群不存在: ${groupId}` };
    }
    const scope: MemoryScope = { kind: 'group', groupId };
    const write = await this.memory.write(scope, text, { expectedMtimeMs });
    if (!write.ok) return write;
    return { ok: true, data: { ...write.data, scope } };
  }
}
