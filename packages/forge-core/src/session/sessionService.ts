/**
 * 会话管理服务（wu-02-session-service）。
 *
 * 职责：实现 docs/api/02_session.md 的会话管理方法契约（createSession /
 * querySessionList / deleteSession / updateSessionAlias / getSessionStatus /
 * attachSessionWindow / detachSessionWindow），消费 forge-store 持久化层
 * （src/store/forgeStore.ts）与会话运行时状态/窗口绑定内存表，是 forge-core
 * 纯 Node 业务层，不 import Electron / Vue / pi —— pi 会话生命周期操作经构造
 * 注入的 PiSessionAdapter 适配器完成，测试注入 mock。
 *
 * 设计决策：
 * 1. 错误码映射（docs/api/02_session.md §9）：
 *    - 1001 参数错误：projectPath / sessionId 为空、别名空。
 *    - 1002 会话/项目不存在：createSession 项目未注册，其余方法会话未注册。
 *    - 1004 会话重复开窗（TD-SM-04：一会话至多一个观察窗口）。
 *    - 5000 内部错误：adapter 异常向上抛出，由 rpc 层统一映射为 5000（与
 *      projectService「store 落盘异常向上抛」一致，本服务不吞异常）。
 * 2. 会话运行时状态：内存表 sessionRuntimeStates（Map<sessionId, status>），
 *    默认 idle。pi 会话真实状态（JSONL 流）由模块 03 经 setSessionStatus 驱动，
 *    本层不感知消息内容。多会话并行（TD-SM-01）：各会话独立状态键，无模块级
 *    可变会话数据。
 * 3. deleteSession 幂等：会话已不存在时直接返回成功（code 0），重复删除无副作用
 *    （PRD SM-S03）；运行中会话先 adapter.stopSession 再 adapter.deleteSession，
 *    最后才移除 store 记录 —— stop/delete 失败时错误上抛、会话保留。
 * 4. 窗口绑定（TD-SM-04）：windowBindings（Set<sessionId>）表示会话已有观察窗口；
 *    attach 重复返回 1004；detach 幂等（窗口只是展示器，摘除不影响会话）。
 *    v1 attach 返回 { session, status }，history/流式内容随模块 03 / rpc 层接入。
 * 5. 项目校验：createSession 仅验证项目已注册于 forge-store（getProject），
 *    会话信任继承所属项目（不额外存储信任字段）。
 * 6. 所有方法返回判别联合 `{ ok: true, data } | { ok: false, code, message }`，
 *    调用方无需 try/catch 即可映射错误码；adapter 异常向上抛出由 rpc 层映射 5000。
 */

import fs from 'node:fs';
import path from 'node:path';
import { ForgeStore, normalizeProjectPath } from '../store/index.ts';
import { AGENT_ENGINES, isAgentEngineId } from '../agent/capabilities.ts';
import { assertWritable } from './writableGuard.ts';
import type { SessionKind, SessionRecord } from '../types/forge-store.ts';

/** 会话运行状态（docs/api/02_session.md §6：idle / running / done / error） */
export type SessionStatus = 'idle' | 'running' | 'done' | 'error';

/**
 * pi 会话适配器（可注入 mock）。
 * 隔离 pi 会话生命周期操作，服务层不直接 import pi。
 * @param createSession 创建 pi session，返回 sessionId。projectPath 为 null 表示
 *   自由会话（未绑定项目），适配器据此把引擎 cwd 映射到专用工作目录。
 * @param stopSession 停止会话执行（删除运行中会话前必须先停止）
 * @param deleteSession 删除 pi session（硬删，不可逆）。projectPath 为会话所属项目
 *   工作目录（null = 自由会话，适配器按专用目录推导）；workDir 为会话 cwd 覆盖
 *   （Bot 单聊 = Bot 工作目录、群话题 = 群工作目录，契约 §8.2）—— 适配器据此推导
 *   pi 转录文件与子 agent 输出目录的磁盘路径（三级解析 workDir → projectPath →
 *   free-workspace，才能真删文件；仅凭 sessionId 无法定位）。
 *   删除失败（文件被占用等）时适配器抛错，服务层不吞异常 → 会话记录保留，保证
 *   「删除成功」等价于「磁盘已清」。
 */
export interface PiSessionAdapter {
  createSession(projectPath: string | null): Promise<string>;
  stopSession(sessionId: string): Promise<void>;
  deleteSession(
    sessionId: string,
    projectPath: string | null,
    workDir?: string | null,
  ): Promise<void>;
}

/**
 * 建会话的可选参数（FORGE-007 / P2b，契约 §1.1、§2.2、§8.2）。
 * 全部可缺省：不传 = 旧行为（`kind='single'`、`engine='pi'`、cwd 走 projectPath）。
 */
export interface CreateSessionOptions {
  /** 会话种类；缺省 `single` */
  kind?: SessionKind;
  /** 引擎；缺省 `pi`，必须是能力表里 `available` 的引擎（否则 1001） */
  engine?: string;
  /** `kind='bot'` 必填：Bot 单聊所属 Bot */
  botId?: string | null;
  /** `kind='group-topic'` 必填：群话题 */
  topicId?: string | null;
  /** 显式 cwd 覆盖（`kind='single'` 用）；非空必须是已存在目录，否则 1001 */
  workDir?: string | null;
}

/**
 * 会话服务构造选项。
 * @param onArchived 归档后释放运行时（停流 / dispose lease / 子代理收口）。
 *   由宿主（createForgeCore）注入；失败只告警不阻断——archivedAt 已落盘，
 *   只读保证不依赖释放是否成功。
 */
export interface SessionServiceOptions {
  onArchived?: (sessionId: string) => void | Promise<void>;
  /**
   * 归档前钩子（P4a，设计稿 §6.6）：群话题归档时先停掉在跑成员、清队列、释放认领。
   * 非群话题会话不触发（宿主侧按 kind 判断）。
   */
  beforeArchive?: (sessionId: string) => void | Promise<void>;
}

/**
 * 通用方法结果（判别联合）。
 * - `{ ok: true, data }`：成功
 * - `{ ok: false, code, message }`：失败，code 为 API 错误码（1001/1002/1003/1004/1007）
 */
export type SessionResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: 1001 | 1002 | 1003 | 1004 | 1007; message: string };

/** 会话列表项（会话记录 + 运行时状态，docs/api/02_session.md §2 响应含 status） */
export type SessionListItem = SessionRecord & { status: SessionStatus };

/** 会话状态驱动选项（setSessionStatus 预留，供 rpc 层扩展事件发射等行为） */
export interface SessionStatusOptions {
  /** 预留：rpc 层事件发射开关；本层（v1）不发射事件，忽略 */
  emit?: boolean;
}

/**
 * 会话管理服务：会话生命周期/状态/窗口绑定，消费 forge-store 与注入的 pi 适配器。
 * @param store forge-store 持久化实例（由上层注入）
 * @param adapter pi 会话适配器（测试注入 mock，生产注入真实 pi 实现）
 */
export class SessionService {
  private readonly store: ForgeStore;
  private readonly adapter: PiSessionAdapter;
  private readonly options: SessionServiceOptions;
  /** 会话运行时状态表（sessionId -> status），默认 idle；无模块级可变会话数据 */
  private readonly sessionRuntimeStates: Map<string, SessionStatus> = new Map();
  /** 窗口绑定表（已开观察窗口的 sessionId 集合，TD-SM-04 一会话一窗口） */
  private readonly windowBindings: Set<string> = new Set();

  constructor(store: ForgeStore, adapter: PiSessionAdapter, options: SessionServiceOptions = {}) {
    this.store = store;
    this.adapter = adapter;
    this.options = options;
  }

  /**
   * 解析项目唯一键：优先 realpath 规范化，目录已删除时降级为词法绝对路径。
   * @param input 用户传入的路径（可为相对路径/符号链接）
   * @returns 用于匹配 store 记录的唯一键
   */
  private resolveProjectKey(input: string): string {
    try {
      return normalizeProjectPath(input);
    } catch {
      return path.resolve(input);
    }
  }

  /**
   * 规范化 workDir：空白视为未设置（null）。
   * @param value 入参（可能为 undefined/空串/带空白）
   * @returns 去空白后的路径；空 = null
   */
  private normalizeWorkDir(value: string | null | undefined): string | null {
    if (typeof value !== 'string') {
      return null;
    }
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }

  /**
   * workDir 是否可用的目录（契约 §8.3：不存在返回 1001，不静默回退 free-workspace，
   * 否则 Bot/群话题会跑到错目录里写文件）。
   * @param dir 已规范化的目录（非 null）
   * @returns true = 存在且是目录
   */
  private isExistingDir(dir: string): boolean {
    try {
      return fs.statSync(dir).isDirectory();
    } catch {
      return false;
    }
  }

  /**
   * 创建会话（SM-S01）：校验入参 → adapter 建 pi session → 写 forge 元数据。
   * 会话信任继承所属项目（不额外存储信任字段）。
   *
   * 三线会话（FORGE-007 / P2b，契约 §2.2、§8.2）：
   * - `kind='single'`（缺省）：旧行为；projectPath 为项目路径，workDir 可选覆盖；
   * - `kind='bot'`：Bot 单聊，`projectPath=null`，cwd = `bots.workDir`（空则 free-workspace）；
   * - `kind='group-topic'`：群话题，`projectPath=null`，cwd = 群 `workDir`（群目录优先）。
   * @param projectPath 所属项目路径；null/undefined/空白 = 自由会话（不绑定项目，
   *   跳过项目注册校验，见 forge-store.ts SessionRecord.projectPath 说明）
   * @param options 会话种类 / 引擎 / 归属（缺省 = 现状，兼容旧调用）
   * @returns 成功返回会话记录；参数非法（kind/engine/workDir/归属缺失）1001；
   *   项目未注册、Bot 不存在、话题/群不存在 1002
   */
  async createSession(
    projectPath: string | null | undefined,
    options: CreateSessionOptions = {},
  ): Promise<SessionResult<{ session: SessionRecord }>> {
    if (projectPath !== null && projectPath !== undefined && typeof projectPath !== 'string') {
      return { ok: false, code: 1001, message: '项目路径必须为字符串或 null' };
    }
    const kind = options.kind ?? 'single';
    if (kind !== 'single' && kind !== 'bot' && kind !== 'group-topic') {
      return { ok: false, code: 1001, message: `会话种类非法: ${String(kind)}` };
    }
    // 引擎创建时定死（契约 §8.1）：只接受能力表里已接入的引擎。
    // 显式传空串/空白算非法参数（不回落 pi），只有「不传」才用默认 pi。
    let engine = 'pi';
    if (options.engine !== undefined && options.engine !== null) {
      if (typeof options.engine !== 'string' || options.engine.trim() === '') {
        return { ok: false, code: 1001, message: '引擎必须为非空字符串' };
      }
      engine = options.engine.trim();
    }
    if (!isAgentEngineId(engine)) {
      return { ok: false, code: 1001, message: `引擎未接入: ${engine}` };
    }
    if (!AGENT_ENGINES[engine].available) {
      return { ok: false, code: 1001, message: `引擎未接入: ${engine}` };
    }

    // 三线会话各自的归属与 cwd 来源
    let resolvedProject: string | null;
    let botId: string | null = null;
    let topicId: string | null = null;
    let workDir: string | null;
    if (kind === 'bot') {
      botId = typeof options.botId === 'string' ? options.botId.trim() : '';
      if (botId === '') {
        return { ok: false, code: 1001, message: 'Bot 单聊必须指定 botId' };
      }
      const bot = this.store.getBot(botId);
      if (bot === null) {
        return { ok: false, code: 1002, message: `Bot 不存在: ${botId}` };
      }
      resolvedProject = null;
      workDir = this.normalizeWorkDir(bot.workDir);
    } else if (kind === 'group-topic') {
      topicId = typeof options.topicId === 'string' ? options.topicId.trim() : '';
      if (topicId === '') {
        return { ok: false, code: 1001, message: '群话题会话必须指定 topicId' };
      }
      const topic = this.store.getTopic(topicId);
      if (topic === null) {
        return { ok: false, code: 1002, message: `话题不存在: ${topicId}` };
      }
      // 已归档话题只读（与归档会话同一口径 1007），不再开新会话
      if (topic.state === 'archived') {
        return { ok: false, code: 1007, message: `该话题已归档，只读: ${topicId}` };
      }
      // 一个话题绑定一个会话（topics.sessionId 非空即已绑定）→ 1003 冲突
      if (typeof topic.sessionId === 'string' && topic.sessionId.trim() !== '') {
        return {
          ok: false,
          code: 1003,
          message: `话题已绑定会话: ${topicId} → ${topic.sessionId}`,
        };
      }
      const group = this.store.getGroup(topic.groupId);
      if (group === null) {
        return { ok: false, code: 1002, message: `群不存在: ${topic.groupId}` };
      }
      resolvedProject = null;
      // 群目录优先于管理员 Bot 的 workDir（契约 §8.3）
      workDir = this.normalizeWorkDir(group.workDir);
    } else {
      resolvedProject =
        projectPath === null || projectPath === undefined || projectPath.trim() === ''
          ? null
          : this.resolveProjectKey(projectPath);
      if (resolvedProject !== null && this.store.getProject(resolvedProject) === null) {
        return { ok: false, code: 1002, message: `项目不存在: ${resolvedProject}` };
      }
      workDir = this.normalizeWorkDir(options.workDir);
    }
    if (workDir !== null && !this.isExistingDir(workDir)) {
      return { ok: false, code: 1001, message: `工作目录不存在: ${workDir}` };
    }

    const sessionId = await this.adapter.createSession(resolvedProject);
    const now = new Date().toISOString();
    const session: SessionRecord = {
      sessionId,
      projectPath: resolvedProject,
      alias: null,
      lastActiveAt: now,
      createdAt: now,
      modelOverride: null,
      thinkingLevel: null,
      doneReadAt: null,
      kind,
      botId,
      topicId,
      workDir,
      engine,
      archivedAt: null,
    };
    this.store.saveSession(session);
    return { ok: true, data: { session } };
  }

  /**
   * 查询会话列表（SM-S05 跨项目会话池）：不传 projectPath 返回全部项目会话，
   * 传则按项目过滤；列表项附带运行时状态与 v2 字段（kind/botId/topicId/engine/archivedAt）。
   * @param projectPath 可选：所属项目路径；为空/省略时返回所有项目的会话
   * @param kind 可选：按会话种类过滤（不传 = 全部）；非法值返回 1001
   * @returns 会话列表（按最近活动倒序，store 已排序）
   */
  querySessionList(
    projectPath?: string,
    kind?: SessionKind,
  ): SessionResult<{ sessions: SessionListItem[] }> {
    if (kind !== undefined && kind !== 'single' && kind !== 'bot' && kind !== 'group-topic') {
      return { ok: false, code: 1001, message: `会话种类非法: ${String(kind)}` };
    }
    const filter =
      typeof projectPath === 'string' && projectPath.trim() !== ''
        ? this.resolveProjectKey(projectPath)
        : undefined;
    const sessions = this.store
      .listSessions(filter)
      .filter((s) => (kind === undefined ? true : (s.kind ?? 'single') === kind));
    return {
      ok: true,
      data: {
        sessions: sessions.map((s) => ({
          ...s,
          status: this.sessionRuntimeStates.get(s.sessionId) ?? 'idle',
        })),
      },
    };
  }

  /**
   * 归档会话（FORGE-007 / P2b，契约 §8.5）：写 `archivedAt` → 通知宿主释放运行时。
   *
   * 归档后该会话只读（写方法统一返回 1007），也不会再被 `ensureSession` 拉起——
   * 发送路径先过门禁，运行时已释放。
   * 幂等：重复归档不改写 `archivedAt`，也不重复通知释放（避免重复 dispose）。
   * @param sessionId 会话 ID
   * @returns 成功返回归档后的会话；空 ID 1001；会话不存在 1002
   */
  async archiveSession(
    sessionId: string,
  ): Promise<SessionResult<{ session: SessionRecord; changed: boolean }>> {
    if (typeof sessionId !== 'string' || sessionId.trim() === '') {
      return { ok: false, code: 1001, message: '会话 ID 不能为空' };
    }
    const session = this.store.getSession(sessionId);
    if (session === undefined) {
      return { ok: false, code: 1002, message: `会话不存在: ${sessionId}` };
    }
    // P4a：群话题归档要先停掉在跑成员、清队列、释放认领（设计稿 §6.6）。
    // 钩子在**落盘 archivedAt 之前**调用；失败不阻断归档（成员停不掉不该让用户丢结论）。
    if (this.options.beforeArchive !== undefined) {
      try {
        await this.options.beforeArchive(sessionId);
      } catch (err) {
        console.warn(`[SessionService] beforeArchive hook failed: ${sessionId}`, err);
      }
    }
    if (typeof session.archivedAt === 'string' && session.archivedAt.trim() !== '') {
      // 幂等空操作：状态没切换，调用方（RPC）据此不发事件
      return { ok: true, data: { session, changed: false } };
    }
    const updated: SessionRecord = { ...session, archivedAt: new Date().toISOString() };
    this.store.saveSession(updated);
    this.sessionRuntimeStates.set(sessionId, 'idle');
    if (this.options.onArchived !== undefined) {
      try {
        await this.options.onArchived(sessionId);
      } catch (err) {
        // 释放运行时失败不阻断归档：archivedAt 已落盘，只读保证不依赖释放结果；
        // 留告警便于定位"归档了但进程还在跑"的残留。
        console.warn(`[SessionService] release runtime failed on archive: ${sessionId}`, err);
      }
    }
    return { ok: true, data: { session: updated, changed: true } };
  }

  /**
   * 取消归档（契约 §2.1 / §8.5）：清 `archivedAt`，会话恢复可写。
   * 幂等：未归档会话原样返回成功（`changed: false`，RPC 不发事件）。
   * 群话题归档为终态：`kind='group-topic'` 一律 1007「群话题归档后不可取消归档」。
   * @param sessionId 会话 ID
   * @returns 成功返回恢复后的会话；空 ID 1001；会话不存在 1002；群话题 1007
   */
  unarchiveSession(
    sessionId: string,
  ): SessionResult<{ session: SessionRecord; changed: boolean }> {
    if (typeof sessionId !== 'string' || sessionId.trim() === '') {
      return { ok: false, code: 1001, message: '会话 ID 不能为空' };
    }
    const session = this.store.getSession(sessionId);
    if (session === undefined) {
      return { ok: false, code: 1002, message: `会话不存在: ${sessionId}` };
    }
    // 群话题归档是终态（契约 §8.5，PM 2026-12-21 裁定）：只读窗口不提供取消归档
    if (session.kind === 'group-topic') {
      return { ok: false, code: 1007, message: '群话题归档后不可取消归档' };
    }
    if (session.archivedAt === null || session.archivedAt === undefined) {
      return { ok: true, data: { session, changed: false } };
    }
    const updated: SessionRecord = { ...session, archivedAt: null };
    this.store.saveSession(updated);
    return { ok: true, data: { session: updated, changed: true } };
  }

  /**
   * 删除会话（SM-S03）：硬删 pi session（不可逆，前端先二次确认）。
   * 运行中会话先 stop 再 delete；会话已不存在时幂等返回成功（code 0）。
   *
   * 顺序保证「磁盘先清、记录后删」：adapter.deleteSession（删 pi 转录 + 子 agent
   * 输出）在 store.removeSession 之前执行，故 adapter 抛错时会话记录与内存态都
   * 原样保留，用户可重试，不会出现「列表里没了、文件还在」的隐形残留。
   * @param sessionId 会话 ID
   * @returns 成功返回 null；空 ID 返回 1001；adapter 异常向上抛出（rpc 层映射 5000）
   */
  async deleteSession(sessionId: string): Promise<SessionResult<null>> {
    if (typeof sessionId !== 'string' || sessionId.trim() === '') {
      return { ok: false, code: 1001, message: '会话 ID 不能为空' };
    }
    const session = this.store.getSession(sessionId);
    if (session === undefined) {
      // 幂等：已删除/不存在视为成功，无副作用（PRD SM-S03 重复删除无副作用）
      return { ok: true, data: null };
    }
    if (this.sessionRuntimeStates.get(sessionId) === 'running') {
      // 状态校验：运行中必须先停止执行（U-SM-001），stop 失败则错误上抛、会话保留
      await this.adapter.stopSession(sessionId);
    }
    await this.adapter.deleteSession(sessionId, session.projectPath, session.workDir ?? null);
    this.store.removeSession(sessionId);
    this.sessionRuntimeStates.delete(sessionId);
    this.windowBindings.delete(sessionId);
    return { ok: true, data: null };
  }

  /**
   * 更新会话别名（SM-S03 重命名）：仅改 forge 元数据，不触碰 pi 消息文件。
   * 归档只读门禁（契约 §8.5）：已归档会话改名返回 1007。
   * @param sessionId 会话 ID
   * @param alias 新别名（非空，前后空白会被去除）
   * @returns 成功返回更新后的会话；空别名返回 1001；会话不存在返回 1002；已归档 1007
   */
  updateSessionAlias(sessionId: string, alias: string): SessionResult<{ session: SessionRecord }> {
    if (typeof alias !== 'string' || alias.trim() === '') {
      return { ok: false, code: 1001, message: '别名不能为空' };
    }
    if (typeof sessionId !== 'string' || sessionId.trim() === '') {
      return { ok: false, code: 1001, message: '会话 ID 不能为空' };
    }
    const session = this.store.getSession(sessionId);
    if (session === undefined) {
      return { ok: false, code: 1002, message: `会话不存在: ${sessionId}` };
    }
    const writable = assertWritable(this.store, sessionId);
    if (!writable.ok) {
      return { ok: false, code: writable.code, message: writable.message };
    }
    const updated: SessionRecord = { ...session, alias: alias.trim() };
    this.store.saveSession(updated);
    return { ok: true, data: { session: updated } };
  }

  /**
   * 变更会话归属（自由对话管理）：只改 forge 元数据，不迁移 pi 转录文件。
   * 历史转录文件留在创建时的 cwd 目录（自由会话 = free-workspace 专用目录），
   * 读取侧（desktop resolveSessionFile）按「当前归属 → 自由目录」多候选解析。
   * @param sessionId 会话 ID
   * @param projectPath 目标项目路径；null = 移出项目（变为自由会话）
   * @returns 成功返回更新后的会话；会话不存在返回 1002；目标项目未注册返回 1002；
   *   归属未变化时幂等返回成功
   */
  updateSessionProject(
    sessionId: string,
    projectPath: string | null,
  ): SessionResult<{ session: SessionRecord }> {
    if (projectPath !== null && typeof projectPath !== 'string') {
      return { ok: false, code: 1001, message: '项目路径必须为字符串或 null' };
    }
    if (typeof sessionId !== 'string' || sessionId.trim() === '') {
      return { ok: false, code: 1001, message: '会话 ID 不能为空' };
    }
    const session = this.store.getSession(sessionId);
    if (session === undefined) {
      return { ok: false, code: 1002, message: `会话不存在: ${sessionId}` };
    }
    if (projectPath === null) {
      if (session.projectPath === null) {
        return { ok: true, data: { session } };
      }
      const updated: SessionRecord = { ...session, projectPath: null };
      this.store.saveSession(updated);
      return { ok: true, data: { session: updated } };
    }
    const key = this.resolveProjectKey(projectPath);
    if (this.store.getProject(key) === null) {
      return { ok: false, code: 1002, message: `项目不存在: ${key}` };
    }
    if (session.projectPath === key) {
      return { ok: true, data: { session } };
    }
    const updated: SessionRecord = { ...session, projectPath: key };
    this.store.saveSession(updated);
    return { ok: true, data: { session: updated } };
  }

  /**
   * 查询会话状态（SM-S04 状态显示）：返回会话当前状态与服务内运行中会话数。
   * @param sessionId 会话 ID
   * @returns 成功返回 { status, runningCount }；会话不存在返回 1002
   */
  getSessionStatus(sessionId: string): SessionResult<{ status: SessionStatus; runningCount: number }> {
    if (typeof sessionId !== 'string' || sessionId.trim() === '') {
      return { ok: false, code: 1001, message: '会话 ID 不能为空' };
    }
    if (this.store.getSession(sessionId) === undefined) {
      return { ok: false, code: 1002, message: `会话不存在: ${sessionId}` };
    }
    let runningCount = 0;
    for (const status of this.sessionRuntimeStates.values()) {
      if (status === 'running') {
        runningCount += 1;
      }
    }
    return {
      ok: true,
      data: { status: this.sessionRuntimeStates.get(sessionId) ?? 'idle', runningCount },
    };
  }

  /**
   * 窗口订阅会话（SM-S05 / TD-SM-04）：绑定会话已有观察窗口，一会话至多一窗口。
   * v1 返回 { session, status }；history/流式内容随模块 03 / rpc 层接入
   * （本层不拥有消息存储，消息内容在 pi）。
   * @param sessionId 会话 ID
   * @returns 成功返回会话与状态；会话不存在返回 1002；重复开窗返回 1004
   */
  attachSessionWindow(sessionId: string): SessionResult<{ session: SessionRecord; status: SessionStatus }> {
    if (typeof sessionId !== 'string' || sessionId.trim() === '') {
      return { ok: false, code: 1001, message: '会话 ID 不能为空' };
    }
    const session = this.store.getSession(sessionId);
    if (session === undefined) {
      return { ok: false, code: 1002, message: `会话不存在: ${sessionId}` };
    }
    if (this.windowBindings.has(sessionId)) {
      return { ok: false, code: 1004, message: '会话已有关注窗口' };
    }
    this.windowBindings.add(sessionId);
    return {
      ok: true,
      data: { session, status: this.sessionRuntimeStates.get(sessionId) ?? 'idle' },
    };
  }

  /**
   * 窗口摘除订阅（SM-S05）：仅移除窗口绑定，会话本身不受影响（窗口只是展示器）。
   * 幂等：会话存在但未开窗时同样返回成功。
   * @param sessionId 会话 ID
   * @returns 成功返回 null；会话不存在返回 1002
   */
  detachSessionWindow(sessionId: string): SessionResult<null> {
    if (typeof sessionId !== 'string' || sessionId.trim() === '') {
      return { ok: false, code: 1001, message: '会话 ID 不能为空' };
    }
    if (this.store.getSession(sessionId) === undefined) {
      return { ok: false, code: 1002, message: `会话不存在: ${sessionId}` };
    }
    this.windowBindings.delete(sessionId);
    return { ok: true, data: null };
  }

  /**
   * 会话运行时状态驱动（内部辅助，供 rpc 层 / 测试驱动状态）。
   * 直接写入内存状态表；本层不发射事件（事件接线在 rpc 层）。
   * 附带两项 store 落盘：
   * 1. 非 done→done 的完成转进入口清除已读标记（doneReadAt→null），
   *    会话树在新一轮完成后重新提示绿点；done→done 重复写不清（避免同轮重复
   *    事件把已读会话重新点亮）。
   * 2. 进入 running（新的一轮开始）时 touch lastActiveAt 并落盘——会话树
   *    「运行中置顶且保留」的排序由此持久化（见下方"排序持久化"说明）。
   * @param sessionId 会话 ID
   * @param status 目标状态
   * @param opts 预留选项（当前忽略，供 rpc 层扩展事件发射等行为）
   */
  setSessionStatus(sessionId: string, status: SessionStatus, opts?: SessionStatusOptions): void {
    void opts;
    const prev = this.sessionRuntimeStates.get(sessionId);
    this.sessionRuntimeStates.set(sessionId, status);
    if (status === 'done' && prev !== 'done') {
      const session = this.store.getSession(sessionId);
      if (session?.doneReadAt) {
        this.store.saveSession({ ...session, doneReadAt: null });
      }
    }
    // 排序持久化：listSessions 按 lastActiveAt 降序返回，而 lastActiveAt 原本
    // 只在 createSession 写一次 → 后端序实为"创建时间倒序"，永不随使用变化。
    // 会话树的置顶因此只能靠 UI 内存态（ProjectTree 的 activatedOrder），重启即丢。
    // 这里在每轮开始时 touch，使"最近活动在前"名副其实且跨重启/跨窗口一致；
    // 语义与内存态等价（激活序 = 活动序），UI 内存层保留为同序快路径。
    // prev !== 'running' 守卫：同一轮内重复 streaming 事件（自动重试恢复等）不重复写盘。
    if (status === 'running' && prev !== 'running') {
      const session = this.store.getSession(sessionId);
      if (session !== undefined) {
        this.store.saveSession({ ...session, lastActiveAt: new Date().toISOString() });
      }
    }
  }

  /**
   * 标记完成结果已读（会话树绿点落盘，SM-S05）：写 doneReadAt=now。
   * 跨窗口/重启一致（存 forge-store，替代原 UI 内存态 doneReadSessions）。
   * @param sessionId 会话 ID
   * @returns 成功返回更新后的会话；空 ID 返回 1001；会话不存在返回 1002
   */
  markSessionRead(sessionId: string): SessionResult<{ session: SessionRecord }> {
    if (typeof sessionId !== 'string' || sessionId.trim() === '') {
      return { ok: false, code: 1001, message: '会话 ID 不能为空' };
    }
    const session = this.store.getSession(sessionId);
    if (session === undefined) {
      return { ok: false, code: 1002, message: `会话不存在: ${sessionId}` };
    }
    const updated: SessionRecord = { ...session, doneReadAt: new Date().toISOString() };
    this.store.saveSession(updated);
    return { ok: true, data: { session: updated } };
  }
}