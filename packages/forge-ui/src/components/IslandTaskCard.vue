<script setup lang="ts">
/**
 * 灵动岛任务行展开卡（生产实现①，2026-12-21）。
 * 设计源：prototypes/goal-island-v8.html 的任务行 card。
 * 横向步骤轨道（完成/当前/待办，节点可点）+ 单块描述区（点节点切换该步骤完整描述）。
 * 几何口径沿用 GoalTrackerPanel 修好后的变量化方案：圆心/连线由同一组 CSS 变量推导，
 * 保证圆心共线、连线连续；当前态用 box-shadow 不占盒内空间，不挤动节点。
 */
import { computed, ref, watch } from 'vue';
import type { TodoSnapshot, TodoTask } from '../utils/todoPanel.ts';
import { avatarLabel, islandTasks, summarizeIslandTasks, type IslandAvatar } from '../utils/islandEntries.ts';

const props = defineProps<{
  snapshot: TodoSnapshot | null;
  /** 这组任务的执行者（谁负责这组任务） */
  owner?: IslandAvatar;
}>();

const tasks = computed<TodoTask[]>(() => islandTasks(props.snapshot));
const summary = computed(() => summarizeIslandTasks(props.snapshot));

/** 默认选中：当前 in_progress → 第一个 pending → 最后一个 completed。 */
function defaultIndex(list: TodoTask[]): number {
  const cur = list.findIndex((t) => t.status === 'in_progress');
  if (cur >= 0) return cur;
  const pending = list.findIndex((t) => t.status === 'pending');
  if (pending >= 0) return pending;
  return list.length - 1;
}

const selected = ref<number>(defaultIndex(tasks.value));
// snapshot 变化（步骤增删/换会话）时，若选中越界则回落到默认，避免描述区空掉
watch(
  () => props.snapshot,
  () => {
    if (selected.value < 0 || selected.value >= tasks.value.length) {
      selected.value = defaultIndex(tasks.value);
    }
  },
);

const currentTask = computed<TodoTask | null>(() => tasks.value[selected.value] ?? null);

/** 描述文案：进行中优先 activeForm；过长由 CSS 2 行 clamp + title 悬停全文。 */
const descText = computed(() => {
  const t = currentTask.value;
  if (t === null) return '';
  return t.status === 'in_progress' && t.activeForm ? t.activeForm : t.subject;
});

const descKind = computed(() => {
  const t = currentTask.value;
  if (t === null) return '';
  if (t.status === 'completed') return '已完成';
  if (t.status === 'in_progress') return '进行中';
  return '待办';
});

function nodeClass(t: TodoTask): string {
  if (t.status === 'completed') return 'done';
  if (t.status === 'in_progress') return 'cur';
  return '';
}

function nodeGlyph(t: TodoTask): string {
  if (t.status === 'completed') return '✓';
  return String(t.id);
}

function nodeLabel(t: TodoTask): string {
  if (t.status === 'completed') return '完成';
  if (t.status === 'in_progress') return '当前';
  return '待办';
}
</script>

<template>
  <div class="island-task-card">
    <div class="task-head">
      <span class="task-progress">{{ summary.completed }}/{{ summary.total }} 步完成</span>
      <span v-if="owner" class="task-owner" :title="owner.label">
        <span class="task-owner-label">执行者</span>
        <span class="iavatar" :class="{ working: owner.working }">{{ avatarLabel(owner.label) }}</span>
        <span class="oname">{{ owner.label }}</span>
      </span>
    </div>
    <div class="track">
      <button
        v-for="(task, idx) in tasks"
        :key="task.id"
        type="button"
        class="track-node"
        :class="[nodeClass(task), { sel: idx === selected }]"
        :title="task.subject"
        :aria-pressed="idx === selected"
        @click="selected = idx"
      >
        <span class="ln"></span>
        <span class="n">{{ nodeGlyph(task) }}</span>
        <span class="lb">{{ nodeLabel(task) }}</span>
      </button>
    </div>
    <div v-if="currentTask" class="step-desc">
      <div class="k">步骤 {{ selected + 1 }} · {{ descKind }}</div>
      <div class="v" :title="descText">{{ descText }}</div>
    </div>
  </div>
</template>

<style scoped>
.island-task-card {
  --track-node-size: 18px;
  --track-line-w: 1.5px;
  font-size: 12px;
  color: var(--foreground);
}
.task-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.task-owner {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  flex: none;
  font-size: 11px;
  color: var(--muted-foreground);
}
.task-owner-label {
  color: var(--muted-foreground);
}
.task-progress {
  display: block;
  font-size: 11px;
  color: var(--muted-foreground);
  font-variant-numeric: tabular-nums;
}
.track {
  display: flex;
  align-items: flex-start;
  margin: 6px 0 0;
}
.track-node {
  flex: 1;
  position: relative;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  text-align: center;
  cursor: pointer;
  font: inherit;
}
/* 连线：从上一个圆心画到下一个圆心（left:50% → right:-50%），与圆心同一水平线 top:50%。
   与 GoalTrackerPanel 的变量化几何同口径：圆心/线由同一组变量推导，不写死像素偏移。 */
.track-node .ln {
  position: absolute;
  top: calc(var(--track-node-size) / 2 - var(--track-line-w) / 2);
  left: 50%;
  right: -50%;
  height: var(--track-line-w);
  background: var(--border);
  z-index: 1;
}
.track-node:last-child .ln {
  display: none;
}
.track-node.done .ln {
  background: color-mix(in oklab, var(--success) 55%, var(--border));
}
.track-node .n {
  width: var(--track-node-size);
  height: var(--track-node-size);
  border-radius: 50%;
  border: 1.5px solid var(--border);
  background: var(--popover);
  display: grid;
  place-items: center;
  font-size: 8.5px;
  margin: 0 auto 3px;
  position: relative;
  z-index: 2;
}
.track-node.done .n {
  background: var(--success);
  border-color: var(--success);
  color: var(--card);
}
.track-node.cur .n {
  border-color: var(--brand-accent);
  color: var(--brand-accent);
  box-shadow: 0 0 0 2.5px color-mix(in oklab, var(--brand-accent) 18%, transparent);
}
.track-node.sel .n {
  outline: 2px solid var(--brand);
  outline-offset: 2px;
}
.track-node .lb {
  display: block;
  font-size: 10px;
  color: var(--muted-foreground);
  white-space: nowrap;
}
.track-node.cur .lb {
  color: var(--brand-accent);
  font-weight: 600;
}
.track-node.done .lb {
  color: var(--success);
}
.step-desc {
  margin-top: 6px;
  padding: 7px 9px;
  border-radius: var(--radius-md, 8px);
  background: color-mix(in oklab, var(--brand-accent) 8%, var(--background));
  border: 1px solid color-mix(in oklab, var(--brand-accent) 22%, var(--border));
}
.step-desc .k {
  font-size: 9.5px;
  color: var(--brand-accent);
  font-weight: 600;
}
.step-desc .v {
  font-size: 11.5px;
  margin-top: 1px;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
</style>
