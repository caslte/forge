/**
 * 群 RPC 方法层（FORGE-006 / P2a，契约 §2.1 / §2.4）。
 *
 * 方法与信封同形；事件在这里发：`group.changed`、删除级联时的 `topic.archived`
 * 与 `session.archived`。
 */

import { EventEmitter } from 'node:events';
import type { GroupInput, GroupService } from '../group/groupService.ts';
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

/** 从 params 组装 GroupInput（缺省字段留给服务层「不改」语义） */
function readGroupInput(params: unknown): GroupInput {
  const input: GroupInput = {};
  if (!isRecord(params)) return input;
  const groupId = optionalString(params, 'groupId');
  if (groupId !== undefined) input.groupId = groupId;
  const name = optionalString(params, 'name');
  if (name !== undefined) input.name = name;
  const notice = optionalString(params, 'notice');
  if (notice !== undefined) input.notice = notice;
  const adminBotId = optionalString(params, 'adminBotId');
  if (adminBotId !== undefined) input.adminBotId = adminBotId;
  const workDir = optionalString(params, 'workDir');
  if (workDir !== undefined) input.workDir = workDir;
  if (Array.isArray(params.members)) {
    input.members = params.members.filter((item): item is string => typeof item === 'string');
  }
  return input;
}

/** 群 RPC 方法层 */
export class GroupApi {
  /** 方法映射 */
  readonly methods: Record<string, (params: unknown) => RpcResult>;
  /** 事件汇：group.changed / topic.archived / session.archived */
  readonly events: EventSink;
  private readonly service: GroupService;

  constructor(service: GroupService, events?: EventSink) {
    this.service = service;
    this.events = events ?? new EventEmitter();
    this.methods = {
      'group/createGroup': (params) => this.createGroup(params),
      'group/updateGroup': (params) => this.updateGroup(params),
      'group/deleteGroup': (params) => this.deleteGroup(params),
      'group/listGroups': () => this.listGroups(),
      'group/getGroup': (params) => this.getGroup(params),
    };
  }

  /** group/createGroup */
  private createGroup(params: unknown): RpcResult {
    const result = this.service.create(readGroupInput(params));
    if (!result.ok) return fail(result.code, result.message);
    this.events.emit('group.changed', { group: result.data.group });
    return ok(result.data);
  }

  /** group/updateGroup */
  private updateGroup(params: unknown): RpcResult {
    const result = this.service.update(readGroupInput(params));
    if (!result.ok) return fail(result.code, result.message);
    this.events.emit('group.changed', { group: result.data.group });
    return ok(result.data);
  }

  /** group/deleteGroup（级联：话题与会话归档、成员关系解除） */
  private deleteGroup(params: unknown): RpcResult {
    const groupId = optionalString(params, 'groupId');
    if (groupId === undefined || groupId.trim() === '') {
      return fail(1001, '参数错误：groupId 必须为非空字符串');
    }
    const result = this.service.remove(groupId);
    if (!result.ok) return fail(result.code, result.message);
    for (const topic of result.data.archivedTopics) {
      this.events.emit('topic.archived', { topic });
    }
    for (const session of result.data.archivedSessions) {
      this.events.emit('session.archived', { sessionId: session.sessionId });
    }
    this.events.emit('group.changed', { groupId: result.data.groupId, deleted: true });
    return ok(result.data);
  }

  /** group/listGroups */
  private listGroups(): RpcResult {
    return ok({ groups: this.service.list() });
  }

  /** group/getGroup */
  private getGroup(params: unknown): RpcResult {
    const groupId = optionalString(params, 'groupId');
    if (groupId === undefined || groupId.trim() === '') {
      return fail(1001, '参数错误：groupId 必须为非空字符串');
    }
    const result = this.service.get(groupId);
    if (!result.ok) return fail(result.code, result.message);
    return ok(result.data);
  }
}

/** 工厂函数 */
export function createGroupApi(service: GroupService, events?: EventSink): GroupApi {
  return new GroupApi(service, events);
}
