/**
 * 话题服务（FORGE-006 / P2a，契约 §1.2 / §2.1 / §3.5）。
 *
 * 职责：建话题（同时建话题会话）、列话题、归档话题（结论沉淀进群记忆）。
 * 纯 Node，不 import Electron / pi / Vue。
 *
 * 关键口径：
 * - **1 话题 = 1 会话**（管理员引擎持有）：`createTopic` 在同一事务里写 `topics` 行 +
 *   `SessionRecord{kind:'group-topic', workDir:群 workDir, engine:'pi', projectPath:null}`，
 *   `sessionId` 唯一、与 `SessionRecord.topicId` 互指；**不启动运行时**（派活在 P4）。
 * - `archiveTopic`：结论经 `MemoryService.appendSession` 写群记忆（按群不按话题、
 *   `source: archive` + `topic`），走 memoryStore 的 per-scope 串行队列；随后话题置
 *   `state='archived'`、会话 `archivedAt=now`；已归档再归档返回 1007。
 */

import { randomUUID } from 'node:crypto';
import type { ForgeStore } from '../store/forgeStore.ts';
import type { MemoryService } from '../memory/memoryService.ts';
import type { SessionRecord, TopicRecord } from '../types/forge-store.ts';

/** 话题操作结果（错误码与 RPC 信封一致；1007 = 已归档，1008 = 群记忆超上限） */
export type TopicResult<T> =
  | { ok: true; data: T }
  // 自身码 1001/1002/1007/1008；archive 的 memoryStore 错误码（1001/1008/1009…）原样透传
  | { ok: false; code: number; message: string };

/** 建话题入参 */
export interface CreateTopicInput {
  groupId?: string;
  title?: string;
  objective?: string;
  participants?: string[];
  topicId?: string;
  /** 话题会话 ID（测试注入用；缺省自动生成） */
  sessionId?: string;
}

/** 建话题结果 */
export interface CreateTopicData {
  topic: TopicRecord;
  sessionId: string;
}

/** 归档结果 */
export interface ArchiveTopicData {
  topic: TopicRecord;
  sessionId: string;
  /** 结论是否写入了群记忆（空结论不写） */
  memoryAppended: boolean;
}

/** 话题服务 */
export class TopicService {
  private readonly store: ForgeStore;
  private readonly memory: MemoryService;
  private readonly now: () => Date;

  constructor(deps: { store: ForgeStore; memoryService: MemoryService; now?: () => Date }) {
    this.store = deps.store;
    this.memory = deps.memoryService;
    this.now = deps.now ?? (() => new Date());
  }

  /** 群内话题列表 */
  list(groupId: string): TopicResult<{ topics: TopicRecord[] }> {
    const id = this.normalizeId(groupId);
    if (id === null) {
      return { ok: false, code: 1001, message: '参数错误：groupId 必须为非空字符串' };
    }
    if (this.store.getGroup(id) === null) {
      return { ok: false, code: 1002, message: `群不存在: ${id}` };
    }
    return { ok: true, data: { topics: this.store.listTopics(id) } };
  }

  /**
   * 建话题（同一事务内建话题会话，不启动运行时）。
   * @param input groupId / title 必填；participants 必须都是群成员
   */
  create(input: CreateTopicInput): TopicResult<CreateTopicData> {
    const groupId = this.normalizeId(input.groupId);
    if (groupId === null) {
      return { ok: false, code: 1001, message: '参数错误：groupId 必须为非空字符串' };
    }
    const group = this.store.getGroup(groupId);
    if (group === null) {
      return { ok: false, code: 1002, message: `群不存在: ${groupId}` };
    }

    const title = typeof input.title === 'string' ? input.title.trim() : '';
    if (title === '') {
      return { ok: false, code: 1001, message: '参数错误：title 必须为非空字符串' };
    }
    if (title.length > 120) {
      return { ok: false, code: 1001, message: '参数错误：话题标题不能超过 120 字' };
    }

    const memberIds = new Set(this.store.listGroupMembers(groupId).map((member) => member.botId));
    const participants: string[] = [];
    for (const raw of input.participants ?? []) {
      if (typeof raw !== 'string' || raw.trim() === '') {
        return { ok: false, code: 1001, message: '参数错误：participants 只能包含非空 botId' };
      }
      const botId = raw.trim();
      if (!memberIds.has(botId)) {
        return { ok: false, code: 1001, message: `参与者不是该群成员: ${botId}` };
      }
      if (!participants.includes(botId)) participants.push(botId);
    }

    const topicId = this.normalizeId(input.topicId) ?? `topic-${randomUUID().slice(0, 8)}`;
    if (this.store.getTopic(topicId) !== null) {
      return { ok: false, code: 1002, message: `话题已存在: ${topicId}` };
    }
    const sessionId = this.normalizeId(input.sessionId) ?? randomUUID();
    if (this.store.getSession(sessionId) !== undefined) {
      return { ok: false, code: 1001, message: `会话已存在: ${sessionId}` };
    }

    const nowIso = this.now().toISOString();
    const topic: TopicRecord = {
      topicId,
      groupId,
      sessionId,
      title,
      objective: typeof input.objective === 'string' ? input.objective : '',
      participants,
      claims: [],
      state: 'open',
      createdAt: nowIso,
      archivedAt: null,
      conclusion: null,
    };
    const session: SessionRecord = {
      sessionId,
      projectPath: null,
      alias: title,
      lastActiveAt: nowIso,
      createdAt: nowIso,
      modelOverride: null,
      thinkingLevel: null,
      doneReadAt: null,
      kind: 'group-topic',
      botId: null,
      topicId,
      workDir: group.workDir,
      engine: 'pi',
      archivedAt: null,
    };
    this.store.saveTopic(topic);
    this.store.saveSession(session);
    return { ok: true, data: { topic, sessionId } };
  }

  /**
   * 归档话题：结论写群记忆 → 话题归档 → 会话只读。
   * @param topicId 话题 ID
   * @param conclusion 归档结论（空串 = 不写记忆）
   *
   * 结论正文（契约 §3.6.4）：写群记忆前把换行折叠为空格、连续空白压成一个并 trim，
   * 成为一条单行记忆；`topics.conclusion` 仍保存用户原文（含换行）。折叠后 >300 字
   * 返回 1008 且话题保持 open、不写盘；memoryStore 的错误码原样透传。
   */
  async archive(topicId: string, conclusion: string): Promise<TopicResult<ArchiveTopicData>> {
    const id = this.normalizeId(topicId);
    if (id === null) {
      return { ok: false, code: 1001, message: '参数错误：topicId 必须为非空字符串' };
    }
    const topic = this.store.getTopic(id);
    if (topic === null) {
      return { ok: false, code: 1002, message: `话题不存在: ${id}` };
    }
    if (topic.state === 'archived') {
      return { ok: false, code: 1007, message: '该话题已归档，只读' };
    }

    // 原文（可含换行）保存进 topics.conclusion；记忆正文折叠成单行
    const original = typeof conclusion === 'string' ? conclusion : '';
    const oneLine = original.replace(/\r\n|\r|\n/g, ' ').replace(/\s+/g, ' ').trim();
    let memoryAppended = false;
    if (oneLine !== '') {
      // 300 字按正文口径计：与 memoryStore 的 createEntry 一致，先剥行首 `- ` 再判长
      // （落盘时 memoryStore 会补回 `- `，用户结论本身带 `- ` 不应占额度）
      const body = oneLine.startsWith('- ') ? oneLine.slice(2) : oneLine;
      if (body.length > 300) {
        return {
          ok: false,
          code: 1008,
          message: '参数错误：归档结论折叠为单行后超过 300 字，请缩短结论',
        };
      }
      const appended = await this.memory.appendSession(topic.sessionId, {
        text: oneLine,
        source: 'archive',
        topic: topic.topicId,
      });
      if (!appended.ok) {
        // memoryStore 的错误码（1001/1008/1009…）原样透传，不改码
        return { ok: false, code: appended.code, message: appended.message };
      }
      memoryAppended = true;
    }

    const nowIso = this.now().toISOString();
    const archived: TopicRecord = {
      ...topic,
      state: 'archived',
      archivedAt: nowIso,
      conclusion: original === '' ? topic.conclusion : original,
    };
    this.store.saveTopic(archived);
    const session = this.store.getSession(topic.sessionId);
    if (session !== undefined) {
      this.store.saveSession({ ...session, archivedAt: nowIso });
    }
    return { ok: true, data: { topic: archived, sessionId: topic.sessionId, memoryAppended } };
  }

  /** ID 归一（非空、≤64）；非法返回 null */
  private normalizeId(value: string | undefined): string | null {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (trimmed === '' || trimmed.length > 64) return null;
    return trimmed;
  }
}
