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
import { ref, computed, watch, onMounted, onUnmounted, type PropType } from 'vue';
import { subscribe, call } from '../bridge';
import { useI18n } from '../i18n/index.ts';
import ConversationView from './ConversationView.vue';
import BotSettingsPanel from './BotSettingsPanel.vue';
import GroupCreateDialog from './GroupCreateDialog.vue';
import GroupPage from './GroupPage.vue';
import TopicHeader from './TopicHeader.vue';
import ArchiveTopicDialog from './ArchiveTopicDialog.vue';
import RightSidebar from './RightSidebar.vue';
import {
  useTopicMembers,
  registerTopicSession,
  seedTopicMembersFromRecords,
  type TopicMemberStatus,
} from '../composables/topicMemberStore.ts';
import type { IslandAvatar } from '../utils/islandEntries.ts';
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
// P5a：完成并归档对话框
const archiveOpen = ref(false);
const archiveTarget = ref<TopicRecord | null>(null);
/** 归档成功面板「继续新话题」→ 群页直接打开建话题框（消费后置回） */
const pendingCreateTopic = ref(false);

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

// ===== P4b：成员运行状态（右栏 / 话题头 / 岛 owner 共用一份模块级状态） =====
const topicIdRef = computed(() => currentTopic.value?.topicId ?? null);
const { latestByBot, latestRunning } = useTopicMembers(() => topicIdRef.value);

/** 子代理事件只带 sessionId：登记当前「会话 → 话题」供归属（切走时解除） */
watch(
  () => [currentTopic.value?.sessionId ?? null, currentTopic.value?.topicId ?? null] as const,
  ([sessionId, topicId]) => registerTopicSession(sessionId, topicId),
  { immediate: true },
);

/** 管理员 Bot（群记录里的 adminBotId） */
const adminBot = computed<BotRecord | null>(
  () => bots.value.find((b) => b.botId === currentGroup.value?.adminBotId) ?? null,
);

/** Bot 记录 → 岛头像（名字即标签，颜色沿用 Bot 色） */
function toAvatar(bot: BotRecord | null, working: boolean): IslandAvatar | undefined {
  if (bot === null) return undefined;
  return { id: bot.botId, label: bot.name, ...(bot.color ? { color: bot.color } : {}), working };
}

/** 目标行 owner：群话题 = 管理员（话题会话持目标者，契约 §4） */
const islandOwner = computed<IslandAvatar | undefined>(() => toAvatar(adminBot.value, false));

/** 任务行 owner：最新 running 成员；无 running 立即回退管理员（契约 §4） */
const islandTaskOwner = computed<IslandAvatar | undefined>(() => {
  const run = latestRunning.value;
  const member = run === null ? null : (bots.value.find((b) => b.botId === run.botId) ?? null);
  if (member !== null) return toAvatar(member, true);
  return toAvatar(adminBot.value, false);
});

/** @ 候选：本话题 participants ∩ 当前群成员，不含管理员自己 */
const mentionCandidates = computed<Array<{ botId: string; name: string }>>(() => {
  const topic = currentTopic.value;
  const group = currentGroup.value;
  if (topic === null || group === null) return [];
  const memberIds = new Set(currentGroupMembers.value.map((m) => m.botId));
  const list: Array<{ botId: string; name: string }> = [];
  for (const id of topic.participants) {
    if (id === group.adminBotId || !memberIds.has(id)) continue;
    const bot = bots.value.find((b) => b.botId === id);
    if (bot !== undefined) list.push({ botId: bot.botId, name: bot.name });
  }
  return list;
});

/** 每个 Bot 的最新运行状态（右栏/话题头展示） */
const memberStatuses = computed<Record<string, { status: TopicMemberStatus; description?: string }>>(() => {
  const out: Record<string, { status: TopicMemberStatus; description?: string }> = {};
  for (const [botId, run] of latestByBot.value) {
    out[botId] = {
      status: run.status,
      ...(run.description !== undefined ? { description: run.description } : {}),
    };
  }
  return out;
});

/**
 * 首屏/切回恢复在跑成员：subagent/queryList 以管理员会话为范围。
 * 失败不阻塞话题页（事件流仍会增量更新）。
 */
async function seedMemberRecovery(): Promise<void> {
  const topic = currentTopic.value;
  if (topic === null) return;
  try {
    const res = await call<{ subagents: Array<{ agentId: string; agentType: string; status: string; description: string }> }>(
      'subagent/queryList',
      { sessionId: topic.sessionId },
    );
    seedTopicMembersFromRecords(topic.topicId, res.subagents ?? []);
  } catch {
    // 恢复失败：保持事件驱动的现状
  }
}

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

function openArchive(): void {
  if (currentTopic.value === null) return;
  archiveTarget.value = currentTopic.value;
  archiveOpen.value = true;
}
function onArchiveNext(): void {
  archiveOpen.value = false;
  pendingCreateTopic.value = true;
  view.value = 'group';
}
function onArchiveBack(): void {
  archiveOpen.value = false;
  if (currentGroup.value !== null) view.value = 'group';
}
/** 关闭对话框（取消/1007 收敛）：重拉当前话题，别处归档的状态也要刷出来 */
function onArchiveClose(): void {
  archiveOpen.value = false;
  void refreshCurrent();
}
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
  // 首屏恢复在跑成员（切回同一话题时由事件增量补齐）
  void seedMemberRecovery();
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
onUnmounted(() => {
  unsubs.forEach((u) => u());
  unsubs = [];
  registerTopicSession(currentTopic.value?.sessionId ?? null, null);
});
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
      :open-create="pendingCreateTopic"
      @open-topic="openTopic"
      @create-consumed="pendingCreateTopic = false"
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
        :members="currentGroupMembers"
        :member-statuses="memberStatuses"
        @toggle-sidebar="toggleSidebar"
        @archive="openArchive"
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
            :topic-id="currentTopic.topicId"
            :mention-candidates="mentionCandidates"
            :topic-bots="currentGroupMembers"
            :island-owner="islandOwner"
            :island-task-owner="islandTaskOwner"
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
          :member-statuses="memberStatuses"
          @open-bot-settings="selectedBotId = $event; showBots()"
          @collapse="toggleSidebar"
        />
      </div>
    </template>

    <ArchiveTopicDialog
      v-if="archiveTarget"
      :open="archiveOpen"
      :topic="archiveTarget"
      @close="onArchiveClose"
      @back="onArchiveBack"
      @archived="refreshCurrent()"
      @next-topic="onArchiveNext"
      @toast="emit('toast', $event)"
      @refresh="refreshCurrent()"
    />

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
