<script setup lang="ts">
/**
 * 灵动岛统一容器外壳（生产实现①，2026-12-21）。
 * 设计源：prototypes/goal-island-v8.html（用户拍板最终稿）。
 *
 * 岛只负责展示：按 rows 渲染等宽行、同一容器内手风琴展开、高度变化对外通知；
 * 不存业务状态、不调度、不调 IPC / RPC，只 emit 意图。数据与操作归各自模块。
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue';import type {
  AskUserQuestionRequestPayload,
  AskUserQuestionAnswer,
  GoalUiRequestedPayload,
} from '../bridge.ts';
import type { AskUserQuestionAnsweredPayload } from '../utils/islandAsk.ts';
import type { TodoSnapshot } from '../utils/todoPanel.ts';
import {
  avatarLabel,
  buildIslandAvatars,
  buildIslandRows,
  defaultIslandAvatars,
  formatElapsed,
  goalElapsedSeconds,
  summarizeIslandTasks,
  type IslandAvatar,
  type IslandGoalItem,
  type IslandRow,
} from '../utils/islandEntries.ts';
import { parseGoalStatus } from '../utils/goalStatus.ts';
import IslandAskCard from './IslandAskCard.vue';
import IslandGoalRequestCard from './IslandGoalRequestCard.vue';
import IslandGoalCard from './IslandGoalCard.vue';
import IslandTaskCard from './IslandTaskCard.vue';

const props = defineProps<{
  askRequest: AskUserQuestionRequestPayload | null;
  askDeadline: number | null;
  /** 契约名 AskUserQuestionAnsweredPayload（= AskUserAnsweredState 别名），提交后行消失即可 */
  askAnswered: AskUserQuestionAnsweredPayload | null;
  goalRequest: GoalUiRequestedPayload | null;
  goalRemainingSec: number | null;
  goals: IslandGoalItem[];
  taskSnapshot: TodoSnapshot | null;
  /**
   * 目标快照的取回时刻（ms）。岛内「已运行」= 快照基数 + (now - 该时刻)，
   * 由本地 1s tick 驱动，不每秒打 RPC；null = 未知，只显示基数。
   */
  goalFetchedAtMs?: number | null;
  /**
   * 相对消息区顶部向上偏移的像素（由 ConversationView 按实测顶栏几何给出）。
   * 岛挂到对话顶栏那一行：消息区顶 = 顶栏下沿，故向上偏移量 = 顶栏高 - 其内边距。
   * 用实测值而不是写死屏幕像素，窗口/顶栏变化时由宿主重算。
   */
  topOffsetPx?: number;
  /** 左右安全边距（px）：避开顶栏左侧按钮与右侧图标，岛在中间空档内水平居中 */
  leftInsetPx?: number;
  rightInsetPx?: number;
  /**
   * 执行者头像（DS Bot 式小圆头像，2026-12-21 用户要求）。
   * 不传时回退为当前引擎 1 枚；Bot 单聊传该 Bot，群话题传正在干活的成员。
   */
  avatars?: IslandAvatar[];
}>();

const emit = defineEmits<{
  (e: 'submit-ask', payload: { answers: AskUserQuestionAnswer[]; cancelled: boolean; globalNote?: string }): void;
  (e: 'dismiss-ask'): void;
  (e: 'reply-goal-request', payload: { value: string | boolean | null; cancelled: boolean }): void;
  (e: 'goal-command', command: string): void;
  (e: 'edit-goal'): void;
  (e: 'height-change', height: number): void;
  /** 展开目标行 → 请宿主补拉目标快照（全文/已运行只在本卡展示） */
  (e: 'request-goal-snapshot'): void;
}>();

/** goals 由调用方按 goalRowVisible 过滤后再传入（契约 §2.1）；此处不重复过滤。 */
const rows = computed<IslandRow[]>(() =>
  buildIslandRows({
    askRequest: props.askRequest,
    goalRequest: props.goalRequest,
    goals: props.goals,
    taskSnapshot: props.taskSnapshot,
  }),
);

/** 手风琴：同时只展开一行；null = 全收起。 */
const openKey = ref<string | null>(null);

function toggleRow(key: string): void {
  const next = openKey.value === key ? null : key;
  openKey.value = next;
  // 展开目标行时请宿主补拉一次快照：目标全文只在本卡展示，
  // 而快照可能因「新目标状串与旧目标完全相同」而缺失（见 ConversationView.ensureGoalSnapshot）
  if (next !== null && next.startsWith('goal:')) emit('request-goal-snapshot');
}

/**
 * 供外部（ConversationView 的目标状态位点击）展开指定行。
 * 目标行 key 由 goals 动态拼出，故按 kind 查当前 rows 取真实 key；
 * 目标已完成/无目标时 rows 里没有该行 → 安全 no-op。
 */
function expandRow(kind: 'ask' | 'goal-request' | 'goal' | 'task'): void {
  const row = rows.value.find((r) => r.kind === kind);
  if (row === undefined) return;
  openKey.value = row.key;
  if (kind === 'goal') emit('request-goal-snapshot');
}
defineExpose({ expandRow });

/** 新请求到达（requestId 从 null 变非空）自动展开该行。 */
watch(
  () => props.askRequest?.requestId ?? null,
  (id, prev) => {
    if (id !== null && id !== prev) openKey.value = `ask:${id}`;
  },
);
watch(
  () => props.goalRequest?.requestId ?? null,
  (id, prev) => {
    if (id !== null && id !== prev) openKey.value = `goal-request:${id}`;
  },
);

/**
 * 行消失（请求处理 / 目标完成 / 任务清空）时收起对应的展开态。
 *
 * 例外：目标行的 key 含 id（`goal:null` → `goal:<id>`）。快照未到时 id 为 null，
 * 快照到达后 key 变化，但**这仍是同一条目标行**，不能当成「行消失」把展开态清掉
 * （否则已展开的目标卡会在快照到达时自己塌陷）。按「同位置目标行」续接。
 */
watch(rows, (list, prevList) => {
  const key = openKey.value;
  if (key === null) return;
  if (list.some((r) => r.key === key)) return;
  if (key.startsWith('goal:')) {
    const prevGoals = (prevList ?? []).filter((r) => r.kind === 'goal');
    const idx = prevGoals.findIndex((r) => r.key === key);
    const nextGoals = list.filter((r) => r.kind === 'goal');
    const next = idx >= 0 ? nextGoals[idx] : undefined;
    if (next !== undefined) {
      openKey.value = next.key;
      return;
    }
  }
  openKey.value = null;
});

/** Esc 收起（只在有展开行时挂监听，避免常驻劫持按键）。 */
function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape') openKey.value = null;
}

/**
 * 点岛外收起（AC-CV-077）。
 *
 * 用 `pointerdown` 而不是 `click`：按下即收起，与「点空白处先失焦」的直觉一致，
 * 也不会因为点在按钮上被 click 的 preventDefault 吞掉。
 * 岛根 `pointer-events: none`、只有 `.island` 本体收事件，故判定用 `.island` 的包含关系；
 * 点在岛内按钮/行上不收起，顶栏与输入框等其它区域的点击照常生效（不 preventDefault）。
 */
function onDocumentPointerDown(e: PointerEvent): void {
  if (openKey.value === null) return;
  const island = islandEl.value;
  const target = e.target as Node | null;
  if (island !== null && target !== null && island.contains(target)) return;
  openKey.value = null;
}

watch(openKey, (key) => {
  if (key === null) {
    window.removeEventListener('keydown', onKeydown);
    document.removeEventListener('pointerdown', onDocumentPointerDown, true);
  } else {
    window.addEventListener('keydown', onKeydown);
    // 捕获阶段监听：即使岛内组件 stopPropagation 也能收到，判定交给 contains
    document.addEventListener('pointerdown', onDocumentPointerDown, true);
  }
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
  document.removeEventListener('pointerdown', onDocumentPointerDown, true);
});

/**
 * 执行者头像行。
 *
 * 未传 avatars 时回退为当前引擎 1 枚（见 defaultIslandAvatars）——普通会话当前只有 pi。
 * Bot 单聊 / 群话题的多头像由宿主（ConversationView）传入，>5 折叠成 +N。
 */
const avatarRow = computed(() => buildIslandAvatars(props.avatars ?? defaultIslandAvatars()));

/** 行摘要：v8 的 reqWord/reqBrief / 目标状态词 / 任务圆点。 */
function askWord(): string {
  return '需要你回答';
}
function askBrief(): string {
  const q = props.askRequest;
  if (q === null) return '';
  if (q.questions.length > 1) return `${q.questions.length} 个问题 · 第 1/${q.questions.length} 题`;
  const first = q.questions[0];
  return first?.multiSelect ? '可多选' : (first?.header ?? first?.question ?? '');
}
function goalRequestWord(): string {
  const kind = props.goalRequest?.kind;
  if (kind === 'confirm') return '需要你确认';
  if (kind === 'select') return '需要你选择';
  if (kind === 'editor') return '需要你编辑';
  return '需要你输入';
}
function goalRequestBrief(): string {
  const req = props.goalRequest;
  if (req === null) return '';
  return req.kind === 'select' ? '选择一个选项' : req.title;
}
function statusWord(item: IslandGoalItem): string {
  return parseGoalStatus(item.statusText)?.label ?? '进行中';
}

/**
 * 本地 1s 心跳：仅在有运行中的目标时走，目标暂停/完成即停（不空转、不刷 RPC）。
 * 「已运行」= 快照 timeUsedSeconds 基数 + 取回后经过的秒数，见 goalElapsedSeconds。
 */
const nowMs = ref(Date.now());
let ticker: ReturnType<typeof setInterval> | null = null;

/** 是否有处于运行态的目标（active / waiting 才算在跑；paused / complete / blocked 停表） */
const hasRunningGoal = computed(() =>
  props.goals.some((g) => {
    const state = parseGoalStatus(g.statusText)?.state;
    return state === 'active' || state === 'waiting';
  }),
);

watch(
  hasRunningGoal,
  (running) => {
    if (ticker !== null) {
      clearInterval(ticker);
      ticker = null;
    }
    if (!running) return;
    nowMs.value = Date.now();
    ticker = setInterval(() => {
      nowMs.value = Date.now();
    }, 1000);
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  if (ticker !== null) clearInterval(ticker);
});

/** 某目标的「已运行」秒数（运行态走秒、非运行态冻结在快照基数） */
function elapsedSecondsOf(item: IslandGoalItem): number | undefined {
  const state = parseGoalStatus(item.statusText)?.state;
  const running = state === 'active' || state === 'waiting';
  return goalElapsedSeconds(item.goal?.timeUsedSeconds, props.goalFetchedAtMs ?? null, nowMs.value, running);
}

function statusElapsed(item: IslandGoalItem): string {
  return formatElapsed(elapsedSecondsOf(item));
}
const taskSummary = computed(() => summarizeIslandTasks(props.taskSnapshot));
/** 圆点最多 5 个：>5 显示 4 点 + +N（v8 口径）。 */
const taskDots = computed(() => {
  const { completed, total } = taskSummary.value;
  if (total > 5) return { shown: 4, more: total - 4, completed };
  return { shown: total, more: 0, completed };
});
function dotClass(idx: number): string {
  if (idx < taskDots.value.completed) return 'done';
  if (idx === taskDots.value.completed) return 'cur';
  return '';
}

/** 高度变化：ResizeObserver 观察根高度；不渲染时发 0。 */
const rootEl = ref<HTMLElement | null>(null);
/** 岛本体（`.island`）：点岛外收起时用它判定「点是否在岛内」 */
const islandEl = ref<HTMLElement | null>(null);
let ro: ResizeObserver | null = null;
watch(
  rootEl,
  (el) => {
    if (ro !== null) {
      ro.disconnect();
      ro = null;
    }
    if (el === null) {
      emit('height-change', 0);
      return;
    }
    ro = new ResizeObserver(() => emit('height-change', el.getBoundingClientRect().height));
    ro.observe(el);
    emit('height-change', el.getBoundingClientRect().height);
  },
  { flush: 'post' },
);
onBeforeUnmount(() => {
  if (ro !== null) ro.disconnect();
});

function onAskSubmit(payload: { answers: AskUserQuestionAnswer[]; cancelled: boolean; globalNote?: string }): void {
  emit('submit-ask', payload);
}
</script>

<template>
  <div
    v-if="rows.length > 0"
    ref="rootEl"
    class="island-root"
    :style="{
      transform: topOffsetPx ? `translateY(-${topOffsetPx}px)` : undefined,
      paddingLeft: leftInsetPx ? `${leftInsetPx}px` : undefined,
      paddingRight: rightInsetPx ? `${rightInsetPx}px` : undefined,
    }"
  >
    <div ref="islandEl" class="island" role="region" aria-label="灵动岛">
      <!-- 执行者头像（DS Bot 式小圆头像，2026-12-21 用户要求）
           为什么在容器内而不是浮在岛上方：岛贴顶栏行（岛顶=46）而 .content 是
           overflow:hidden，浮到岛上方的那一半会被裁掉。放容器内顶部，
           岛高随之增加 → height-change 下推消息，不会遮首条消息。 -->
      <div v-if="avatarRow.shown.length > 0" class="island-avatars" aria-label="执行者">
        <span
          v-for="(av, idx) in avatarRow.shown"
          :key="av.id"
          class="iavatar"
          :class="{ working: av.working, stacked: idx > 0 }"
          :style="av.color ? { background: av.color } : undefined"
          :title="av.label"
        >{{ avatarLabel(av.label) }}</span>
        <span v-if="avatarRow.overflow > 0" class="iavatar more" :class="{ stacked: true }">
          +{{ avatarRow.overflow }}
        </span>
      </div>
      <template v-for="row in rows" :key="row.key">
        <!-- 行摘要：等宽行、同一容器内，行间 1px 分隔线 -->
        <button
          type="button"
          class="irow"
          :class="{ open: openKey === row.key, req: row.kind === 'ask' || row.kind === 'goal-request' }"
          :data-kind="row.kind"
          :aria-expanded="openKey === row.key"
          @click="toggleRow(row.key)"
        >
          <template v-if="row.kind === 'ask'">
            <span class="rdot warn"></span>
            <span class="rlabel req-label">{{ askWord() }}</span>
            <span class="rdesc">{{ askBrief() }}</span>
          </template>
          <template v-else-if="row.kind === 'goal-request'">
            <span class="rdot warn"></span>
            <span class="rlabel req-label">{{ goalRequestWord() }}</span>
            <span class="rdesc">{{ goalRequestBrief() }}</span>
          </template>
          <template v-else-if="row.kind === 'goal'">
            <span class="rdot" :data-state="parseGoalStatus(row.goal.statusText)?.state ?? 'unknown'"></span>
            <span class="rlabel">{{ statusWord(row.goal) }}</span>
            <span class="rsep"></span>
            <span class="rmeta">{{ statusElapsed(row.goal) }}</span>
          </template>
          <template v-else>
            <span class="rlabel">任务</span>
            <span class="dots">
              <i v-for="i in taskDots.shown" :key="i" :class="dotClass(i - 1)"></i>
              <span v-if="taskDots.more > 0" class="more">+{{ taskDots.more }}</span>
            </span>
            <span class="rmeta">{{ taskSummary.completed }}/{{ taskSummary.total }}</span>
          </template>
          <span class="chev">▾</span>
        </button>

        <!-- 手风琴展开：紧贴该行下方、同一容器内 -->
        <div v-if="openKey === row.key" class="idetail">
          <IslandAskCard
            v-if="row.kind === 'ask' && askRequest"
            :request="askRequest"
            :deadline="askDeadline"
            :answered="askAnswered"
            @submit="onAskSubmit"
            @dismiss="emit('dismiss-ask')"
          />
          <IslandGoalRequestCard
            v-else-if="row.kind === 'goal-request' && goalRequest"
            :request="goalRequest"
            :remaining-sec="goalRemainingSec"
            @reply="emit('reply-goal-request', $event)"
          />
          <IslandGoalCard
            v-else-if="row.kind === 'goal'"
            :goal="row.goal.goal"
            :status-text="row.goal.statusText"
            :elapsed-seconds="elapsedSecondsOf(row.goal)"
            @edit-goal="emit('edit-goal')"
            @command="emit('goal-command', $event)"
          />
          <IslandTaskCard v-else-if="row.kind === 'task'" :snapshot="taskSnapshot" />
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
/* 定位由集成层父级 .conv-main(relative) 提供；组件自身只管顶部居中。
   top:0 —— 贴紧对话顶栏下沿（父 .conv-main-row 的 top 即顶栏下沿，实测两者相等），
   不与顶栏重叠；原先 top:12px 会在顶栏与岛之间空出一段（2026-12-21 用户反馈）。 */
.island-root {
  display: flex;
  justify-content: center;
  width: 100%;
  position: absolute;
  top: 0;
  left: 0;
  z-index: 30;
  pointer-events: none;
}
.island {
  width: min(360px, 92%);
  border-radius: var(--radius-lg, 16px);
  overflow: hidden;
  pointer-events: auto;
  background: color-mix(in oklab, var(--popover) 92%, transparent);
  backdrop-filter: blur(18px) saturate(1.4);
  border: 1px solid var(--border);
  box-shadow: var(--shadow-lg), var(--elev-1);
}
/* 执行者头像带（DS Bot 式，2026-12-21）：贴在岛内容顶部，小圆 + 轻微叠压 */
.island-avatars {
  display: flex;
  align-items: center;
  padding: 8px 12px 6px;
  border-bottom: 1px solid var(--border);
}
.iavatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  flex: none;
  font-size: 11px;
  line-height: 1;
  /* 底色用中性 token 推导，不写死品牌色；调用方可传 color 覆盖 */
  background: color-mix(in oklab, var(--muted-foreground) 26%, var(--card));
  color: var(--card-foreground);
  border: 1px solid var(--popover);
  user-select: none;
}
/* 叠压：第二枚起左移 6px，视觉上像一簇（DS Bot 样式） */
.iavatar.stacked {
  margin-left: -6px;
}
/* 干活中：绿色状态环 */
.iavatar.working {
  box-shadow: 0 0 0 2px color-mix(in oklab, var(--success) 78%, transparent);
}
.iavatar.more {
  font-size: 10px;
  color: var(--muted-foreground);
  background: color-mix(in oklab, var(--muted) 70%, var(--card));
}
.irow {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 8px 12px;
  min-height: 34px;
  border: 0;
  background: transparent;
  color: var(--foreground);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.irow:hover {
  background: color-mix(in oklab, var(--muted) 55%, transparent);
}
.irow.open {
  background: color-mix(in oklab, var(--brand-accent) 6%, transparent);
}
.irow.req {
  background: color-mix(in oklab, var(--warning) 6%, transparent);
}
.irow.req.open {
  background: color-mix(in oklab, var(--warning) 10%, transparent);
}
.irow + .irow,
.idetail + .irow {
  border-top: 1px solid var(--border);
}
.rdot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex: none;
  background: var(--muted-foreground);
}
.rdot.warn {
  background: var(--warning);
  animation: req-breathe 1.8s ease-in-out infinite;
}
.rdot[data-state='active'] {
  background: var(--success);
}
.rdot[data-state='blocked'],
.rdot[data-state='needs-user'] {
  background: var(--warning);
}
@keyframes req-breathe {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.35; transform: scale(0.75); }
}
.rlabel {
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;
}
.req-label {
  color: color-mix(in oklab, var(--warning) 55%, var(--foreground));
}
.rsep {
  width: 1px;
  height: 12px;
  background: var(--border);
  flex: none;
}
.rdesc {
  flex: 1;
  min-width: 0;
  font-size: 11px;
  color: var(--muted-foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rmeta {
  font-size: 11px;
  color: var(--muted-foreground);
  font-variant-numeric: tabular-nums;
  margin-left: auto;
}
.dots {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.dots i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  border: 1.5px solid var(--muted-foreground);
  display: block;
}
.dots i.done {
  background: var(--success);
  border-color: var(--success);
}
.dots i.cur {
  border-color: var(--brand-accent);
  box-shadow: 0 0 0 2px color-mix(in oklab, var(--brand-accent) 20%, transparent);
}
.dots .more {
  font-size: 10px;
  color: var(--muted-foreground);
}
.chev {
  font-size: 10px;
  color: var(--muted-foreground);
  transition: transform var(--transition-base);
}
.irow.open .chev {
  transform: rotate(180deg);
}
.idetail {
  padding: 8px 12px 10px;
  background: color-mix(in oklab, var(--muted) 30%, transparent);
  border-top: 1px solid var(--border);
  animation: drop var(--transition-base) both;
  max-height: 46vh;
  overflow-y: auto;
}
@keyframes drop {
  from { opacity: 0; transform: translateY(-4px); }
  to { opacity: 1; transform: none; }
}
</style>
