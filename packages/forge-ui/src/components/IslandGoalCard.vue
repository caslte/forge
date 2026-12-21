<script setup lang="ts">
/**
 * 灵动岛目标行展开卡（生产实现①，2026-12-21）。
 * 设计源：prototypes/goal-island-v8.html 的目标行 card。
 * 只展示：目标全文（2 行 clamp + 展开）、已运行、按相位操作；无步骤、无绿色进度条。
 */
import { computed, ref, watch } from 'vue';
import type { GoalStatusSnapshot } from '@forge/core';
import { parseGoalStatus } from '../utils/goalStatus.ts';
import { goalBadgeStatePhase, goalMenuActions, type GoalMenuAction } from '../utils/goalPhase.ts';
import { formatElapsed } from '../utils/islandEntries.ts';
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
}>();

const emit = defineEmits<{
  (e: 'edit-goal'): void;
  (e: 'command', command: string): void;
}>();

const goalText = computed(() => props.goal?.text ?? '');

/** 长文阈值沿用 GoalTrackerPanel：>240 字符或 >6 行才显示展开/收起。 */
const LONG_TEXT_MAX_CHARS = 240;
const LONG_TEXT_MAX_LINES = 6;
const isLongText = computed(() => {
  const text = goalText.value;
  if (text === '') return false;
  return text.length > LONG_TEXT_MAX_CHARS || text.split('\n').length > LONG_TEXT_MAX_LINES;
});
const textExpanded = ref(false);
watch(
  () => props.goal?.id,
  () => {
    textExpanded.value = false;
  },
);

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
    <span v-if="elapsed" class="goal-elapsed">已运行 {{ elapsed }}</span>
    <template v-if="goalText !== ''">
      <div class="goal-text" :class="{ expanded: textExpanded }">{{ goalText }}</div>
      <button
        v-if="isLongText"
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
