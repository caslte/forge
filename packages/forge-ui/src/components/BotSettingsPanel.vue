<script setup lang="ts">
/**
 * Bot 设置面板（FORGE-010 / P3b，契约 §2.1）。
 * 新建/编辑/删除 Bot、改引擎提示（对之后新建的会话生效，已有会话不变）、私有记忆查看编辑。
 * 错误码中文提示（1003 重名 / 1002 管理员拒绝「请先移交管理员」），不弹裸码。
 */
import { ref, watch, type PropType } from 'vue';
import {
  createBot,
  updateBot,
  deleteBot,
  getBotMemory,
  saveBotMemory,
  errorMessage,
  type BotRecord,
  type AgentOption,
} from '../botOrgApi';

const props = defineProps({
  bots: { type: Array as PropType<BotRecord[]>, default: () => [] },
  selectedId: { type: String, default: '' },
  engines: { type: Array as PropType<AgentOption[]>, default: () => [] },
});

const emit = defineEmits<{
  (e: 'changed'): void;
  (e: 'open-chat', botId: string): void;
  (e: 'toast', message: string): void;
}>();

const creating = ref(false);
const name = ref('');
const role = ref('');
const color = ref('#3f8f7a');
const engine = ref('pi');
const instructions = ref('');
const workDir = ref('');
const hint = ref('');
const hintTone = ref<'normal' | 'error'>('normal');
const engineNote = ref('');
const busy = ref(false);
const current = ref<BotRecord | null>(null);
const memoryText = ref('');
const memoryMtime = ref<number | null>(null);
const memoryEditing = ref(false);
const memoryDraft = ref('');
let memSeq = 0;

const COLORS = ['#3f8f7a', '#4a6fa5', '#a5744a', '#8a6aa8', '#a85050'];
const availableEngines = () => props.engines.filter((e) => e.available);

function selectBot(botId: string): void {
  creating.value = false;
  const bot = props.bots.find((b) => b.botId === botId) ?? null;
  current.value = bot;
  if (bot) {
    name.value = bot.name;
    role.value = bot.role ?? '';
    color.value = bot.color ?? COLORS[0]!;
    engine.value = bot.engine;
    instructions.value = bot.instructions ?? '';
    workDir.value = bot.workDir ?? '';
    engineNote.value = '';
    void loadMemory(bot.botId);
  }
}

function startCreate(): void {
  creating.value = true;
  current.value = null;
  name.value = '';
  role.value = '';
  color.value = COLORS[0]!;
  engine.value = 'pi';
  instructions.value = '';
  workDir.value = '';
  hint.value = '';
  engineNote.value = '';
}

async function loadMemory(botId: string): Promise<void> {
  const mine = ++memSeq;
  memoryEditing.value = false;
  memoryText.value = '';
  const res = await getBotMemory(botId);
  if (mine !== memSeq || !res.ok) return;
  memoryText.value = res.data?.text ?? '';
  memoryMtime.value = res.data?.mtime ?? null;
}

function onEngineChange(next: string): void {
  if (!current.value) return;
  if (next === current.value.engine) {
    engineNote.value = '';
    return;
  }
  engineNote.value = `引擎已改为 ${labelOf(next)}：对之后新建的会话生效，已有会话不变`;
}

function labelOf(key: string): string {
  return props.engines.find((e) => e.engine === key)?.label ?? key;
}

async function save(): Promise<void> {
  if (busy.value) return;
  hint.value = '';
  hintTone.value = 'normal';
  if (!name.value.trim()) {
    hintTone.value = 'error';
    hint.value = '名字不能为空';
    return;
  }
  busy.value = true;
  const payload = {
    name: name.value.trim(),
    role: role.value.trim(),
    color: color.value,
    engine: engine.value,
    instructions: instructions.value,
    workDir: workDir.value.trim() || null,
  };
  const res = creating.value
    ? await createBot(payload)
    : await updateBot({ botId: current.value!.botId, ...payload });
  busy.value = false;
  if (!res.ok) {
    hintTone.value = 'error';
    hint.value = res.message;
    return;
  }
  if (!creating.value && engineNote.value) emit('toast', engineNote.value);
  creating.value = false;
  current.value = res.data.bot;
  hintTone.value = 'normal';
  hint.value = '已保存';
  emit('changed');
}

async function remove(): Promise<void> {
  if (!current.value || busy.value) return;
  if (!window.confirm(`删除 Bot「${current.value.name}」？其私有记忆会保留，已有会话将转为只读。`)) return;
  busy.value = true;
  const res = await deleteBot(current.value.botId);
  busy.value = false;
  if (!res.ok) {
    hintTone.value = 'error';
    hint.value = res.code === 1002 ? '请先移交管理员' : res.message;
    return;
  }
  current.value = null;
  hint.value = '';
  emit('changed');
}

async function saveMemory(): Promise<void> {
  if (!current.value || busy.value) return;
  busy.value = true;
  const res = await saveBotMemory(current.value.botId, memoryDraft.value, memoryMtime.value);
  busy.value = false;
  if (res.ok) {
    memoryText.value = res.data?.text ?? '';
    memoryMtime.value = res.data?.mtime ?? null;
    memoryEditing.value = false;
    hintTone.value = 'normal';
    hint.value = '记忆已保存';
  } else {
    hintTone.value = 'error';
    hint.value = res.code === 1009 ? '文件已被改过，请重读后再保存' : res.message;
  }
}

watch(
  () => props.selectedId,
  (id) => { if (id) selectBot(id); },
  { immediate: true },
);
</script>

<template>
  <div class="bot-settings" data-test="bot-settings">
    <div class="bot-list">
      <button
        v-for="b in bots"
        :key="b.botId"
        class="bot-row"
        :class="{ active: !creating && current?.botId === b.botId }"
        :data-test="`bot-row-${b.botId}`"
        @click="selectBot(b.botId)"
      >
        <span class="avatar" :style="b.color ? { background: b.color } : undefined">{{ b.name.slice(0, 1) }}</span>
        <span class="meta"><span class="nm">{{ b.name }}</span><span class="rl">{{ b.role }}</span></span>
        <span class="eng">{{ b.engine }}</span>
      </button>
      <button class="bot-row add" data-test="bot-new" @click="startCreate">＋ 新建 Bot</button>
    </div>

    <div class="bot-editor" data-test="bot-editor">
      <h4>{{ creating ? '新建 Bot' : `编辑「${current?.name}」` }}</h4>
      <div class="f-grid">
        <label class="field"><span>名字</span><input v-model="name" data-test="bot-name" placeholder="例如 青禾" /></label>
        <label class="field"><span>角色标签</span><input v-model="role" data-test="bot-role" placeholder="例如 前端开发" /></label>
      </div>
      <div class="block">
        <h5>颜色</h5>
        <div class="swatches">
          <button
            v-for="c in COLORS"
            :key="c"
            class="swatch"
            :class="{ on: color === c }"
            :style="{ background: c }"
            :aria-pressed="color === c"
            @click="color = c"
          ></button>
        </div>
      </div>
      <div class="block">
        <h5>引擎<span class="sub">对之后新建的会话生效，已有会话不变</span></h5>
        <div class="eng-cards">
          <button
            v-for="e in availableEngines()"
            :key="e.engine"
            class="eng-card"
            :class="{ on: engine === e.engine }"
            :aria-pressed="engine === e.engine"
            :data-test="`bot-engine-${e.engine}`"
            @click="engine = e.engine; onEngineChange(e.engine)"
          >{{ e.label }}</button>
        </div>
        <div v-if="engineNote" class="callout" data-test="bot-engine-note">{{ engineNote }}</div>
      </div>
      <div class="block">
        <h5>私有指令<span class="sub">只给这个 Bot</span></h5>
        <textarea v-model="instructions" rows="3" data-test="bot-instructions" placeholder="例如：改前端优先用现有组件"></textarea>
      </div>
      <div class="block">
        <h5>工作目录<span class="sub">可选，须已存在</span></h5>
        <input v-model="workDir" data-test="bot-workdir" placeholder="留空 = 自由工作区" />
      </div>
      <div class="block">
        <h5>私有记忆<span class="sub">本地 Markdown</span></h5>
        <div v-if="!memoryEditing" class="memory-view" data-test="bot-memory">{{ memoryText || '（空）' }}</div>
        <textarea v-else v-model="memoryDraft" rows="4" data-test="bot-memory-edit"></textarea>
        <button v-if="!memoryEditing && current" class="link-btn" @click="memoryEditing = true; memoryDraft = memoryText">编辑</button>
        <button v-if="memoryEditing" class="link-btn" :disabled="busy" data-test="bot-memory-save" @click="saveMemory">保存</button>
      </div>

      <div v-if="hint" class="hint" :class="{ error: hintTone === 'error' }" data-test="bot-hint">{{ hint }}</div>
      <div class="foot">
        <button v-if="current" class="danger" :disabled="busy" data-test="bot-delete" @click="remove">删除</button>
        <span class="spacer"></span>
        <button v-if="current && !creating" data-test="bot-new-chat" @click="emit('open-chat', current!.botId)">新建单聊</button>
        <button class="primary" :disabled="busy" data-test="bot-save" @click="save">保存</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.bot-settings { display: flex; height: 100%; min-height: 0; }
.bot-list { width: 220px; flex: none; border-right: 1px solid var(--border); overflow-y: auto; padding: 8px; }
.bot-row { display: flex; align-items: center; gap: 8px; width: 100%; text-align: left; border: 1px solid transparent; background: none; border-radius: var(--radius-md); padding: 7px 8px; cursor: pointer; color: var(--foreground); }
.bot-row:hover { background: var(--accent); }
.bot-row.active { background: var(--accent); border-color: var(--ring); }
.bot-row.add { border-style: dashed; border-color: var(--border); color: var(--muted-foreground); justify-content: center; margin-top: 6px; }
.avatar { width: 26px; height: 26px; flex: none; border-radius: 50%; background: var(--brand); color: #fff; font-size: 12px; display: inline-flex; align-items: center; justify-content: center; }
.meta { display: flex; flex-direction: column; min-width: 0; flex: 1; }
.meta .nm { font-size: 12.5px; }
.meta .rl { font-size: 10.5px; color: var(--muted-foreground); }
.eng { font-size: 10px; color: var(--muted-foreground); border: 1px solid var(--border); border-radius: 999px; padding: 1px 6px; }
.bot-editor { flex: 1; min-width: 0; overflow-y: auto; padding: 16px 20px; }
.bot-editor h4 { margin: 0 0 12px; font-size: 14px; }
.f-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.field { display: flex; flex-direction: column; gap: 4px; font-size: 11px; color: var(--muted-foreground); }
.field input, .block input, .block textarea {
  width: 100%; box-sizing: border-box; background: var(--card); color: var(--foreground);
  border: 1px solid var(--input); border-radius: var(--radius-md); padding: 6px 8px; font: inherit;
}
.block { margin-top: 14px; }
.block h5 { margin: 0 0 6px; font-size: 12px; font-weight: 600; display: flex; gap: 8px; align-items: baseline; }
.sub { font-size: 10.5px; font-weight: 400; color: var(--muted-foreground); }
.swatches { display: flex; gap: 8px; }
.swatch { width: 24px; height: 24px; border-radius: 50%; border: 2px solid transparent; cursor: pointer; }
.swatch.on { border-color: var(--foreground); }
.eng-cards { display: flex; gap: 8px; flex-wrap: wrap; }
.eng-card { border: 1px solid var(--border); background: var(--card); color: var(--foreground); border-radius: var(--radius-md); padding: 6px 12px; cursor: pointer; font-size: 12px; }
.eng-card.on { border-color: var(--brand); background: color-mix(in oklab, var(--brand) 10%, var(--card)); }
.callout { margin-top: 8px; background: var(--accent); border-radius: var(--radius-md); padding: 6px 10px; font-size: 11px; line-height: 1.5; }
.memory-view { white-space: pre-wrap; word-break: break-word; font-size: 11.5px; line-height: 1.55; background: var(--card); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 8px; max-height: 160px; overflow-y: auto; }
.link-btn { margin-top: 4px; border: none; background: none; color: var(--brand-accent); cursor: pointer; font-size: 11px; padding: 0; }
.hint { margin-top: 10px; font-size: 11px; }
.hint.error { color: var(--destructive); }
.foot { display: flex; align-items: center; gap: 8px; margin-top: 18px; }
.foot button { border: 1px solid var(--border); background: var(--card); color: var(--foreground); border-radius: var(--radius-sm); padding: 5px 14px; cursor: pointer; font-size: 12px; }
.foot button.primary { background: var(--brand); color: var(--brand-foreground); border-color: var(--brand); }
.foot button.danger { color: var(--destructive); }
.foot .spacer { flex: 1; }
</style>
