/**
 * 群话题成员运行状态（FORGE-017 / P4b，设计稿 v2 §6.5）。
 *
 * 模块级单例：`topic.memberStatus` 是全局事件，话题页、右栏、话题头、岛 owner
 * 都读同一份状态，组件卸载不丢（切回复用）。
 *
 * 三条口径：
 * - **同 runId 覆盖、旧 run 不覆盖新 run**：每个 run 记到达序 `order`，同 runId 只做
 *   单调前进（queued→running→终态）更新；展示按 Bot 取最新 run，旧 run 的迟到事件
 *   只更新它自己的记录，不抢新 run 的位置。
 * - **agentId 可空**：queued 阶段还没有 agentId（P4a），行照常显示。
 * - **恢复合并**：`subagent/queryList` / `subagent.updated` 的恢复记录以
 *   `recovered:<agentId>` 占位；真实 `topic.memberStatus` 带来同一 agentId 时收编为真 runId，
 *   不重复建行。
 */
import { computed, reactive, type ComputedRef } from 'vue';
import { subscribe } from '../bridge';

/** 成员状态词（与 P4a topic.memberStatus 一致） */
export type TopicMemberStatus = 'queued' | 'running' | 'completed' | 'failed' | 'stopped';

/** 一次成员运行（runId 为主键） */
export interface TopicMemberRun {
  runId: string;
  botId: string;
  agentId: string | null;
  status: TopicMemberStatus;
  description?: string;
  /** 到达序（越大越新）；同 runId 更新不改序 */
  order: number;
  /** 进入 running 的到达序（岛 owner 取最新 running 用） */
  runningOrder?: number;
  /** 最近一次事件时间（ms） */
  updatedAt: number;
}

/** 恢复占位 runId 前缀 */
const RECOVERED_PREFIX = 'recovered:';

/** 状态排序：终态不可回退到活跃态 */
const STATUS_RANK: Record<TopicMemberStatus, number> = {
  queued: 0,
  running: 1,
  completed: 2,
  failed: 2,
  stopped: 2,
};

/** 话题 → run 表（reactive Map 提供集合响应式） */
const runsByTopic = reactive(new Map<string, Map<string, TopicMemberRun>>());
/** 会话 → 话题（subagent.updated 只带 sessionId，需要这张表归属） */
const topicBySession = new Map<string, string>();
let started = false;
let order = 0;

function topicRuns(topicId: string): Map<string, TopicMemberRun> {
  let map = runsByTopic.get(topicId);
  if (map === undefined) {
    map = new Map();
    runsByTopic.set(topicId, map);
  }
  return map;
}

function isStatus(value: unknown): value is TopicMemberStatus {
  return value === 'queued' || value === 'running' || value === 'completed' || value === 'failed' || value === 'stopped';
}

/** 子代理状态（P4a 记录）→ 成员状态词：终态原样，活跃态按 running（已 spawn 即 running） */
function fromSubagentStatus(value: unknown): TopicMemberStatus | null {
  if (value === 'queued') return 'queued';
  if (value === 'running') return 'running';
  if (value === 'completed') return 'completed';
  if (value === 'failed') return 'failed';
  if (value === 'stopped') return 'stopped';
  return null;
}

/**
 * 合并一条运行记录。
 * @param input 话题/成员/状态（runId 为主键）
 */
function upsertRun(input: {
  topicId: string;
  botId: string;
  runId: string;
  agentId: string | null;
  status: TopicMemberStatus;
  description?: string;
}): void {
  const map = topicRuns(input.topicId);
  const existing = map.get(input.runId);
  if (existing !== undefined) {
    // 终态不回退；同状态只刷新描述
    if (STATUS_RANK[input.status] < STATUS_RANK[existing.status]) return;
    existing.status = input.status;
    if (input.agentId !== null) existing.agentId = input.agentId;
    if (input.description !== undefined) existing.description = input.description;
    existing.updatedAt = Date.now();
    if (input.status === 'running' && existing.runningOrder === undefined) existing.runningOrder = ++order;
    return;
  }
  // 同一 agentId 的恢复占位：收编为真实 runId（保留到达序，不重复建行）
  if (input.agentId !== null) {
    for (const run of [...map.values()]) {
      if (run.agentId === input.agentId && run.runId.startsWith(RECOVERED_PREFIX)) {
        map.delete(run.runId);
        map.set(input.runId, {
          ...run,
          runId: input.runId,
          botId: input.botId,
          status: input.status,
          ...(input.description !== undefined ? { description: input.description } : {}),
          updatedAt: Date.now(),
        });
        return;
      }
    }
  }
  map.set(input.runId, {
    runId: input.runId,
    botId: input.botId,
    agentId: input.agentId,
    status: input.status,
    ...(input.description !== undefined ? { description: input.description } : {}),
    order: ++order,
    ...(input.status === 'running' ? { runningOrder: order } : {}),
    updatedAt: Date.now(),
  });
}

/** 订阅全局事件（幂等，只订阅一次） */
export function ensureTopicMemberStore(): void {
  if (started) return;
  started = true;
  subscribe('topic.memberStatus', (raw) => {
    const p = raw as {
      topicId?: unknown;
      botId?: unknown;
      runId?: unknown;
      agentId?: unknown;
      status?: unknown;
      description?: unknown;
    };
    if (typeof p.topicId !== 'string' || typeof p.botId !== 'string' || typeof p.runId !== 'string') return;
    if (!isStatus(p.status)) return;
    upsertRun({
      topicId: p.topicId,
      botId: p.botId,
      runId: p.runId,
      agentId: typeof p.agentId === 'string' ? p.agentId : null,
      status: p.status,
      ...(typeof p.description === 'string' ? { description: p.description } : {}),
    });
  });
  // subagent.updated：恢复/刷新来源（只并已有 agentId，不伪造真实 runId）
  subscribe('subagent.updated', (raw) => {
    const p = raw as {
      sessionId?: unknown;
      subagent?: { agentId?: unknown; agentType?: unknown; status?: unknown; description?: unknown };
    };
    if (typeof p.sessionId !== 'string') return;
    const topicId = topicBySession.get(p.sessionId);
    if (topicId === undefined) return;
    const s = p.subagent;
    if (s === undefined || typeof s.agentId !== 'string' || typeof s.agentType !== 'string') return;
    if (!s.agentType.startsWith('bot-')) return;
    const status = fromSubagentStatus(s.status);
    if (status === null) return;
    upsertRun({
      topicId,
      botId: s.agentType.slice('bot-'.length),
      runId: `${RECOVERED_PREFIX}${s.agentId}`,
      agentId: s.agentId,
      status,
      ...(typeof s.description === 'string' ? { description: s.description } : {}),
    });
  });
}

/**
 * 登记「会话 → 话题」，供只带 sessionId 的子代理事件归属。
 * 话题页挂载/切换时调用。
 */
export function registerTopicSession(sessionId: string | null | undefined, topicId: string | null | undefined): void {
  if (typeof sessionId !== 'string' || sessionId === '') return;
  if (typeof topicId !== 'string' || topicId === '') {
    topicBySession.delete(sessionId);
    return;
  }
  topicBySession.set(sessionId, topicId);
}

/**
 * 用 `subagent/queryList` 的结果恢复在跑成员（首屏 / 切回）。
 * @param topicId 话题
 * @param records 子代理记录（agentType=bot-<botId> 的才收）
 */
export function seedTopicMembersFromRecords(
  topicId: string | null,
  records: Array<{ agentId?: unknown; agentType?: unknown; status?: unknown; description?: unknown }>,
): void {
  if (topicId === null) return;
  ensureTopicMemberStore();
  for (const record of records) {
    if (typeof record.agentId !== 'string' || typeof record.agentType !== 'string') continue;
    if (!record.agentType.startsWith('bot-')) continue;
    const status = fromSubagentStatus(record.status);
    if (status === null || status === 'queued') continue; // 只有已 spawn 的才有恢复意义
    upsertRun({
      topicId,
      botId: record.agentType.slice('bot-'.length),
      runId: `${RECOVERED_PREFIX}${record.agentId}`,
      agentId: record.agentId,
      status,
      ...(typeof record.description === 'string' ? { description: record.description } : {}),
    });
  }
}

/**
 * 读某话题的成员运行（组件内 computed 使用）。
 * @param getTopicId 当前话题 id（响应式 getter）
 */
export function useTopicMembers(getTopicId: () => string | null): {
  runs: ComputedRef<TopicMemberRun[]>;
  latestByBot: ComputedRef<Map<string, TopicMemberRun>>;
  latestRunning: ComputedRef<TopicMemberRun | null>;
} {
  ensureTopicMemberStore();
  const runs = computed<TopicMemberRun[]>(() => {
    const id = getTopicId();
    if (id === null) return [];
    return [...(runsByTopic.get(id)?.values() ?? [])].sort((a, b) => a.order - b.order);
  });
  const latestByBot = computed<Map<string, TopicMemberRun>>(() => {
    const map = new Map<string, TopicMemberRun>();
    for (const run of runs.value) {
      const prev = map.get(run.botId);
      if (prev === undefined || run.order > prev.order) map.set(run.botId, run);
    }
    return map;
  });
  const latestRunning = computed<TopicMemberRun | null>(() => {
    let best: TopicMemberRun | null = null;
    for (const run of runs.value) {
      if (run.status !== 'running') continue;
      const rank = run.runningOrder ?? run.order;
      const bestRank = best === null ? -Infinity : (best.runningOrder ?? best.order);
      if (rank > bestRank) best = run;
    }
    return best;
  });
  return { runs, latestByBot, latestRunning };
}
