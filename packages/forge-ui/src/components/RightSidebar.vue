<script setup lang="ts">
/**
 * 可收起右侧栏（FORGE-010 / P3b，契约 §2.4/§3.6.4）。
 *
 * 每个会话都有，三类形态：
 * - topic：全部成员（头像+名字+状态占位）+ 群共享（群记忆/公告/工作目录）
 * - bot：Bot 信息 + 私有记忆（查看/编辑）
 * - plain：项目/引擎/上下文摘要
 *
 * 开合状态由父级传入并持久化（localStorage 在 App 层做）；切换 sessionId 时按当前
 * session 重新加载记忆，用请求序号防旧请求回写串数据（任务卡 §5）。
 * 不新增 v-html；归档只读会话禁用编辑（服务端 1007 兜底）。
 */
import { ref, watch, onMounted, type PropType } from 'vue';
import {
  readMemory,
  writeMemory,
  getBotMemory,
  saveBotMemory,
  getGroupMemory,
  saveGroupMemory,
  errorMessage,
  type BotRecord,
  type GroupRecord,
  type TopicRecord,
  type MemoryRead,
} from '../botOrgApi';

type SideKind = 'topic' | 'bot' | 'plain';

const props = defineProps({
  kind: { type: String as PropType<SideKind>, required: true },
  sessionId: { type: String, default: '' },
  readOnly: { type: Boolean, default: false },
  bot: { type: Object as PropType<BotRecord | null>, default: null },
  group: { type: Object as PropType<GroupRecord | null>, default: null },
  topic: { type: Object as PropType<TopicRecord | null>, default: null },
  members: { type: Array as PropType<BotRecord[]>, default: () => [] },
  projectName: { type: String, default: '' },
  engineLabel: { type: String, default: '' },
});

const emit = defineEmits<{ (e: 'open-bot-settings', botId: string): void }>();

const memoryText = ref('');
const memoryMtime = ref<number | null>(null);
const editing = ref(false);
const draft = ref('');
const busy = ref(false);
const hint = ref('');
const hintTone = ref<'normal' | 'error'>('normal');
let seq = 0;

/** 按当前会话/作用域重新加载记忆（带请求序号防串数据） */
async function loadMemory(): Promise<void> {
  const mine = ++seq;
  editing.value = false;
  hint.value = '';
  memoryText.value = '';
  memoryMtime.value = null;
  let res;
  if (props.kind === 'bot' && props.bot) {
    res = await getBotMemory(props.bot.botId);
  } else if (props.kind === 'topic' && props.group) {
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
  } else if (props.kind === 'topic' && props.group) {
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
    hint.value = '已保存';
  } else {
    hintTone.value = 'error';
    hint.value = res.message;
    if (res.code === 1009) hint.value = '文件已被改过，请重读后再保存';
  }
}

onMounted(() => void loadMemory());
watch(
  () => [props.kind, props.sessionId, props.bot?.botId, props.group?.groupId] as const,
  () => void loadMemory(),
);

defineExpose({ reload: loadMemory });
</script>

<template>
  <aside class="right-sidebar" data-test="right-sidebar">
    <!-- 群话题：成员 + 群共享 -->
    <template v-if="kind === 'topic'">
      <div class="side-sh">成员<span class="cnt">{{ members.length }}</span></div>
      <div class="member-list" data-test="side-members">
        <div v-for="m in members" :key="m.botId" class="member-row">
          <span class="avatar" :style="m.color ? { background: m.color } : undefined">{{ m.name.slice(0, 1) }}</span>
          <span class="mname">{{ m.name }}</span>
          <span class="mstate" :class="{ admin: m.botId === group?.adminBotId }">
            {{ m.botId === group?.adminBotId ? '管理员' : '待命' }}
          </span>
        </div>
      </div>
      <div class="side-sh">群共享</div>
      <div class="kv"><span>群记忆</span><b data-test="side-mem-count">查看 / 编辑（下方）</b></div>
      <div class="kv"><span>工作目录</span><b :title="group?.workDir">{{ group?.workDir }}</b></div>
      <div class="notice">{{ group?.notice }}</div>
    </template>

    <!-- Bot 单聊：Bot 信息 + 私有记忆 -->
    <template v-else-if="kind === 'bot'">
      <div class="side-sh">Bot</div>
      <div class="member-row">
        <span class="avatar lg" :style="bot?.color ? { background: bot.color } : undefined">{{ bot?.name.slice(0, 1) }}</span>
        <span class="mname">{{ bot?.name }}</span>
      </div>
      <div class="kv"><span>角色</span><b>{{ bot?.role }}</b></div>
      <div class="kv"><span>引擎</span><b>{{ bot?.engine }}</b></div>
      <div class="kv"><span>模型</span><b>{{ bot?.model || '跟随引擎默认' }}</b></div>
      <button class="side-btn" @click="emit('open-bot-settings', bot!.botId)">Bot 设置</button>
    </template>

    <!-- 普通会话：项目 / 引擎 / 上下文摘要 -->
    <template v-else>
      <div class="side-sh">会话</div>
      <div class="kv"><span>项目</span><b>{{ projectName || '自由对话' }}</b></div>
      <div class="kv"><span>引擎</span><b>{{ engineLabel || 'pi' }}</b></div>
      <div class="side-sh">上下文</div>
      <div class="notice">普通会话：引擎在创建时选定，之后不提供更换入口；上下文不带任何 Bot 的私有记忆。</div>
    </template>

    <!-- 记忆查看/编辑（三类会话都有；群话题显示群记忆，Bot 显示私有记忆，普通显示 user 记忆） -->
    <div class="side-sh">记忆<span class="cnt">{{ memoryText ? '已加载' : '空' }}</span></div>
    <div v-if="!editing" class="memory-view" data-test="side-memory">{{ memoryText || '（空）' }}</div>
    <template v-else>
      <textarea v-model="draft" class="memory-input" rows="6" data-test="side-memory-edit" :disabled="busy"></textarea>
    </template>
    <div v-if="hint" class="hint" :class="{ error: hintTone === 'error' }" data-test="side-hint">{{ hint }}</div>
    <div class="side-actions">
      <button v-if="!editing" class="side-btn" :disabled="readOnly" data-test="side-memory-edit-btn" @click="startEdit">编辑</button>
      <template v-else>
        <button class="side-btn" :disabled="busy" @click="editing = false">取消</button>
        <button class="side-btn primary" :disabled="busy" data-test="side-memory-save" @click="save">保存</button>
      </template>
      <button v-if="hintTone === 'error'" class="side-btn" @click="loadMemory">重读</button>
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
.kv { display: flex; align-items: baseline; gap: 8px; font-size: 11.5px; }
.kv span { color: var(--muted-foreground); flex: none; }
.kv b { font-weight: 500; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.notice {
  font-size: 11px; color: var(--muted-foreground); line-height: 1.45;
  background: var(--card); border: 1px solid var(--border);
  border-radius: var(--radius-md); padding: 6px 8px;
}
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
