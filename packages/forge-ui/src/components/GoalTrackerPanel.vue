<!--
  CV-S15 目标跟踪抽屉（右侧，方向 B 步骤级）。

  设计依据：prototypes/goal-tracker-demo.html 的 B 右栏 + docs/prd/03_conversation.md CV-S15。
  数据只读：
  - 目标全文 / 状态 / 用量：父级从 goal/status（会话转录 goal-state）取好传入；
  - 步骤：父级从 todoSnapshot（实时工具事件）与 conversation/getTodoSnapshot（重启恢复）
    合并后传入，本组件只做展示，不自己发请求、不自己改状态。

  入口与旧浮窗：点状态位打开本抽屉（PRD「点状态位打开右侧抽屉」）。状态位的
  ×（清除）与操作浮窗保留原语义；只有「点正文」从开浮窗改为开抽屉。
-->
<script setup lang="ts">
import { computed, ref, watch } from 'vue';

import { projectGoalSteps } from '../utils/goalTodoTracker';
import { parseGoalStatus } from '../utils/goalStatus';
import { goalBadgeStatePhase, goalMenuActions, type GoalUsageSnapshot } from '../utils/goalPhase';
import type { TodoSnapshot } from '../utils/todoPanel';
import { useI18n } from '../i18n/index.ts';

const props = defineProps<{
  /** 是否打开（v-if 由父级控制，这里只驱动滑入过渡） */
  open: boolean;
  /** pi-goal 的紧凑状态串原文（null = 无目标） */
  statusText: string | null;
  /** goal/status 快照（全文 + 用量）；null = 读不到（降级） */
  goal: (GoalUsageSnapshot & { text?: string; iteration?: number | null }) | null;
  /** 步骤快照（实时与 RPC 恢复已合并）；null = 无步骤（降级） */
  todoSnapshot: TodoSnapshot | null;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'edit-goal'): void;
  (e: 'command', command: string): void;
}>();

/** 状态串解析：头部状态词 + 用量（token 预算等） */
const statusView = computed(() => parseGoalStatus(props.statusText));

const { t } = useI18n();

/** 抽屉里的状态词（与状态位同一口径：只显示状态词，不显示轮次分数） */
const statusWord = computed(() => statusView.value?.label ?? '');

/** 状态相位（配色）：直接复用解析结果的 state */
const statusState = computed(() => statusView.value?.state ?? 'unknown');

/** 底部操作沿用 CV-S14 的相位语义（active=编辑/暂停/清除，paused=编辑/恢复/清除…） */
const actions = computed(() => goalMenuActions(goalBadgeStatePhase(statusView.value?.state)));

/** 步骤视图：tasks 全量、过滤 deleted、按 id 排序、跨轮 completed 保留 */
const stepsView = computed(() => projectGoalSteps(props.todoSnapshot));

/** 目标全文（长文可展开/收起，见 isLongText） */
const goalText = computed(() => props.goal?.text ?? '');

/**
 * 长文阈值：超出才显示「展开全文 / 收起」。
 * 按字符与行数双判据：折行后的视觉高度由宽度决定，纯字符数会把很多短行误判为长文。
 */
const LONG_TEXT_MAX_CHARS = 240;
const LONG_TEXT_MAX_LINES = 6;

const isLongText = computed(() => {
  const text = goalText.value;
  if (text === '') return false;
  return text.length > LONG_TEXT_MAX_CHARS || text.split('\n').length > LONG_TEXT_MAX_LINES;
});

/** 展开态：默认限高滚动，展开显示全文；关闭抽屉后复位（下次打开从收起态开始） */
const textExpanded = ref(false);
watch(
  () => props.open,
  (open) => {
    if (!open) textExpanded.value = false;
  },
);
/** 用量行：全部来自 goal/status，只展示不计算 */
const usageRows = computed<Array<{ key: string; label: string; value: string }>>(() => {
  const g = props.goal;
  if (g === null) return [];
  const rows: Array<{ key: string; label: string; value: string }> = [];
  if (typeof g.timeUsedSeconds === 'number') {
    rows.push({ key: 'time', label: '已运行', value: formatDuration(g.timeUsedSeconds) });
  }
  if (typeof g.tokensUsed === 'number') {
    rows.push({
      key: 'tokens',
      label: 'token',
      value: typeof g.tokenBudget === 'number' ? `${g.tokensUsed} / ${g.tokenBudget}` : String(g.tokensUsed),
    });
  }
  if (typeof g.iteration === 'number') rows.push({ key: 'iteration', label: '迭代轮次', value: String(g.iteration) });
  if (typeof g.toolFreeRepeatCount === 'number') {
    rows.push({ key: 'repeat', label: '无进展计数', value: String(g.toolFreeRepeatCount) });
  }
  return rows;
});

/** token 预算进度（有预算才显示进度条；纯展示） */
const tokenPercent = computed(() => {
  const g = props.goal;
  if (g === null || typeof g.tokenBudget !== 'number' || g.tokenBudget <= 0 || typeof g.tokensUsed !== 'number') {
    return null;
  }
  return Math.min(100, Math.round((g.tokensUsed / g.tokenBudget) * 100));
});

/** 秒 → 「x 分 y 秒」；不显示毫秒时间戳 */
function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  const rest = s % 60;
  if (m < 60) return rest === 0 ? `${m} 分` : `${m} 分 ${rest} 秒`;
  const h = Math.floor(m / 60);
  return `${h} 小时 ${m % 60} 分`;
}
</script>

<template>
  <!-- v-if 而不是常驻隐藏：transform 平移出去的抽屉仍会撑大滚动溢出区，
       常驻会让 AC-CV-068 的「无横向溢出」在关闭态也不成立。 -->
  <Transition name="tk">
    <div v-if="open" class="goal-tracker-root">
      <div class="tracker-backdrop" @click="emit('close')"></div>
      <aside class="tracker" role="dialog" aria-modal="true" aria-label="目标跟踪">
      <header class="tk-head">
        <div class="row1">
          <h2>目标跟踪</h2>
          <span class="state-badge" :data-state="statusState">
            <span class="dot"></span>{{ statusWord }}
          </span>
          <button class="tk-close" type="button" title="关闭" aria-label="关闭目标跟踪" @click="emit('close')">
            ×
          </button>
        </div>
        <div v-if="statusView?.budgetLabel || stepsView.total > 0" class="sub">
          <template v-if="statusView?.budgetLabel">token {{ statusView.budgetLabel }}</template>
          <template v-if="statusView?.budgetLabel && stepsView.total > 0"> · </template>
          <template v-if="stepsView.total > 0">{{ stepsView.completed }}/{{ stepsView.total }} 步完成</template>
        </div>
      </header>

      <div class="tk-body">
        <!-- 目标全文：长文限高滚动 + 可键盘操作的展开/收起（原生 button） -->
        <section class="sec">
          <div class="sec-t">目标全文</div>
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
        </section>

        <!-- 用量（来自 goal/status，只展示不计算） -->
        <section v-if="usageRows.length > 0" class="sec">
          <div class="sec-t">用量</div>
          <div class="usage-grid">
            <div v-for="row in usageRows" :key="row.key" class="usage-item">
              <div class="k">{{ row.label }}</div>
              <div class="v">{{ row.value }}</div>
              <div v-if="row.key === 'tokens' && tokenPercent !== null" class="bar">
                <div class="fill" :style="{ width: tokenPercent + '%' }"></div>
              </div>
            </div>
          </div>
        </section>

        <!-- 步骤：无 todo 时整块步骤区不渲染，只保留头部状态/全文/用量（AC-CV-073） -->
        <section v-if="stepsView.total > 0" class="sec">
          <div class="sec-t">步骤进度</div>
          <div class="steps-head">
            <span class="cnt">{{ stepsView.completed }}<small> / {{ stepsView.total }} 步完成</small></span>
          </div>
          <div class="bar step-bar">
            <div class="fill" :style="{ width: stepsView.progressPercent + '%' }"></div>
          </div>
          <ol class="steps">
            <li
              v-for="(step, i) in stepsView.steps"
              :key="step.id"
              class="step"
              :class="{
                done: step.status === 'completed',
                current: step.status === 'in_progress',
                todo: step.status === 'pending',
              }"
            >
              <span v-if="i < stepsView.steps.length - 1" class="step-line"></span>
              <span class="mk">{{
                step.status === 'completed' ? '✓' : step.status === 'in_progress' ? '●' : ''
              }}</span>
              <span class="tx">
                {{ step.subject }}
                <span v-if="step.status === 'in_progress'" class="tagx">
                  {{ step.activeForm ?? '当前步骤' }}
                </span>
                <span v-else-if="step.status === 'pending'" class="tagx">待办</span>
              </span>
            </li>
          </ol>
        </section>
      </div>

      <footer class="tk-foot">
        <button
          v-for="action in actions"
          :key="action.kind"
          class="btn"
          :class="{ primary: action.kind === 'edit', danger: action.kind === 'clear' }"
          type="button"
          @click="action.kind === 'edit' ? emit('edit-goal') : emit('command', action.command)"
        >
          {{ t(action.labelKey) }}
        </button>
      </footer>
    </aside>
  </div>
  </Transition>
</template>

<style scoped>
.goal-tracker-root {
  position: absolute;
  inset: 0;
  z-index: 40;
  pointer-events: none;
}
.tracker-backdrop {
  position: absolute;
  inset: 0;
  background: color-mix(in oklab, var(--foreground) 18%, transparent);
  pointer-events: auto;
}
/* 从右滑入 ≤200ms；宽度自适应但不超过 92%，窄窗口不溢出 */
.tracker {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: 420px;
  max-width: 92%;
  background: var(--popover);
  border-left: 1px solid var(--border);
  box-shadow: var(--shadow-lg, 0 18px 50px oklch(0 0 0 / 6%));
  display: flex;
  flex-direction: column;
  pointer-events: auto;
}
/* 开合过渡：根节点挂 Transition，类名作用到子元素 */
.tk-enter-active .tracker,
.tk-leave-active .tracker {
  transition: transform var(--transition-base, 200ms cubic-bezier(0.4, 0, 0.2, 1));
}
.tk-enter-from .tracker,
.tk-leave-to .tracker {
  transform: translateX(102%);
}
.tk-enter-active .tracker-backdrop,
.tk-leave-active .tracker-backdrop {
  transition: opacity var(--transition-base, 200ms cubic-bezier(0.4, 0, 0.2, 1));
}
.tk-enter-from .tracker-backdrop,
.tk-leave-to .tracker-backdrop {
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .tk-enter-active .tracker,
  .tk-leave-active .tracker,
  .tk-enter-active .tracker-backdrop,
  .tk-leave-active .tracker-backdrop {
    transition: none;
  }
}

.tk-head {
  padding: 16px 18px 13px;
  border-bottom: 1px solid var(--border);
}
.tk-head .row1 {
  display: flex;
  align-items: center;
  gap: 9px;
}
.tk-head h2 {
  margin: 0;
  font-size: 14px;
  font-weight: 700;
}
.tk-head .sub {
  font-size: 11px;
  color: var(--muted-foreground);
  margin-top: 3px;
}
.tk-close {
  margin-left: auto;
  width: 26px;
  height: 26px;
  padding: 0;
  flex: none;
  border-radius: var(--radius-sm, 6px);
  border: 1px solid var(--border);
  background: var(--muted);
  color: var(--muted-foreground);
  display: grid;
  place-items: center;
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}
.tk-close:hover {
  color: var(--foreground);
}

.state-badge {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 5px 12px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  border: 1px solid color-mix(in oklab, var(--brand-accent) 45%, var(--border));
  background: color-mix(in oklab, var(--brand-accent) 12%, var(--background));
}
.state-badge .dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--brand-accent);
}
.state-badge[data-state='paused'] {
  color: var(--muted-foreground);
  border-color: var(--border);
  background: var(--muted);
}
.state-badge[data-state='paused'] .dot {
  background: var(--muted-foreground);
}
.state-badge[data-state='blocked'],
.state-badge[data-state='usage'],
.state-badge[data-state='budget'] {
  color: var(--destructive);
  border-color: color-mix(in oklab, var(--destructive) 40%, var(--border));
  background: color-mix(in oklab, var(--destructive) 10%, var(--background));
}
.state-badge[data-state='blocked'] .dot,
.state-badge[data-state='usage'] .dot,
.state-badge[data-state='budget'] .dot {
  background: var(--destructive);
}
.state-badge[data-state='complete'] {
  color: var(--muted-foreground);
  border-color: var(--border);
  background: var(--muted);
}
.state-badge[data-state='complete'] .dot {
  background: var(--success);
}

.tk-body {
  padding: 16px 18px 20px;
  overflow-y: auto;
  flex: 1;
  min-height: 0;
}
.sec {
  margin-bottom: 15px;
}
.sec-t {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.05em;
  color: var(--muted-foreground);
  margin-bottom: 9px;
  display: flex;
  align-items: center;
  gap: 7px;
}
.sec-t::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--border);
}

.goal-text {
  font-size: 13px;
  line-height: 1.7;
  color: var(--foreground);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 9.5em;
  overflow-y: auto;
}
.goal-text.expanded {
  max-height: none;
  overflow-y: visible;
}
.goal-text.muted {
  color: var(--muted-foreground);
}
/* 展开/收起：原生 button 即可键盘操作（Tab + Enter/Space），焦点环不省略 */
.goal-expand {
  margin-top: 6px;
  padding: 3px 0;
  border: 0;
  background: transparent;
  color: var(--brand-accent);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.goal-expand:hover {
  text-decoration: underline;
}
.goal-expand:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
  border-radius: var(--radius-sm, 6px);
}

.usage-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 9px;
}
.usage-item {
  border: 1px solid var(--border);
  border-radius: var(--radius-md, 8px);
  background: var(--card);
  padding: 10px 12px;
  min-width: 0;
}
.usage-item .k {
  font-size: 11px;
  color: var(--muted-foreground);
  margin-bottom: 4px;
}
.usage-item .v {
  font-size: 16px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

.bar {
  height: 4px;
  border-radius: 999px;
  background: var(--muted);
  overflow: hidden;
  margin-top: 8px;
}
.bar .fill {
  height: 100%;
  background: var(--brand-accent);
  border-radius: 999px;
  transition: width var(--transition-fast, 120ms);
}
.step-bar {
  margin: 0 0 14px;
}

.steps-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin-bottom: 12px;
}
.steps-head .cnt {
  font-size: 16px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.steps-head .cnt small {
  font-size: 12px;
  color: var(--muted-foreground);
  font-weight: 500;
}
.steps {
  list-style: none;
  margin: 0;
  padding: 0;
  /* 步骤行几何：圆圈、行内边距、行距、连线宽都由这一组变量推导，圈心与线心必然同轴 */
  --mk-size: 19px;
  --mk-offset-y: 1px;
  --step-pad-x: 11px;
  --step-pad-y: 10px;
  --step-gap: 2px;
  --step-line-w: 1.5px;
}
.step {
  display: flex;
  gap: 11px;
  padding: var(--step-pad-y) var(--step-pad-x);
  border-radius: var(--radius-md, 8px);
  position: relative;
}
.step + .step {
  margin-top: var(--step-gap);
}
.step.current {
  background: color-mix(in oklab, var(--brand-accent) 10%, var(--background));
  /* 用 inset 阴影代替 border：高亮不再占 1px 盒内空间，圆圈与连线不随当前行漂移 */
  box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--brand-accent) 35%, var(--border));
}
.step .mk {
  width: var(--mk-size);
  height: var(--mk-size);
  border-radius: 50%;
  flex: none;
  display: grid;
  place-items: center;
  font-size: 11px;
  font-weight: 700;
  border: 1.5px solid var(--border);
  color: var(--muted-foreground);
  margin-top: var(--mk-offset-y);
}
.step.done .mk {
  background: var(--success);
  border-color: var(--success);
  color: var(--card);
}
.step.current .mk {
  border-color: var(--brand-accent);
  color: var(--brand-accent);
  box-shadow: 0 0 0 3px color-mix(in oklab, var(--brand-accent) 18%, transparent);
}
.step .tx {
  font-size: 12.5px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}
.step.done .tx {
  color: var(--muted-foreground);
}
.step.current .tx {
  font-weight: 600;
}
.step .tagx {
  font-size: 10px;
  color: var(--muted-foreground);
  margin-left: 6px;
  font-weight: 400;
}
.step-line {
  position: absolute;
  /* 线心 = 圈心；从本圈底边画到下一圈顶边（下一行上内边距 + 行距 + 圆圈上偏移） */
  left: calc(var(--step-pad-x) + (var(--mk-size) - var(--step-line-w)) / 2);
  top: calc(var(--step-pad-y) + var(--mk-offset-y) + var(--mk-size));
  bottom: calc(-1 * (var(--step-gap) + var(--step-pad-y) + var(--mk-offset-y)));
  width: var(--step-line-w);
  background: var(--border);
  /* 画在下一行背景之上，下一行是高亮行时线也不被盖住 */
  z-index: 1;
}
.step.done .step-line {
  background: color-mix(in oklab, var(--success) 55%, var(--border));
}

.tk-foot {
  padding: 12px 18px;
  border-top: 1px solid var(--border);
  display: flex;
  gap: 8px;
}
.btn {
  appearance: none;
  border: 1px solid var(--border);
  background: var(--card);
  border-radius: var(--radius-md, 8px);
  padding: 7px 13px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.btn:hover {
  background: var(--surface-hover);
}
.btn.primary {
  background: var(--primary);
  color: var(--primary-foreground);
  border-color: var(--primary);
}
.btn.danger {
  color: var(--destructive);
}
.btn.danger:hover {
  background: color-mix(in oklab, var(--destructive) 12%, var(--card));
}
.tk-foot .push {
  flex: 1;
}
</style>
