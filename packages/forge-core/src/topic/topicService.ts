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
import type { SessionRecord, TopicClaim, TopicRecord } from '../types/forge-store.ts';
import { detectClaimConflicts, mergeClaims, type ClaimInput } from './topicClaims.ts';

/** 话题操作结果（错误码与 RPC 信封一致；1007 = 已归档，1008 = 群记忆超上限） */
/** 归档失败的可机器识别原因（1008 两类不可混淆，P5a） */
export type TopicFailureReason = 'conclusion-too-long' | 'memory-full';
/** 失败附带的结构化信息（RPC 信封 data 原样透传） */
export interface TopicFailureData {
  reason?: TopicFailureReason;
}

export type TopicResult<T> =
  | { ok: true; data: T }
  // 自身码 1001/1002/1007/1008；archive 的 memoryStore 错误码（1001/1008/1009…）原样透传
  | { ok: false; code: number; message: string; data?: TopicFailureData };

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
  /** 归档后群记忆是否含该话题条目（空结论恒 false；对账命中也算 true） */
  memoryAppended: boolean;
}

/**
 * 归档前钩子（FORGE-016 / P4a，设计稿 §6.6 / §4）。
 *
 * 归档入口有四条（`topic/archiveTopic`、`session/archiveSession`(group-topic)、
 * `group/deleteGroup` 级联、`bot/deleteBot`），每条都要先「停掉在跑成员、清队列、
 * 释放认领、批次标 summarized、删 runtime.json」，再落盘归档。
 *
 * 钩子的位置由调用方定死：**校验与记忆写入成功之后、`saveTopic(archived)` 之前**——
 * 否则归档被拒（1008 超长结论）时会留下「话题仍 open、成员已停、批次已 summarized」
 * 的半拉子状态。
 *
 * 钩子失败不阻断归档（成员停不掉不该让用户丢结论），由调用方记日志。
 */
export type TopicArchiveHook = (
  topicId: string,
  sessionId?: string,
) => Promise<void> | void;

/** 派活入参（`topic/dispatch`） */
export interface DispatchInput {
  /** 话题会话 id（不是 topicId——用会话反查话题，避免调用方传错） */
  sessionId?: string;
  /** 被点名的成员 botId */
  botIds?: string[];
  /** 任务正文（写入话题日志并拼进成员 prompt） */
  text?: string;
  /** 文件认领（缺省 = 不认领、也不做冲突检查） */
  claims?: ClaimInput[];
}

/** 派活结果 */
export interface DispatchData {
  /** 已真正 spawn 的成员 agentId（排队中未 spawn 的不在其中） */
  agentIds: string[];
  /** 合并后的认领表 */
  claims: TopicClaim[];
  /** 命中的冲突（1010 时带在错误里） */
  conflicts?: Array<{ path: string; botId: string }>;
}

/** 话题服务 */
export class TopicService {
  private readonly store: ForgeStore;
  private readonly memory: MemoryService;
  private readonly now: () => Date;
  /** 归档前钩子（P4a）：可选；未注入 = 不停成员 */
  private readonly beforeArchive: TopicArchiveHook | undefined;
  /** 按 topicId 串行的归档队列（P5a）：并发归档不双写，settle 后删除 */
  private readonly archiveQueues = new Map<string, Promise<unknown>>();

  constructor(deps: {
    store: ForgeStore;
    memoryService: MemoryService;
    now?: () => Date;
    /** 归档前钩子（P4a）：停成员、清队列、释放认领、删 runtime.json */
    beforeArchive?: TopicArchiveHook;
  }) {
    this.store = deps.store;
    this.memory = deps.memoryService;
    this.now = deps.now ?? (() => new Date());
    this.beforeArchive = deps.beforeArchive;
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
   *
   * 落盘异常（`saveTopic`/`saveSession` 抛错）向上抛，由 RPC 层转 5000 信封
   * （`topicMethods.archiveTopic`）：UI 不能收到 reject，否则会卡在「归档中」。
   */
  async archive(topicId: string, conclusion: string): Promise<TopicResult<ArchiveTopicData>> {
    const id = this.normalizeId(topicId);
    if (id === null) {
      return { ok: false, code: 1001, message: '参数错误：topicId 必须为非空字符串' };
    }
    // P5a：同一话题的归档串行（查 state → 写记忆 → 落盘 是一个整体，不能并发进出）
    return this.runArchiveExclusive(id, () => this.archiveExclusive(id, conclusion));
  }

  /** 归档主体：只允许经 `archive()` 的 topicId 串行队列进入（P5a） */
  private async archiveExclusive(id: string, conclusion: string): Promise<TopicResult<ArchiveTopicData>> {
    // 拿到锁后重查：等待期间可能已被另一次归档完成（QA 实测并发双写）
    const topic = this.store.getTopic(id);
    if (topic === null) {
      return { ok: false, code: 1002, message: `话题不存在: ${id}` };
    }
    if (topic.state === 'archived') {
      // 半状态修复：话题已归档但会话没写上（上次 saveSession 失败），best-effort 补齐
      const session = this.store.getSession(topic.sessionId);
      if (session !== undefined && session.archivedAt === null) {
        this.store.saveSession({ ...session, archivedAt: topic.archivedAt ?? this.now().toISOString() });
      }
      return { ok: false, code: 1007, message: '该话题已归档，只读' };
    }

    // 原文（可含换行）保存进 topics.conclusion；记忆正文折叠成单行
    const original = typeof conclusion === 'string' ? conclusion : '';
    const oneLine = original.replace(/\r\n|\r|\n/g, ' ').replace(/\s+/g, ' ').trim();
    // 300 字按正文口径计：与 memoryStore 的 createEntry 一致，先剥行首 `- ` 再判长
    // （落盘时 memoryStore 会补回 `- `，用户结论本身带 `- ` 不应占额度）
    const body = oneLine.startsWith('- ') ? oneLine.slice(2) : oneLine;
    if (body.length > 300) {
      return {
        ok: false,
        code: 1008,
        message: '参数错误：归档结论折叠为单行后超过 300 字，请缩短结论',
        data: { reason: 'conclusion-too-long' },
      };
    }
    // 半归档对账（P5a）：上次可能已写记忆却没落盘归档，命中就不再追加。
    // memoryAppended 口径 =「归档后群记忆里存在该话题的 archive 条目」（设计 v2 §5），
    // 所以空结论也要对账：此前失败尝试已写入时仍算写了记忆。
    let memoryAppended = false;
    if (await this.hasArchiveEntry(topic)) {
      memoryAppended = true;
    } else if (oneLine !== '') {
      const appended = await this.memory.appendSession(topic.sessionId, {
        text: oneLine,
        source: 'archive',
        topic: topic.topicId,
      });
      if (!appended.ok) {
        // memoryStore 的错误码（1001/1008/1009…）原样透传，不改码；
        // 1008 分两类：正文已 ≤300，这里只可能是容量，标 memory-full
        return {
          ok: false,
          code: appended.code,
          message: appended.message,
          ...(appended.code === 1008 ? { data: { reason: 'memory-full' as const } } : {}),
        };
      }
      memoryAppended = true;
    }

    const nowIso = this.now().toISOString();
    // 归档前钩子（P4a）：校验与记忆写入都成功之后、落盘归档之前。
    // 位置在这里是为了不出现「归档被拒但成员已停」的半拉子状态。
    if (this.beforeArchive !== undefined) {
      try {
        await this.beforeArchive(topic.topicId, topic.sessionId);
      } catch (err) {
        // 钩子失败不阻断归档（成员停不掉不该让用户丢结论），记日志便于定位
        console.warn(`[TopicService] beforeArchive hook failed: ${topic.topicId}`, err);
      }
    }
    // 钩子可能释放认领（runtime.beforeArchive 会改 topic.claims）：
    // 落盘前重读一次，别用旧快照把释放覆盖回去
    const afterHook = this.store.getTopic(id) ?? topic;
    const archived: TopicRecord = {
      ...afterHook,
      state: 'archived',
      archivedAt: nowIso,
      conclusion: original === '' ? afterHook.conclusion : original,
    };
    this.store.saveTopic(archived);
    const session = this.store.getSession(topic.sessionId);
    if (session !== undefined) {
      this.store.saveSession({ ...session, archivedAt: nowIso });
    }
    return { ok: true, data: { topic: archived, sessionId: topic.sessionId, memoryAppended } };
  }

  /**
   * 派活前的校验与认领合并（FORGE-016 / P4a，契约 §2.1）。
   *
   * 这一步只做**表层**的事（校验 + 认领表变更），真正的 spawn 由
   * `TopicRuntime.dispatch` 发起（设计稿 §5 的分层：产品路径 fire-and-forget，
   * RPC 路径 await 回执）。
   *
   * 顺序（契约 §2.1 定死）：① 冲突检查 → 1010（**不派活、不改认领表**）；
   * ② 无冲突则合并认领；③ 再 spawn。
   *
   * @param input sessionId / botIds / text / claims
   * @returns 成功返回合并后的认领表；失败带 1001/1002/1007/1010
   */
  /**
   * 取单个话题（只读；不存在返回 null）。
   *
   * 供 `topic/getMessages` 判存在性（非法 id 1001 / 不存在 1002 / 已归档可回看）。
   */
  get(topicId: string): TopicRecord | null {
    return this.store.getTopic(topicId);
  }

  /** 同一话题的归档排队执行，结束后清理队列条目（P5a） */
  private runArchiveExclusive<T>(topicId: string, task: () => Promise<T>): Promise<T> {
    const prev = this.archiveQueues.get(topicId) ?? Promise.resolve();
    const run = prev.then(task, task);
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    this.archiveQueues.set(topicId, tail);
    void tail.then(() => {
      if (this.archiveQueues.get(topicId) === tail) this.archiveQueues.delete(topicId);
    });
    return run;
  }

  /** 群记忆里是否已有该话题的归档条目（半归档对账，P5a） */
  private async hasArchiveEntry(topic: TopicRecord): Promise<boolean> {
    // 替身/旧装配可能没有读端口：读不到就照常写（写失败会如实报错）
    if (typeof this.memory.readGroup !== 'function') return false;
    const read = await this.memory.readGroup(topic.groupId);
    if (!read.ok) return false;
    return read.data.entries.some((e) => e.source === 'archive' && e.topic === topic.topicId);
  }
  /** ID 归一（非空、≤64）；非法返回 null */
  private normalizeId(value: string | undefined): string | null {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (trimmed === '' || trimmed.length > 64) return null;
    return trimmed;
  }
}
