/**
 * 群话题消息流（FORGE-017 / P4b，设计稿 v2 §6.3）。
 *
 * 显示源只有话题日志：首屏/切回走 `topic/getMessages`（afterSeq 增量），实时订阅
 * `topic.message` 按 seq 去重追加。两条并发路径的铁律：
 * - **seq 去重**：历史页与实时事件会重叠，合并时以 seq 为唯一键；
 * - **readSeq 防旧响应**：切换话题/重载时旧请求的响应直接丢弃，不回写。
 *
 * 模块级缓存按 topicId 保存已读条目与历史游标：切回同一话题只拉增量，不整段重读。
 * `historyCursor` 只由历史分页推进（不取实时事件的 seq），否则分页缺口会被跳过。
 */
import { onScopeDispose, ref, watch, type Ref } from 'vue';
import { call, subscribe } from '../bridge';

/** 话题日志条目（与 P4a `TopicLogEntry` 一致） */
export interface TopicMessage {
  seq: number;
  ts: string;
  role: 'user' | 'admin' | 'member';
  botId?: string;
  agentId?: string;
  text: string;
  sourceSessionId?: string;
  injected?: boolean;
}

/** 单次读取条数（RPC 默认 100，上限 500） */
const PAGE_SIZE = 100;

interface TopicCache {
  entries: TopicMessage[];
  /** 历史分页游标（已连续读到的最大 seq；实时事件不推进它） */
  historyCursor: number;
  hasMore: boolean;
}

const cache = new Map<string, TopicCache>();

/** 合并去重（按 seq 升序） */
function mergeEntries(base: TopicMessage[], incoming: TopicMessage[]): TopicMessage[] {
  const map = new Map<number, TopicMessage>();
  for (const entry of base) map.set(entry.seq, entry);
  for (const entry of incoming) if (!map.has(entry.seq)) map.set(entry.seq, entry);
  return [...map.values()].sort((a, b) => a.seq - b.seq);
}

/** 条目是否合法（坏行/异形事件不渲染） */
function isTopicMessage(value: unknown): value is TopicMessage {
  if (typeof value !== 'object' || value === null) return false;
  const rec = value as Record<string, unknown>;
  return (
    typeof rec.seq === 'number' &&
    Number.isFinite(rec.seq) &&
    (rec.role === 'user' || rec.role === 'admin' || rec.role === 'member') &&
    typeof rec.text === 'string'
  );
}

/**
 * 话题流状态与读取。
 * @param getTopicId 当前话题 id（响应式 getter；null = 非话题视图，不拉不订阅）
 */
export function useTopicStream(getTopicId: () => string | null): {
  entries: Ref<TopicMessage[]>;
  loading: Ref<boolean>;
  hasMore: Ref<boolean>;
  error: Ref<string | null>;
  loadMore: () => Promise<void>;
  reload: () => void;
} {
  const entries = ref<TopicMessage[]>([]);
  const loading = ref(false);
  const hasMore = ref(false);
  const error = ref<string | null>(null);
  /** 请求序号：只有最新一次请求能回写（旧响应丢弃） */
  let loadSeq = 0;
  let unsub: (() => void) | null = null;
  let current: string | null = null;

  const saveCache = (): void => {
    if (current === null) return;
    const cur = cache.get(current);
    cache.set(current, {
      entries: entries.value,
      historyCursor: cur?.historyCursor ?? 0,
      hasMore: hasMore.value,
    });
  };

  async function load(afterSeq: number): Promise<void> {
    const topicId = current;
    if (topicId === null) return;
    const mine = ++loadSeq;
    loading.value = true;
    try {
      const res = await call<{ entries: TopicMessage[]; nextSeq: number; hasMore: boolean }>('topic/getMessages', {
        topicId,
        afterSeq,
        limit: PAGE_SIZE,
      });
      if (mine !== loadSeq || topicId !== current) return; // 旧响应：话题已切走
      const list = Array.isArray(res.entries) ? res.entries.filter(isTopicMessage) : [];
      // 始终并入现有条目：切回时缓存里的历史不能因增量页而被替换（seq 去重兜底）
      entries.value = mergeEntries(entries.value, list);
      hasMore.value = res.hasMore === true;
      error.value = null;
      // 历史游标只由**本页分页**推进：nextSeq 是本次返回页最后一条的 seq。
      // 不能用合并后的 entries 取最大 seq —— 实时事件（如 seq150）会把它推过
      // 尚未读取的历史页（101..149），loadMore 于是从 150 续读，造成永久漏条。
      const cursor = Math.max(afterSeq, res.nextSeq ?? afterSeq);
      cache.set(topicId, { entries: entries.value, historyCursor: cursor, hasMore: hasMore.value });
    } catch (e) {
      if (mine !== loadSeq) return;
      error.value = e instanceof Error ? e.message : String(e);
    } finally {
      if (mine === loadSeq) loading.value = false;
    }
  }

  function bind(): void {
    unsub?.();
    unsub = null;
    saveCache();
    const topicId = getTopicId();
    current = topicId;
    loadSeq += 1; // 使在途请求的响应失效
    if (topicId === null) {
      entries.value = [];
      hasMore.value = false;
      error.value = null;
      loading.value = false;
      return;
    }
    const cached = cache.get(topicId);
    entries.value = cached ? [...cached.entries] : [];
    hasMore.value = cached?.hasMore ?? false;
    error.value = null;
    unsub = subscribe('topic.message', (raw) => {
      if (!isTopicMessage(raw)) return;
      const p = raw as TopicMessage & { topicId?: unknown };
      if (p.topicId !== undefined && p.topicId !== topicId) return; // 其它话题
      entries.value = mergeEntries(entries.value, [p]);
      const cur = cache.get(topicId);
      cache.set(topicId, {
        entries: entries.value,
        historyCursor: cur?.historyCursor ?? 0,
        hasMore: cur?.hasMore ?? false,
      });
    });
    void load(cached?.historyCursor ?? 0);
  }

  async function loadMore(): Promise<void> {
    if (!hasMore.value || loading.value) return;
    const topicId = current;
    if (topicId === null) return;
    const cursor = cache.get(topicId)?.historyCursor ?? 0;
    await load(cursor);
  }

  watch(getTopicId, bind, { immediate: true });
  onScopeDispose(() => {
    unsub?.();
    unsub = null;
    // 卸载即让在途响应失效：推进 loadSeq 后，卸载前发出的请求回来时
    // `mine !== loadSeq` 成立，不会把旧数据写回共享缓存（否则历史游标会被拉回）。
    loadSeq += 1;
    saveCache();
  });

  return { entries, loading, hasMore, error, loadMore, reload: bind };
}
