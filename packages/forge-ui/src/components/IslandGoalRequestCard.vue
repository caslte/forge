<!--
  灵动岛目标裁决卡（生产实现 ②，任务卡 island-impl-request-cards-20261221.md）。
  设计源：prototypes/goal-island-v8.html 的 dlgBody 段。
  行为与现有 GoalDialog.vue 一致：confirm 确定=true/取消=false+cancelled=true，
  select 点选项回文本，input/editor 空文本禁用确定；Esc=取消。
  只 emit 意图，不直接调 IPC。
-->
<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import type { GoalUiRequestedPayload } from '../bridge';

const props = defineProps<{
  request: GoalUiRequestedPayload | null;
  /** 剩余秒数（由父级倒计时驱动，卡内不自己起定时器） */
  remainingSec: number | null;
}>();

const emit = defineEmits<{
  (e: 'reply', payload: { value: string | boolean | null; cancelled: boolean }): void;
}>();

const text = ref('');
const inputRef = ref<HTMLInputElement | HTMLTextAreaElement | null>(null);
const isConfirm = computed(() => props.request?.kind === 'confirm');
const isSelect = computed(() => props.request?.kind === 'select');
const isMultiline = computed(() => props.request?.kind === 'editor');
const isTextKind = computed(() => props.request?.kind === 'input' || props.request?.kind === 'editor');
const canSubmitText = computed(() => text.value.trim() !== '');
/** 与 GoalDialog 一致：<60s 才显示倒计时，避免长时间挂着 */
const countdown = computed(() =>
  props.remainingSec !== null && props.remainingSec > 0 && props.remainingSec <= 60
    ? `${props.remainingSec}s`
    : '',
);

watch(
  () => props.request?.requestId,
  () => {
    text.value = '';
    void nextTick(() => inputRef.value?.focus());
  },
);

function reply(value: string | boolean | null, cancelled: boolean): void {
  emit('reply', { value, cancelled });
}
function onConfirm(): void {
  reply(true, false);
}
function onCancel(): void {
  reply(false, true);
}
function onSubmitText(): void {
  if (!canSubmitText.value) return;
  reply(text.value, false);
}
function onSelectOption(option: string): void {
  reply(option, false);
}
function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    onCancel();
  }
}
</script>

<template>
  <div v-if="request" class="island-goal-request-card" @keydown="onKeydown">
    <div class="ask-head">
      <span class="req-badge">需要你{{ isConfirm ? '确认' : isSelect ? '选择' : '输入' }}</span>
      <span v-if="countdown" class="pmini">{{ countdown }}</span>
    </div>
    <div class="dlg-title">{{ request.title }}</div>
    <div v-if="request.message" class="dlg-msg">{{ request.message }}</div>

    <div v-if="isConfirm" class="foot">
      <button class="act primary" @click="onConfirm">确定</button>
      <button class="act" @click="onCancel">取消</button>
    </div>

    <template v-else-if="isSelect">
      <div class="dlg-opts">
        <button
          v-for="(opt, i) in request.options ?? []"
          :key="`${opt}-${i}`"
          class="ask-opt"
          @click="onSelectOption(opt)"
        >
          {{ opt }}
        </button>
        <div v-if="(request.options ?? []).length === 0" class="empty">无可选项</div>
      </div>
      <div class="foot">
        <button class="act" @click="onCancel">取消</button>
      </div>
    </template>

    <div v-else-if="isTextKind" class="text-block">
      <textarea
        v-if="isMultiline"
        ref="inputRef"
        v-model="text"
        class="input multiline"
        :placeholder="request.placeholder ?? ''"
        rows="3"
      ></textarea>
      <input
        v-else
        ref="inputRef"
        v-model="text"
        class="input"
        :placeholder="request.placeholder ?? ''"
        @keydown.enter.prevent="onSubmitText"
      />
      <div class="foot">
        <button class="act primary" :disabled="!canSubmitText" @click="onSubmitText">确定</button>
        <button class="act" @click="onCancel">取消</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.island-goal-request-card {
  display: flex;
  flex-direction: column;
  gap: 5px;
  width: 100%;
  max-height: 300px;
  overflow-y: auto;
}
.ask-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.req-badge {
  font-size: 10px; font-weight: 700;
  color: color-mix(in oklab, var(--warning) 60%, var(--foreground));
  background: color-mix(in oklab, var(--warning) 14%, transparent);
  border-radius: 999px; padding: 1px 7px;
}
.pmini { font-size: 11px; color: var(--muted-foreground); font-variant-numeric: tabular-nums; }
.dlg-title { font-size: 12.5px; font-weight: 600; }
.dlg-msg {
  font-size: 11.5px; color: var(--muted-foreground); white-space: pre-line;
  margin: 0; max-height: 90px; overflow-y: auto;
}
.dlg-opts { display: flex; flex-direction: column; gap: 5px; }
.ask-opt {
  text-align: left; border: 1px solid var(--border); background: var(--muted);
  border-radius: var(--radius-md); padding: 5px 9px; font-size: 12px; color: var(--foreground);
}
.ask-opt:hover { border-color: var(--brand-accent); }
.empty { font-size: 11px; color: var(--muted-foreground); padding: 4px 0; }
.input {
  width: 100%; box-sizing: border-box; border: 1px solid var(--input); background: var(--background);
  border-radius: var(--radius-sm); font: inherit; font-size: 11.5px; padding: 4px 8px;
  color: var(--foreground);
}
.input.multiline { resize: vertical; }
.foot { display: flex; gap: 5px; padding-top: 5px; border-top: 1px solid var(--border); }
.act {
  appearance: none; border: 1px solid var(--border); background: var(--muted);
  color: var(--foreground); border-radius: var(--radius-sm); font-size: 11px; padding: 4px 9px;
}
.act:hover { border-color: var(--brand); }
.act.primary { background: var(--brand); color: var(--brand-foreground); border-color: var(--brand); }
.act[disabled] { opacity: 0.45; cursor: not-allowed; }
</style>
