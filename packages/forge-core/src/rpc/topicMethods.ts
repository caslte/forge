/**
 * 话题 RPC 方法层（FORGE-006 / P2a + FORGE-016 / P4a，契约 §2.1 / §2.4）。
 *
 * `topic/createTopic` 同步（建话题 + 建话题会话，不启动运行时）；
 * `topic/archiveTopic` 异步（结论先经 memoryStore 串行队列写群记忆，再归档）；
 * `topic/dispatch` 异步（派活，等 spawn 回执）；
 * `topic/getMessages` 同步（读话题日志）。
 * 事件：`topic.created`、`topic.archived`、`session.archived`、`topic.message`、`topic.memberStatus`。
 */

import { EventEmitter } from 'node:events';
import type { CreateTopicInput, TopicService } from '../topic/topicService.ts';
import type { TopicLogService } from '../topic/topicLog.ts';
import { isValidTopicId } from '../topic/topicLog.ts';
import type { DispatchParams, TopicRuntime } from '../topic/topicRuntime.ts';
import type { ClaimInput } from '../topic/topicClaims.ts';
import type { EventSink, RpcResult } from './projectMethods.ts';

/** 成功信封 */
function ok<T>(data: T): RpcResult<T> {
  return { code: 0, message: 'success', data };
}

/**
 * 失败信封。
 *
 * `data` 可带（P4a：1010 认领冲突要带 `conflicts`），缺省 null。
 */
function fail(code: number, message: string, data: unknown = null): RpcResult<null> {
  return { code, message, data } as RpcResult<null>;
}

/** params 是否为普通对象 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** 取可选字符串 */
function optionalString(params: unknown, key: string): string | undefined {
  if (!isRecord(params)) return undefined;
  const value = params[key];
  return typeof value === 'string' ? value : undefined;
}

/** 取可选数字 */
function optionalNumber(params: unknown, key: string): number | undefined {
  if (!isRecord(params)) return undefined;
  const value = params[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** 话题 RPC 方法层 */
export class TopicApi {
  /** 方法映射（archiveTopic / dispatch 异步） */
  readonly methods: Record<string, (params: unknown) => RpcResult | Promise<RpcResult>>;
  /** 事件汇：topic.created / topic.archived / session.archived / topic.message */
  readonly events: EventSink;
  private readonly service: TopicService;
  /** 话题日志（P4a；未注入 = topic/getMessages 返回空） */
  private readonly log: TopicLogService | undefined;
  /** 运行时（P4a；晚绑定取，避免构造期循环依赖） */
  private readonly runtimeProvider: (() => TopicRuntime | undefined) | undefined;

  constructor(
    service: TopicService,
    events?: EventSink,
    deps?: {
      log?: TopicLogService;
      runtime?: TopicRuntime;
      runtimeProvider?: () => TopicRuntime | undefined;
    },
  ) {
    this.service = service;
    this.events = events ?? new EventEmitter();
    this.log = deps?.log;
    this.runtimeProvider = deps?.runtimeProvider ?? (deps?.runtime !== undefined ? () => deps.runtime : undefined);
    this.methods = {
      'topic/createTopic': (params) => this.createTopic(params),
      'topic/listTopics': (params) => this.listTopics(params),
      'topic/archiveTopic': (params) => this.archiveTopic(params),
      'topic/dispatch': (params) => this.dispatch(params),
      'topic/getMessages': (params) => this.getMessages(params),
    };
  }

  /** topic/createTopic */
  private createTopic(params: unknown): RpcResult {
    const input: CreateTopicInput = {};
    if (isRecord(params)) {
      const groupId = optionalString(params, 'groupId');
      if (groupId !== undefined) input.groupId = groupId;
      const title = optionalString(params, 'title');
      if (title !== undefined) input.title = title;
      const objective = optionalString(params, 'objective');
      if (objective !== undefined) input.objective = objective;
      if (Array.isArray(params.participants)) {
        input.participants = params.participants.filter(
          (item): item is string => typeof item === 'string',
        );
      }
    }
    const result = this.service.create(input);
    if (!result.ok) return fail(result.code, result.message);
    this.events.emit('topic.created', { topic: result.data.topic });
    return ok(result.data);
  }

  /** topic/listTopics */
  private listTopics(params: unknown): RpcResult {
    const groupId = optionalString(params, 'groupId');
    if (groupId === undefined || groupId.trim() === '') {
      return fail(1001, '参数错误：groupId 必须为非空字符串');
    }
    const result = this.service.list(groupId);
    if (!result.ok) return fail(result.code, result.message);
    return ok(result.data);
  }

  /** topic/archiveTopic（结论写群记忆 → 话题与会话归档） */
  private async archiveTopic(params: unknown): Promise<RpcResult> {
    const topicId = optionalString(params, 'topicId');
    if (topicId === undefined || topicId.trim() === '') {
      return fail(1001, '参数错误：topicId 必须为非空字符串');
    }
    const conclusion = optionalString(params, 'conclusion') ?? '';
    let result: Awaited<ReturnType<TopicService['archive']>>;
    try {
      result = await this.service.archive(topicId, conclusion);
    } catch (err) {
      // 落盘异常（saveTopic/saveSession 抛错）不能穿到 IPC：UI 会卡在「归档中」。
      // 按设计 v2 §5 转 5000（行内错误 + 重拉校正），话题是否已归档以重拉结果为准。
      const detail = err instanceof Error ? err.message : String(err);
      return fail(5000, `归档失败：${detail}`);
    }
    // 失败带上结构化 data（1008 两类 reason，P5a）
    if (!result.ok) return fail(result.code, result.message, result.data ?? null);
    this.events.emit('topic.archived', { topic: result.data.topic });
    this.events.emit('session.archived', { sessionId: result.data.sessionId });
    return ok(result.data);
  }

  /**
   * topic/dispatch（FORGE-016 / P4a，契约 §2.1）
   *
   * 入参 `sessionId, botIds[], text, claims?`；返回 `{ agentIds, claims }`。
   *
   * 语义：
   * - 这是 **await 回执** 的路径（产品路径由 `sendMessage` 内部 fire-and-forget 派活，
   *   不走这个 RPC；UI 也不调它）。
   * - `agentIds` 只含**已真正 spawn** 的成员（排队未 spawn 的不在其中）。
   * - 1010 认领冲突：带 `data.conflicts`，**不派活、不改认领表**。
   * - 已归档话题 1007；非群话题会话 1002。
   */
  private async dispatch(params: unknown): Promise<RpcResult> {
    const sessionId = optionalString(params, 'sessionId');
    if (sessionId === undefined || sessionId.trim() === '') {
      return fail(1001, '参数错误：sessionId 必须为非空字符串');
    }
    if (!isRecord(params) || !Array.isArray(params.botIds)) {
      return fail(1001, '参数错误：botIds 必须为数组');
    }
    if (this.runtimeProvider === undefined) {
      return fail(1002, '运行时未装配，无法派活');
    }
    const runtime = this.runtimeProvider();
    if (runtime === undefined) {
      return fail(1002, '运行时未装配，无法派活');
    }
    const botIds = params.botIds.filter((item): item is string => typeof item === 'string');
    const text = optionalString(params, 'text') ?? '';
    const claims: ClaimInput[] = [];
    if (isRecord(params) && Array.isArray(params.claims)) {
      for (const item of params.claims) {
        if (!isRecord(item)) continue;
        const botId = optionalString(item, 'botId');
        if (botId === undefined) continue;
        const paths = Array.isArray(item.paths)
          ? item.paths.filter((p): p is string => typeof p === 'string')
          : [];
        claims.push({ botId, paths });
      }
    }
    const dispatchParams: DispatchParams = {
      sessionId,
      topicId: '',
      groupId: '',
      botIds,
      text,
      claims,
    };
    const outcome = await runtime.dispatchForSession(dispatchParams);
    if (!outcome.ok) {
      // 1010 的信封是 `data.conflicts`（不是 data 直接等于数组）——与 docs/api/14 一致
      const data =
        outcome.conflicts !== undefined && outcome.conflicts.length > 0
          ? { conflicts: outcome.conflicts }
          : null;
      return fail(outcome.code ?? 5000, outcome.message ?? '派活失败', data);
    }
    return ok({ agentIds: outcome.agentIds, claims: outcome.claims });
  }

  /**
   * topic/getMessages（FORGE-016 / P4a）
   *
   * 入参 `topicId, afterSeq?, limit?`；返回 `{ entries, nextSeq, hasMore }`。
   * 已归档话题**只读可回看**（不返 1007）。
   */
  private getMessages(params: unknown): RpcResult {
    const topicId = optionalString(params, 'topicId');
    if (topicId === undefined || topicId.trim() === '') {
      return fail(1001, '参数错误：topicId 必须为非空字符串');
    }
    // 非法 id（路径穿越等）→ 1001；话题不存在 → 1002（归档话题仍可回看）
    if (!isValidTopicId(topicId)) {
      return fail(1001, '参数错误：topicId 含非法字符');
    }
    if (this.service.get(topicId) === null) {
      return fail(1002, `话题不存在: ${topicId}`);
    }
    if (this.log === undefined) {
      return fail(1002, '话题日志未装配');
    }
    const afterSeq = optionalNumber(params, 'afterSeq');
    const limit = optionalNumber(params, 'limit');
    const result = this.log.read(topicId, afterSeq, limit);
    return ok(result);
  }
}

/** 工厂函数 */
export function createTopicApi(
  service: TopicService,
  events?: EventSink,
  deps?: {
    log?: TopicLogService;
    runtime?: TopicRuntime;
    runtimeProvider?: () => TopicRuntime | undefined;
  },
): TopicApi {
  return new TopicApi(service, events, deps);
}
