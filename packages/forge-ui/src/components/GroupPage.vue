<script setup lang="ts">
/**
 * 群页（FORGE-010 / P3b，契约 §2.1/§3.5）。
 * 群名/公告、成员（头像+名字+角色，管理员标记）、共享区（群记忆查看/编辑、公告、工作目录）、
 * 话题列表（进行中/已归档只读）、「开始一个任务」= 新建话题、群设置（改公告/换管理员/加移成员，
 * 1011 边界）、删除群（确认弹窗说明后果）。
 * 本轮不调用 topic/archiveTopic（P5），已归档话题只读展示；群页随 topic 与 session 事件刷新。
 */
import { ref, watch, onMounted, onUnmounted, type PropType } from 'vue';
import { subscribe } from '../bridge';
import { useI18n } from '../i18n/index.ts';
import {
  getGroup,
  updateGroup,
  deleteGroup,
  createTopic,
  listTopics,
  getGroupMemory,
  saveGroupMemory,
  errorMessage,
  type GroupRecord,
  type BotRecord,
  type TopicRecord,
} from '../botOrgApi';

const { t } = useI18n();

const props = defineProps({
  groupId: { type: String, required: true },
  bots: { type: Array as PropType<BotRecord[]>, default: () => [] },
  /** P5a：归档成功后由父层要求直接打开「新建话题」框（消费一次） */
  openCreate: { type: Boolean, default: false },
});
const emit = defineEmits<{
  (e: 'open-topic', topic: TopicRecord): void;
  (e: 'back'): void;
  (e: 'toast', message: string): void;
  (e: 'changed'): void;
  (e: 'create-consumed'): void;
}>();

const group = ref<GroupRecord | null>(null);
const members = ref<BotRecord[]>([]);
const topics = ref<TopicRecord[]>([]);
const memoryCount = ref(0);
const hint = ref('');
const hintTone = ref<'normal' | 'error'>('normal');
const busy = ref(false);

// 群记忆查看/编辑
const memoryOpen = ref(false);
const memoryText = ref('');
const memoryMtime = ref<number | null>(null);
const memoryEditing = ref(false);
const memoryDraft = ref('');
const memoryHint = ref('');
const memoryHintTone = ref<'normal' | 'error'>('normal');

// 设置态
const setting = ref(false);
const editNotice = ref('');
const editAdmin = ref('');
const editMembers = ref<string[]>([]);
// 新建话题态
const creatingTopic = ref(false);
const topicTitle = ref('');
const topicObjective = ref('');

const piBots = () => props.bots.filter((b) => b.engine === 'pi');
const openTopics = () => topics.value.filter((t) => t.state === 'open');
const archivedTopics = () => topics.value.filter((t) => t.state === 'archived');
const roleOf = (botId: string): string => members.value.find((m) => m.botId === botId)?.role ?? '';

async function load(): Promise<void> {
  hint.value = '';
  const [g, topicRes] = await Promise.all([getGroup(props.groupId), listTopics(props.groupId)]);
  if (g.ok && g.data) {
    group.value = g.data.group;
    members.value = g.data.members;
    editNotice.value = g.data.group.notice;
    editAdmin.value = g.data.group.adminBotId;
    editMembers.value = g.data.memberRecords.map((m) => m.botId);
  } else {
    hintTone.value = 'error';
    hint.value = g.ok || g.code === 1002 ? t('botOrg.error.groupNotFound') : g.message;
  }
  if (topicRes.ok) topics.value = topicRes.data.topics;
  const mem = await getGroupMemory(props.groupId);
  if (mem.ok) {
    memoryText.value = mem.data?.text ?? '';
    memoryMtime.value = mem.data?.mtime ?? null;
    memoryCount.value = memoryText.value.trim() ? memoryText.value.split('\n').filter((l) => l.trim()).length : 0;
  }
}

watch(() => props.groupId, () => void load(), { immediate: true });

// P5a：归档成功面板「继续新话题」→ 直接打开建话题框；消费后通知父层置回
watch(
  () => props.openCreate,
  (open) => {
    if (!open) return;
    startTopic();
    emit('create-consumed');
  },
  { immediate: true },
);

// 事件刷新闭环：话题归档/新话题/会话归档后群页与话题状态立刻刷新
let unsubs: Array<() => void> = [];
onMounted(() => {
  unsubs = [
    subscribe('group.changed', () => void load()),
    subscribe('topic.created', () => void load()),
    subscribe('topic.archived', () => void load()),
    subscribe('session.archived', () => void load()),
    subscribe('session.unarchived', () => void load()),
  ];
});
onUnmounted(() => { unsubs.forEach((u) => u()); unsubs = []; });

function startSetting(): void {
  setting.value = true;
}

async function saveSetting(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  const res = await updateGroup({
    groupId: props.groupId,
    notice: editNotice.value,
    adminBotId: editAdmin.value,
    // 浅拷贝：Vue 响应式数组是 Proxy，跨 IPC 结构化克隆会抛「An object could not be cloned」
    members: [...editMembers.value],
  });
  busy.value = false;
  if (!res.ok) {
    hintTone.value = 'error';
    hint.value = res.code === 1011 ? errorMessage(1011) : res.message;
    return;
  }
  setting.value = false;
  emit('changed');
  await load();
}

async function removeGroup(): Promise<void> {
  if (!group.value || busy.value) return;
  if (!window.confirm(t('botOrg.group.deleteConfirm', { name: group.value.name }))) return;
  busy.value = true;
  const res = await deleteGroup(props.groupId);
  busy.value = false;
  if (!res.ok) {
    hintTone.value = 'error';
    hint.value = res.message;
    return;
  }
  emit('changed');
  emit('back');
}

function startTopic(): void {
  creatingTopic.value = true;
  topicTitle.value = '';
  topicObjective.value = '';
}

async function submitTopic(): Promise<void> {
  if (busy.value) return;
  if (!topicTitle.value.trim()) { hintTone.value = 'error'; hint.value = t('botOrg.group.topicTitleRequired'); return; }
  busy.value = true;
  const res = await createTopic({
    groupId: props.groupId,
    title: topicTitle.value.trim(),
    objective: topicObjective.value,
    // 浅拷贝：同上，响应式数组不能直接跨 IPC
    participants: [...editMembers.value],
  });
  busy.value = false;
  if (!res.ok) {
    hintTone.value = 'error';
    hint.value = res.message;
    return;
  }
  creatingTopic.value = false;
  emit('changed');
  emit('open-topic', res.data.topic);
}

function openMemory(): void {
  memoryOpen.value = true;
  memoryEditing.value = false;
  memoryHint.value = '';
  memoryHintTone.value = 'normal';
  memoryDraft.value = memoryText.value;
}

async function saveMemory(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  const res = await saveGroupMemory(props.groupId, memoryDraft.value, memoryMtime.value);
  busy.value = false;
  if (res.ok) {
    memoryText.value = res.data?.text ?? '';
    memoryMtime.value = res.data?.mtime ?? null;
    memoryCount.value = memoryText.value.trim() ? memoryText.value.split('\n').filter((l) => l.trim()).length : 0;
    memoryEditing.value = false;
    memoryHintTone.value = 'normal';
    memoryHint.value = t('botOrg.side.saved');
  } else {
    memoryHintTone.value = 'error';
    memoryHint.value = res.code === 1009 ? t('botOrg.side.mtimeConflict') : res.message;
  }
}
</script>

<template>
  <div class="group-page" data-test="group-page">
    <div class="topbar">
      <button class="back" @click="emit('back')">← {{ t('botOrg.group.back') }}</button>
      <span class="nm" data-test="group-name">{{ group?.name || t('botOrg.group.loading') }}</span>
      <span class="tag">{{ t('botOrg.group.memberCount', { count: members.length }) }}</span>
      <span class="tag">{{ group?.workDir }}</span>
      <span class="spacer"></span>
      <button data-test="group-new-topic" @click="startTopic">{{ t('botOrg.group.newTopic') }}</button>
      <button data-test="group-manage" @click="startSetting">{{ t('botOrg.group.manage') }}</button>
    </div>

    <div v-if="hint" class="hint" :class="{ error: hintTone === 'error' }" data-test="group-hint">{{ hint }}</div>

    <div class="body">
      <div class="card announce" data-test="group-announce">
        <div class="ch">{{ t('botOrg.group.notice') }}<span class="tag">{{ t('botOrg.group.admin', { name: group?.adminBotId ?? '' }) }}</span></div>
        <div class="txt">{{ group?.notice }}</div>
      </div>

      <div class="card">
        <div class="ch">{{ t('botOrg.side.members') }}<span class="tag">{{ t('botOrg.group.memberLimit') }}</span></div>
        <div class="members">
          <span v-for="m in members" :key="m.botId" class="member">
            <span class="avatar" :style="m.color ? { background: m.color } : undefined">{{ m.name.slice(0, 1) }}</span>
            <span class="mname">{{ m.name }}</span>
            <span class="mrole">{{ m.role }}</span>
            <span v-if="m.botId === group?.adminBotId" class="tag admin">{{ t('botOrg.side.admin') }}</span>
          </span>
        </div>
      </div>

      <div class="card share">
        <div class="sc">
          <div class="sn">{{ t('botOrg.side.groupMemory') }}</div>
          <div class="sv">{{ memoryCount }} <button class="link" data-test="group-memory-open" @click="openMemory">{{ t('botOrg.group.memoryOpen') }}</button></div>
        </div>
        <div class="sc"><div class="sn">{{ t('botOrg.side.workDir') }}</div><div class="sv">{{ group?.workDir }}</div></div>
        <div class="sc"><div class="sn">{{ t('botOrg.group.notice') }}</div><div class="sv">{{ t('botOrg.group.noticeMeta') }}</div></div>
      </div>

      <div class="card">
        <div class="ch">{{ t('botOrg.group.openTopics') }}<span class="tag">{{ openTopics().length }}</span></div>
        <div v-for="tp in openTopics()" :key="tp.topicId" class="topic-row" :data-test="`topic-row-${tp.topicId}`" @click="emit('open-topic', tp)">
          <span class="dot open"></span>
          <span class="meta"><span class="tt">{{ tp.title }}</span><span class="ts">{{ tp.objective }}</span></span>
          <span class="tag open">{{ t('botOrg.topic.running') }}</span>
        </div>
        <div v-if="!openTopics().length" class="empty">{{ t('botOrg.group.noOpenTopics') }}</div>
      </div>

      <div class="card">
        <div class="ch">{{ t('botOrg.group.archivedTopics') }}<span class="tag">{{ archivedTopics().length }} · {{ t('botOrg.group.archivedMeta') }}</span></div>
        <div v-for="tp in archivedTopics()" :key="tp.topicId" class="topic-row arch" :data-test="`topic-row-archived-${tp.topicId}`" @click="emit('open-topic', tp)">
          <span class="dot"></span>
          <span class="meta"><span class="tt">{{ tp.title }}</span><span class="ts">{{ tp.objective }}</span></span>
          <span class="tag">{{ t('botOrg.topic.archivedShort') }}</span>
        </div>
        <div v-if="!archivedTopics().length" class="empty">{{ t('botOrg.group.none') }}</div>
      </div>
    </div>

    <!-- 群记忆查看/编辑覆盖层 -->
    <div v-if="memoryOpen" class="overlay" @click.self="memoryOpen = false">
      <div class="dialog" data-test="group-memory-dialog">
        <header class="dialog-header"><h2>{{ t('botOrg.side.groupMemory') }}</h2><button class="dialog-close" @click="memoryOpen = false">×</button></header>
        <div v-if="!memoryEditing" class="memory-view" data-test="group-memory-view">{{ memoryText || t('botOrg.side.noMemory') }}</div>
        <textarea v-else v-model="memoryDraft" rows="8" data-test="group-memory-edit"></textarea>
        <div v-if="memoryHint" class="hint" :class="{ error: memoryHintTone === 'error' }" data-test="group-memory-hint">{{ memoryHint }}</div>
        <div class="dialog-footer">
          <button v-if="!memoryEditing" @click="memoryEditing = true; memoryDraft = memoryText">{{ t('botOrg.side.edit') }}</button>
          <template v-else><button @click="memoryEditing = false">{{ t('botOrg.side.cancel') }}</button><button class="primary" :disabled="busy" data-test="group-memory-save" @click="saveMemory">{{ t('botOrg.side.save') }}</button></template>
        </div>
      </div>
    </div>

    <!-- 群设置覆盖层 -->
    <div v-if="setting" class="overlay" @click.self="setting = false">
      <div class="dialog">
        <header class="dialog-header"><h2>{{ t('botOrg.group.settings') }}</h2><button class="dialog-close" @click="setting = false">×</button></header>
        <label class="field"><span>{{ t('botOrg.group.notice') }}</span><textarea v-model="editNotice" rows="3"></textarea></label>
        <label class="field"><span>{{ t('botOrg.group.adminPi') }}</span><select v-model="editAdmin"><option v-for="b in piBots()" :key="b.botId" :value="b.botId">{{ b.name }}</option></select></label>
        <div class="block"><h5>{{ t('botOrg.side.members') }}<span class="tag">{{ t('botOrg.group.memberLimitAuto') }}</span></h5>
          <div class="member-grid">
            <label v-for="b in bots" :key="b.botId" class="member-check"><input type="checkbox" :checked="editMembers.includes(b.botId)" :disabled="b.botId === editAdmin" @change="editMembers.includes(b.botId) ? editMembers = editMembers.filter(x => x !== b.botId) : editMembers = [...editMembers, b.botId]" /><span>{{ b.name }}</span></label>
          </div>
        </div>
        <div class="dialog-footer"><button class="danger" :disabled="busy" @click="removeGroup">{{ t('botOrg.group.delete') }}</button><span class="spacer"></span><button @click="setting = false">{{ t('botOrg.side.cancel') }}</button><button class="primary" :disabled="busy" @click="saveSetting">{{ t('botOrg.side.save') }}</button></div>
      </div>
    </div>

    <!-- 新建话题覆盖层 -->
    <div v-if="creatingTopic" class="overlay" @click.self="creatingTopic = false">
      <div class="dialog">
        <header class="dialog-header"><h2>{{ t('botOrg.group.newTopic') }}</h2><button class="dialog-close" @click="creatingTopic = false">×</button></header>
        <label class="field"><span>{{ t('botOrg.group.topicTitle') }}</span><input v-model="topicTitle" data-test="topic-title" /></label>
        <label class="field"><span>{{ t('botOrg.group.topicObjective') }}</span><textarea v-model="topicObjective" rows="2" data-test="topic-objective"></textarea></label>
        <p class="sub">{{ t('botOrg.group.topicHint') }}</p>
        <div class="dialog-footer"><button @click="creatingTopic = false">{{ t('botOrg.side.cancel') }}</button><button class="primary" :disabled="busy" data-test="topic-create-submit" @click="submitTopic">{{ t('botOrg.group.topicStart') }}</button></div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.group-page { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.topbar { display: flex; align-items: center; gap: 10px; padding: 10px 14px; border-bottom: 1px solid var(--border); }
.topbar .back { border: none; background: none; color: var(--muted-foreground); cursor: pointer; font-size: 12px; }
.topbar .nm { font-size: 14px; font-weight: 600; }
.topbar .tag { font-size: 10.5px; color: var(--muted-foreground); }
.topbar .spacer, .dialog-footer .spacer { flex: 1; }
.topbar button, .dialog-footer button { border: 1px solid var(--border); background: var(--card); color: var(--foreground); border-radius: var(--radius-sm); padding: 4px 12px; cursor: pointer; font-size: 11.5px; }
.body { flex: 1; overflow-y: auto; padding: 14px; display: flex; flex-direction: column; gap: 12px; }
.card { background: var(--card); border: 1px solid var(--border); border-radius: var(--radius-lg); padding: 12px; }
.ch { display: flex; align-items: center; gap: 8px; font-size: 12px; font-weight: 600; margin-bottom: 8px; }
.tag { font-size: 10px; font-weight: 400; color: var(--muted-foreground); border: 1px solid var(--border); border-radius: 999px; padding: 1px 6px; }
.tag.admin, .tag.open { color: var(--brand-accent); }
.announce .txt { font-size: 12px; line-height: 1.6; white-space: pre-wrap; }
.members { display: flex; gap: 8px; flex-wrap: wrap; }
.member { display: flex; align-items: center; gap: 5px; font-size: 11.5px; }
.mname { font-weight: 500; }
.mrole { font-size: 10.5px; color: var(--muted-foreground); }
.avatar { width: 22px; height: 22px; border-radius: 50%; background: var(--brand); color: #fff; font-size: 10px; display: inline-flex; align-items: center; justify-content: center; }
.share { display: flex; gap: 16px; }
.sc { flex: 1; }
.sn { font-size: 10.5px; color: var(--muted-foreground); }
.sv { font-size: 12px; margin-top: 2px; display: flex; align-items: center; gap: 6px; }
.link { border: none; background: none; color: var(--brand-accent); cursor: pointer; font-size: 11px; padding: 0; }
.topic-row { display: flex; align-items: center; gap: 10px; padding: 8px 6px; border-top: 1px solid var(--border); cursor: pointer; }
.topic-row:hover { background: var(--accent); }
.topic-row.arch { opacity: 0.7; }
.dot { width: 8px; height: 8px; border-radius: 50%; background: var(--muted-foreground); flex: none; }
.dot.open { background: var(--brand-accent); }
.meta { display: flex; flex-direction: column; min-width: 0; flex: 1; }
.tt { font-size: 12px; }
.ts { font-size: 10.5px; color: var(--muted-foreground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.empty { font-size: 11px; color: var(--muted-foreground); padding: 6px; }
.hint { margin: 8px 14px 0; font-size: 11px; }
.hint.error { color: var(--destructive); }
.overlay { position: fixed; inset: 0; background: var(--overlay); z-index: 2000; display: flex; align-items: center; justify-content: center; }
.dialog { width: 440px; max-width: calc(100vw - 48px); max-height: 86vh; overflow-y: auto; background: var(--card); border: 1px solid var(--border); border-radius: var(--radius-xl); padding: 18px 20px; }
.dialog-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
.dialog-header h2 { margin: 0; font-size: 15px; }
.dialog-close { border: none; background: none; font-size: 20px; cursor: pointer; color: var(--muted-foreground); }
.sub { font-size: 11px; color: var(--muted-foreground); }
.field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 10px; font-size: 11px; color: var(--muted-foreground); }
.field input, .field textarea, .field select { width: 100%; box-sizing: border-box; background: var(--card); color: var(--foreground); border: 1px solid var(--input); border-radius: var(--radius-md); padding: 6px 8px; font: inherit; resize: vertical; }
.block h5 { font-size: 12px; display: flex; gap: 8px; align-items: center; margin: 0 0 6px; }
.member-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.member-check { display: flex; align-items: center; gap: 6px; font-size: 11.5px; }
.dialog-footer { display: flex; align-items: center; gap: 8px; margin-top: 16px; }
.dialog-footer button.primary { background: var(--brand); color: var(--brand-foreground); border-color: var(--brand); }
.dialog-footer button.danger { color: var(--destructive); }
.memory-view { white-space: pre-wrap; word-break: break-word; font-size: 11.5px; line-height: 1.55; background: var(--card); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 8px; max-height: 260px; overflow-y: auto; }
.dialog textarea { width: 100%; box-sizing: border-box; background: var(--card); color: var(--foreground); border: 1px solid var(--input); border-radius: var(--radius-md); padding: 6px 8px; font: inherit; resize: vertical; }
</style>
