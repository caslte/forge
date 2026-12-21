<script setup lang="ts">
/**
 * Bot/群/话题 容器壳（FORGE-010 / P3b）。
 * 自包含地管理 bot/group/topic 视图切换、数据加载、事件订阅，内部渲染
 * BotSettingsPanel / GroupCreateDialog / GroupPage / TopicHeader / RightSidebar。
 * App.vue 只挂载本组件并给一个关闭入口，避免与 P3a 在侧栏/新建浮层区域冲突。
 *
 * 话题页主体复用 ConversationView（sessionId = topic.sessionId，管理员会话）。
 * 群话题归档是终态（契约 §8.5）：不提供取消归档，只读态由 topic.state 或会话
 * archivedAt 判定；「完成并归档」只做入口占位（P5），不得静默假归档。
 */
import { ref, computed, onMounted, onUnmounted, type PropType } from 'vue';
import { subscribe } from '../bridge';
import { useI18n } from '../i18n/index.ts';
import ConversationView from './ConversationView.vue';
import BotSettingsPanel from './BotSettingsPanel.vue';
import GroupCreateDialog from './GroupCreateDialog.vue';
import GroupPage from './GroupPage.vue';
import TopicHeader from './TopicHeader.vue';
import RightSidebar from './RightSidebar.vue';
import {
  listBots,
  listGroups,
  listTopics,
  queryAgentList,
  getGroup,
  type BotRecord,
  type GroupRecord,
  type TopicRecord,
  type AgentOption,
} from '../botOrgApi';

const { t } = useI18n();

const props = defineProps({
  /** 外部会话列表里已归档的 sessionId（只读判定：topic.state 或 session.archivedAt） */
  archivedSessionIds: { type: Array as PropType<string[]>, default: () => [] },
});
const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'toast', message: string): void;
  (e: 'open-chat', botId: string): void;
}>();

type View = 'bots' | 'groups' | 'group' | 'topic';
const view = ref<View>('bots');
const bots = ref<BotRecord[]>([]);
const groups = ref<GroupRecord[]>([]);
const engines = ref<AgentOption[]>([]);
const currentGroup = ref<GroupRecord | null>(null);
/** 当前群成员（group/getGroup 的 members）——右栏成员只显示群成员，不是全量 Bot */
const currentGroupMembers = ref<BotRecord[]>([]);
const currentTopic = ref<TopicRecord | null>(null);
const selectedBotId = ref('');
const groupCreateOpen = ref(false);
const sidebarOpen = ref(true);

const SIDEBAR_KEY = 'forge.botOrg.sidebarOpen';
try { sidebarOpen.value = localStorage.getItem(SIDEBAR_KEY) !== '0'; } catch { /* 隐私模式忽略 */ }

function toggleSidebar(): void {
  sidebarOpen.value = !sidebarOpen.value;
  try { localStorage.setItem(SIDEBAR_KEY, sidebarOpen.value ? '1' : '0'); } catch { /* ignore */ }
}

/** 只读：话题本身已归档，或对应会话已归档（归档是终态，重开仍只读） */
const topicArchived = computed(() => {
  const topic = currentTopic.value;
  if (!topic) return false;
  return topic.state === 'archived' || props.archivedSessionIds.includes(topic.sessionId);
});
const groupName = computed(() => currentGroup.value?.name ?? '');

async function loadBots(): Promise<void> {
  const res = await listBots();
  if (res.ok) {
    bots.value = res.data.bots;
    if (!selectedBotId.value && bots.value.length) selectedBotId.value = bots.value[0]!.botId;
  }
}
async function loadGroups(): Promise<void> {
  const res = await listGroups();
  if (res.ok) groups.value = res.data.groups;
}
async function loadEngines(): Promise<void> {
  const res = await queryAgentList();
  if (res.ok) engines.value = res.data;
}

function showGroups(): void { view.value = 'groups'; void loadGroups(); }
function showBots(): void { view.value = 'bots'; void loadBots(); }

async function loadGroupDetail(groupId: string): Promise<boolean> {
  const res = await getGroup(groupId);
  if (!res.ok || !res.data) {
    // 1002 = 不存在（含后端「群不存在: id」与 wrapper 空数据兜底），统一走 i18n，不直接显示服务端中文
    const message = !res.ok && res.code !== 1002 ? res.message : t('botOrg.error.groupNotFound');
    emit('toast', message);
    return false;
  }
  currentGroup.value = res.data.group;
  currentGroupMembers.value = res.data.members;
  return true;
}

async function openGroup(groupId: string): Promise<void> {
  if (await loadGroupDetail(groupId)) view.value = 'group';
}

async function openTopic(topic: TopicRecord): Promise<void> {
  // 每次进入都重取群详情与话题列表：话题可能已在别处归档，不能信任点击时携带的旧对象
  await loadGroupDetail(topic.groupId);
  const list = await listTopics(topic.groupId);
  const fresh = list.ok ? list.data.topics.find((x) => x.topicId === topic.topicId) : undefined;
  currentTopic.value = fresh ?? topic;
  view.value = 'topic';
}

/** 事件刷新：群列表 + 当前群成员 + 当前话题状态（话题归档/会话归档都能把只读态刷出来） */
async function refreshCurrent(): Promise<void> {
  await loadGroups();
  if (!currentGroup.value) return;
  const res = await getGroup(currentGroup.value.groupId);
  if (res.ok && res.data) {
    currentGroup.value = res.data.group;
    currentGroupMembers.value = res.data.members;
  }
  if (currentTopic.value) {
    const list = await listTopics(currentGroup.value.groupId);
    if (list.ok) {
      const fresh = list.data.topics.find((x) => x.topicId === currentTopic.value!.topicId);
      if (fresh) currentTopic.value = fresh;
    }
  }
}

function onChanged(): void { void loadBots(); void loadGroups(); }
async function onGroupCreated(group: GroupRecord): Promise<void> {
  groupCreateOpen.value = false;
  await loadGroups();
  await openGroup(group.groupId);
}

let unsubs: Array<() => void> = [];
onMounted(() => {
  void loadBots();
  void loadGroups();
  void loadEngines();
  unsubs = [
    subscribe('bot.changed', () => void loadBots()),
    subscribe('group.changed', () => void refreshCurrent()),
    subscribe('topic.created', () => void refreshCurrent()),
    subscribe('topic.archived', () => void refreshCurrent()),
    subscribe('session.archived', () => void refreshCurrent()),
    subscribe('session.unarchived', () => void refreshCurrent()),
  ];
});
onUnmounted(() => { unsubs.forEach((u) => u()); unsubs = []; });
</script>

<template>
  <div class="bot-org-shell" data-test="bot-org-shell">
    <!-- 顶部导航 -->
    <div class="shell-nav">
      <button :class="{ on: view === 'bots' }" data-test="nav-bots" @click="showBots">{{ t('botOrg.nav.bots') }}</button>
      <button :class="{ on: view === 'groups' || view === 'group' || view === 'topic' }" data-test="nav-groups" @click="showGroups">{{ t('botOrg.nav.groups') }}</button>
      <span class="spacer"></span>
      <button data-test="bot-org-close" @click="emit('close')">{{ t('botOrg.close') }}</button>
    </div>

    <!-- Bot 设置 -->
    <BotSettingsPanel
      v-if="view === 'bots'"
      :bots="bots"
      :selected-id="selectedBotId"
      :engines="engines"
      @changed="onChanged"
      @toast="emit('toast', $event)"
      @open-chat="emit('open-chat', $event)"
    />

    <!-- 群列表 -->
    <div v-else-if="view === 'groups'" class="group-list">
      <div class="list-head"><h3>{{ t('botOrg.nav.groups') }}</h3><button data-test="group-create-open" @click="groupCreateOpen = true">{{ t('botOrg.groups.create') }}</button></div>
      <div v-for="g in groups" :key="g.groupId" class="group-row" :data-test="`group-row-${g.groupId}`" @click="openGroup(g.groupId)">
        <span class="nm">{{ g.name }}</span><span class="sub">{{ g.workDir }}</span>
      </div>
      <div v-if="!groups.length" class="empty">{{ t('botOrg.groups.empty') }}</div>
    </div>

    <!-- 群页 -->
    <GroupPage
      v-else-if="view === 'group' && currentGroup"
      :group-id="currentGroup.groupId"
      :bots="bots"
      @open-topic="openTopic"
      @back="showGroups"
      @toast="emit('toast', $event)"
      @changed="onChanged"
    />

    <!-- 话题页：话题头 + 会话主体 + 右栏 -->
    <template v-else-if="view === 'topic' && currentTopic">
      <TopicHeader
        :topic="currentTopic"
        :group-name="groupName"
        :sidebar-open="sidebarOpen"
        :read-only="topicArchived"
        @toggle-sidebar="toggleSidebar"
        @toast="emit('toast', $event)"
      />
      <div class="topic-body">
        <div class="topic-main">
          <ConversationView
            :session-id="currentTopic.sessionId"
            :session="null"
            :model-options="[]"
            :current-provider-id="null"
            :read-only="topicArchived"
          />
        </div>
        <RightSidebar
          v-if="sidebarOpen"
          kind="group-topic"
          :session-id="currentTopic.sessionId"
          :read-only="topicArchived"
          :group="currentGroup"
          :topic="currentTopic"
          :members="currentGroupMembers"
          @open-bot-settings="selectedBotId = $event; showBots()"
          @collapse="toggleSidebar"
        />
      </div>
    </template>

    <GroupCreateDialog
      v-if="groupCreateOpen"
      :bots="bots"
      @close="groupCreateOpen = false"
      @created="onGroupCreated"
      @toast="emit('toast', $event)"
    />
  </div>
</template>

<style scoped>
.bot-org-shell { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.shell-nav { display: flex; align-items: center; gap: 6px; padding: 8px 14px; border-bottom: 1px solid var(--border); }
.shell-nav button { border: 1px solid transparent; background: none; color: var(--muted-foreground); border-radius: var(--radius-sm); padding: 4px 12px; cursor: pointer; font-size: 12px; }
.shell-nav button.on { color: var(--foreground); background: var(--accent); border-color: var(--ring); }
.shell-nav .spacer { flex: 1; }
.group-list { flex: 1; overflow-y: auto; padding: 14px; }
.list-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
.list-head h3 { margin: 0; font-size: 13px; }
.list-head button { border: 1px solid var(--border); background: var(--card); color: var(--foreground); border-radius: var(--radius-sm); padding: 4px 10px; cursor: pointer; font-size: 11px; }
.group-row { display: flex; flex-direction: column; gap: 3px; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-md); margin-bottom: 8px; cursor: pointer; }
.group-row:hover { background: var(--accent); }
.group-row .nm { font-size: 12.5px; }
.group-row .sub { font-size: 10.5px; color: var(--muted-foreground); }
.empty { font-size: 11px; color: var(--muted-foreground); padding: 10px; }
.topic-body { display: flex; flex: 1; min-height: 0; }
.topic-main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
</style>
