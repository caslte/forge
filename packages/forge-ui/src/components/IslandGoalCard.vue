<script setup lang="ts">
/**
 * 灵动岛目标行展开卡（生产实现①，2026-12-21）。
 * 设计源：prototypes/goal-island-v8.html 的目标行 card。
 * 只展示：目标全文（2 行 clamp + 展开）、已运行、按相位操作；无步骤、无绿色进度条。
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import type { GoalStatusSnapshot } from '@forge/core';
import { parseGoalStatus } from '../utils/goalStatus.ts';
import { goalBadgeStatePhase, goalMenuActions, type GoalMenuAction } from '../utils/goalPhase.ts';
import { avatarLabel, formatElapsed, type IslandAvatar } from '../utils/islandEntries.ts';
import { useI18n } from '../i18n/index.ts';

const { t } = useI18n();

const props = defineProps<{
  goal: GoalStatusSnapshot | null;
  statusText: string;
  /**
   * 「已运行」秒数，由岛按本地 1s 心跳算好传入（快照基数 + 取回后增量）。
   * 不给时回落到快照的静态值（单测/独立使用时）。
   */
  elapsedSeconds?: number;
  /** 执行者（谁在跑这个目标）；请求卡没有执行者，故可空 */
  owner?: IslandAvatar;
}>();

const emit = defineEmits<{
  (e: 'edit-goal'): void;
  (e: 'command', command: string): void;
}>();

const goalText = computed(() => props.goal?.text ?? '');

/**
 * 是否显示「展开全文」——以**实际是否被 2 行 clamp 截断**为准。
 *
 * 原来按「>240 字或 >6 行」判断，但 CSS 只显示 2 行：118 字的目标同样会被截成 2 行，
 * 却因没到阈值而没有展开入口，用户看不到全文（AC-CV-080）。
 * 现在量 scrollHeight > clientHeight（含 1px 容差），与 clamp 行数彻底解耦。
 */
const textEl = ref<HTMLElement | null>(null);
const textTruncated = ref(false);
const textExpanded = ref(false);

function measureTruncated(): void {
  const el = textEl.value;
  if (el === null) {
    textTruncated.value = false;
    return;
  }
  // 展开态下 clamp 已解除，此时量不出「会不会被截断」；保留上次结论，收起后重测
  if (textExpanded.value) return;
  textTruncated.value = el.scrollHeight > el.clientHeight + 1;
}

/** 文本/宽度变化都要重测（卡片宽度随窗口变化，行数会跟着变） */
watch(
  () => props.goal?.text,
  () => {
    textExpanded.value = false;
    void nextTick(measureTruncated);
  },
);
let cardRo: ResizeObserver | null = null;
watch(
  textEl,
  (el) => {
    if (cardRo !== null) {
      cardRo.disconnect();
      cardRo = null;
    }
    if (el === null) return;
    void nextTick(measureTruncated);
    cardRo = new ResizeObserver(() => measureTruncated());
    cardRo.observe(el);
  },
  { flush: 'post' },
);
onBeforeUnmount(() => {
  if (cardRo !== null) cardRo.disconnect();
});

/** 展开/收起后重测（收起时 clamp 重新生效，结论可能变化） */
watch(textExpanded, () => {
  void nextTick(measureTruncated);
});

/** 有展开态时必须能收起：展开后 clamp 已解除，用展开态兜住按钮可见性 */
const showExpandBtn = computed(() => textTruncated.value || textExpanded.value);

/** 已运行：只显示这一项，不显示 token / 迭代轮次 / 无进展计数。 */
const elapsed = computed(() =>
  formatElapsed(props.elapsedSeconds ?? props.goal?.timeUsedSeconds),
);

/** 相位 → 动作，沿用 CV-S14 的 goalMenuActions（active 编辑/暂停/清除，其余编辑/恢复/清除，unknown 仅清除）。 */
const actions = computed<GoalMenuAction[]>(() =>
  goalMenuActions(goalBadgeStatePhase(parseGoalStatus(props.statusText)?.state)),
);

function labelOf(action: GoalMenuAction): string {
  return t(action.labelKey);
}

function run(action: GoalMenuAction): void {
  if (action.kind === 'edit') emit('edit-goal');
  else emit('command', action.command);
}
</script>

<template>
  <div class="island-goal-card">
    <div class="goal-meta">
      <span v-if="elapsed" class="goal-elapsed">已运行 {{ elapsed }}</span>
      <span v-if="owner" class="goal-owner" :title="owner.label">
        <span class="iavatar" :class="{ working: owner.working }">{{ avatarLabel(owner.label) }}</span>
        <span class="oname">{{ owner.label }}</span>
      </span>
    </div>
    <template v-if="goalText !== ''">
      <div ref="textEl" class="goal-text" :class="{ expanded: textExpanded }">{{ goalText }}</div>
      <button
        v-if="showExpandBtn"
        class="goal-expand"
        type="button"
        :aria-expanded="textExpanded"
        @click="textExpanded = !textExpanded"
      >
        {{ textExpanded ? '收起' : '展开全文' }}
      </button>
    </template>
    <div v-else class="goal-text muted">目标全文读取中或不可用</div>
    <div class="goal-acts">
      <button
        v-for="action in actions"
        :key="action.kind"
        type="button"
        class="act"
        :class="{ danger: action.kind === 'clear' }"
        @click="run(action)"
      >
        {{ labelOf(action) }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.island-goal-card {
  font-size: 12px;
  color: var(--foreground);
}
.goal-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.goal-owner {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  flex: none;
}
.goal-elapsed {
  display: block;
  font-size: 11px;
  color: var(--muted-foreground);
  font-variant-numeric: tabular-nums;
}
.goal-text {
  font-size: 12px;
  line-height: 1.5;
  margin: 4px 0 2px;
  white-space: pre-wrap;
  word-break: break-word;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}
.goal-text.expanded {
  -webkit-line-clamp: unset;
  max-height: 160px;
  overflow-y: auto;
}
.goal-text.muted {
  color: var(--muted-foreground);
}
.goal-expand {
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--brand);
  font-size: 11px;
  padding: 0;
  cursor: pointer;
}
.goal-acts {
  display: flex;
  gap: 5px;
  margin-top: 7px;
  padding-top: 7px;
  border-top: 1px solid var(--border);
}
.act {
  appearance: none;
  border: 1px solid var(--border);
  background: var(--muted);
  color: var(--foreground);
  border-radius: var(--radius-sm, 6px);
  font-size: 11px;
  padding: 4px 9px;
  cursor: pointer;
}
.act:hover {
  border-color: var(--brand);
}
.act.danger {
  color: var(--destructive);
}
</style>
