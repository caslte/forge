<script setup lang="ts">
/**
 * 群页（FORGE-010 / P3b，契约 §2.1/§3.5）。
 * 群名/公告、成员（管理员标记）、共享区（群记忆/公告/工作目录）、话题列表（进行中/已归档只读）、
 * 「开始一个任务」= 新建话题、群设置（改公告/换管理员/加移成员，1011 边界）、删除群（确认弹窗说明后果）。
 * 本轮不调用 topic/archiveTopic（P5），已归档话题只读展示。
 */
import { ref, watch, type PropType } from 'vue';
import {
  getGroup,
  updateGroup,
  deleteGroup,
  createTopic,
  listTopics,
  getGroupMemory,
  errorMessage,
  type GroupRecord,
  type BotRecord,
  type TopicRecord,
} from '../botOrgApi';

const props = defineProps({
  groupId: { type: String, required: true },
  bots: { type: Array as PropType<BotRecord[]>, default: () => [] },
});
const emit = defineEmits<{
  (e: 'open-topic', topic: TopicRecord): void;
  (e: 'back'): void;
  (e: 'toast', message: string): void;
  (e: 'changed'): void;
}>();

const group = ref<GroupRecord | null>(null);
const members = ref<BotRecord[]>([]);
const topics = ref<TopicRecord[]>([]);
const memoryCount = ref(0);
const hint = ref('');
const hintTone = ref<'normal' | 'error'>('normal');
const busy = ref(false);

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

async function load(): Promise<void> {
  hint.value = '';
  const [g, t] = await Promise.all([getGroup(props.groupId), listTopics(props.groupId)]);
  if (g.ok) {
    group.value = g.data.group;
    members.value = g.data.members;
    editNotice.value = g.data.group.notice;
    editAdmin.value = g.data.group.adminBotId;
    editMembers.value = g.data.memberRecords.map((m) => m.botId);
  } else {
    hintTone.value = 'error';
    hint.value = g.message;
  }
  if (t.ok) topics.value = t.data.topics;
  const mem = await getGroupMemory(props.groupId);
  if (mem.ok) {
    const text = mem.data?.text ?? '';
    memoryCount.value = text.trim() ? text.split('\n').filter((l) => l.trim()).length : 0;
  }
}

watch(() => props.groupId, () => void load(), { immediate: true });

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
    members: editMembers.value,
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
  if (!window.confirm(`删除群「${group.value.name}」？群内话题与会话将归档为只读，群记忆文件保留。`)) return;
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
  if (!topicTitle.value.trim()) { hintTone.value = 'error'; hint.value = '话题标题不能为空'; return; }
  busy.value = true;
  const res = await createTopic({
    groupId: props.groupId,
    title: topicTitle.value.trim(),
    objective: topicObjective.value,
    participants: editMembers.value,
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
</script>

<template>
  <div class="group-page" data-test="group-page">
    <div class="topbar">
      <button class="back" @click="emit('back')">← 返回</button>
      <span class="nm" data-test="group-name">{{ group?.name || '加载中…' }}</span>
      <span class="tag">{{ members.length }} 位成员</span>
      <span class="tag">{{ group?.workDir }}</span>
      <span class="spacer"></span>
      <button data-test="group-new-topic" @click="startTopic">开始一个任务</button>
      <button @click="startSetting">管理成员</button>
    </div>

    <div v-if="hint" class="hint" :class="{ error: hintTone === 'error' }" data-test="group-hint">{{ hint }}</div>

    <div class="body">
      <div class="card announce" data-test="group-announce">
        <div class="ch">群公告<span class="tag">管理员 {{ group?.adminBotId }}</span></div>
        <div class="txt">{{ group?.notice }}</div>
      </div>

      <div class="card">
        <div class="ch">成员<span class="tag">上限 12</span></div>
        <div class="members">
          <span v-for="m in members" :key="m.botId" class="member">
            <span class="avatar" :style="m.color ? { background: m.color } : undefined">{{ m.name.slice(0, 1) }}</span>
            <span>{{ m.name }}</span>
            <span v-if="m.botId === group?.adminBotId" class="tag admin">管理员</span>
          </span>
        </div>
      </div>

      <div class="card share">
        <div class="sc"><div class="sn">群记忆</div><div class="sv">{{ memoryCount }} 条</div></div>
        <div class="sc"><div class="sn">工作目录</div><div class="sv">{{ group?.workDir }}</div></div>
        <div class="sc"><div class="sn">公告</div><div class="sv">≤2000 字 · 注入每轮</div></div>
      </div>

      <div class="card">
        <div class="ch">进行中的话题<span class="tag">{{ openTopics().length }} 个</span></div>
        <div v-for="t in openTopics()" :key="t.topicId" class="topic-row" :data-test="`topic-row-${t.topicId}`" @click="emit('open-topic', t)">
          <span class="dot open"></span>
          <span class="meta"><span class="tt">{{ t.title }}</span><span class="ts">{{ t.objective }}</span></span>
          <span class="tag open">进行中</span>
        </div>
        <div v-if="!openTopics().length" class="empty">还没有进行中的话题</div>
      </div>

      <div class="card">
        <div class="ch">已归档<span class="tag">{{ archivedTopics().length }} 个 · 只读，不进入后续上下文</span></div>
        <div v-for="t in archivedTopics()" :key="t.topicId" class="topic-row arch" :data-test="`topic-row-archived-${t.topicId}`" @click="emit('open-topic', t)">
          <span class="dot"></span>
          <span class="meta"><span class="tt">{{ t.title }}</span><span class="ts">{{ t.objective }}</span></span>
          <span class="tag">已归档</span>
        </div>
        <div v-if="!archivedTopics().length" class="empty">无</div>
      </div>
    </div>

    <!-- 群设置覆盖层 -->
    <div v-if="setting" class="overlay" @click.self="setting = false">
      <div class="dialog">
        <header class="dialog-header"><h2>群设置</h2><button class="dialog-close" @click="setting = false">×</button></header>
        <label class="field"><span>公告</span><textarea v-model="editNotice" rows="3"></textarea></label>
        <label class="field"><span>管理员（pi 引擎）</span><select v-model="editAdmin"><option v-for="b in piBots()" :key="b.botId" :value="b.botId">{{ b.name }}</option></select></label>
        <div class="block"><h5>成员<span class="tag">≤12，管理员自动计入</span></h5>
          <div class="member-grid">
            <label v-for="b in bots" :key="b.botId" class="member-check"><input type="checkbox" :checked="editMembers.includes(b.botId)" :disabled="b.botId === editAdmin" @change="editMembers.includes(b.botId) ? editMembers = editMembers.filter(x => x !== b.botId) : editMembers = [...editMembers, b.botId]" /><span>{{ b.name }}</span></label>
          </div>
        </div>
        <div class="dialog-footer"><button class="danger" :disabled="busy" @click="removeGroup">删除群</button><span class="spacer"></span><button @click="setting = false">取消</button><button class="primary" :disabled="busy" @click="saveSetting">保存</button></div>
      </div>
    </div>

    <!-- 新建话题覆盖层 -->
    <div v-if="creatingTopic" class="overlay" @click.self="creatingTopic = false">
      <div class="dialog">
        <header class="dialog-header"><h2>开始一个任务</h2><button class="dialog-close" @click="creatingTopic = false">×</button></header>
        <label class="field"><span>话题标题</span><input v-model="topicTitle" data-test="topic-title" /></label>
        <label class="field"><span>目标</span><textarea v-model="topicObjective" rows="2" data-test="topic-objective"></textarea></label>
        <p class="sub">参与者默认全员；本轮发消息走管理员会话，派活在 P4 接入。</p>
        <div class="dialog-footer"><button @click="creatingTopic = false">取消</button><button class="primary" :disabled="busy" data-test="topic-create-submit" @click="submitTopic">开始</button></div>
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
.avatar { width: 22px; height: 22px; border-radius: 50%; background: var(--brand); color: #fff; font-size: 10px; display: inline-flex; align-items: center; justify-content: center; }
.share { display: flex; gap: 16px; }
.sc { flex: 1; }
.sn { font-size: 10.5px; color: var(--muted-foreground); }
.sv { font-size: 12px; margin-top: 2px; }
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
</style>
