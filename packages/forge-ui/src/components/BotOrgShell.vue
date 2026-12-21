<script setup lang="ts">
/**
 * Bot/群/话题 容器壳（FORGE-010 / P3b）。
 * 自包含地管理 bot/group/topic 视图切换、数据加载、事件订阅，内部渲染
 * BotSettingsPanel / GroupCreateDialog / GroupPage / TopicHeader / RightSidebar。
 * App.vue 只挂载本组件并给一个关闭入口，避免与 P3a 在侧栏/新建浮层区域冲突。
 *
 * 话题页主体复用 ConversationView（sessionId = topic.sessionId，管理员会话）；
 * 归档只读只做 UI 提示（服务端 1007 兜底），「完成并归档」只做入口占位（P5）。
 */
import { ref, computed, onMounted, onUnmounted, type PropType } from 'vue';
import { subscribe } from '../bridge';
import ConversationView from './ConversationView.vue';
import BotSettingsPanel from './BotSettingsPanel.vue';
import GroupCreateDialog from './GroupCreateDialog.vue';
import GroupPage from './GroupPage.vue';
import TopicHeader from './TopicHeader.vue';
import RightSidebar from './RightSidebar.vue';
import {
  listBots,
  listGroups,
  queryAgentList,
  getGroup,
  writeMemory,
  unarchiveSession,
  errorMessage,
  type BotRecord,
  type GroupRecord,
  type TopicRecord,
  type AgentOption,
} from '../botOrgApi';

const props = defineProps({
  /** 外部会话列表（用于话题会话归档态判断；可为空） */
  archivedSessionIds: { type: Array as PropType<string[]>, default: () => [] },
});
const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'toast', message: string): void;
  (e: 'open-chat', sessionId: string): void;
}>();

type View = 'bots' | 'groups' | 'group' | 'topic';
const view = ref<View>('bots');
const bots = ref<BotRecord[]>([]);
const groups = ref<GroupRecord[]>([]);
const engines = ref<AgentOption[]>([]);
const currentGroup = ref<GroupRecord | null>(null);
const currentTopic = ref<TopicRecord | null>(null);
const selectedBotId = ref('');
const groupCreateOpen = ref(false);
const sidebarOpen = ref(true);
const busy = ref(false);

const SIDEBAR_KEY = 'forge.botOrg.sidebarOpen';
try { sidebarOpen.value = localStorage.getItem(SIDEBAR_KEY) !== '0'; } catch { /* 隐私模式忽略 */ }

function toggleSidebar(): void {
  sidebarOpen.value = !sidebarOpen.value;
  try { localStorage.setItem(SIDEBAR_KEY, sidebarOpen.value ? '1' : '0'); } catch { /* ignore */ }
}

const topicArchived = computed(() => currentTopic.value?.state === 'archived');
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

async function openGroup(groupId: string): Promise<void> {
  const res = await getGroup(groupId);
  if (res.ok) {
    currentGroup.value = res.data.group;
    view.value = 'group';
  } else {
    emit('toast', res.message);
  }
}

function openTopic(topic: TopicRecord): void {
  currentTopic.value = topic;
  if (!currentGroup.value || currentGroup.value.groupId !== topic.groupId) {
    void getGroup(topic.groupId).then((res) => { if (res.ok) currentGroup.value = res.data.group; });
  }
  view.value = 'topic';
}

function onChanged(): void { void loadBots(); void loadGroups(); }
function onGroupCreated(): void { groupCreateOpen.value = false; void loadGroups(); }

async function unarchiveCurrent(): Promise<void> {
  if (!currentTopic.value || busy.value) return;
  busy.value = true;
  const res = await unarchiveSession(currentTopic.value.sessionId);
  busy.value = false;
  if (res.ok) {
    currentTopic.value = { ...currentTopic.value, state: 'open', archivedAt: null };
    emit('toast', '已取消归档，可继续编辑');
  } else {
    emit('toast', res.message);
  }
}

let unsubs: Array<() => void> = [];
onMounted(() => {
  void loadBots();
  void loadGroups();
  void loadEngines();
  unsubs = [
    subscribe('bot.changed', () => void loadBots()),
    subscribe('group.changed', () => void loadGroups()),
    subscribe('topic.created', () => void loadGroups()),
    subscribe('topic.archived', () => void loadGroups()),
    subscribe('session.archived', () => void loadGroups()),
    subscribe('session.unarchived', () => void loadGroups()),
  ];
});
onUnmounted(() => { unsubs.forEach((u) => u()); unsubs = []; });
</script>

<template>
  <div class="bot-org-shell" data-test="bot-org-shell">
    <!-- 顶部导航 -->
    <div class="shell-nav">
      <button :class="{ on: view === 'bots' }" data-test="nav-bots" @click="showBots">Bot</button>
      <button :class="{ on: view === 'groups' || view === 'group' || view === 'topic' }" data-test="nav-groups" @click="showGroups">群</button>
      <span class="spacer"></span>
      <button @click="emit('close')">关闭</button>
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
      <div class="list-head"><h3>群</h3><button data-test="group-create-open" @click="groupCreateOpen = true">＋ 新建群</button></div>
      <div v-for="g in groups" :key="g.groupId" class="group-row" :data-test="`group-row-${g.groupId}`" @click="openGroup(g.groupId)">
        <span class="nm">{{ g.name }}</span><span class="sub">{{ g.workDir }}</span>
      </div>
      <div v-if="!groups.length" class="empty">还没有群，先建一个。</div>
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
        @toggle-sidebar="toggleSidebar"
        @toast="emit('toast', $event)"
      />
      <div class="topic-body">
        <div class="topic-main">
          <div v-if="topicArchived" class="arch-actions">
            <span class="badge">该会话已归档，只读</span>
            <button :disabled="busy" data-test="topic-unarchive" @click="unarchiveCurrent">取消归档</button>
          </div>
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
          kind="topic"
          :session-id="currentTopic.sessionId"
          :read-only="topicArchived"
          :group="currentGroup"
          :topic="currentTopic"
          :members="bots"
          @open-bot-settings="selectedBotId = $event; showBots()"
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
.list-head button, .arch-actions button { border: 1px solid var(--border); background: var(--card); color: var(--foreground); border-radius: var(--radius-sm); padding: 4px 10px; cursor: pointer; font-size: 11px; }
.group-row { display: flex; flex-direction: column; gap: 3px; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-md); margin-bottom: 8px; cursor: pointer; }
.group-row:hover { background: var(--accent); }
.group-row .nm { font-size: 12.5px; }
.group-row .sub { font-size: 10.5px; color: var(--muted-foreground); }
.empty { font-size: 11px; color: var(--muted-foreground); padding: 10px; }
.topic-body { display: flex; flex: 1; min-height: 0; }
.topic-main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.arch-actions { display: flex; align-items: center; gap: 10px; padding: 6px 14px; border-bottom: 1px solid var(--border); }
.arch-actions .badge { font-size: 11px; color: var(--muted-foreground); }
</style>
