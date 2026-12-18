<!--
  工具行的目标入口（goal 接入，2026-11-03，第三轮定稿）。

  **形态来自 GPT 的两张截图**（用户 2026-11-03 指定）：
  1. Goal 是 `+` 浮窗里的**一项**（与「附件」并列，带描述「设定一个持续追求的目标」）；
  2. 选中后工具行多出一个**可取消的标记**：`[⊗ 目标]`，× 在里面，悬停提示 Clear goal；
  3. 目标真跑起来时，同一标记显示运行态（`[⊗ 12/25]`），× 变成「清除目标」。

  为什么前两版都被否（各对一半，合起来才对）：
  - 初版只有浮窗、没有标记 → 用户看不到"当前处于目标状态"；
  - 第二版点 Goal 直接弹设定对话框 → 用户："还是再文本里面输入"；
  - 第三版做成常驻开关 → 用户："图标不对 / 我要的是选了之后出现可取消的标记"。

  图标语义（不是随便挑的）：循环箭头表"持续追求"，内部对勾表"达成"，合起来是
  「keep pursuing a goal」；× 用实心圆 + 反白叉，是**取消动作**而不是目标本身。
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

import { shouldShowGoalChip } from '../utils/goalChip';
import { goalChipLabel } from '../utils/goalChipLabel';
import { computeGoalMenuLift, GOAL_MENU_GAP } from '../utils/goalMenuGeometry.ts';
import { goalBadgeStatePhase, goalMenuActions, type GoalMenuAction, type GoalSlotPhase } from '../utils/goalPhase';
import { goalMenuTitle } from '../utils/goalMenuTitle';
import { parseGoalStatus } from '../utils/goalStatus';
import { useI18n } from '../i18n/index.ts';

const props = defineProps<{
  /** pi-goal 的紧凑状态串原文（null = 无目标在跑） */
  statusText: string | null;
  /** 已在跑一轮时禁用写入类动作（暂停/清除仍可用，它们本来就是打断语义） */
  busy?: boolean;
  /** 目标模式已开启（已从浮窗选中「目标」，等待在输入框写目标并发送） */
  goalMode: boolean;
}>();

const emit = defineEmits<{
  /** 选中「附件」 */
  (e: 'pick-attachment'): void;
  /** 浮窗里选中「目标」→ 进入目标模式 */
  (e: 'enable-goal-mode'): void;
  /** 点标记上的 × → 退出目标模式（此时还没有目标在跑） */
  (e: 'cancel-goal-mode'): void;
  /** 编辑目标：把当前全文回填输入框（父级负责读 goal/status 并进入目标模式） */
  (e: 'edit-goal'): void;
  /** 注入斜杠命令（父级负责下发到会话） */
  (e: 'command', command: string): void;
}>();

const { t } = useI18n();

/** 加号浮窗开关 */
const addOpen = ref(false);
/** 运行态标记的操作浮窗开关 */
const statusOpen = ref(false);

/** 当前目标的状态串解析结果（null = 无目标） */
const view = computed(() => parseGoalStatus(props.statusText));

/** 相位（决定标记配色）：统一走 goalBadgeStatePhase（waiting→needs-user 有恢复入口） */
const phase = computed<GoalSlotPhase>(() => goalBadgeStatePhase(view.value?.state));

/** 标记文案：有目标在跑时优先轮次（12/25），否则就是「目标」 */
/**
 * 标记文案 —— 规则在 `utils/goalChipLabel.ts`（有单测）。
 *
 * 关键一条（真机实测故障）：**只有运行中才显示轮次**。原来一律「轮次优先」，
 * 于是暂停后标记仍显示 `0/25`，用户看不出目标已经停了。
 */
const chipLabel = computed<string>(() => goalChipLabel(view.value, t('input.goal.menuLabel')));

/** 运行态 tooltip：pi-goal 原文，任何加工都可能丢信息 */
const chipTitle = computed<string>(() =>
  view.value === null ? t('input.goal.clearTooltip') : (view.value.raw ?? ''),
);

/**
 * 浮窗标题（人话版）。
 *
 * 原来直接放 pi-goal 原文 `active 27s · automatic 0/25` —— 用户看到的第一行是一串
 * 机器状态，既不像标题也不像说明。改为「进行中 · 自动 0/25」这种可读摘要；
 * 原文仍留在按钮的 title（悬停提示）里，需要排障时看得到。
 */
const menuTitle = computed<string>(() => goalMenuTitle(view.value, t));

/**
 * 是否有可展示的标记 —— 规则统一在 `utils/goalChip.ts`（有单测）。
 *
 * 关键一条：**完成后不残留**。pi-goal 目标结束后仍会保留 `complete` 状态串，
 * 照旧显示会让标记永久挂在工具行上，用户以为目标还在跑。
 */
const showChip = computed(() => shouldShowGoalChip(props.statusText, props.goalMode));

/** 运行态的操作条目（随相位变） */
const actions = computed(() => goalMenuActions(phase.value));

/**
 * 某条目是否禁用（仅"正在跑一轮"时禁用会开启新轮的编辑）。
 *
 * 2026-11-03 真机实测：暂停后点「恢复」按钮是灰的、点不动 ——
 * 旧判据 `busy && kind !== 'pause' && kind !== 'clear'` 把 **resume 也挡了**，
 * 而 resume 恰恰是暂停态唯一该能点的动作。
 *
 * 正确口径：**暂停 / 恢复 / 清除都是打断或收敛语义**，任何时候都该可用；
 * 只有「编辑目标」会在流式中改写目标文本（下一轮以新目标继续），流式期间才禁。
 */
function isActionDisabled(kind: GoalMenuAction['kind']): boolean {
  if (props.busy !== true) return false;
  return kind === 'edit';
}

function closeAll(): void {
  addOpen.value = false;
  statusOpen.value = false;
}

function toggleAdd(): void {
  statusOpen.value = false;
  const next = !addOpen.value;
  // 先量再开：首帧就是正确位置，不闪一下再跳
  if (next) measureLift(addAnchorRef.value);
  addOpen.value = next;
}

function onPickAttachment(): void {
  closeAll();
  emit('pick-attachment');
}

/** 浮窗里选「目标」：进入目标模式（随后在输入框写目标，Enter 发送） */
function onPickGoal(): void {
  closeAll();
  emit('enable-goal-mode');
}

/**
 * 点标记上的 ×。
 * - 还没开始跑（只是模式开着）→ 退出模式，不产生任何会话动作；
 * - 已经在跑 → 发 `/goal clear`（pi-goal 会弹 confirm，走已有 GoalDialog）。
 * 两种都不自己改状态，一律交给 pi-goal。
 */
function onClearChip(): void {
  closeAll();
  if (view.value === null) {
    emit('cancel-goal-mode');
    return;
  }
  emit('command', '/goal clear');
}

/** 点标记正文（不是 ×）：运行态开操作浮窗；模式态无动作（就是提示"当前是目标模式"） */
function onChipBody(): void {
  if (view.value === null) return;
  addOpen.value = false;
  const next = !statusOpen.value;
  if (next) measureLift(chipAnchorRef.value);
  statusOpen.value = next;
}

function runAction(action: GoalMenuAction): void {
  closeAll();
  // 编辑目标不能直接发 `/goal edit`（裸命令只会得到 Usage 提示）：
  // 交给父级把当前目标全文回填进输入框，由用户改完再发。
  if (action.kind === 'edit') {
    emit('edit-goal');
    return;
  }
  emit('command', action.command);
}

function onBackdrop(): void {
  closeAll();
}

// ===== 浮窗几何（2026-11-03）=====
/**
 * 浮窗的垂直位置：**实测**，不写死。
 *
 * 背景：触发器（目标标记 / 「+」圆钮）钉在输入框**底边**，而输入框高度会变
 * ——用户拖 `.cb-resize`、正文自动增高，都会让输入框变高。
 * 「触发器底边 → 输入框上沿」这段距离随输入框高度同步变化，
 * 所以任何写死的偏移都只在"输入框恰好是静息高度"时成立：
 * 输入框一长，浮窗就压进输入区、盖住正文（正是第一轮被用户否掉的错）。
 *
 * 做法：打开浮窗那一刻量一次真实距离 + 固定间隙，写进 inline style；
 * 输入框尺寸再变（ResizeObserver）就重量一次。
 */

/** 浮窗底边与输入框卡片上沿之间的间隙（px）：贴在外侧，不压输入区 */
const MENU_GAP = GOAL_MENU_GAP;

/**
 * 浮窗的垂直抬升量（px，写进浮窗 inline style 的 `bottom`）。
 * null = 没量到参照盒，用 CSS 里的兜底值。
 */
const menuLift = ref<number | null>(null);

/** 「+」浮窗的定位参照盒 */
const addAnchorRef = ref<HTMLElement | null>(null);
/** 状态浮窗的定位参照盒 */
const chipAnchorRef = ref<HTMLElement | null>(null);
/** 组件根（用于往上找输入框卡片） */
const rootRef = ref<HTMLElement | null>(null);

/** 浮窗 inline style：垂直位置用实测值，量不到时交给 CSS 兜底 */
const menuStyle = computed<Record<string, string> | undefined>(() =>
  menuLift.value === null ? undefined : { bottom: `${menuLift.value}px` },
);

/**
 * 量一次浮窗该有的抬升量。
 *
 * 参照盒取**输入框卡片**（.compose-box）而不是 textarea：
 * 浮窗要贴在卡片上沿外侧 —— 卡片上沿比 textarea 上沿高 12px 内边距，
 * 贴卡片才不显突兀。
 *
 * @param anchor 浮窗的定位参照盒（触发器所在的那一层）
 */
function measureLift(anchor: HTMLElement | null): void {
  const box = anchor?.closest('.compose-box');
  if (!anchor || !(box instanceof HTMLElement)) {
    // 拿不到参照盒：交回 CSS 兜底（静息态实测值），不硬填 0
    // ——填 0 会让浮窗直接压在触发器上，是比"偏一点"更糟的错。
    menuLift.value = null;
    return;
  }
  const a = anchor.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  menuLift.value = computeGoalMenuLift(a.bottom, b.top, MENU_GAP);
}

/** 当前打开的浮窗用哪个参照盒（两个浮窗互斥，同时只有一个开着） */
function anchorOfOpenMenu(): HTMLElement | null {
  if (addOpen.value) return addAnchorRef.value;
  if (statusOpen.value) return chipAnchorRef.value;
  return null;
}

/** 输入框尺寸变化时重算抬升量（拖 .cb-resize / 正文自动增高都会改高度） */
let boxObserver: ResizeObserver | null = null;

onMounted(() => {
  const box = rootRef.value?.closest('.compose-box');
  if (!(box instanceof HTMLElement)) return;
  boxObserver = new ResizeObserver(() => {
    const anchor = anchorOfOpenMenu();
    if (anchor !== null) measureLift(anchor);
  });
  boxObserver.observe(box);
});

onBeforeUnmount(() => {
  boxObserver?.disconnect();
  boxObserver = null;
});
</script>

<template>
  <div ref="rootRef" class="goal-tools">
    <div ref="addAnchorRef" class="goal-add">
      <button
        class="plus-btn"
        type="button"
        :aria-expanded="addOpen"
        aria-haspopup="true"
        :data-tooltip="t('input.attach.tooltip')"
        @click.stop="toggleAdd"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>
      <div v-if="addOpen" class="model-menu add-menu" role="menu" :style="menuStyle">
        <div class="menu-hint">{{ t('input.goal.addHint') }}</div>
        <button class="menu-item" type="button" role="menuitem" @click="onPickAttachment">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
          </svg>
          <span class="mi-label">{{ t('input.attach.label') }}</span>
        </button>
        <button class="menu-item" type="button" role="menuitem" @click="onPickGoal">
          <!-- 目标图标 = Lucide `goal`（官方 SVG 原样搬运，ISC 许可）。
               来源：github.com/lucide-icons/lucide/blob/main/icons/goal.svg
               三笔：缺口靶弧 + 靶心弧 + 从中心伸出的旗箭。用户截图里的正是这个形状。
               之前手画的版本被用户判"太丑"，改造图标库现成资产 —— 不自己画。 -->
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 13V2l8 4-8 4" />
            <path d="M20.561 10.222a9 9 0 1 1-12.55-5.29" />
            <path d="M8.002 9.997a5 5 0 1 0 8.9 2.02" />
          </svg>
          <span class="mi-label">{{ t('input.goal.menuLabel') }}</span>
          <span class="mi-desc">{{ t('input.goal.menuDesc') }}</span>
        </button>
      </div>
    </div>

    <!-- 可取消的目标标记（2026-11-03 第四版，按用户 GPT 截图定稿）。
         静息：`[◎ 目标]` 平铺，只是工具行里一个普通入口，看不出可点；
         悬停：胶囊底浮出，**左侧图标原地换成 × **，并给出「清除目标」提示。
         用户原话："他是鼠标移动不移动不一样的" —— 所以差异必须由 hover 驱动，
         且图标与 × 共用一个 15px 槽位（不是新增按钮），避免悬停时布局跳动。 -->
    <div v-if="showChip" ref="chipAnchorRef" class="goal-chip" :class="`is-${phase}`">
      <button
        class="chip-icon"
        type="button"
        :data-tooltip="t('input.goal.clearTooltip')"
        :aria-label="t('input.goal.clearTooltip')"
        @click.stop="onClearChip"
      >
        <!-- Lucide `goal`（官方 SVG，与浮窗菜单项同一个图标） -->
        <svg class="ic-goal" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12 13V2l8 4-8 4" />
          <path d="M20.561 10.222a9 9 0 1 1-12.55-5.29" />
          <path d="M8.002 9.997a5 5 0 1 0 8.9 2.02" />
        </svg>
        <svg class="ic-x" viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="8" cy="8" r="7.2" fill="currentColor" />
          <path d="M5.5 5.5l5 5M10.5 5.5l-5 5" stroke="var(--card)" stroke-width="1.6" stroke-linecap="round" />
        </svg>
      </button>
      <button
        class="chip-label"
        type="button"
        :title="chipTitle"
        :disabled="view === null"
        @click.stop="onChipBody"
      >
        <span v-if="view !== null" class="chip-dot" aria-hidden="true"></span>
        <span class="chip-text">{{ chipLabel }}</span>
      </button>

      <div v-if="statusOpen" class="model-menu status-menu" role="menu" :style="menuStyle">
        <div class="menu-hint">{{ menuTitle }}</div>
        <button
          v-for="action in actions"
          :key="action.kind"
          class="menu-item"
          type="button"
          role="menuitem"
          :disabled="isActionDisabled(action.kind)"
          @click="runAction(action)"
        >
          <span class="mi-label">{{ t(action.labelKey) }}</span>
        </button>
      </div>
    </div>

    <div v-if="addOpen || statusOpen" class="goal-backdrop" @click="onBackdrop"></div>
  </div>
</template>

<style scoped>
.goal-tools {
  display: inline-flex;
  align-items: center;
  gap: 10px;
}

/* 「+」圆钮：与发送钮同尺寸。
   2026-11-03 两个实测坑（Playwright 抓真实 DOM 才定位到，别凭样式表猜）：
   ① 底色 --muted 在白卡片上几乎与底同色 → 改描边 + --card 底；
   ② **svg 被压成 0 宽**：按钮是 inline-flex，svg 作为 flex item 参与收缩，
      量到 width:0，于是只剩空心圆、加号不画 → 必须 flex: none。 */
.plus-btn {
  width: 28px;
  height: 28px;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--input);
  border-radius: 50%;
  background: var(--card);
  color: var(--muted-foreground);
  cursor: pointer;
  transition: background var(--transition-fast), border-color var(--transition-fast),
    color var(--transition-fast);
}
.plus-btn:hover {
  background: var(--surface-hover);
  border-color: var(--muted-foreground);
  color: var(--foreground);
}
.plus-btn svg {
  width: 16px;
  height: 16px;
  flex: none;
}

.goal-add,
.goal-chip {
  position: relative;
  display: inline-flex;
  align-items: center;
}

/* 可取消标记（第四版）：静息态只是"图标 + 文字"，悬停才浮出胶囊底并把图标换成 ×。
   尺寸对齐同排 .meta-link（12px 字、24px 高），不抢戏。 */
.goal-chip {
  height: 24px;
  padding: 0 4px;
  border-radius: 12px;
  background: transparent;
  gap: 2px;
  transition: background var(--transition-fast);
}
/* 悬停整块才上底 —— 用户要的"鼠标移动不移动不一样"就落在这里 */
.goal-chip:hover {
  background: var(--muted);
}

/* 图标槽：15px 固定，两种图标共用同一格绝对定位叠放，
   切换只动 opacity / scale（不参与布局，悬停时不会挤动文字）。 */
.chip-icon {
  position: relative;
  width: 20px;
  height: 20px;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--muted-foreground);
  cursor: pointer;
}
.chip-icon svg {
  position: absolute;
  width: 15px;
  height: 15px;
  transition: opacity var(--transition-fast), transform var(--transition-fast);
}
.ic-x { opacity: 0; transform: scale(0.7); }
.chip-icon:hover .ic-goal,
.goal-chip:hover .ic-goal { opacity: 0; transform: scale(0.7); }
.chip-icon:hover .ic-x,
.goal-chip:hover .ic-x { opacity: 1; transform: scale(1); }

.chip-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 4px 0 2px;
  height: 22px;
  border: none;
  border-radius: 11px;
  background: transparent;
  font-size: 12px;
  line-height: 1;
  color: var(--muted-foreground);
  cursor: pointer;
  white-space: nowrap;
}
.chip-label:disabled { cursor: default; }
.chip-label:not(:disabled):hover { color: var(--foreground); }

.chip-dot {
  width: 6px;
  height: 6px;
  flex: none;
  border-radius: 50%;
  background: currentColor;
}
.chip-text { font-variant-numeric: tabular-nums; }

/* 相位配色：运行中=品牌语义色 + 呼吸点；受阻/额度耗尽=警示；终局=灰 */
.is-active .chip-label { color: var(--brand-accent); }
.is-active .chip-dot { animation: goal-chip-breathe 1.8s ease-in-out infinite; }
.is-active .chip-icon { color: var(--brand-accent); }
.is-blocked .chip-label,
.is-needs-user .chip-label { color: var(--destructive); }
.is-blocked .chip-icon,
.is-needs-user .chip-icon { color: var(--destructive); }
.is-paused .chip-dot,
.is-complete .chip-dot { opacity: 0.5; }
.is-unknown .chip-dot { border-radius: 1px; }

@keyframes goal-chip-breathe {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.3; }
}
@media (prefers-reduced-motion: reduce) {
  .is-active .chip-dot { animation: none; }
}

/* 浮窗：与模型 / 思考级别浮窗同款（.model-menu 的既有语言） */
/* 浮窗定位（2026-11-03 四轮定稿，最终改成实测法）。
 *
 * 演进（每轮都是用户截图反馈）：
 * 1. `calc(100% + 10px)`：只从 chip 上移 10px → 浮窗落在输入框内部，盖住正文。
 * 2. `152px`：按"输入框高 136px"硬算 → 浮窗飘进消息区，太高（"不用浮这么高"）。
 * 3. `105px`：按静息态实测值定 → 静息高度下正好贴住输入框上沿。
 * 4. **实测法（现在）**：写死的数值只在"输入框恰好是静息高度"时成立 ——
 *    触发器钉在输入框**底边**，输入框一长（用户拖 .cb-resize、正文自动增高），
 *    「触发器底边 → 输入框上沿」这段距离跟着变，写死的偏移就漂：
 *    浮窗压进输入区、盖住正文（正是第 1 轮被否的那个错）。
 *    改成打开浮窗那一刻量一次真实距离 + 8px 间隙，写进 inline style
 *    （见脚本区 measureLift / menuLift），输入框尺寸再变就重量一次。
 *
 * 这里的 `calc(100% + 105px)` 只作**兜底**：拿不到参照盒（DOM 结构变了）时
 * 退回静息态实测值，而不是让浮窗压在触发器上。
 */
.model-menu {
  position: absolute;
  left: 0;
  bottom: calc(100% + 105px);
  min-width: 190px;
  padding: 4px;
  z-index: 700;
  background: var(--popover);
  border: 1px solid var(--border);
  border-radius: 10px;
  box-shadow: var(--shadow-lg);
}

.menu-hint {
  padding: 5px 9px 6px;
  font-size: 11px;
  color: var(--muted-foreground);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 240px;
}

.menu-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 9px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  font-size: 12.5px;
  color: var(--foreground);
  text-align: left;
  cursor: pointer;
}
.menu-item:hover:not(:disabled) { background: var(--muted); }
.menu-item:disabled { opacity: 0.45; cursor: not-allowed; }
.menu-item svg { width: 15px; height: 15px; flex: none; color: var(--muted-foreground); }

.mi-label { white-space: nowrap; }
/* 描述文案：弱化、单行截断（GPT 的 "Set a goal to keep pursuing" 同位置） */
.mi-desc {
  font-size: 11.5px;
  color: var(--muted-foreground);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}

/* 点外部收起：透明遮罩只负责关浮窗，不拦视觉 */
.goal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 690;
}
</style>
