<script setup lang="ts">
/**
 * 可收起右侧栏（FORGE-010 / P3b，契约 §2.4/§3.6.4）。
 *
 * 每个会话都有，三类形态：
 * - group-topic：群成员（来自 group/getGroup，不是全量 Bot）+ 群共享（群记忆条数/公告/工作目录）
 * - bot：Bot 信息 + 指令 + 私有记忆（查看/编辑）
 * - plain：项目/引擎/上下文用量（conversation/getContextUsage 真实数据）
 *
 * 开合状态由父级传入并持久化（localStorage 在 App 层做）；切换 sessionId 时按当前
 * session 重新加载记忆，用请求序号防旧请求回写串数据（任务卡 §5）。
 * 不新增 v-html；归档只读会话禁用编辑（服务端 1007 兜底）。
 */
import { ref, computed, watch, onMounted, type PropType } from 'vue';
import { useI18n } from '../i18n/index.ts';
import {
  invoke,
  readMemory,
  writeMemory,
  getBotMemory,
  saveBotMemory,
  getGroupMemory,
  saveGroupMemory,
  type BotRecord,
  type GroupRecord,
  type TopicRecord,
  type MemoryRead,
} from '../botOrgApi';

type SideKind = 'group-topic' | 'bot' | 'plain';

const { t } = useI18n();

const props = defineProps({
  kind: { type: String as PropType<SideKind>, required: true },
  sessionId: { type: String, default: '' },
  readOnly: { type: Boolean, default: false },
  bot: { type: Object as PropType<BotRecord | null>, default: null },
  group: { type: Object as PropType<GroupRecord | null>, default: null },
  topic: { type: Object as PropType<TopicRecord | null>, default: null },
  members: { type: Array as PropType<BotRecord[]>, default: () => [] },
  /** 成员最新运行状态（P4b：botId → status）；缺省 = 待命 */
  memberStatuses: {
    type: Object as PropType<Record<string, { status: 'queued' | 'running' | 'completed' | 'failed' | 'stopped'; description?: string }>>,
    default: () => ({}),
  },
  projectName: { type: String, default: '' },
  engineLabel: { type: String, default: '' },
});

const emit = defineEmits<{
  (e: 'open-bot-settings', botId: string): void;
  /** 收起右栏：开合状态由父级维护（localStorage 持久） */
  (e: 'collapse'): void;
}>();

const memoryText = ref('');
const memoryMtime = ref<number | null>(null);
const editing = ref(false);
const draft = ref('');
const busy = ref(false);
const hint = ref('');
const hintTone = ref<'normal' | 'error'>('normal');
let seq = 0;

/** 上下文用量（普通会话）：真实数据，不再写静态说明句 */
interface ContextUsage {
  tokens: number | null;
  contextWindow: number;
  percent: number | null;
}
const usage = ref<ContextUsage | null>(null);
const usageLoaded = ref(false);

/** 记忆按行计数（群话题右栏展示群记忆条数） */
const memoryCount = computed(() => {
  const text = memoryText.value.trim();
  return text ? text.split('\n').filter((l) => l.trim()).length : 0;
});
/** 成员状态词（P4b）：无运行记录 = 待命；管理员固定「管理员」由模板处理 */
function memberState(botId: string): string {
  const run = props.memberStatuses[botId];
  if (run === undefined) return t('botOrg.side.standby');
  return t(`botOrg.member.${run.status}`);
}
const usagePercent = computed(() => {
  if (usage.value?.percent == null) return null;
  return Math.round(usage.value.percent * 10) / 10;
});

/** 按当前会话/作用域重新加载记忆（带请求序号防串数据） */
async function loadMemory(): Promise<void> {
  const mine = ++seq;
  editing.value = false;
  hint.value = '';
  // 重读成功后错误态必须复位，否则「重读」按钮一直挂着
  hintTone.value = 'normal';
  memoryText.value = '';
  memoryMtime.value = null;
  let res;
  if (props.kind === 'bot' && props.bot) {
    res = await getBotMemory(props.bot.botId);
  } else if (props.kind === 'group-topic' && props.group) {
    res = await getGroupMemory(props.group.groupId);
  } else if (props.sessionId) {
    res = await readMemory(props.sessionId);
  } else {
    return;
  }
  if (mine !== seq) return; // 会话已切换，丢弃旧响应
  if (res.ok) {
    memoryText.value = res.data?.text ?? '';
    memoryMtime.value = res.data?.mtime ?? null;
  } else {
    hintTone.value = 'error';
    hint.value = res.message;
  }
}

async function loadUsage(): Promise<void> {
  usage.value = null;
  usageLoaded.value = false;
  if (props.kind !== 'plain' || !props.sessionId) return;
  const res = await invoke<{ usage: ContextUsage | null }>('conversation/getContextUsage', { sessionId: props.sessionId });
  if (res.ok) usage.value = res.data?.usage ?? null;
  usageLoaded.value = true;
}

function startEdit(): void {
  if (props.readOnly) return;
  draft.value = memoryText.value;
  editing.value = true;
  hint.value = '';
}

async function save(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  hint.value = '';
  let res;
  if (props.kind === 'bot' && props.bot) {
    res = await saveBotMemory(props.bot.botId, draft.value, memoryMtime.value);
  } else if (props.kind === 'group-topic' && props.group) {
    res = await saveGroupMemory(props.group.groupId, draft.value, memoryMtime.value);
  } else {
    res = await writeMemory(props.sessionId, draft.value, memoryMtime.value);
  }
  busy.value = false;
  if (res.ok) {
    memoryText.value = res.data?.text ?? '';
    memoryMtime.value = res.data?.mtime ?? null;
    editing.value = false;
    hintTone.value = 'normal';
    hint.value = t('botOrg.side.saved');
  } else {
    hintTone.value = 'error';
    hint.value = res.code === 1009 ? t('botOrg.side.mtimeConflict') : res.message;
  }
}

onMounted(() => { void loadMemory(); void loadUsage(); });
watch(
  () => [props.kind, props.sessionId, props.bot?.botId, props.group?.groupId] as const,
  () => { void loadMemory(); void loadUsage(); },
);

defineExpose({ reload: loadMemory });
</script>

<template>
  <aside class="right-sidebar" data-test="right-sidebar" :data-kind="kind">
    <div class="side-top">
      <span class="side-title">{{ t('botOrg.side.title') }}</span>
      <button class="side-collapse" data-test="side-collapse" :aria-label="t('botOrg.side.collapse')" @click="emit('collapse')">×</button>
    </div>
    <!-- 群话题：成员 + 群共享 -->
    <template v-if="kind === 'group-topic'">
      <div class="side-sh">{{ t('botOrg.side.members') }}<span class="cnt">{{ members.length }}</span></div>
      <div class="member-list" data-test="side-members">
        <div
          v-for="m in members"
          :key="m.botId"
          class="member-row"
          :data-test="`side-member-${m.botId}`"
          :data-status="m.botId === group?.adminBotId ? 'admin' : (memberStatuses[m.botId]?.status ?? 'standby')"
        >
          <span class="avatar" :style="m.color ? { background: m.color } : undefined">{{ m.name.slice(0, 1) }}</span>
          <span class="mname">{{ m.name }}</span>
          <span
            class="mstate"
            :class="{ admin: m.botId === group?.adminBotId, [`st-${memberStatuses[m.botId]?.status ?? 'standby'}`]: true }"
            :data-status="m.botId === group?.adminBotId ? 'admin' : (memberStatuses[m.botId]?.status ?? 'standby')"
          >
            {{ m.botId === group?.adminBotId ? t('botOrg.side.admin') : memberState(m.botId) }}
          </span>
        </div>
      </div>
      <div class="side-sh">{{ t('botOrg.side.groupShared') }}</div>
      <div class="kv"><span>{{ t('botOrg.side.status') }}</span><b data-test="side-topic-state">{{ readOnly ? t('botOrg.topic.archived') : t('botOrg.topic.running') }}</b></div>
      <div class="kv"><span>{{ t('botOrg.side.groupMemory') }}</span><b data-test="side-mem-count">{{ t('botOrg.side.memoryCount', { count: memoryCount }) }}</b></div>
      <div class="kv"><span>{{ t('botOrg.side.workDir') }}</span><b :title="group?.workDir">{{ group?.workDir }}</b></div>
      <div class="notice">{{ group?.notice }}</div>
    </template>

    <!-- Bot 单聊：Bot 信息 + 指令 + 私有记忆 -->
    <template v-else-if="kind === 'bot'">
      <div class="side-sh">Bot</div>
      <div class="member-row">
        <span class="avatar lg" :style="bot?.color ? { background: bot.color } : undefined">{{ bot?.name.slice(0, 1) }}</span>
        <span class="mname">{{ bot?.name }}</span>
      </div>
      <div class="kv"><span>{{ t('botOrg.side.role') }}</span><b>{{ bot?.role }}</b></div>
      <div class="kv"><span>{{ t('botOrg.side.botEngine') }}</span><b data-test="side-bot-engine">{{ bot?.engine }}</b></div>
      <div class="kv"><span>{{ t('botOrg.side.sessionEngine') }}</span><b data-test="side-session-engine">{{ engineLabel || 'pi' }}</b></div>
      <div class="kv"><span>{{ t('botOrg.side.model') }}</span><b>{{ bot?.model || t('botOrg.side.followEngine') }}</b></div>
      <div class="side-sh">{{ t('botOrg.side.instructions') }}</div>
      <div class="notice" data-test="side-instructions">{{ bot?.instructions || t('botOrg.side.noInstructions') }}</div>
      <button class="side-btn" @click="emit('open-bot-settings', bot!.botId)">{{ t('botOrg.side.botSettings') }}</button>
    </template>

    <!-- 普通会话：项目 / 引擎 / 上下文用量 -->
    <template v-else>
      <div class="side-sh">{{ t('botOrg.side.session') }}</div>
      <div class="kv"><span>{{ t('botOrg.side.project') }}</span><b>{{ projectName || t('botOrg.side.freeChat') }}</b></div>
      <div class="kv"><span>{{ t('botOrg.side.engine') }}</span><b>{{ engineLabel || 'pi' }}</b></div>
      <div class="side-sh">{{ t('botOrg.side.context') }}</div>
      <template v-if="usage">
        <div class="kv"><span>{{ t('botOrg.side.contextTokens') }}</span><b data-test="side-context-tokens">{{ usage.tokens ?? '—' }}</b></div>
        <div class="kv"><span>{{ t('botOrg.side.contextWindow') }}</span><b>{{ usage.contextWindow }}</b></div>
        <div class="kv"><span>{{ t('botOrg.side.contextPercent') }}</span><b>{{ usagePercent == null ? '—' : usagePercent + '%' }}</b></div>
        <div class="usage-bar"><i :style="{ width: Math.min(100, usagePercent ?? 0) + '%' }"></i></div>
      </template>
      <div v-else-if="usageLoaded" class="notice" data-test="side-context-empty">{{ t('botOrg.side.contextUnavailable') }}</div>
    </template>

    <!-- 记忆查看/编辑（三类会话都有；群话题显示群记忆，Bot 显示私有记忆，普通显示 user 记忆） -->
    <div class="side-sh">{{ t('botOrg.side.memory') }}<span class="cnt">{{ memoryText ? t('botOrg.side.loaded') : t('botOrg.side.empty') }}</span></div>
    <div v-if="!editing" class="memory-view" data-test="side-memory">{{ memoryText || t('botOrg.side.noMemory') }}</div>
    <template v-else>
      <textarea v-model="draft" class="memory-input" rows="6" data-test="side-memory-edit" :disabled="busy"></textarea>
    </template>
    <div v-if="hint" class="hint" :class="{ error: hintTone === 'error' }" data-test="side-hint">{{ hint }}</div>
    <div class="side-actions">
      <button v-if="!editing" class="side-btn" :disabled="readOnly" data-test="side-memory-edit-btn" @click="startEdit">{{ t('botOrg.side.edit') }}</button>
      <template v-else>
        <button class="side-btn" :disabled="busy" @click="editing = false">{{ t('botOrg.side.cancel') }}</button>
        <button class="side-btn primary" :disabled="busy" data-test="side-memory-save" @click="save">{{ t('botOrg.side.save') }}</button>
      </template>
      <button v-if="hintTone === 'error'" class="side-btn" data-test="side-reload" @click="loadMemory">{{ t('botOrg.side.readAgain') }}</button>
    </div>
  </aside>
</template>

<style scoped>
.right-sidebar {
  width: 240px;
  flex: none;
  border-left: 1px solid var(--border);
  background: color-mix(in oklab, var(--muted) 14%, var(--card));
  overflow-y: auto;
  padding: 10px 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 7px;
  font-size: 11.5px;
}
.side-top { display: flex; align-items: center; }
.side-title { font-size: 11px; font-weight: 600; color: var(--muted-foreground); }
.side-collapse {
  margin-left: auto; border: 1px solid var(--border); background: var(--card); color: var(--foreground);
  border-radius: var(--radius-sm); width: 20px; height: 20px; line-height: 1; cursor: pointer; font-size: 12px;
}
.side-sh {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  font-weight: 600;
  color: var(--muted-foreground);
  margin-top: 3px;
}
.side-sh .cnt { margin-left: auto; font-weight: 400; }
.member-list { display: flex; flex-direction: column; gap: 4px; }
.member-row { display: flex; align-items: center; gap: 7px; min-width: 0; }
.avatar {
  width: 22px; height: 22px; flex: none; border-radius: 50%;
  background: var(--brand); color: #fff; font-size: 10px;
  display: inline-flex; align-items: center; justify-content: center;
}
.avatar.lg { width: 28px; height: 28px; font-size: 12px; }
.mname { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mstate { margin-left: auto; color: var(--muted-foreground); font-size: 10px; flex: none; }
.mstate.admin { color: var(--brand-accent); }
.mstate.st-running { color: var(--brand-accent); }
.mstate.st-queued { color: #d97706; }
.mstate.st-completed { color: #16a34a; }
.mstate.st-failed { color: var(--destructive); }
.kv { display: flex; align-items: baseline; gap: 8px; font-size: 11.5px; }
.kv span { color: var(--muted-foreground); flex: none; }
.kv b { font-weight: 500; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.notice {
  font-size: 11px; color: var(--muted-foreground); line-height: 1.45;
  background: var(--card); border: 1px solid var(--border);
  border-radius: var(--radius-md); padding: 6px 8px;
}
.usage-bar { height: 4px; border-radius: 999px; background: var(--muted); overflow: hidden; }
.usage-bar i { display: block; height: 100%; background: var(--brand-accent); }
.memory-view {
  white-space: pre-wrap; word-break: break-word; line-height: 1.55;
  background: var(--card); border: 1px solid var(--border);
  border-radius: var(--radius-md); padding: 6px 8px; max-height: 180px; overflow-y: auto;
}
.memory-input {
  width: 100%; box-sizing: border-box; resize: vertical;
  background: var(--card); color: var(--foreground);
  border: 1px solid var(--input); border-radius: var(--radius-md);
  padding: 6px 8px; font: inherit; line-height: 1.5;
}
.hint { font-size: 10.5px; color: var(--muted-foreground); }
.hint.error { color: var(--destructive); }
.side-actions { display: flex; gap: 6px; margin-top: 2px; flex-wrap: wrap; }
.side-btn {
  border: 1px solid var(--border); background: var(--card); color: var(--foreground);
  border-radius: var(--radius-sm); padding: 3px 9px; font-size: 11px; cursor: pointer;
}
.side-btn:hover:not(:disabled) { background: var(--accent); }
.side-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.side-btn.primary { background: var(--brand); color: var(--brand-foreground); border-color: var(--brand); }
</style>
