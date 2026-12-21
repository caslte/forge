<script setup lang="ts">
/**
 * 三线侧栏：Bot 视角 / 群视角（FORGE-009 / P3a）。
 *
 * - 搜索：本地输入 + 120ms 防抖，computed 一次遍历分组，不重复 invoke 列表；
 * - 归档折叠：Bot 历史会话与话题各只计一次，计数常在，展开/收起互不影响；
 * - 并发视图（§8.4）：后台会话的未读 / 未处理徽标只显示在**该会话行**上，
 *   不把请求弹到当前会话（岛只认当前会话，见 App.vue 的岛门控）。
 *
 * 群话题不显示全局 agent/引擎标记（群不是 agent）。
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { BotOption, GroupOption, TopicOption, BotOrgSession } from '../botOrgApi.ts';
import { useI18n } from '../i18n/index.ts';

const { t } = useI18n();

const props = defineProps<{
  view: 'bots' | 'groups';
  bots: BotOption[];
  groups: GroupOption[];
  topicsByGroup: Record<string, TopicOption[]>;
  sessions: BotOrgSession[];
  /** Bot 显示名（话题参与者、历史会话标题用） */
  botNames: Record<string, string>;
  currentSessionId: string | null;
  unread?: Record<string, boolean>;
  pending?: Record<string, boolean>;
}>();

const emit = defineEmits<{
  (e: 'select-session', id: string): void;
  (e: 'open-bot', botId: string): void;
}>();

const search = ref('');
const debouncedSearch = ref('');
let searchTimer: ReturnType<typeof setTimeout> | null = null;
watch(search, (value) => {
  if (searchTimer !== null) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    debouncedSearch.value = value.trim().toLowerCase();
  }, 120);
});
onBeforeUnmount(() => {
  if (searchTimer !== null) clearTimeout(searchTimer);
});

const showArchivedBots = ref(false);
const showArchivedTopics = ref(false);
const expandedGroups = ref<Set<string>>(new Set());

const searchActive = computed(() => debouncedSearch.value !== '');

function matches(text: string): boolean {
  return !searchActive.value || text.toLowerCase().includes(debouncedSearch.value);
}

function titleOf(session: BotOrgSession): string {
  // 无别名时带短 id：否则与上方 Bot 行同名，分不清是 Bot 还是它的某条会话
  return session.alias ?? `${props.botNames[session.botId ?? ''] ?? ''} · ${session.sessionId.slice(0, 6)}`.trim();
}

/** Bot 历史会话：按 botId 分桶，归档单独一桶（避免与未归档重复计数） */
const botHistory = computed(() => {
  const map = new Map<string, { active: BotOrgSession[]; archived: BotOrgSession[] }>();
  for (const session of props.sessions) {
    if (session.kind !== 'bot' || !session.botId) continue;
    const bucket = map.get(session.botId) ?? { active: [], archived: [] };
    if (session.archivedAt) bucket.archived.push(session);
    else bucket.active.push(session);
    map.set(session.botId, bucket);
  }
  return map;
});

/** Bot 名是否命中：命中时其下历史会话全部保留（与群名命中显示全部话题同口径） */
function botNameHit(botId: string): boolean {
  const bot = props.bots.find((b) => b.botId === botId);
  return bot !== undefined && matches(bot.name);
}

/** 某 Bot 分桶里实际要渲染的历史行：Bot 名命中或该会话标题命中 */
function visibleHistory(
  bucket: { active: BotOrgSession[]; archived: BotOrgSession[] },
  botId: string,
  archived: boolean,
): BotOrgSession[] {
  const nameHit = botNameHit(botId);
  return (archived ? bucket.archived : bucket.active).filter((s) => nameHit || matches(titleOf(s)));
}

/** 名下任一历史会话（含归档）命中 → Bot 行保留 */
function historyHit(botId: string): boolean {
  const bucket = botHistory.value.get(botId);
  if (!bucket) return false;
  return [...bucket.active, ...bucket.archived].some((s) => matches(titleOf(s)));
}

const filteredBots = computed(() => props.bots.filter((b) => matches(b.name) || historyHit(b.botId)));

const activeHistoryCount = computed(() => {
  let count = 0;
  for (const [botId, bucket] of botHistory.value) count += visibleHistory(bucket, botId, false).length;
  return count;
});
const archivedBotCount = computed(() => {
  let count = 0;
  for (const [botId, bucket] of botHistory.value) count += visibleHistory(bucket, botId, true).length;
  return count;
});

function topicsOf(group: GroupOption): { active: TopicOption[]; archived: TopicOption[] } {
  const groupHit = matches(group.name);
  const active: TopicOption[] = [];
  const archived: TopicOption[] = [];
  for (const topic of props.topicsByGroup[group.groupId] ?? []) {
    if (!groupHit && !matches(topic.title) && !matches(topic.objective)) continue;
    if (topic.state === 'archived' || topic.archivedAt) archived.push(topic);
    else active.push(topic);
  }
  return { active, archived };
}

/** 群内是否有话题（含归档）命中搜索 */
function hasTopicHit(groupId: string): boolean {
  return (props.topicsByGroup[groupId] ?? []).some(
    (topic) => matches(topic.title) || matches(topic.objective),
  );
}

/** 群保留条件：群名命中，或任一话题（含归档）命中 */
const filteredGroups = computed(() => props.groups.filter((g) => matches(g.name) || hasTopicHit(g.groupId)));

/** 搜索命中话题时自动展开群，否则命中的话题藏在一级折叠里 */
function groupExpanded(group: GroupOption): boolean {
  return expandedGroups.value.has(group.groupId) || (searchActive.value && hasTopicHit(group.groupId));
}

const hasNoResults = computed(() => {
  if (props.view === 'bots') {
    return filteredBots.value.length === 0 && activeHistoryCount.value === 0 && archivedBotCount.value === 0;
  }
  return filteredGroups.value.length === 0;
});

function toggleGroup(groupId: string): void {
  const next = new Set(expandedGroups.value);
  if (next.has(groupId)) next.delete(groupId);
  else next.add(groupId);
  expandedGroups.value = next;
}
</script>

<template>
  <div class="botorg-sidebar" :data-testid="`botorg-${view}`">
    <div class="botorg-search">
      <input
        v-model="search"
        type="search"
        :placeholder="t('app.searchPlaceholder')"
        data-testid="botorg-search"
        :aria-label="t('app.searchLabel')"
      />
    </div>

    <div v-if="hasNoResults" class="botorg-empty" data-testid="botorg-no-match">
      {{ t('app.noMatch') }}
    </div>

    <!-- Bot 视角 -->
    <template v-else-if="view === 'bots'">
      <section class="botorg-section">
        <h3 class="botorg-heading">{{ t('app.scopeBots') }}</h3>
        <button
          v-for="bot in filteredBots"
          :key="bot.botId"
          type="button"
          class="botorg-row botorg-bot"
          :data-testid="`bot-row-${bot.botId}`"
          :title="bot.role"
          @click="emit('open-bot', bot.botId)"
        >
          <span class="botorg-dot" :style="{ background: bot.color || 'var(--brand-accent)' }"></span>
          <span class="botorg-name">{{ bot.name }}</span>
          <span class="botorg-role" :title="bot.role">{{ bot.role }}</span>
          <span class="botorg-engine">{{ bot.engine }}</span>
        </button>
      </section>

      <section class="botorg-section">
        <h3 class="botorg-heading">{{ t('app.historySessions') }}</h3>
        <template v-for="[botId, bucket] in botHistory" :key="botId">
          <div v-for="session in visibleHistory(bucket, botId, false)" :key="session.sessionId">
            <button
              type="button"
              class="botorg-row botorg-session"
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
          </div>
        </template>

        <button
          v-if="archivedBotCount > 0"
          type="button"
          class="botorg-archive-toggle"
          data-testid="botorg-archive-bots"
          :aria-expanded="showArchivedBots"
          @click="showArchivedBots = !showArchivedBots"
        >
          <span>{{ t('app.archivedGroup') }}</span>
          <span class="botorg-count" data-testid="botorg-archive-bots-count">{{ archivedBotCount }}</span>
        </button>
        <template v-if="showArchivedBots || searchActive">
          <template v-for="[botId, bucket] in botHistory" :key="`archived-${botId}`">
            <button
              v-for="session in visibleHistory(bucket, botId, true)"
              :key="session.sessionId"
              type="button"
              class="botorg-row botorg-session is-archived"
              :class="{ active: currentSessionId === session.sessionId }"
              :data-testid="`botorg-session-${session.sessionId}`"
              @click="emit('select-session', session.sessionId)"
            >
              <span class="botorg-name">{{ titleOf(session) }}</span>
              <span class="botorg-readonly">{{ t('app.archivedGroup') }}</span>
            </button>
          </template>
        </template>
      </section>
    </template>

    <!-- 群视角 -->
    <template v-else>
      <section v-for="group in filteredGroups" :key="group.groupId" class="botorg-section">
        <button
          type="button"
          class="botorg-row botorg-group"
          :data-testid="`group-row-${group.groupId}`"
          :aria-expanded="groupExpanded(group)"
          @click="toggleGroup(group.groupId)"
        >
          <span class="botorg-name">{{ group.name }}</span>
        </button>
        <template v-if="groupExpanded(group)">
          <button
            v-for="topic in topicsOf(group).active"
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

          <button
            v-if="topicsOf(group).archived.length > 0"
            type="button"
            class="botorg-archive-toggle inner"
            :data-testid="`botorg-archive-topics-${group.groupId}`"
            :aria-expanded="showArchivedTopics"
            @click="showArchivedTopics = !showArchivedTopics"
          >
            <span>{{ t('app.archivedGroup') }}</span>
            <span class="botorg-count" data-testid="botorg-archive-topics-count">
              {{ topicsOf(group).archived.length }}
            </span>
          </button>
          <template v-if="showArchivedTopics || searchActive">
            <button
              v-for="topic in topicsOf(group).archived"
              :key="topic.topicId"
              type="button"
              class="botorg-row botorg-topic is-archived"
              :data-testid="`topic-row-${topic.topicId}`"
              @click="emit('select-session', topic.sessionId)"
            >
              <span class="botorg-name">{{ topic.title }}</span>
              <span class="botorg-readonly">{{ t('app.archivedGroup') }}</span>
            </button>
          </template>
        </template>
      </section>
    </template>
  </div>
</template>

<style scoped>
.botorg-sidebar { display: flex; flex-direction: column; gap: 8px; padding: 8px 10px 16px; overflow-y: auto; }
.botorg-search input {
  width: 100%; box-sizing: border-box; padding: 7px 9px; border-radius: 8px;
  border: 1px solid var(--border, #d8dde3); background: var(--background, #fff); color: inherit; font-size: 12px;
}
.botorg-section { display: flex; flex-direction: column; gap: 2px; }
.botorg-heading { margin: 10px 2px 4px; font-size: 11px; font-weight: 600; opacity: 0.6; }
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
.botorg-readonly { font-size: 10px; opacity: 0.55; flex: none; }
.botorg-badge { flex: none; font-size: 10px; padding: 1px 5px; border-radius: 8px; background: var(--muted, #eee); }
.botorg-badge.pending { background: #f6c453; color: #412c00; }
.botorg-archive-toggle {
  display: flex; justify-content: space-between; align-items: center;
  width: 100%; padding: 7px 8px; border: 0; background: transparent; color: inherit;
  cursor: pointer; font-size: 11px; opacity: 0.72;
}
.botorg-archive-toggle.inner { padding-left: 18px; }
.botorg-count { font-variant-numeric: tabular-nums; }
.botorg-empty { padding: 12px 8px; font-size: 12px; opacity: 0.6; }
</style>
