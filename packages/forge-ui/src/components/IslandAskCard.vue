<!--
  灵动岛 ask 请求卡（生产实现 ②，任务卡 island-impl-request-cards-20261221.md）。
  设计源：prototypes/goal-island-v8.html 的「请求卡」段（紧凑、≤约300px、卡内滚动）。
  行为与现有 AskUserQuestionPanel 一致：多题 tab、单选自动进题、多选 toggle、
  自定义与选项互斥/并列、取消仍带已答部分；纯逻辑全在 utils/islandAsk.ts。
  本卡只 emit 意图，不直接调 IPC。
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { AskUserQuestionAnswer, AskUserQuestionRequestPayload } from '../bridge';
import {
  createIslandAskState,
  islandAskAdvance,
  islandAskCancelPayload,
  islandAskCanSubmit,
  islandAskGoTo,
  islandAskIsAnswered,
  islandAskIsLast,
  islandAskSelectOption,
  islandAskSetCustom,
  islandAskSubmitPayload,
  type AskUserQuestionAnsweredPayload,
  type IslandAskState,
} from '../utils/islandAsk.ts';
import {
  displayLabel,
  isRecommendedOption,
  remainingSeconds,
  tabLabel,
} from '../utils/askUserQuestion.ts';

const props = defineProps<{
  request: AskUserQuestionRequestPayload | null;
  /** 毫秒时间戳；到点由现有 store 回填，本卡只显示剩余 */
  deadline: number | null;
  /** 提交后的已答态；行会消失，这里保留契约位但不参与渲染 */
  answered?: AskUserQuestionAnsweredPayload | null;
}>();

const emit = defineEmits<{
  (e: 'submit', payload: { answers: AskUserQuestionAnswer[]; cancelled: boolean; globalNote?: string }): void;
  (e: 'dismiss'): void;
}>();

const state = ref<IslandAskState>(createIslandAskState([]));
const remaining = ref(0);
let ticker: ReturnType<typeof setInterval> | null = null;

const questions = computed(() => props.request?.questions ?? []);
const currentIndex = computed(() => state.value.current);
const currentQuestion = computed(() => questions.value[currentIndex.value] ?? null);
const currentDraft = computed(
  () => state.value.drafts[currentIndex.value] ?? { selected: [], custom: '' },
);
const isMulti = computed(() => currentQuestion.value?.multiSelect === true);
const isLast = computed(() => islandAskIsLast(state.value, questions.value));
const countdown = computed(() => {
  const s = remaining.value;
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
});
/** 当前题必须已作答，且整体 payload 非空（空 payload 在扩展侧等同「拒绝作答」） */
const canSubmit = computed(
  () =>
    islandAskCanSubmit(state.value, questions.value) &&
    islandAskIsAnswered(state.value, currentIndex.value),
);
const submitLabel = computed(() => (isMulti.value && !isLast.value ? '下一题' : '提交'));

function stopTicker(): void {
  if (ticker !== null) {
    clearInterval(ticker);
    ticker = null;
  }
}
function tick(): void {
  remaining.value = props.deadline === null ? 0 : remainingSeconds(props.deadline, Date.now());
}
function startTicker(): void {
  stopTicker();
  tick();
  if (props.deadline !== null) ticker = setInterval(tick, 500);
}

watch(
  () => props.request?.requestId ?? null,
  (requestId) => {
    state.value = createIslandAskState(requestId === null ? [] : props.request?.questions ?? []);
    stopTicker();
    if (requestId !== null) startTicker();
  },
  { immediate: true },
);
watch(() => props.deadline, startTicker);
onBeforeUnmount(stopTicker);

function selectOption(index: number): void {
  state.value = islandAskSelectOption(state.value, questions.value, index);
}
function onCustom(event: Event): void {
  state.value = islandAskSetCustom(
    state.value,
    questions.value,
    (event.target as HTMLInputElement).value,
  );
}
function goTab(index: number): void {
  state.value = islandAskGoTo(state.value, index, questions.value);
}
function onNext(): void {
  if (isMulti.value && !isLast.value) {
    state.value = islandAskAdvance(state.value, questions.value);
    return;
  }
  if (!canSubmit.value) return;
  emit('submit', islandAskSubmitPayload(state.value, questions.value));
}
function onCancel(): void {
  emit('submit', islandAskCancelPayload(state.value, questions.value));
}
</script>

<template>
  <div v-if="request" class="island-ask-card">
    <div class="ask-head">
      <span class="req-badge">需要你回答</span>
      <span v-if="deadline !== null" class="pmini">剩 {{ countdown }}</span>
    </div>

    <div v-if="questions.length > 1" class="q-tabs">
      <button
        v-for="(q, i) in questions"
        :key="`${q.header}-${i}`"
        class="q-tab"
        :class="{ cur: i === currentIndex, ans: islandAskIsAnswered(state, i) }"
        @click="goTab(i)"
      >
        第 {{ i + 1 }}/{{ questions.length }} 题 {{ tabLabel(q.header) }}
        <span v-if="islandAskIsAnswered(state, i)">✓</span>
      </button>
    </div>

    <div v-if="currentQuestion" class="req-q">{{ currentQuestion.question }}</div>
    <div v-if="currentQuestion" class="ask-opts">
      <button
        v-for="(opt, oi) in currentQuestion.options"
        :key="oi"
        class="ask-opt"
        :class="{ sel: currentDraft.selected.includes(oi) }"
        @click="selectOption(oi)"
      >
        <span class="ck">{{ isMulti ? (currentDraft.selected.includes(oi) ? '☑' : '☐') : (currentDraft.selected.includes(oi) ? '●' : '○') }}</span>
        <span>{{ displayLabel(opt.label) }}</span>
        <span v-if="isRecommendedOption(opt)" class="rec">推荐</span>
        <span v-if="opt.description" class="od">{{ opt.description }}</span>
      </button>
    </div>

    <div class="ask-input">
      <input :value="currentDraft.custom" placeholder="其他…" @input="onCustom" />
      <button class="act primary" :disabled="!canSubmit" @click="onNext">{{ submitLabel }}</button>
    </div>
    <div class="foot">
      <button class="act" @click="onCancel">取消</button>
    </div>
  </div>
</template>

<style scoped>
.island-ask-card {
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
.q-tabs { display: flex; gap: 4px; flex-wrap: wrap; }
.q-tab {
  border: 1px solid var(--border); background: var(--muted); color: var(--muted-foreground);
  border-radius: 999px; font-size: 10px; padding: 1px 8px;
}
.q-tab.cur { border-color: var(--brand-accent); color: var(--brand-accent); font-weight: 600; }
.q-tab.ans { color: var(--success); border-color: color-mix(in oklab, var(--success) 40%, var(--border)); }
.req-q { font-size: 12.5px; font-weight: 600; margin: 4px 0 2px; }
.ask-opts { display: flex; flex-direction: column; gap: 5px; }
.ask-opt {
  text-align: left; border: 1px solid var(--border); background: var(--muted);
  border-radius: var(--radius-md); padding: 5px 9px; font-size: 12px; color: var(--foreground);
}
.ask-opt:hover { border-color: var(--brand-accent); }
.ask-opt.sel {
  border-color: var(--brand-accent);
  background: color-mix(in oklab, var(--brand-accent) 10%, var(--muted));
}
.ask-opt .ck { display: inline-block; width: 1.3em; color: var(--muted-foreground); }
.ask-opt.sel .ck { color: var(--brand-accent); }
.ask-opt .od { font-size: 10.5px; color: var(--muted-foreground); font-weight: 400; margin-top: 1px; }
.rec {
  font-size: 9.5px; color: var(--brand-accent); border: 1px solid currentColor;
  border-radius: 999px; padding: 0 5px; margin-left: 4px;
}
.ask-input { display: flex; gap: 5px; margin-top: 2px; }
.ask-input input {
  flex: 1; min-width: 0; border: 1px solid var(--input); background: var(--background);
  border-radius: var(--radius-sm); font: inherit; font-size: 11.5px; padding: 4px 8px;
  color: var(--foreground);
}
.foot { display: flex; gap: 5px; padding-top: 5px; border-top: 1px solid var(--border); }
.act {
  appearance: none; border: 1px solid var(--border); background: var(--muted);
  color: var(--foreground); border-radius: var(--radius-sm); font-size: 11px; padding: 4px 9px;
}
.act:hover { border-color: var(--brand); }
.act.primary { background: var(--brand); color: var(--brand-foreground); border-color: var(--brand); }
.act[disabled] { opacity: 0.45; cursor: not-allowed; }
</style>
