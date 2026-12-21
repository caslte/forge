/**
 * 话题 RPC 方法层（FORGE-006 / P2a，契约 §2.1 / §2.4）。
 *
 * `topic/createTopic` 同步（建话题 + 建话题会话，不启动运行时）；
 * `topic/archiveTopic` 异步（结论先经 memoryStore 串行队列写群记忆，再归档）。
 * 事件：`topic.created`、`topic.archived`、`session.archived`。
 */

import { EventEmitter } from 'node:events';
import type { CreateTopicInput, TopicService } from '../topic/topicService.ts';
import type { EventSink, RpcResult } from './projectMethods.ts';

/** 成功信封 */
function ok<T>(data: T): RpcResult<T> {
  return { code: 0, message: 'success', data };
}

/** 失败信封 */
function fail(code: number, message: string): RpcResult<null> {
  return { code, message, data: null };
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

/** 话题 RPC 方法层 */
export class TopicApi {
  /** 方法映射（archiveTopic 异步） */
  readonly methods: Record<string, (params: unknown) => RpcResult | Promise<RpcResult>>;
  /** 事件汇：topic.created / topic.archived / session.archived */
  readonly events: EventSink;
  private readonly service: TopicService;

  constructor(service: TopicService, events?: EventSink) {
    this.service = service;
    this.events = events ?? new EventEmitter();
    this.methods = {
      'topic/createTopic': (params) => this.createTopic(params),
      'topic/listTopics': (params) => this.listTopics(params),
      'topic/archiveTopic': (params) => this.archiveTopic(params),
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
    const result = await this.service.archive(topicId, conclusion);
    if (!result.ok) return fail(result.code, result.message);
    this.events.emit('topic.archived', { topic: result.data.topic });
    this.events.emit('session.archived', { sessionId: result.data.sessionId });
    return ok(result.data);
  }
}

/** 工厂函数 */
export function createTopicApi(service: TopicService, events?: EventSink): TopicApi {
  return new TopicApi(service, events);
}
