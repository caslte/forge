/**
 * 群话题运行时（FORGE-016 / P4a，设计稿 v2 §3~§7，契约 §2.1 / §2.4 / §3.3 / §8.6 / §8.8）。
 *
 * 它管的是「一个话题 = 一个会话（管理员引擎持有）」里的**成员编排**：
 * 派活（@ 路由）→ spawn 成员子代理 → 收成员事件 → 写话题日志 → 批次汇总门闩 →
 * 回灌管理员（只走 `sendCustomMessage(triggerTurn:true)`，契约 §8.6 实测）。
 *
 * 六条硬口径（评审与 PM 裁定逐条落在这里）：
 * 1. **runId 是运行实例主键**：同 Bot 可重入（新消息 = 新批次），批次与去重都按 runId。
 * 2. **并发闸**：单话题同时在跑 ≤3，其余排队；终态释放并补位。
 * 3. **4 分钟只从 `started` 起算**（排队不计时）；重置事件 = 该成员在该会话的任意
 *    `subagents:*`；终态/停止/归档清 timer。
 * 4. **成员不参与管理员的 done 门控**（门控排除由 `subagentService` 侧负责）。
 * 5. **用户消息优先**：preprocess 置「待起轮」，进 streaming 后才允许冲刷摘要；
 *    冲刷条件 = 管理员任一非 streaming 状态（done/idle/error/canceled）。
 * 6. **归档/删除先停成员**：置锁 → 停活跃成员、清队列、释放认领、批次标 summarized、
 *    删 runtime.json → 再落盘；在途回执/终态/注入一律丢弃。
 *
 * 纯 Node，不 import Electron / pi / Vue：spawn / stop / 注入都是注入的端口。
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ForgeStore } from '../store/forgeStore.ts';
import type { TopicClaim, TopicRecord } from '../types/forge-store.ts';
import type { TopicLogEntry, TopicLogService } from './topicLog.ts';
import type { ClaimInput } from './topicClaims.ts';
import { detectClaimConflicts, mergeClaims } from './topicClaims.ts';
import {
  buildMemberPrompt,
  extractPendingItems,
  SUMMARY_MAX_CHARS,
  SUMMARY_RESULT_CHARS,
} from './topicPrompt.ts';

/** 单话题并发上限（同时在跑的成员数） */
export const TOPIC_MAX_RUNNING = 3;
/** 成员 4 分钟无事件判「未回应」 */
export const MEMBER_IDLE_TIMEOUT_MS = 4 * 60 * 1000;
/** 注入失败后的重试等待 */
const INJECT_RETRY_MS = 5_000;
/** spawn 回执未到时的占位 agentId 前缀（不是真 agent，不能拿去 stop） */
const PENDING_AGENT_PREFIX = 'pending:';

/**
 * 话题是否已归档（只看 store，不依赖内存 state）：
 * `topic.state === 'archived'` 或话题会话 `archivedAt` 非空。
 */
function isTopicArchived(
  store: Pick<ForgeStore, 'getSession'>,
  topic: TopicRecord,
  sessionId: string,
): boolean {
  if (topic.state === 'archived') return true;
  const session = store.getSession(sessionId);
  return session !== undefined && typeof session.archivedAt === 'string' && session.archivedAt.trim() !== '';
}

/** 成员运行状态（单调：queued → running → 终态） */
export type MemberRunStatus = 'queued' | 'running' | 'completed' | 'failed' | 'stopped';

/** 终态集合 */
const TERMINAL: ReadonlySet<MemberRunStatus> = new Set(['completed', 'failed', 'stopped']);

/** 运行实例（runId 为主键） */
export interface MemberRun {
  runId: string;
  topicId: string;
  botId: string;
  /** 子代理 id：入队时还没有（null），spawn 回执或 started 事件补齐 */
  agentId: string | null;
  status: MemberRunStatus;
  batchId: string;
  /** 话题会话 id（spawn 与注入都用它） */
  sessionId: string;
  /** 派活时间（ms） */
  spawnedAt: number;
  /** 进入 running 的时间（ms）；计时起点 */
  startedAt: number | null;
  /** 最近一次活动时间（ms）；计时重置依据 */
  lastEventAt: number | null;
  /** 成员结果（终态时） */
  result: string | null;
}

/** 批次（一条用户消息触发的全部 run） */
export interface TopicBatch {
  batchId: string;
  topicId: string;
  sessionId: string;
  runIds: string[];
  /** 已终态的 runId */
  finished: string[];
  /** 是否已汇总注入 */
  summarized: boolean;
}

/** 管理员会话状态（冲刷判据） */
export type AdminStatus = 'idle' | 'streaming' | 'done' | 'error' | 'canceled';

/** spawn 请求 */
export interface MemberSpawnRequest {
  topicId: string;
  sessionId: string;
  botId: string;
  /** pi-subagents 的 type（= `bot-<botId>`） */
  agentType: string;
  /** 成员 prompt（≤8000） */
  prompt: string;
  /** 已解析的 cwd（必须是已存在目录） */
  cwd: string;
  /** 模型（缺省不传 = 继承管理员会话模型） */
  model?: string;
  /** 描述（pi-subagents 的 options.description） */
  description: string;
}

/** spawn 结果 */
export type MemberSpawnResult =
  | { ok: true; agentId: string }
  | { ok: false; message: string };

/** 注入请求 */
export interface InjectRequest {
  customType: string;
  content: string;
  display: boolean;
  details: Record<string, unknown>;
}

/** 话题上下文端口（公告 / 群记忆 / 管理员身份 / cwd） */
export interface TopicContextPort {
  /** 群公告正文 */
  notice(groupId: string): string;
  /** 群共享记忆正文（按 groupId） */
  groupMemory(groupId: string): Promise<string> | string;
  /** 管理员 Bot 的名字与角色 */
  adminIdentity(groupId: string): { name: string; role: string };
  /** 话题会话已解析的 cwd */
  cwd(sessionId: string): string;
}

/** 运行时端口 */
export interface TopicRuntimePorts {
  store: ForgeStore;
  log: TopicLogService;
  /** spawn 成员子代理 */
  spawnMember(req: MemberSpawnRequest): Promise<MemberSpawnResult>;
  /** 停止成员子代理 */
  stopMember(sessionId: string, agentId: string): Promise<void>;
  /** 回灌管理员（`sendCustomMessage(triggerTurn:true)`） */
  injectAdmin(sessionId: string, req: InjectRequest): Promise<boolean>;
  /** 事件出口（topic.message / topic.memberStatus） */
  emit(event: string, payload: unknown): void;
  /** 群上下文 */
  context: TopicContextPort;
  /** 管理员会话当前状态 */
  adminStatus(sessionId: string): AdminStatus;
  /** 时钟 */
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  /** 失败日志 */
  warn(message: string, err?: unknown): void;
}

/** 派活入参 */
export interface DispatchParams {
  sessionId: string;
  topicId: string;
  groupId: string;
  botIds: string[];
  text: string;
  claims?: ClaimInput[];
  /**
   * 是否由**用户消息**触发（产品路径 = true）。
   *
   * true 时置「待起轮」：摘要不得抢在用户消息前面注入（PM 裁定 e）。
   * RPC 路径（`topic/dispatch`）不置——它不来自用户消息，置了会让摘要卡住。
   */
  fromUserMessage?: boolean;
}

/** 派活结果 */
export interface DispatchOutcome {
  ok: boolean;
  /** 已真正 spawn 的 agentId（排队未 spawn 的不在其中） */
  agentIds: string[];
  claims: TopicClaim[];
  code?: number;
  message?: string;
  conflicts?: Array<{ path: string; botId: string }>;
}

/** 成员事件（生命周期） */
export interface MemberLifecycleEvent {
  agentId: string;
  /** pi-subagents 的 type（`bot-<botId>`） */
  agentType?: string;
  status: MemberRunStatus;
  result?: string;
  error?: string;
  description?: string;
}

/** 话题运行时 */
export class TopicRuntime {
  private readonly ports: TopicRuntimePorts;
  /** topicId → 话题状态 */
  private readonly topics = new Map<string, TopicRuntimeState>();
  /** topicId → 写盘队列（per-topic 串行） */
  private readonly writeQueues = new Map<string, Promise<unknown>>();
  /** runtime 文件目录 */
  private readonly runtimeDir: string;

  constructor(ports: TopicRuntimePorts & { userDataDir: string }) {
    this.ports = ports;
    this.runtimeDir = path.join(path.resolve(ports.userDataDir), 'topics');
  }

  /**
   * 按会话派活（RPC 路径入口）：用 sessionId 反查话题。
   *
   * 会话不是群话题会话 → 1002；话题已归档 → 1007（dispatch 内部再判一次）。
   */
  async dispatchForSession(
    params: Omit<DispatchParams, 'topicId' | 'groupId'>,
  ): Promise<DispatchOutcome> {
    const topic = this.ports.store.getTopicBySession(params.sessionId);
    if (topic === null) {
      return {
        ok: false,
        agentIds: [],
        claims: [],
        code: 1002,
        message: `会话不是群话题会话: ${params.sessionId}`,
      };
    }
    // 重启后内存 state 是空的：归档判定必须查 store，不能只看 state.locked（QA P1-4）
    if (isTopicArchived(this.ports.store, topic, params.sessionId)) {
      return { ok: false, agentIds: [], claims: [], code: 1007, message: '该话题已归档，只读' };
    }
    return this.dispatch({ ...params, topicId: topic.topicId, groupId: topic.groupId });
  }

  /** 派活（产品路径 fire-and-forget / RPC 路径 await 回执，同一实现） */
  async dispatch(params: DispatchParams): Promise<DispatchOutcome> {
    const state = this.stateOf(params.topicId, params.sessionId);
    // 归档锁：归档中的话题不再派活；store 里的 archived 状态也要查（重启后 state 是新的）
    const topicRecord = this.ports.store.getTopic(params.topicId);
    if (
      state.locked ||
      (topicRecord !== null && isTopicArchived(this.ports.store, topicRecord, params.sessionId))
    ) {
      return { ok: false, agentIds: [], claims: [], code: 1007, message: '该话题已归档，只读' };
    }
    const botIds = dedupe(params.botIds);
    if (botIds.length === 0) {
      return { ok: false, agentIds: [], claims: [], code: 1001, message: '参数错误：botIds 不能为空' };
    }
    // 派活对象必须是本话题参与者、必须是群成员；管理员不派（QA P2-9）
    if (topicRecord !== null) {
      const group = this.ports.store.getGroup(topicRecord.groupId);
      const memberIds = new Set(this.ports.store.listGroupMembers(topicRecord.groupId).map((m) => m.botId));
      for (const botId of botIds) {
        if (!topicRecord.participants.includes(botId)) {
          return {
            ok: false,
            agentIds: [],
            claims: [],
            code: 1001,
            message: `Bot 不在本话题参与者中: ${botId}`,
          };
        }
        if (!memberIds.has(botId)) {
          return {
            ok: false,
            agentIds: [],
            claims: [],
            code: 1001,
            message: `Bot 不是群成员: ${botId}`,
          };
        }
      }
      if (group !== null && botIds.includes(group.adminBotId)) {
        return { ok: false, agentIds: [], claims: [], code: 1001, message: '管理员由会话本身承担，不能再派' };
      }
    }

    // 认领：冲突 → 1010（不派活不改表）
    const claims = params.claims ?? [];
    if (claims.length > 0) {
      const topic = this.ports.store.getTopic(params.topicId);
      if (topic !== null) {
        const conflicts = detectClaimConflicts(topic.claims, claims);
        if (conflicts.length > 0) {
          return {
            ok: false,
            agentIds: [],
            claims: topic.claims,
            code: 1010,
            message: `文件认领冲突: ${conflicts.map((c) => `${c.path}（${c.botId}）`).join('、')}`,
            conflicts,
          };
        }
      }
    }

    // 合并认领（无冲突时）
    let mergedClaims: TopicClaim[] = [];
    if (claims.length > 0) {
      const topic = this.ports.store.getTopic(params.topicId);
      if (topic !== null) {
        const nowIso = new Date(this.ports.now()).toISOString();
        mergedClaims = mergeClaims(topic.claims, claims, nowIso);
        this.ports.store.saveTopic({ ...topic, claims: mergedClaims });
      }
    }

    // 建批次与 run
    const batch: TopicBatch = {
      batchId: `batch-${randomUUID().slice(0, 8)}`,
      topicId: params.topicId,
      sessionId: params.sessionId,
      runIds: [],
      finished: [],
      summarized: false,
    };
    for (const botId of botIds) {
      const run: MemberRun = {
        runId: `run-${randomUUID().slice(0, 8)}`,
        topicId: params.topicId,
        botId,
        agentId: null,
        status: 'queued',
        batchId: batch.batchId,
        sessionId: params.sessionId,
        spawnedAt: this.ports.now(),
        startedAt: null,
        lastEventAt: null,
        result: null,
      };
      state.runs.set(run.runId, run);
      batch.runIds.push(run.runId);
      // 入队即发 memberStatus（agentId 还没有 = null）
      this.emitMemberStatus(run, 'queued');
    }
    state.batches.set(batch.batchId, batch);
    if (params.fromUserMessage === true) state.pendingUserTurn = true;
    await this.persist(state);

    const agentIds = await this.pump(state);
    return { ok: true, agentIds, claims: mergedClaims };
  }

  /**
   * 成员生命周期事件（created/started/completed/failed）。
   *
   * 归属规则：
   * - agentId 已知 → 直接命中 run；
   * - agentId 未知（`started` 早于 spawn 回执）→ 按 type 命中的、本话题尚无 agentId
   *   的 queued run 认领；
   * - type 不是 `bot-<botId>` → 不归本话题，忽略。
   */
  onMemberEvent(sessionId: string, event: MemberLifecycleEvent): void {
    const run = this.resolveRun(sessionId, event);
    if (run === null) return;
    const state = this.topics.get(run.topicId);
    if (state === undefined || state.locked) return;

    // 状态只许单调迁移（queued → running → 终态）
    if (TERMINAL.has(run.status)) return;
    if (event.status === 'running' && run.status !== 'running') {
      run.status = 'running';
      run.startedAt = this.ports.now();
      run.lastEventAt = run.startedAt;
      this.emitMemberStatus(run, 'running');
      this.armTimer(run);
    } else if (TERMINAL.has(event.status)) {
      run.status = event.status;
      run.result = event.result ?? (event.error ?? null);
      this.clearTimer(run);
      this.emitMemberStatus(run, event.status);
      void this.onRunTerminal(run);
    } else if (event.status === 'queued') {
      this.emitMemberStatus(run, 'queued');
    }
    void this.persist(state);
  }

  /**
   * 成员活动事件（usage / steered / compacted）：只重置该成员的 4 分钟计时。
   *
   * 不带 agentId 的事件无法归属 → 忽略（设计稿 §6.2）。
   */
  onMemberActivity(sessionId: string, agentId: string): void {
    const run = this.findRunByAgentId(sessionId, agentId);
    if (run === null) return;
    const state = this.topics.get(run.topicId);
    if (state === undefined || state.locked) return;
    if (run.status !== 'running') return;
    run.lastEventAt = this.ports.now();
    this.armTimer(run);
  }

  /**
   * 管理员会话状态变化（createForgeCore 的 onStatusChange 转来）。
   *
   * - 进 streaming → 清「待起轮」（用户消息已被管理员接手，摘要可以后注）；
   * - 非 streaming → 冲刷待汇总的批次。
   */
  onAdminStatus(sessionId: string, status: AdminStatus): void {
    for (const state of this.topics.values()) {
      if (state.sessionId !== sessionId) continue;
      if (status === 'streaming') {
        state.pendingUserTurn = false;
        continue;
      }
      state.pendingUserTurn = false;
      void this.flushPending(state);
    }
  }

  /** 记「待起轮」：用户消息已进话题但管理员轮次还没开始（摘要不得抢先） */
  noteUserMessage(sessionId: string): void {
    for (const state of this.topics.values()) {
      if (state.sessionId === sessionId) state.pendingUserTurn = true;
    }
  }

  /**
   * 归档前钩子（设计稿 §6.6）：置锁 → 停活跃成员 → 清队列 → 释放认领 →
   * 批次标 summarized → 删 runtime.json。
   *
   * **同步执行**（Forge 侧状态同步收敛），pi 侧的 stop RPC 后台 fire-and-forget：
   * 归档路径（sessionService/botService/groupService）都是同步方法，改成 async 会波及
   * RPC 层与既有测试；而「归档时成员已停、认领已释放」必须在落盘前确定下来，
   * 这靠 Forge 侧状态而非 pi 侧回执。
   */
  beforeArchive(topicId: string, sessionId?: string): void {
    const resolvedSessionId = sessionId ?? this.ports.store.getTopic(topicId)?.sessionId ?? '';
    const state = this.topics.get(topicId) ?? this.stateOf(topicId, resolvedSessionId);
    state.locked = true;
    const active = [...state.runs.values()].filter((r) => !TERMINAL.has(r.status));
    for (const run of active) {
      this.clearTimer(run);
      // pending 占位不是真 agent：不拿它去 stop；在途回执回来后由 pump 用真 id 停（P1-2）
      if (run.agentId !== null && !run.agentId.startsWith(PENDING_AGENT_PREFIX)) {
        void this.ports.stopMember(run.sessionId, run.agentId).catch((err: unknown) => {
          this.ports.warn(`[TopicRuntime] stop member failed on archive: ${run.runId}`, err);
        });
      }
      run.status = 'stopped';
      this.emitMemberStatus(run, 'stopped');
    }
    for (const batch of state.batches.values()) batch.summarized = true;
    this.releaseClaimsOfRuns(state, active);
    state.persistDisabled = true;
    void this.persist(state, { removeFile: true });
  }

  /**
   * 删 Bot 时的停成员（设计稿 §6.6 / QA P2-4）：**只**停该 Bot 的 queued/running run，
   * 不置归档锁、不动其他成员与批次。
   */
  stopBotRuns(botId: string): void {
    for (const state of this.topics.values()) {
      const runs = [...state.runs.values()].filter(
        (r) => r.botId === botId && !TERMINAL.has(r.status),
      );
      for (const run of runs) {
        this.clearTimer(run);
        if (run.agentId !== null && !run.agentId.startsWith(PENDING_AGENT_PREFIX)) {
          void this.ports.stopMember(run.sessionId, run.agentId).catch((err: unknown) => {
            this.ports.warn(`[TopicRuntime] stop member failed on bot delete: ${run.runId}`, err);
          });
        }
        run.status = 'stopped';
        this.emitMemberStatus(run, 'stopped');
        // 停止也算本轮成员终态（否则批次永远差一个，摘要不出）
        const batch = state.batches.get(run.batchId);
        if (batch !== undefined && !batch.finished.includes(run.runId)) {
          batch.finished.push(run.runId);
        }
      }
      this.releaseClaimsOfRuns(state, runs);
      void this.persist(state);
      void this.flushPending(state);
    }
  }

  /**
   * 重启恢复（设计稿 §6.6 / §8）：只扫 open 话题的 runtime 文件；archived 的直接删；
   * queued/running → failed + 日志「应用重启，任务中断」+ 释放认领 + 清 runtime。
   *
   * **不自动起模型轮、不补注入摘要**（PM 裁定 D13）。
   */
  async recoverOnStartup(): Promise<void> {
    let files: string[] = [];
    try {
      if (!fs.existsSync(this.runtimeDir)) return;
      files = fs.readdirSync(this.runtimeDir).filter((f) => f.endsWith('.runtime.json'));
    } catch (err) {
      this.ports.warn('[TopicRuntime] scan runtime dir failed', err);
      return;
    }
    // 遗留 tmp 文件清理（崩溃残留）
    try {
      for (const f of fs.readdirSync(this.runtimeDir)) {
        if (f.endsWith('.tmp')) fs.rmSync(path.join(this.runtimeDir, f), { force: true });
      }
    } catch {
      /* ignore */
    }
    for (const file of files) {
      const full = path.join(this.runtimeDir, file);
      let parsed: RuntimeFile;
      try {
        parsed = JSON.parse(fs.readFileSync(full, 'utf8')) as RuntimeFile;
      } catch {
        // 坏文件：直接删（不恢复，避免脏数据进运行时）
        try {
          fs.rmSync(full, { force: true });
        } catch {
          /* ignore */
        }
        continue;
      }
      const topic = this.ports.store.getTopic(parsed.topicId);
      if (topic === null || topic.state === 'archived') {
        try {
          fs.rmSync(full, { force: true });
        } catch {
          /* ignore */
        }
        continue;
      }
      const state = this.stateOf(parsed.topicId, topic.sessionId);
      for (const run of parsed.runs ?? []) {
        if (run.status !== 'queued' && run.status !== 'running') continue;
        const restored: MemberRun = {
          runId: run.runId,
          topicId: parsed.topicId,
          botId: run.botId,
          agentId: run.agentId ?? null,
          status: 'failed',
          batchId: run.batchId,
          sessionId: topic.sessionId,
          spawnedAt: run.spawnedAt ?? this.ports.now(),
          startedAt: null,
          lastEventAt: null,
          result: '应用重启，任务中断',
        };
        state.runs.set(restored.runId, restored);
        await this.appendLog(state, {
          role: 'member',
          botId: restored.botId,
          agentId: restored.agentId ?? undefined,
          text: '应用重启，任务中断',
          sourceSessionId: topic.sessionId,
        });
        this.emitMemberStatus(restored, 'failed');
      }
      // 认领释放（该 Bot 在本话题已无在途 run）
      this.releaseClaimsOfRuns(state, [...state.runs.values()]);
      try {
        fs.rmSync(full, { force: true });
      } catch {
        /* ignore */
      }
    }
  }

  /** 该话题是否处于归档锁（createForgeCore 用它拦写） */
  isLocked(topicId: string): boolean {
    return this.topics.get(topicId)?.locked === true;
  }

  /** 该 agentId 是否已被某个 run 认领（spawn 超时对账用） */
  isKnownAgentId(agentId: string): boolean {
    for (const state of this.topics.values()) {
      for (const run of state.runs.values()) {
        if (run.agentId === agentId) return true;
      }
    }
    return false;
  }

  /** 话题在途成员数（测试与 UI 探针用） */
  activeRunCount(topicId: string): number {
    const state = this.topics.get(topicId);
    if (state === undefined) return 0;
    return [...state.runs.values()].filter((r) => !TERMINAL.has(r.status)).length;
  }

  // ── 内部 ────────────────────────────────────────────────────────────────

  /** 取（必要时建）话题状态 */
  private stateOf(topicId: string, sessionId: string): TopicRuntimeState {
    const existing = this.topics.get(topicId);
    if (existing !== undefined) return existing;
    const state: TopicRuntimeState = {
      topicId,
      sessionId,
      locked: false,
      pendingUserTurn: false,
      persistDisabled: false,
      runs: new Map(),
      batches: new Map(),
    };
    this.topics.set(topicId, state);
    return state;
  }

  /** 找 run：先按 agentId，再按 type 认领「尚无真 agentId 的 queued run」 */
  private resolveRun(sessionId: string, event: MemberLifecycleEvent): MemberRun | null {
    for (const state of this.topics.values()) {
      if (state.sessionId !== sessionId) continue;
      const byAgent = [...state.runs.values()].find((r) => r.agentId === event.agentId);
      if (byAgent !== undefined) return byAgent;
      const botId = botIdOfType(event.agentType);
      if (botId === null) return null;
      // started 早于 spawn 回执：认领本话题里该 Bot 尚无真 agentId 的 queued run。
      // `pending:<runId>` 占位也算「尚无真 id」——pump 在 await 前就写了占位，
      // 不回看占位的话窗口内的事件会全丢（QA P1-3）。
      const pending = [...state.runs.values()].find(
        (r) =>
          r.botId === botId &&
          (r.agentId === null || r.agentId.startsWith(PENDING_AGENT_PREFIX)) &&
          r.status === 'queued',
      );
      if (pending === undefined) return null;
      pending.agentId = event.agentId;
      return pending;
    }
    return null;
  }

  /** 按 agentId 找 run */
  private findRunByAgentId(sessionId: string, agentId: string): MemberRun | null {
    for (const state of this.topics.values()) {
      if (state.sessionId !== sessionId) continue;
      const run = [...state.runs.values()].find((r) => r.agentId === agentId);
      if (run !== undefined) return run;
    }
    return null;
  }

  /** 启动排队中的 run（并发闸 ≤3） */
  private async pump(state: TopicRuntimeState): Promise<string[]> {
    const spawned: string[] = [];
    const dispatched = (): number =>
      [...state.runs.values()].filter((r) => r.agentId !== null && !TERMINAL.has(r.status)).length;
    for (;;) {
      // 归档中：每一步前都要查（beforeArchive 可能发生在 await 期间，QA P1-2）
      if (state.locked) break;
      if (dispatched() >= TOPIC_MAX_RUNNING) break;
      const run = [...state.runs.values()].find((r) => r.agentId === null && r.status === 'queued');
      if (run === undefined) break;
      const bot = this.ports.store.getBot(run.botId);
      if (bot === null) {
        // Bot 已删：直接判失败，不 spawn
        run.status = 'failed';
        run.result = 'Bot 不存在';
        this.emitMemberStatus(run, 'failed');
        void this.onRunTerminal(run);
        continue;
      }
      const topic = this.ports.store.getTopic(run.topicId);
      const groupId = topic?.groupId ?? '';
      const prompt = await this.buildPrompt(groupId, run);
      // buildPrompt 是 await：回来再查一次锁
      if (state.locked) break;
      const request: MemberSpawnRequest = {
        topicId: run.topicId,
        sessionId: run.sessionId,
        botId: run.botId,
        agentType: `bot-${run.botId}`,
        prompt,
        cwd: this.ports.context.cwd(run.sessionId),
        description: `${bot.name}：${run.botId}`,
      };
      if (bot.model !== null && bot.model !== undefined && bot.model !== '') {
        request.model = bot.model;
      }
      // 先占位（并发闸按「已派发」计），避免并发 pump 超出上限
      const placeholder = `${PENDING_AGENT_PREFIX}${run.runId}`;
      run.agentId = placeholder;
      const result = await this.ports.spawnMember(request);
      if (state.locked) {
        // 归档已发生：丢弃回执；真 agent 立即停（占位 id 不能当 agentId 去 stop）
        if (result.ok) {
          run.agentId = result.agentId;
          void this.ports.stopMember(run.sessionId, result.agentId).catch((err: unknown) => {
            this.ports.warn(`[TopicRuntime] stop late member failed: ${run.runId}`, err);
          });
        } else {
          run.agentId = null;
        }
        if (!TERMINAL.has(run.status)) {
          run.status = 'stopped';
          this.emitMemberStatus(run, 'stopped');
        }
        continue; // 回到循环顶部，locked → break
      }
      if (result.ok) {
        // 回执窗口内可能已收到 started/completed（事件已写进真 agentId 或改了状态）：
        // 不覆盖、不补发 queued（QA P1-3）。
        if (run.agentId === placeholder) {
          run.agentId = result.agentId;
        }
        if (run.status === 'queued') {
          spawned.push(result.agentId);
          this.emitMemberStatus(run, 'queued');
        } else if (TERMINAL.has(run.status)) {
          if (run.status === 'stopped') {
            // 占位期间已被停止/归档/删 Bot：pi 侧真成员还活着 → 立即停（P2-1）
            void this.ports.stopMember(run.sessionId, result.agentId).catch((err: unknown) => {
              this.ports.warn(`[TopicRuntime] stop terminal member failed: ${run.runId}`, err);
            });
          } else {
            // completed/failed 是正常终态：成员确实 spawn 过，agentIds 要回真 id，不能再 stop
            spawned.push(result.agentId);
          }
        } else {
          // 早到 started 已认领：agentIds 仍要回真 id（合同：已真正 spawn 的）
          spawned.push(result.agentId);
        }
      } else if (run.agentId === placeholder && run.status === 'queued') {
        run.agentId = null;
        run.status = 'failed';
        run.result = result.message;
        this.emitMemberStatus(run, 'failed');
        void this.onRunTerminal(run);
      }
    }
    return spawned;
  }

  /** 成员 prompt（公告 + 群记忆 + 任务正文 + 规则） */
  private async buildPrompt(groupId: string, run: MemberRun): Promise<string> {
    const topic = this.ports.store.getTopic(run.topicId);
    const task = topic === null ? '' : topic.objective;
    const memory = await this.ports.context.groupMemory(groupId);
    return buildMemberPrompt({
      notice: this.ports.context.notice(groupId),
      memory,
      task,
    });
  }

  /**
   * 写日志并发 `topic.message`（P4a，QA P1-1）：日志是唯一显示源，写入成功即通知前端。
   * payload 与冻结设计一致：`{ topicId, sessionId, seq, role, botId?, agentId?, text, sourceSessionId?, injected? }`。
   */
  private async appendLog(state: TopicRuntimeState, entry: Omit<TopicLogEntry, 'seq' | 'ts'>): Promise<void> {
    const res = await this.ports.log.append(state.topicId, entry);
    if (res.ok) {
      this.ports.emit('topic.message', {
        topicId: state.topicId,
        sessionId: state.sessionId,
        ...res.entry,
      });
    }
  }

  /** run 终态处理：写日志 → 释放认领 → 批次计数 → 补位 → 冲刷 */
  private async onRunTerminal(run: MemberRun): Promise<void> {
    const state = this.topics.get(run.topicId);
    if (state === undefined) return;
    const statusText = run.status === 'completed' ? '完成' : run.status === 'stopped' ? '已停止' : '失败';
    const text =
      run.status === 'completed'
        ? run.result ?? ''
        : run.status === 'stopped'
          ? '已停止'
          : run.result ?? '失败';
    await this.appendLog(state, {
      role: 'member',
      botId: run.botId,
      agentId: run.agentId ?? undefined,
      text: text === '' ? '（无输出）' : text,
      sourceSessionId: run.sessionId,
    });
    this.releaseClaimsOfRuns(state, [run]);
    const batch = state.batches.get(run.batchId);
    if (batch !== undefined && !batch.finished.includes(run.runId)) {
      batch.finished.push(run.runId);
    }
    await this.persist(state);
    // 有空位就补位
    void this.pump(state);
    if (batch !== undefined) await this.tryFlushBatch(state, batch);
  }

  /** 释放某批 run 对应 Bot 的认领（该 Bot 在话题内已无其它 queued/running run 才删） */
  private releaseClaimsOfRuns(state: TopicRuntimeState, runs: MemberRun[]): void {
    const topic = this.ports.store.getTopic(state.topicId);
    if (topic === null) return;
    let claims = topic.claims;
    for (const run of runs) {
      const stillActive = [...state.runs.values()].some(
        (r) => r.botId === run.botId && r.runId !== run.runId && !TERMINAL.has(r.status),
      );
      if (stillActive) continue;
      claims = claims.filter((c) => c.botId !== run.botId);
    }
    if (claims.length === topic.claims.length) return;
    this.ports.store.saveTopic({ ...topic, claims });
  }

  /** 批次是否全部终态 */
  private batchComplete(batch: TopicBatch): boolean {
    return batch.runIds.every((id) => batch.finished.includes(id));
  }

  /** 冲刷一个已完成的批次 */
  private async tryFlushBatch(state: TopicRuntimeState, batch: TopicBatch): Promise<void> {
    if (batch.summarized) return;
    if (!this.batchComplete(batch)) return;
    // 用户消息优先：管理员轮次还没起 → 不冲
    if (state.pendingUserTurn) return;
    if (this.ports.adminStatus(batch.sessionId) === 'streaming') return;
    await this.flushBatch(state, batch);
  }

  /** 冲刷所有待汇总批次 */
  private async flushPending(state: TopicRuntimeState): Promise<void> {
    for (const batch of state.batches.values()) {
      await this.tryFlushBatch(state, batch);
    }
  }

  /** 真正注入一次汇总 */
  private async flushBatch(state: TopicRuntimeState, batch: TopicBatch): Promise<void> {
    const topic = this.ports.store.getTopic(state.topicId);
    const summary = this.buildSummary(state, batch);
    // 先同步置位再 await：两条终态事件可能在同一 tick 各冲一次，
    // 等注入回来才置位会重复注入（实测 2 次）。
    batch.summarized = true;
    const details = {
      topicId: batch.topicId,
      batchId: batch.batchId,
      runIds: [...batch.runIds],
    };
    let injected = false;
    try {
      injected = await this.ports.injectAdmin(batch.sessionId, {
        customType: 'forge-topic-summary',
        content: summary,
        display: true,
        details,
      });
    } catch (err) {
      this.ports.warn(`[TopicRuntime] inject summary failed: ${batch.batchId}`, err);
    }
    if (!injected) {
      // 重试一次；仍失败 → 写提示行并标记 summarized（防死循环）
      await this.delay(INJECT_RETRY_MS);
      try {
        injected = await this.ports.injectAdmin(batch.sessionId, {
          customType: 'forge-topic-summary',
          content: summary,
          display: true,
          details,
        });
      } catch (err) {
        this.ports.warn(`[TopicRuntime] inject summary retry failed: ${batch.batchId}`, err);
      }
    }
    if (!injected) {
      await this.appendLog(state, {
        role: 'admin',
        text: '（系统汇总注入失败，本轮成员结果未回灌给管理员）',
        injected: true,
        sourceSessionId: batch.sessionId,
      });
      batch.summarized = true;
      await this.persist(state);
      return;
    }
    // 只在成功后写日志行，且只写短标记（不抄摘要全文）
    const count = batch.runIds.length;
    await this.appendLog(state, {
      role: 'admin',
      text: `[系统汇总] 本轮 ${count} 名成员结果已回灌给管理员（摘要 ${summary.length} 字）`,
      injected: true,
      sourceSessionId: batch.sessionId,
    });
    batch.summarized = true;
    await this.persist(state);
  }

  /**
   * 拼摘要（每成员：名字[状态] + 结果前 400 字 + 未决项；**总长 ≤6000**）。
   *
   * 超长时先截「结果段」（每行正文），未决项行尽量保留；仍超长才整段截断，
   * 且截断标注**算在 6000 之内**（QA P2-3：先 slice 再拼标注会变成 6007）。
   */
  private buildSummary(state: TopicRuntimeState, batch: TopicBatch): string {
    const rows: Array<{ name: string; statusText: string; result: string; pending: string }> = [];
    for (const runId of batch.runIds) {
      const run = state.runs.get(runId);
      if (run === undefined) continue;
      const bot = this.ports.store.getBot(run.botId);
      const body = (run.result ?? '').trim();
      rows.push({
        name: bot?.name ?? run.botId,
        statusText:
          run.status === 'completed' ? '完成' : run.status === 'stopped' ? '已停止' : run.status === 'failed' ? '失败' : '未回应',
        result:
          body.length > SUMMARY_RESULT_CHARS ? `${body.slice(0, SUMMARY_RESULT_CHARS)}…` : body,
        pending: extractPendingItems(body),
      });
    }
    const render = (): string =>
      rows.map((r) => `${r.name}[${r.statusText}] ${r.result === '' ? '（无输出）' : r.result}\n${r.pending}`).join('\n');
    let summary = render();
    if (summary.length <= SUMMARY_MAX_CHARS) return summary;
    // ① 先逐行截结果段（保留名字、状态与未决项）
    for (const row of rows) {
      if (row.result.length === 0) continue;
      row.result = row.result.length > 120 ? `${row.result.slice(0, 120)}…` : row.result;
      summary = render();
      if (summary.length <= SUMMARY_MAX_CHARS) return summary;
    }
    // ② 仍超长：整段截断，标注计入上限
    const note = '\n（摘要已截断）';
    return `${summary.slice(0, SUMMARY_MAX_CHARS - note.length)}${note}`;
  }

  /** 发 memberStatus 事件 */
  private emitMemberStatus(run: MemberRun, status: MemberRunStatus): void {
    this.ports.emit('topic.memberStatus', {
      topicId: run.topicId,
      botId: run.botId,
      runId: run.runId,
      agentId: run.agentId === null || run.agentId.startsWith('pending:') ? null : run.agentId,
      status,
    });
  }

  /** 计时：4 分钟无事件 → failed「未回应」 */
  private armTimer(run: MemberRun): void {
    this.clearTimer(run);
    const handle = this.ports.setTimeout(() => {
      void this.onMemberIdle(run.runId);
    }, MEMBER_IDLE_TIMEOUT_MS);
    (run as { timer?: unknown }).timer = handle;
  }

  /** 清计时 */
  private clearTimer(run: MemberRun): void {
    const handle = (run as { timer?: unknown }).timer;
    if (handle === undefined || handle === null) return;
    this.ports.clearTimeout(handle);
    (run as { timer?: unknown }).timer = null;
  }

  /** 超时处理 */
  private async onMemberIdle(runId: string): Promise<void> {
    for (const state of this.topics.values()) {
      const run = state.runs.get(runId);
      if (run === undefined) return;
      if (TERMINAL.has(run.status)) return;
      if (run.status !== 'running') return;
      run.status = 'failed';
      run.result = '未回应';
      this.emitMemberStatus(run, 'failed');
      await this.onRunTerminal(run);
      return;
    }
  }

  /** 落盘 runtime.json（per-topic 串行 + tmp/rename） */
  private persist(state: TopicRuntimeState, options?: { removeFile?: boolean }): Promise<void> {
    const prev = this.writeQueues.get(state.topicId) ?? Promise.resolve();
    const next = prev.then(async () => {
      const file = path.join(this.runtimeDir, `${state.topicId}.runtime.json`);
      if (options?.removeFile === true || state.persistDisabled) {
        try {
          fs.rmSync(file, { force: true });
        } catch {
          /* ignore */
        }
        return;
      }
      // 全终态且批次都已汇总：runtime 文件没有恢复价值，删掉（任务卡 §4 口径）
      const runs = [...state.runs.values()];
      const batches = [...state.batches.values()];
      if (
        runs.length > 0 &&
        runs.every((r) => TERMINAL.has(r.status)) &&
        batches.every((b) => b.summarized)
      ) {
        try {
          fs.rmSync(file, { force: true });
        } catch {
          /* ignore */
        }
        return;
      }
      const payload: RuntimeFile = {
        topicId: state.topicId,
        batches: [...state.batches.values()].map((b) => ({
          batchId: b.batchId,
          sessionId: b.sessionId,
          runIds: [...b.runIds],
          finished: [...b.finished],
          summarized: b.summarized,
        })),
        runs: [...state.runs.values()].map((r) => ({
          runId: r.runId,
          botId: r.botId,
          agentId: r.agentId === null || r.agentId.startsWith('pending:') ? null : r.agentId,
          status: r.status,
          batchId: r.batchId,
          spawnedAt: r.spawnedAt,
        })),
        updatedAt: new Date(this.ports.now()).toISOString(),
      };
      try {
        fs.mkdirSync(this.runtimeDir, { recursive: true });
        const tmp = `${file}.tmp`;
        fs.writeFileSync(tmp, `${JSON.stringify(payload)}\n`, 'utf8');
        fs.renameSync(tmp, file);
      } catch (err) {
        this.ports.warn(`[TopicRuntime] persist runtime failed: ${state.topicId}`, err);
      }
    });
    this.writeQueues.set(
      state.topicId,
      next.catch(() => undefined),
    );
    return next;
  }

  /** 延时（注入重试） */
  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => {
      this.ports.setTimeout(() => resolve(), ms);
    });
  }
}

/** 话题运行时状态（内存） */
interface TopicRuntimeState {
  topicId: string;
  sessionId: string;
  /** 归档锁：置锁后拒绝派活、丢弃在途事件 */
  locked: boolean;
  /** 待起轮：用户消息已进话题但管理员轮次未开始（摘要不得抢先） */
  pendingUserTurn: boolean;
  /** 已归档：不再写 runtime 文件（归档后只留 jsonl） */
  persistDisabled: boolean;
  runs: Map<string, MemberRun>;
  batches: Map<string, TopicBatch>;
}

/** runtime.json 结构 */
interface RuntimeFile {
  topicId: string;
  batches: Array<{
    batchId: string;
    sessionId: string;
    runIds: string[];
    finished: string[];
    summarized: boolean;
  }>;
  runs: Array<{
    runId: string;
    botId: string;
    agentId: string | null;
    status: MemberRunStatus;
    batchId: string;
    spawnedAt: number;
  }>;
  updatedAt: string;
}

/** 从 `bot-<botId>` 取 botId；不是成员类型返回 null */
export function botIdOfType(agentType: string | undefined): string | null {
  if (typeof agentType !== 'string') return null;
  if (!agentType.startsWith('bot-')) return null;
  const botId = agentType.slice('bot-'.length);
  return botId === '' ? null : botId;
}

/** 去重（保序） */
function dedupe(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    if (seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}
