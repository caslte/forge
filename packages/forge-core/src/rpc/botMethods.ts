/**
 * Bot RPC 方法层（FORGE-006 / P2a，契约 §2.1 / §2.4）。
 *
 * 方法与信封与 projectMethods / memoryMethods 同形：`{ code, message, data }`。
 * 事件在这里发（服务层保持纯数据）：成功增删改后 emit `bot.changed`。
 */

import { EventEmitter } from 'node:events';
import type { BotRecord } from '../types/forge-store.ts';
import type { BotService, BotInput } from '../bot/botService.ts';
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

/** 取可选字符串（允许空串：清空 instructions/role 等） */
function optionalString(params: unknown, key: string): string | undefined {
  if (!isRecord(params)) return undefined;
  const value = params[key];
  return typeof value === 'string' ? value : undefined;
}

/** 取可选字符串或 null（`workDir: null` = 清空） */
function optionalStringOrNull(params: unknown, key: string): string | null | undefined {
  if (!isRecord(params)) return undefined;
  const value = params[key];
  if (value === null) return null;
  return typeof value === 'string' ? value : undefined;
}

/** 从 params 组装 BotInput（缺省字段留给服务层「不改」语义） */
function readBotInput(params: unknown): BotInput {
  const input: BotInput = {};
  if (!isRecord(params)) return input;
  const botId = optionalString(params, 'botId');
  if (botId !== undefined) input.botId = botId;
  const name = optionalString(params, 'name');
  if (name !== undefined) input.name = name;
  const role = optionalString(params, 'role');
  if (role !== undefined) input.role = role;
  const color = optionalString(params, 'color');
  if (color !== undefined) input.color = color;
  const engine = optionalString(params, 'engine');
  if (engine !== undefined) input.engine = engine;
  const model = optionalStringOrNull(params, 'model');
  if (model !== undefined) input.model = model;
  const thinking = optionalStringOrNull(params, 'thinking');
  if (thinking !== undefined) input.thinking = thinking;
  const instructions = optionalString(params, 'instructions');
  if (instructions !== undefined) input.instructions = instructions;
  const workDir = optionalStringOrNull(params, 'workDir');
  if (workDir !== undefined) input.workDir = workDir;
  return input;
}

/** Bot RPC 方法层 */
export class BotApi {
  /** 方法映射：方法名 -> handler(params) -> 统一信封 */
  readonly methods: Record<string, (params: unknown) => RpcResult>;
  /** 事件汇：bot.changed 在此发射 */
  readonly events: EventSink;
  private readonly service: BotService;

  constructor(service: BotService, events?: EventSink) {
    this.service = service;
    this.events = events ?? new EventEmitter();
    this.methods = {
      'bot/createBot': (params) => this.createBot(params),
      'bot/updateBot': (params) => this.updateBot(params),
      'bot/deleteBot': (params) => this.deleteBot(params),
      'bot/listBots': () => this.listBots(),
    };
  }

  /** bot/createBot */
  private createBot(params: unknown): RpcResult {
    const result = this.service.create(readBotInput(params));
    if (!result.ok) return fail(result.code, result.message);
    this.events.emit('bot.changed', { bot: result.data.bot });
    return ok(result.data);
  }

  /** bot/updateBot */
  private updateBot(params: unknown): RpcResult {
    const result = this.service.update(readBotInput(params));
    if (!result.ok) return fail(result.code, result.message);
    this.events.emit('bot.changed', { bot: result.data.bot });
    return ok(result.data);
  }

  /** bot/deleteBot（级联：解除成员关系 + Bot 会话归档） */
  private deleteBot(params: unknown): RpcResult {
    const botId = optionalString(params, 'botId');
    if (botId === undefined || botId.trim() === '') {
      return fail(1001, '参数错误：botId 必须为非空字符串');
    }
    const result = this.service.remove(botId);
    if (!result.ok) return fail(result.code, result.message);
    for (const sessionId of result.data.archivedSessionIds) {
      this.events.emit('session.archived', { sessionId });
    }
    this.events.emit('bot.changed', { botId: result.data.botId, deleted: true });
    return ok(result.data);
  }

  /** bot/listBots */
  private listBots(): RpcResult {
    const bots: BotRecord[] = this.service.list();
    return ok({ bots });
  }
}

/** 工厂函数（与其它 RPC 方法层命名一致） */
export function createBotApi(service: BotService, events?: EventSink): BotApi {
  return new BotApi(service, events);
}
