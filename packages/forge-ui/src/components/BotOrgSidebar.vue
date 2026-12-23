<script setup lang="ts">
/**
 * 三线侧栏的 Bot 单聊区 + 群区（FORGE-009 / P3a → FORGE-020 左栏单页分区）。
 *
 * - 单页分区：不再用 view 页签互斥切换，Bot 区与群区在同一栏依次渲染
 *   （顺序照原型 v2 的 navListHTML：项目会话 → Bot 单聊 → 群 → 已归档）；
 * - 搜索：查询词由 App.vue 统一持有（左栏只有一个输入框，一次命中三线），本组件只做本地过滤；
 * - Bot 行下挂它的最近会话（默认露 3 条，点「＋N 个更早会话」展开其余）；
 * - 归档不在本组件内折叠：普通会话 / Bot 会话 / 话题三类归档统一由 App.vue 的「已归档」区计数。
 *
 * 群话题不显示全局 agent/引擎标记（群不是 agent）。
 */
import { computed, ref, watch } from 'vue';
import type { BotOption, GroupOption, TopicOption, BotOrgSession } from '../botOrgApi.ts';
import { useI18n } from '../i18n/index.ts';

const { t } = useI18n();

const props = defineProps<{
  bots: BotOption[];
  groups: GroupOption[];
  /** 群成员列表（群行右侧显示「N 人」，与原型 navListHTML 一致） */
  groupMembers: Record<string, string[]>;
  topicsByGroup: Record<string, TopicOption[]>;
  sessions: BotOrgSession[];
  /** Bot 显示名（话题参与者、历史会话标题用） */
  botNames: Record<string, string>;
  currentSessionId: string | null;
  /** 左栏统一搜索词（小写、已防抖）；空串 = 不筛选 */
  query: string;
  unread?: Record<string, boolean>;
  pending?: Record<string, boolean>;
}>();

const emit = defineEmits<{
  (e: 'select-session', id: string): void;
  (e: 'open-bot', botId: string): void;
  /** 本组件是否有命中项（App.vue 据此决定整栏空态） */
  (e: 'update:has-match', value: boolean): void;
}>();

/** Bot 行默认露几条最近会话（原型 v2：3 条 + 「＋N 个更早会话」） */
const RECENT_LIMIT = 3;

const searchActive = computed(() => props.query !== '');

function matches(text: string): boolean {
  return !searchActive.value || text.toLowerCase().includes(props.query);
}

function titleOf(session: BotOrgSession): string {
  // 无别名时带短 id：否则与上方 Bot 行同名，分不清是 Bot 还是它的某条会话
  return session.alias ?? `${props.botNames[session.botId ?? ''] ?? ''} · ${session.sessionId.slice(0, 6)}`.trim();
}

/* ─────────────────────────── Bot 单聊区 ─────────────────────────── */

/** Bot 维度分桶：只收未归档会话（归档统一在「已归档」区），按最近活跃倒序 */
const botSessions = computed(() => {
  const map = new Map<string, BotOrgSession[]>();
  for (const session of props.sessions) {
    if (session.kind !== 'bot' || !session.botId || session.archivedAt) continue;
    const list = map.get(session.botId) ?? [];
    list.push(session);
    map.set(session.botId, list);
  }
  for (const list of map.values()) {
    list.sort((a, b) => (b.lastActiveAt ?? '').localeCompare(a.lastActiveAt ?? ''));
  }
  return map;
});

interface BotRow {
  botId: string;
  name: string;
  role: string;
  color?: string | null;
  engine: string;
  /** Bot 列表里查不到（Bot 已删）但仍有历史会话：仍要露出来，别让会话凭空消失 */
  known: boolean;
}

const botRows = computed<BotRow[]>(() => {
  const rows: BotRow[] = [];
  const seen = new Set<string>();
  for (const bot of props.bots) {
    seen.add(bot.botId);
    rows.push({
      botId: bot.botId,
      name: bot.name,
      role: bot.role,
      color: bot.color,
      engine: bot.engine,
      known: true,
    });
  }
  for (const botId of botSessions.value.keys()) {
    if (seen.has(botId)) continue;
    rows.push({
      botId,
      name: props.botNames[botId] ?? botId,
      role: '',
      engine: '',
      known: false,
    });
  }
  return rows;
});

/** Bot 名命中 → 它的会话全留；否则只留标题命中的会话 */
function visibleBotSessions(botId: string): BotOrgSession[] {
  const list = botSessions.value.get(botId) ?? [];
  const nameHit = matches(props.botNames[botId] ?? '');
  const row = botRows.value.find((b) => b.botId === botId);
  const rowNameHit = row ? matches(row.name) : false;
  if (!searchActive.value) return list;
  return list.filter((s) => nameHit || rowNameHit || matches(titleOf(s)));
}

/** Bot 行保留条件：Bot 名命中，或名下有会话标题命中 */
function botHit(botId: string): boolean {
  if (matches(props.botNames[botId] ?? '')) return true;
  const row = botRows.value.find((b) => b.botId === botId);
  if (row && matches(row.name)) return true;
  return visibleBotSessions(botId).length > 0;
}

const visibleBotRows = computed(() => botRows.value.filter((b) => botHit(b.botId)));

/** 展开某个 Bot 的全部会话（默认只露最近 3 条） */
const expandedBots = ref<Set<string>>(new Set());
function toggleBotExpanded(botId: string): void {
  const next = new Set(expandedBots.value);
  if (next.has(botId)) next.delete(botId);
  else next.add(botId);
  expandedBots.value = next;
}

function botSessionView(botId: string): { shown: BotOrgSession[]; more: number } {
  const list = visibleBotSessions(botId);
  if (searchActive.value || expandedBots.value.has(botId)) return { shown: list, more: 0 };
  return { shown: list.slice(0, RECENT_LIMIT), more: Math.max(0, list.length - RECENT_LIMIT) };
}

function onBotRowClick(row: BotRow): void {
  // Bot 已删（只剩历史会话）时不给「开新会话」入口，避免建到不存在的 Bot 上
  if (!row.known) return;
  emit('open-bot', row.botId);
}

/* ─────────────────────────── 群区 ─────────────────────────── */

/** 群内未归档话题；搜索时群名命中则全留，否则只留标题/目标命中的 */
const matchingTopics = computed(() => {
  const out: Record<string, TopicOption[]> = {};
  for (const group of props.groups) {
    const groupHit = matches(group.name);
    const list: TopicOption[] = [];
    for (const topic of props.topicsByGroup[group.groupId] ?? []) {
      if (topic.state === 'archived' || topic.archivedAt) continue;
      if (!groupHit && !matches(topic.title) && !matches(topic.objective)) continue;
      list.push(topic);
    }
    out[group.groupId] = list;
  }
  return out;
});

/** 群保留条件：群名命中，或名下有话题命中 */
const visibleGroups = computed(() =>
  props.groups.filter((g) => matches(g.name) || (matchingTopics.value[g.groupId]?.length ?? 0) > 0),
);

const expandedGroups = ref<Set<string>>(new Set());

/** 搜索命中话题时自动展开群，否则命中的话题藏在一级折叠里 */
function groupExpanded(group: GroupOption): boolean {
  return (
    expandedGroups.value.has(group.groupId) ||
    (searchActive.value && (matchingTopics.value[group.groupId]?.length ?? 0) > 0)
  );
}

function toggleGroup(groupId: string): void {
  const next = new Set(expandedGroups.value);
  if (next.has(groupId)) next.delete(groupId);
  else next.add(groupId);
  expandedGroups.value = next;
}

/* ─────────────────────────── 整栏空态回报 ─────────────────────────── */

const hasMatch = computed(
  () => visibleBotRows.value.length > 0 || visibleGroups.value.length > 0,
);

watch(
  hasMatch,
  (value) => emit('update:has-match', value),
  { immediate: true },
);
</script>

<template>
  <div class="botorg-sidebar">
    <!-- Bot 单聊区：Bot 行 + 它的最近会话 -->
    <section v-if="visibleBotRows.length > 0" class="botorg-section" data-testid="botorg-bots">
      <h3 class="botorg-heading">
        <span>{{ t('app.navBotChats') }}</span>
        <span class="botorg-count" data-testid="botorg-bots-count">{{ visibleBotRows.length }}</span>
      </h3>
      <template v-for="row in visibleBotRows" :key="row.botId">
        <button
          type="button"
          class="botorg-row botorg-bot"
          :data-testid="`bot-row-${row.botId}`"
          :title="row.role"
          @click="onBotRowClick(row)"
        >
          <span class="botorg-dot" :style="{ background: row.color || 'var(--brand-accent)' }"></span>
          <span class="botorg-name">{{ row.name }}</span>
          <span v-if="row.role" class="botorg-role" :title="row.role">{{ row.role }}</span>
          <span v-if="row.engine" class="botorg-engine">{{ row.engine }}</span>
        </button>
        <button
          v-for="session in botSessionView(row.botId).shown"
          :key="session.sessionId"
          type="button"
          class="botorg-row botorg-session is-nested"
          :class="{ active: currentSessionId === session.sessionId }"
          :data-testid="`botorg-session-${session.sessionId}`"
          @click="emit('select-session', session.sessionId)"
        >
          <span class="botorg-name">{{ titleOf(session) }}</span>
          <span v-if="pending?.[session.sessionId]" class="botorg-badge pending" data-testid="botorg-pending">
            {{ t('app.pendingBadge') }}
          </span>
          <span v-else-if="unread?.[session.sessionId]" class="botorg-badge" data-testid="botorg-unread">
            {{ t('app.unreadBadge') }}
          </span>
        </button>
        <button
          v-if="botSessionView(row.botId).more > 0"
          type="button"
          class="botorg-more"
          :data-testid="`bot-row-more-${row.botId}`"
          @click="toggleBotExpanded(row.botId)"
        >
          {{ t('app.navEarlierChats', { count: botSessionView(row.botId).more }) }}
        </button>
      </template>
    </section>

    <!-- 群区：群行 + 其进行中话题 -->
    <section v-if="visibleGroups.length > 0" class="botorg-section" data-testid="botorg-groups">
      <h3 class="botorg-heading">
        <span>{{ t('app.scopeGroups') }}</span>
        <span class="botorg-count" data-testid="botorg-groups-count">{{ visibleGroups.length }}</span>
      </h3>
      <template v-for="group in visibleGroups" :key="group.groupId">
        <button
          type="button"
          class="botorg-row botorg-group"
          :data-testid="`group-row-${group.groupId}`"
          :aria-expanded="groupExpanded(group)"
          @click="toggleGroup(group.groupId)"
        >
          <span class="botorg-name">{{ group.name }}</span>
          <span class="botorg-members">{{ (props.groupMembers[group.groupId] ?? []).length }} 人</span>
        </button>
        <template v-if="groupExpanded(group)">
          <button
            v-for="topic in matchingTopics[group.groupId] ?? []"
            :key="topic.topicId"
            type="button"
            class="botorg-row botorg-topic"
            :class="{ active: currentSessionId === topic.sessionId }"
            :data-testid="`topic-row-${topic.topicId}`"
            @click="emit('select-session', topic.sessionId)"
          >
            <span class="botorg-name">{{ topic.title }}</span>
            <span v-if="pending?.[topic.sessionId]" class="botorg-badge pending" data-testid="botorg-pending">
              {{ t('app.pendingBadge') }}
            </span>
            <span v-else-if="unread?.[topic.sessionId]" class="botorg-badge" data-testid="botorg-unread">
              {{ t('app.unreadBadge') }}
            </span>
          </button>
        </template>
      </template>
    </section>
  </div>
</template>

<style scoped>
.botorg-sidebar { display: flex; flex-direction: column; gap: 8px; padding: 0 12px 8px; }
.botorg-section { display: flex; flex-direction: column; gap: 2px; }
.botorg-heading {
  display: flex; align-items: center; justify-content: space-between;
  margin: 10px 2px 4px; font-size: 11px; font-weight: 600; opacity: 0.6;
}
.botorg-row {
  display: flex; align-items: center; gap: 6px; width: 100%; min-width: 0;
  padding: 7px 8px; border: 0; border-radius: 8px; background: transparent; color: inherit;
  cursor: pointer; text-align: left; font-size: 12px;
}
.botorg-row:hover { background: var(--muted, rgba(127, 127, 127, 0.12)); }
.botorg-row.active { background: var(--surface-hover); }
.botorg-name { min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.botorg-dot { width: 8px; height: 8px; border-radius: 50%; flex: none; }
.botorg-engine { font-size: 10px; opacity: 0.55; flex: none; }
.botorg-role { max-width: 72px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 10px; opacity: 0.55; flex: none; }
.botorg-members { font-size: 10px; opacity: 0.55; flex: none; }
.botorg-badge { flex: none; font-size: 10px; padding: 1px 5px; border-radius: 8px; background: var(--muted, #eee); }
.botorg-badge.pending { background: #f6c453; color: #412c00; }
.botorg-count { font-variant-numeric: tabular-nums; }
.botorg-more {
  width: 100%; padding: 4px 8px 4px 24px; border: 0; background: transparent; color: inherit;
  cursor: pointer; text-align: left; font-size: 11px; opacity: 0.62;
}
.botorg-more:hover { opacity: 1; background: var(--muted, rgba(127, 127, 127, 0.12)); border-radius: 8px; }
</style>
