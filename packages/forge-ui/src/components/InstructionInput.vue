<script setup lang="ts">
import { ref, computed, nextTick, watch, onMounted, onUnmounted, getCurrentInstance } from 'vue';
import type {
  SessionStatus,
  ThinkingLevel,
  ModelThinkingLevels,
  SessionThinkingLevel,
  ProjectPickerDescriptor,
  ModelOption,
} from '../types';
import type { GoalStatusSnapshot } from '@forge/core';
import { call, subscribe, type PendingAttachment, type ConversationCompactResult, type SlashCommand, type GetSlashCommandsResult } from '../bridge';
import {
  detectSlashContext,
  filterCommands,
  buildInsertion,
  shouldOpenPanelInsteadOfInsert,
  formatCommandLabel,
  SOURCE_LABELS,
} from '../utils/slashCommand';
import { baseName, isImagePath } from '../attachmentText';
import { detectAtContext, filterAtFiles, detectMentionContext, filterMentionCandidates } from '../utils/atCompletion';
import { shouldConvertPasteToFile } from '../utils/pasteText';
import { draftKeyOf, loadDraft, saveDraft } from '../utils/composerDrafts';
import { prependQueuedText } from '../utils/prependQueuedText';
import { looksMonospace, isQueueItemClamped } from '../utils/queueText';
// 浏览器禁根入口 import（node:events 会炸，见 SettingsPanel.vue 注释）：白名单从瘦子路径导入
import { isAllowedAttachmentPath } from '@forge/core/attachments';
import { useToast } from '../composables/useToast';
import { openGitCommitDialog } from '../composables/useGitCommitDialog';
import { useI18n } from '../i18n/index.ts';
import { useCompactBanner, compactReductionPct } from '../composables/useCompactBanner';
import { goalStatusOf, markGoalClearing, markGoalStarting, markGoalEditResume } from '../composables/useGoalState';
import { isGoalEntryBlocked } from '../utils/goalChip';
import { goalUsageItems, runGoalClearSequence } from '../utils/goalPhase';
import { parseGoalStatus } from '../utils/goalStatus';
import { isSilentControlCommand } from '../utils/commandInput';
import ImageLightbox from './ImageLightbox.vue';
import BranchBadge from './BranchBadge.vue';
import GoalTools from './GoalTools.vue';

/**
 * 指令输入框。
 * 参考 ai-coding 的 composer 视觉，但精简为 textarea（非 contenteditable）。
 * 附件统一给路径：选择/粘贴/拖入只收集绝对路径随消息发送，内容由模型自行 read；
 * 剪贴板截图不在盘上，先由主进程落盘临时文件再给路径。
 * 模型切换为点击浮窗菜单（对齐原型 .menu 机制：点字样开、点外部关）。
 * P3-A：底部上下文用量区读取 conversation/getContextUsage，压缩按钮调用 compact。
 */
const props = defineProps<{
  /** 当前会话状态，streaming 时切换为停止按钮并禁用输入 */
  sessionStatus: SessionStatus;
  /** 可选模型列表（来自 model/queryModels）：一条 provider 配置 = 一项 */
  modelOptions: ModelOption[];
  /** 当前会话生效模型的别名锚点（来自 model/getSessionModel），null 表示未配置 */
  currentProviderId: string | null;
  /** 会话 ID（P3-A：读取上下文用量 / 手动压缩） */
  sessionId?: string;
  /** 当前会话待发送队列（CV-S09，FIFO 序）；不传则不渲染徽标 */
  queueItems?: string[];
  /** 项目选择器（SM-S01 v3.21）：单视图传入；不传则不渲染（多窗口窗口标题行已有项目 pill） */
  projectPicker?: ProjectPickerDescriptor;
  /** 项目根路径（@ 文件补全候选范围）；未传则 @ 补全不触发 */
  projectPath?: string;
  /** git 分支徽标目标项目路径（PM-S05）；未传则不渲染徽标 */
  gitProjectPath?: string;
  /** 显式 false 时隐藏「提交或推送」入口（空会话 hero，2026-09-23 反馈）；缺省显示 */
  commitEntry?: boolean;
  /** 归档只读（P3b）：归档会话禁用输入与发送，服务端 1007 兜底 */
  archivedReadonly?: boolean;
  /**
   * @ 成员候选（P4b，群话题）：participants ∩ 群成员、不含管理员。
   * 传入时 @ 浮窗列出成员（选中插入 `@名字`）；不传走原有 @ 文件补全。
   */
  mentionCandidates?: Array<{ botId: string; name: string }>;
}>();

const emit = defineEmits<{
  (e: 'send', text: string): void;
  (e: 'cancel'): void;
  /** 「↵立即」：立即发送队列第 index 条（打断语义），上层补 user 气泡并调 RPC */
  (e: 'queue-send-now', index: number): void;
  (e: 'model-change', providerId: string): void;
  /** 草稿态选中归属：项目路径；null = 自由对话（不选项目，v0.3） */
  (e: 'pick-project', path: string | null): void;
  /** 打开项目选择弹窗 */
  (e: 'open-project-picker'): void;
  /** 移除项目（仅删 forge 元数据，不删源文件/会话） */
  (e: 'remove-project', path: string): void;
  /** CV-S15：点状态位请求打开目标跟踪抽屉 */
  (e: 'open-goal-tracker'): void;
}>();

/**
 * 当前组件实例：Vue 的 emit() 返回 void，拿不到父级 @send 监听（ConversationView.onSend）
 * 的 Promise；vnode.props.onSend 就是那个监听器，直接调用可拿到它的 Promise（P1-6）。
 */
const currentInstance = getCurrentInstance();

const text = ref('');
/** 待发附件（统一给路径）：只存路径与嗅探标记 */
const attachments = ref<PendingAttachment[]>([]);
const attachError = ref<string | null>(null);
let attachErrorTimer: ReturnType<typeof setTimeout> | null = null;
const textareaRef = ref<HTMLTextAreaElement | null>(null);
const inputBoxRef = ref<HTMLElement | null>(null);
const attachRowRef = ref<HTMLElement | null>(null);
const focused = ref(false);
const modelMenuOpen = ref(false);
/** 项目选择器下拉开关（SM-S01 v3.21） */

// ===== 输入历史翻阅（CLI 风格，方案 B：仅输入框为空时触发） =====
// 存储：本会话的 user 输入按发送顺序倒序（0=最新），上限 100，localStorage 持久化
// 状态：cursor = -1（当前编辑，未在历史中），0..n-1（历史索引，0 是最近）
// 触发：↑ 在空输入框 + 浮窗关闭 → cursor+1 + 替换；↓ → cursor-1 + 替换
// 边界：cursor 走过最新回到 -1 时 text 清空（待编辑草稿已暂存/恢复）
const HISTORY_MAX = 100;
const historyList = ref<string[]>([]);
const historyCursor = ref(-1);
let pendingDraft = ''; // 进入历史前暂存当前编辑内容；回到 -1 时回填

function historyKey(sid: string | undefined): string | null {
  return sid ? `forge.inputHistory.${sid}` : null;
}

function loadHistory(sid: string | undefined): void {
  const k = historyKey(sid);
  if (!k) {
    historyList.value = [];
    historyCursor.value = -1;
    pendingDraft = '';
    return;
  }
  try {
    const raw = localStorage.getItem(k);
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    historyList.value = Array.isArray(arr) ? arr.filter((s): s is string => typeof s === 'string') : [];
  } catch {
    historyList.value = [];
  }
  historyCursor.value = -1;
  pendingDraft = '';
}

function saveHistory(): void {
  const k = historyKey(props.sessionId);
  if (!k) return;
  try {
    localStorage.setItem(k, JSON.stringify(historyList.value));
  } catch {
    // 配额溢出等异常静默
  }
}

/** 发送成功时调用：去重（与最近一条相同则不入栈），上限截断后落盘 */
function pushHistory(s: string): void {
  if (!props.sessionId) return; // 草稿态不入栈
  const trimmed = s.trim();
  if (trimmed === '') return;
  const list = historyList.value;
  if (list[0] === trimmed) return; // 与最近一条相同，去重
  list.unshift(trimmed);
  if (list.length > HISTORY_MAX) list.length = HISTORY_MAX;
  saveHistory();
}

const projMenuOpen = ref(false);

function toggleProjMenu(): void {
  // 仅草稿态（新会话）可弹：已创建会话归属不可换，浮窗不弹
  if (props.projectPicker?.mode !== 'draft') return;
  projMenuOpen.value = !projMenuOpen.value;
}

function onPickProject(path: string | null): void {
  projMenuOpen.value = false;
  if (path !== props.projectPicker?.currentPath) emit('pick-project', path);
}

function onOpenProjectPicker(): void {
  projMenuOpen.value = false;
  emit('open-project-picker');
}

/** 项目删除两阶段确认（与 ProjectTree 同模式）：首点变红「确认删除」，3s 内再点才 emit */
const projDeleteConfirmPath = ref<string | null>(null);
let projDeleteConfirmTimer: ReturnType<typeof setTimeout> | null = null;

function onProjDelete(path: string): void {
  if (projDeleteConfirmPath.value === path) {
    if (projDeleteConfirmTimer) clearTimeout(projDeleteConfirmTimer);
    projDeleteConfirmPath.value = null;
    projMenuOpen.value = false;
    emit('remove-project', path);
    return;
  }
  projDeleteConfirmPath.value = path;
  if (projDeleteConfirmTimer) clearTimeout(projDeleteConfirmTimer);
  projDeleteConfirmTimer = setTimeout(() => {
    projDeleteConfirmPath.value = null;
  }, 3000);
}

// ===== CV-S08：斜杠命令浮窗（AC-CV-026~030/032/033） =====
/** 会话级命令清单缓存（初值 []；会话切换 / slashCommandsUpdated 事件时清空重拉） */
const commands = ref<SlashCommand[]>([]);
/** 浮窗开关 */
const commandPanelOpen = ref(false);
/** 命令清单加载中（首次查询要扫磁盘资源，浮窗先开、清单后到） */
const slashLoading = ref(false);
/** 当前高亮索引（默认 0） */
const highlightIndex = ref(0);
/** 按过滤串过滤后的可见命令 */
const filteredCommands = ref<SlashCommand[]>([]);
/** 拉取在途守卫：避免多个 / 输入竞态重复请求 */
let slashFetching = false;
/** 拉取代际编号：只应用最新一次响应，避免交错覆盖 */
let slashLoadGen = 0;

const { success: toastSuccess, error: toastError } = useToast();
const { t } = useI18n();

/** git 徽标/提交入口的忙态（2026-09-23 用户口径修正）：只看当前会话自身是否 streaming，
 *  同项目其他会话执行中不锁本会话的提交/切分支（不同会话可以提交不同的代码） */
const gitBusy = computed(() => props.sessionStatus === 'streaming');

/** 状态行「提交或推送」入口（GC-S11）：busy 禁用，弹窗挂在 App.vue 根 */
function openCommitDialog(): void {
  if (gitBusy.value || !props.gitProjectPath) return;
  openGitCommitDialog({
    projectPath: props.gitProjectPath,
    projectName: props.projectPicker?.currentName,
    sessionId: props.sessionId,
  });
}
/** 非 git 项目不渲染入口（AC：与 BranchBadge isGitRepo 语义一致）；真值由 BranchBadge git-repo 事件回填 */
const gitIsRepo = ref(false);
/** goal 接入：pi-goal 状态行原文（按当前会话取；null = 无目标 ⇒ 徽标不渲染） */
const goalStatusText = computed(() => goalStatusOf(props.sessionId));
watch(
  () => props.gitProjectPath,
  () => {
    gitIsRepo.value = false;
  },
  { immediate: true },
);
const { markCompacting, clear: clearCompactBanner } = useCompactBanner();

// ===== MP-S05：思考级别切换器（模型选择旁紧凑下拉；非推理模型隐藏入口） =====
/** 当前模型可用级别（来自 model/getModelThinkingLevels；仅 ["off"] 时隐藏切换器） */
const availableLevels = ref<ThinkingLevel[]>([]);
/** 会话当前生效思考级别（来自 model/getSessionThinkingLevel） */
const currentLevel = ref<ThinkingLevel | null>(null);
const levelMenuOpen = ref(false);
/** max 金色扫光动画开关（纯视觉，不影响输入）：见 flashMaxCell */
const maxSweepOn = ref(false);
let maxSweepTimer: ReturnType<typeof setTimeout> | null = null;
/** 会话/模型切换竞态代际编号：只应用最新一次查询响应，避免交错覆盖 */
let tlGen = 0;

const isStreaming = computed(() => props.sessionStatus === 'streaming');

// 进行中转轮（与终端 pi 同帧序列、同 80ms 步进）：仅以 placeholder 前缀呈现，输入非空时随 placeholder 一起隐藏
const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'] as const;
const spinnerIdx = ref(0);
const spinnerFrame = computed(() => SPINNER_FRAMES[spinnerIdx.value] ?? SPINNER_FRAMES[0]);
let spinnerTimer: ReturnType<typeof setInterval> | null = null;
watch(
  isStreaming,
  (on) => {
    if (spinnerTimer) {
      clearInterval(spinnerTimer);
      spinnerTimer = null;
    }
    if (on) {
      spinnerTimer = setInterval(() => {
        spinnerIdx.value = (spinnerIdx.value + 1) % SPINNER_FRAMES.length;
      }, 80);
    } else {
      spinnerIdx.value = 0;
    }
  },
  { immediate: true },
);

const charCount = computed(() => text.value.length);
const MAX_CHARS = 8000;

// ===== P3-A：上下文用量 =====
interface ContextUsageInfo {
  tokens: number | null;
  contextWindow: number;
  percent: number | null;
}
const usage = ref<ContextUsageInfo | null>(null);
const usageError = ref<string | null>(null);
/** 手动压缩进行中（点击压缩按钮 → RPC 返回） */
const compacting = ref(false);
/** 自动压缩进行中（conversation.compacting → compacted 事件区间） */
const autoCompacting = ref(false);

const usagePercent = computed(() => {
  if (usage.value === null || usage.value.percent === null) return null;
  return Math.round(usage.value.percent * 10) / 10;
});
const usagePct = computed(() => (usagePercent.value === null ? 0 : usagePercent.value));
const usageLabel = computed(() => {
  if (usage.value === null) return '—';
  const pct = usagePercent.value;
  if (pct === null) return `${usage.value.tokens ?? '?'} tokens`;
  return `${pct}%`;
});
const usageWarning = computed(() => usagePercent.value !== null && usagePercent.value >= 80);

/** 压缩期间锁定输入（手动或自动）：上下文重建中发送会造成内容错位 */
const inputLocked = computed(() => compacting.value || autoCompacting.value || props.archivedReadonly === true);
/** 待发送队列（CV-S09）：忙时发送入队，上限 5 条 */
const queueList = computed(() => props.queueItems ?? []);
const QUEUE_MAX = 5;
const queuePanelOpen = ref(false);

/** 各条目是否因一行放不下而被截断（决定要不要挂原生 title 提示全文，渲染后实测，非按字数猜） */
const queueClamped = ref<ReadonlySet<number>>(new Set());
const queuePanelRef = ref<HTMLElement | null>(null);

function isQueueClamped(i: number): boolean {
  return queueClamped.value.has(i);
}

/**
 * 实测哪些条目被截断了。
 *
 * 不能按字数猜——同一条 68 字的路径在 890px 宽下 1 行放得下、在窄窗下要截断。
 * 判据是 utils/queueText.ts 的 isQueueItemClamped：收趟态是 nowrap + 省略号，
 * 溢出体现在横向（scrollWidth > clientWidth）。
 */
function measureQueueOverflow(): void {
  const panel = queuePanelRef.value;
  if (!panel) return;
  const next = new Set<number>();
  for (const el of Array.from(panel.querySelectorAll<HTMLElement>('.queue-item'))) {
    const i = Number(el.dataset.index);
    if (!Number.isInteger(i)) continue;
    const textEl = el.querySelector<HTMLElement>('.queue-item-text');
    if (textEl && isQueueItemClamped(textEl)) next.add(i);
  }
  queueClamped.value = next;
}

/** 宽度变了（窗口缩放 / 内容列切换）行数就会变，必须重测 */
function onQueueViewportResize(): void {
  nextTick(measureQueueOverflow);
}

/** 打开/关闭面板：打开时重测（队列可能已变，旧的实测值不作数） */
function toggleQueuePanel(): void {
  queuePanelOpen.value = !queuePanelOpen.value;
  if (!queuePanelOpen.value) return;
  nextTick(measureQueueOverflow);
  window.addEventListener('resize', onQueueViewportResize);
}

// 队列内容变化（入队/派发/删除/切会话）后重测溢出：条目下标整体左移，实测值必须跟着刷新
watch(queueList, () => {
  nextTick(measureQueueOverflow);
});
const canSend = computed(
  () => (text.value.trim().length > 0 || attachments.value.length > 0) && !inputLocked.value,
);

/**
 * 流式期间禁止压缩：pi 的 compact() 会先 abort 当前轮，导致正在生成的回答被
 * 静默截断（以 stopReason=aborted 入库）。宁可禁用，也不让用户莫名丢回答。
 */
const compactDisabled = computed(() => compacting.value || autoCompacting.value || isStreaming.value);
const compactLabel = computed(() =>
  compacting.value || autoCompacting.value ? t('input.compacting') : t('input.compact'),
);
const compactTitle = computed(() => {
  if (compacting.value || autoCompacting.value) return t('input.compacting');
  if (isStreaming.value) return t('input.compact.streamingTitle');
  return t('input.compact.context');
});

/**
 * 压缩结果 toast 文案：减少百分比优先（用户对比例更有感），
 * 附带前后 token 变化做细节；数据不足退回简文。
 */
function formatCompactToast(r: ConversationCompactResult): string {
  const pct = compactReductionPct(r.tokensBefore, r.tokensAfter);
  if (typeof r.tokensBefore === 'number' && typeof r.tokensAfter === 'number') {
    return pct !== null
      ? t('input.compact.doneTokensPct', { before: r.tokensBefore, after: r.tokensAfter, pct })
      : t('input.compact.doneTokens', { before: r.tokensBefore, after: r.tokensAfter });
  }
  return t('input.compact.done');
}

/** 拉取当前会话上下文用量（P3-A） */
async function refreshUsage(): Promise<void> {
  if (!props.sessionId) return;
  try {
    const res = await call<{ usage: ContextUsageInfo | null }>('conversation/getContextUsage', {
      sessionId: props.sessionId,
    });
    usage.value = res.usage ?? null;
    usageError.value = null;
  } catch (e) {
    usageError.value = e instanceof Error ? e.message : '';
    usage.value = null;
  }
}

/** 手动压缩（P3-A）：压缩中锁定输入 + 压缩中横幅；结果走全局 toast（同切换模型款式） */
async function onCompact(): Promise<void> {
  if (!props.sessionId || compacting.value || autoCompacting.value || isStreaming.value) return;
  compacting.value = true;
  markCompacting(props.sessionId);
  try {
    const res = await call<{ result: ConversationCompactResult }>('conversation/compact', {
      sessionId: props.sessionId,
    });
    const r = res.result;
    if (!r.ok) {
      toastError(r.message ?? t('input.compact.failed'));
      clearCompactBanner(props.sessionId);
      return;
    }
    await refreshUsage();
    // bug 兜底：pi 在压缩边界后可能返回 percent=null（UI 会显示"? tokens"），
    // 用压缩结果的 tokensAfter 合成压缩后百分比
    if (
      usage.value !== null &&
      usage.value.percent === null &&
      typeof r.tokensAfter === 'number' &&
      usage.value.contextWindow > 0
    ) {
      usage.value = {
        tokens: r.tokensAfter,
        contextWindow: usage.value.contextWindow,
        percent: (r.tokensAfter / usage.value.contextWindow) * 100,
      };
    }
    toastSuccess(formatCompactToast(r));
    clearCompactBanner(props.sessionId);
  } catch (e) {
    toastError(e instanceof Error ? e.message : t('input.compact.failed'));
    clearCompactBanner(props.sessionId);
  } finally {
    compacting.value = false;
    // compacting/compacted 事件可能因压缩中止不成对发射，RPC 返回即解锁输入
    autoCompacting.value = false;
  }
}

/** textarea 自适应高度上限：与拖拽盒子上限(320)对齐（320 − 上内边距12 − 底部预留54 − border2 ≈ 252，取 250），之后交给滚动条 */
const GROW_MAX = 250;

/**
 * textarea 自适应高度——只增长、不收缩覆盖手动拖拽的高度：
 * 输入字数变多时自动增高，直到与拖拽上限一致的上限后，剩余内容交给 textarea 滚动条。
 * 文本清空（发送/删空）时重置回默认高度（CSS min-height），长文本撑高的输入框不残留。
 */
function autoGrow(): void {
  const el = textareaRef.value;
  if (!el) return;
  if (text.value === '') {
    el.style.height = '';
    return;
  }
  const desired = Math.min(el.scrollHeight, GROW_MAX);
  const cur = parseFloat(el.style.height) || 0;
  if (desired > cur) el.style.height = desired + 'px';
}

function onInput(): void {
  autoGrow();
  if (text.value.length > MAX_CHARS) {
    text.value = text.value.slice(0, MAX_CHARS);
  }
  void refreshSlashPanel(true);
  void refreshAtPanel(true);
  refreshMentionPanel(true);
}

// ===== CV-S08：斜杠命令浮窗逻辑 =====
/** 拉取命令清单（会话级缓存；失败/空清单 → 浮窗显示「无可用命令」，不阻塞输入） */
async function fetchCommands(): Promise<void> {
  if (commands.value.length > 0 || slashFetching) return;
  slashFetching = true;
  slashLoading.value = true;
  const gen = ++slashLoadGen;
  try {
    const res = await call<GetSlashCommandsResult>('conversation/getSlashCommands', {
      sessionId: props.sessionId,
    });
    if (gen !== slashLoadGen) return;
    commands.value = res.commands ?? [];
  } catch (e) {
    if (gen !== slashLoadGen) return;
    console.warn('[slash] 拉取命令清单失败（降级为空清单）', e);
    commands.value = [];
  } finally {
    slashFetching = false;
    slashLoading.value = false;
  }
}

/**
 * 按当前光标处斜杠上下文刷新浮窗。
 * @param resetIndex 是否把高亮重置到首条（输入变化时）；光标移动（keyup/click）时不重置
 */
async function refreshSlashPanel(resetIndex: boolean): Promise<void> {
  const detect = (): ReturnType<typeof detectSlashContext> => {
    const el = textareaRef.value;
    const caret = el ? el.selectionStart : text.value.length;
    return detectSlashContext(text.value, caret);
  };
  let ctx = detect();
  if (!ctx.active) {
    commandPanelOpen.value = false;
    return;
  }
  // 先开浮窗再拉清单（B-07，FORGE-025）：首次查询要扫磁盘资源，冷启动可能几十秒，
  // 不能把浮窗卡在 await 之后。清单返回后用同一光标位刷新过滤结果。
  commandPanelOpen.value = true;
  if (commands.value.length === 0) {
    await fetchCommands();
    ctx = detect();
    if (!ctx.active) {
      commandPanelOpen.value = false;
      return;
    }
  }
  filteredCommands.value = filterCommands(commands.value, ctx.filter);
  if (resetIndex) {
    highlightIndex.value = 0;
  } else if (highlightIndex.value >= filteredCommands.value.length) {
    highlightIndex.value = Math.max(0, filteredCommands.value.length - 1);
  }
}

/** 光标移动（@click / @keyup）：浮窗打开时用最新光标位刷新过滤串 */
function onCursorMove(): void {
  if (commandPanelOpen.value) void refreshSlashPanel(false);
  if (atPanelOpen.value) void refreshAtPanel(false);
  if (mentionPanelOpen.value) refreshMentionPanel(false);
}

/** ↑↓ 高亮循环导航（首↔末） */
function moveHighlight(dir: number): void {
  const n = filteredCommands.value.length;
  if (n === 0) return;
  highlightIndex.value = (highlightIndex.value + dir + n) % n;
}

/**
 * 选中命令：用原始命令串（/name + 空格）替换 [lineStart, caret) 区间，美化名不入输入框。
 *
 * **目标命令特例**（2026-11-03 用户反馈"设定不目标，不应该这样，对话框直接显示"）：
 * 选中 `goal` 不再往输入框插 `/goal `，而是**直接弹目标对话框**。
 *
 * 为什么只对 goal 开特例、不改通用逻辑：`applyCommand` 是所有命令共用的插入函数
 * （skill / prompt / 其它扩展命令全靠它），改通用行为会波及全部命令。而 goal 是
 * 唯一"需要一个结构化输入框"的命令 —— 目标动辄多行、要显示当前全文与用量摘要，
 * 塞进单行文本再让用户回车，既容易踩"回车=换行不发送"，也看不到上下文。
 */
function applyCommand(cmd: SlashCommand): void {
  const el = textareaRef.value;
  const caret = el ? el.selectionStart : text.value.length;
  const ctx = detectSlashContext(text.value, caret);
  const lineStart = ctx.active ? ctx.lineStart : 0;

  // 目标命令：清掉刚敲的 `/goal…` 前缀并**进入目标模式**（2026-11-03 用户定稿：
  // 目标是模式开关，不是弹框）。清前缀是为了不在输入框里留下半截 `/go`。
  if (shouldOpenPanelInsteadOfInsert(cmd.name)) {
    text.value = text.value.slice(0, lineStart) + text.value.slice(caret);
    commandPanelOpen.value = false;
    autoGrow();
    if (isGoalEntryBlocked(goalStatusText.value)) {
      // 已有目标在跑：不静默忽略，明确告诉用户去状态位操作
      toastError(t('input.goal.alreadyRunning'));
    } else {
      goalMode.value = true;
      goalModeIsEdit.value = false; // 斜杠入口同样清编辑残留（P1-4）
      goalSnapshot.value = null;
      nextTick(() => textareaRef.value?.focus());
    }
    return;
  }

  const insertion = buildInsertion(cmd.name);
  text.value = text.value.slice(0, lineStart) + insertion + text.value.slice(caret);
  commandPanelOpen.value = false;
  autoGrow();
  nextTick(() => {
    const pos = lineStart + insertion.length;
    if (el) {
      el.focus();
      el.setSelectionRange(pos, pos);
    }
  });
}

function onBlur(): void {
  focused.value = false;
  commandPanelOpen.value = false;
  atPanelOpen.value = false;
  mentionPanelOpen.value = false;
}

// ===== @ 弹文件补全（CV-S01 扩展 v3.30：与附件 @路径行协议闭环） =====
/** @ 浮窗开关 */
const atPanelOpen = ref(false);
/** 候选文件清单（按 projectPath 缓存一次拉取，逐键本地过滤） */
const atCandidates = ref<string[]>([]);
/** 缓存归属项目路径（null = 未拉取） */
const atLoadedFor = ref<string | null>(null);
const atFetching = ref(false);
/** 过滤后可见候选 */
const atFiltered = ref<string[]>([]);
/** 当前高亮索引 */
const atHighlight = ref(0);

/** 拉取候选文件（每项目一次；失败降级空清单不阻塞输入） */
async function fetchAtCandidates(): Promise<void> {
  const root = props.projectPath;
  if (!root || atLoadedFor.value === root || atFetching.value) return;
  atFetching.value = true;
  try {
    const files = await window.forge.file.listProjectFiles(root);
    if (props.projectPath !== root) return; // 拉取期间已切项目，丢弃
    atCandidates.value = files;
    atLoadedFor.value = root;
  } catch (e) {
    console.warn('[at] 拉取文件候选失败（降级为空清单）', e);
    atCandidates.value = [];
    atLoadedFor.value = root;
  } finally {
    atFetching.value = false;
  }
}

/** 按当前光标处 @ 上下文刷新浮窗（与斜杠浮窗互斥；无项目路径不触发） */
async function refreshAtPanel(resetIndex: boolean): Promise<void> {
  const el = textareaRef.value;
  const caret = el ? el.selectionStart : text.value.length;
  const ctx = detectAtContext(text.value, caret);
  if (!ctx.active || !props.projectPath) {
    atPanelOpen.value = false;
    return;
  }
  commandPanelOpen.value = false;
  if (atLoadedFor.value !== props.projectPath) {
    await fetchAtCandidates();
    const recheck = detectAtContext(text.value, el ? el.selectionStart : text.value.length);
    if (!recheck.active) {
      atPanelOpen.value = false;
      return;
    }
  }
  atPanelOpen.value = true;
  atFiltered.value = filterAtFiles(atCandidates.value, ctx.filter);
  if (resetIndex) {
    atHighlight.value = 0;
  } else if (atHighlight.value >= atFiltered.value.length) {
    atHighlight.value = Math.max(0, atFiltered.value.length - 1);
  }
}

function moveAtHighlight(dir: number): void {
  const n = atFiltered.value.length;
  if (n === 0) return;
  atHighlight.value = (atHighlight.value + dir + n) % n;
}

/** 选中文件：移除 [atStart, caret) 的 @token，文件进待发区（与选择/粘贴/拖拽同链路） */
function applyAtFile(file: string): void {
  const el = textareaRef.value;
  const caret = el ? el.selectionStart : text.value.length;
  const ctx = detectAtContext(text.value, caret);
  const atStart = ctx.active ? ctx.atStart : caret;
  text.value = text.value.slice(0, atStart) + text.value.slice(caret);
  atPanelOpen.value = false;
  autoGrow();
  void addPaths([file]);
  nextTick(() => {
    if (el) {
      el.focus();
      el.setSelectionRange(atStart, atStart);
    }
  });
}

/** @ 候选项展示：文件名 + 去项目前缀的目录提示 */
function atItemParts(p: string): { name: string; dir: string } {
  const name = baseName(p);
  let dir = p.slice(0, p.length - name.length);
  if (props.projectPath) {
    const normRoot = props.projectPath.replace(/[\\/]+$/, '');
    const normDir = dir.replace(/\\/g, '/');
    const normRootSlash = normRoot.replace(/\\/g, '/') + '/';
    if (normDir.toLowerCase().startsWith(normRootSlash.toLowerCase())) {
      dir = normDir.slice(normRootSlash.length);
    }
  }
  return { name, dir };
}

// ===== @ 成员候选（P4b 群话题：与文件补全共用浮窗样式，互斥显示） =====
/** 成员浮窗开关 */
const mentionPanelOpen = ref(false);
/** 过滤后的成员候选 */
const mentionFiltered = ref<Array<{ botId: string; name: string }>>([]);
/** 当前高亮索引 */
const mentionHighlight = ref(0);

/** 按光标处 @ 上下文刷新成员浮窗（有候选才触发；全角 ＠ 同样识别） */
function refreshMentionPanel(resetIndex: boolean): void {
  const candidates = props.mentionCandidates;
  if (candidates === undefined || candidates.length === 0) {
    mentionPanelOpen.value = false;
    return;
  }
  const el = textareaRef.value;
  const caret = el ? el.selectionStart : text.value.length;
  const ctx = detectMentionContext(text.value, caret);
  if (!ctx.active) {
    mentionPanelOpen.value = false;
    return;
  }
  commandPanelOpen.value = false;
  atPanelOpen.value = false;
  mentionPanelOpen.value = true;
  mentionFiltered.value = filterMentionCandidates(candidates, ctx.filter);
  if (resetIndex) {
    mentionHighlight.value = 0;
  } else if (mentionHighlight.value >= mentionFiltered.value.length) {
    mentionHighlight.value = Math.max(0, mentionFiltered.value.length - 1);
  }
}

function moveMentionHighlight(dir: number): void {
  const n = mentionFiltered.value.length;
  if (n === 0) return;
  mentionHighlight.value = (mentionHighlight.value + dir + n) % n;
}

/** 选中成员：把 [atStart, caret) 的 @token 替换成 `@名字 `（继续打字不粘连） */
function applyMention(item: { botId: string; name: string }): void {
  const el = textareaRef.value;
  const caret = el ? el.selectionStart : text.value.length;
  const ctx = detectMentionContext(text.value, caret);
  const atStart = ctx.active ? ctx.atStart : caret;
  const insertion = `@${item.name} `;
  text.value = text.value.slice(0, atStart) + insertion + text.value.slice(caret);
  mentionPanelOpen.value = false;
  autoGrow();
  nextTick(() => {
    const pos = atStart + insertion.length;
    if (el) {
      el.focus();
      el.setSelectionRange(pos, pos);
    }
  });
}

// ===== 上边沿拖拽调整输入框高度（单窗口 / 多窗口通用） =====
// 上限：避免把消息区挤没 / 输入框挤出屏幕
const RESIZE_MAX = 320;
let rsStartY = 0;
let rsStartH = 0;
let rsFloor = 0;

/** 当前布局下盒子最小高度：上内边距 + 附件行实高（v3.39 贴图后计入，防拖拽下限以下内容溢出重叠）+ 输入区最小高度 + 底部预留 + 上下 border。
 *  盒子是 border-box（global.css `* { box-sizing: border-box }`），内联 height 要把 border 也算进去，
 *  早期版本这里写成 −2，拖拽能到比静息高度再矮 4px 的盒子、输入区溢进内边距。+2 之后下限 = 静息高度。 */
function minBoxHeight(): number {
  const el = inputBoxRef.value;
  if (!el) return 136;
  const cs = getComputedStyle(el);
  const pt = parseFloat(cs.paddingTop) || 0;
  const pb = parseFloat(cs.paddingBottom) || 0;
  const bt = parseFloat(cs.borderTopWidth) || 0;
  const bb = parseFloat(cs.borderBottomWidth) || 0;
  const ta = textareaRef.value;
  const taMin = ta ? parseFloat(getComputedStyle(ta).minHeight) || 0 : 0;
  const attachH = attachRowRef.value?.offsetHeight ?? 0;
  return Math.max(pt + attachH + taMin + pb + bt + bb, 136);
}

function onResizeDown(e: PointerEvent): void {
  const el = inputBoxRef.value;
  if (!el) return;
  e.preventDefault();
  // 稳定底线＝附件行实高 + 输入区最小高度 + 上下预留（minBoxHeight）：拖拽最低也不能让内容溢出重叠
  rsFloor = minBoxHeight();
  rsStartY = e.clientY;
  rsStartH = el.offsetHeight;
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
}
function onResizeMove(e: PointerEvent): void {
  // 流光高亮跟随鼠标 X：pointermove 在 hover 与拖拽（指针捕获）下都会触发
  const band = e.currentTarget as HTMLElement;
  band.style.setProperty('--seg-x', `${e.clientX - band.getBoundingClientRect().left}px`);
  if (rsStartH === 0) return;
  const el = inputBoxRef.value;
  if (!el) return;
  const dh = rsStartY - e.clientY;
  const h = Math.min(RESIZE_MAX, Math.max(rsFloor, rsStartH + dh));
  el.style.height = h + 'px';
}
function onResizeUp(e: PointerEvent): void {
  rsStartH = 0;
  try {
    (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
  } catch {
    // 忽略
  }
}

// 附件增减后，手动拖过的固定高度盒子若低于新下限则抬起（先贴图后拖拽/先拖矮后贴图两序均覆盖）
watch(
  () => attachments.value.length,
  async () => {
    await nextTick(); // 等 attach-row 渲染出实际高度
    const el = inputBoxRef.value;
    if (!el || el.style.height === '') return; // auto 高度自然增长，无需干预
    const need = minBoxHeight();
    if (el.offsetHeight < need) el.style.height = need + 'px';
  },
);

function onKeydown(ev: KeyboardEvent): void {
  if (!ev.isComposing && mentionPanelOpen.value) {
    // 成员 @ 浮窗打开期间消费导航/选择/关闭键（与文件 @ 浮窗互斥）
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      moveMentionHighlight(1);
      return;
    }
    if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      moveMentionHighlight(-1);
      return;
    }
    if (ev.key === 'Enter' || ev.key === 'Tab') {
      ev.preventDefault();
      const item = mentionFiltered.value[mentionHighlight.value];
      if (item) applyMention(item);
      return;
    }
    if (ev.key === 'Escape') {
      ev.preventDefault();
      mentionPanelOpen.value = false;
      return;
    }
  }
  if (!ev.isComposing && atPanelOpen.value) {
    // @ 浮窗打开期间消费导航/选择/关闭键，避免误触发消息发送
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      moveAtHighlight(1);
      return;
    }
    if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      moveAtHighlight(-1);
      return;
    }
    if (ev.key === 'Enter' || ev.key === 'Tab') {
      ev.preventDefault();
      const file = atFiltered.value[atHighlight.value];
      if (file) applyAtFile(file);
      return;
    }
    if (ev.key === 'Escape') {
      ev.preventDefault();
      atPanelOpen.value = false;
      return;
    }
  }
  if (!ev.isComposing && commandPanelOpen.value) {
    // 浮窗打开期间消费导航/选择/关闭键，避免误触发消息发送
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      moveHighlight(1);
      return;
    }
    if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      moveHighlight(-1);
      return;
    }
    if (ev.key === 'Enter' || ev.key === 'Tab') {
      ev.preventDefault();
      const item = filteredCommands.value[highlightIndex.value];
      if (item) applyCommand(item);
      return;
    }
    if (ev.key === 'Escape') {
      ev.preventDefault();
      commandPanelOpen.value = false;
      return;
    }
  }
  if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
    ev.preventDefault();
    onSend();
    return;
  }
  // 输入历史翻阅：方案 B——仅输入框为空时（且浮窗都关闭）才拦截 ↑/↓
  // 避免误删用户正在输入的内容；已在历史模式（cursor>=0）时继续拦截 ↑/↓ 走完历史
  if (!atPanelOpen.value && !commandPanelOpen.value
      && (text.value === '' || historyCursor.value >= 0)
      && historyList.value.length > 0) {
    if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (historyCursor.value === -1) {
        pendingDraft = ''; // 已是空，无需保留草稿
      }
      const next = historyCursor.value + 1;
      if (next < historyList.value.length) {
        historyCursor.value = next;
        text.value = historyList.value[next]!;
        nextTick(autoGrow);
      }
      return;
    }
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      if (historyCursor.value === -1) return; // 已在当前编辑态
      const next = historyCursor.value - 1;
      if (next < 0) {
        historyCursor.value = -1;
        text.value = pendingDraft;
        pendingDraft = '';
        nextTick(autoGrow);
      } else {
        historyCursor.value = next;
        text.value = historyList.value[next]!;
        nextTick(autoGrow);
      }
      return;
    }
  }
}

// ===== 目标（goal 接入，2026-11-03）=====
/**
 * 目标操作浮窗里的动作：直接发斜杠命令（暂停 / 恢复 / 清除）。
 *
 * **清除要额外中止当前轮**（2026-11-03 真机实测）：
 * pi-goal 的 `clearGoal` 只清目标状态（`clearActiveGoalState` 里**没有** `abortCurrentTurn`，
 * 而暂停用的 `stopActiveGoal` 有），所以清除后模型这一轮仍会继续跑到自然结束 ——
 * 用户点「清除」却看到助手还在输出，体感就是"清除没生效"。
 *
 * pi-goal 的 README 也写明「只负责状态，不负责任务调度…不取消活跃轮次」，
 * 所以中止当前轮是**宿主的职责**：这里补一次 `conversation/cancelStream`。
 * 只对 clear 补，pause 由 pi-goal 自己 abort，重复调用没必要（也避免打断别的轮次）。
 */
async function sendGoalCommand(command: string): Promise<void> {
  if (command === '/goal clear') {
    // 先落清除抑制：cancelStream 未落定/失败或旧状态事件迟到时，状态位不得复活（AC-CV-061）
    markGoalClearing(props.sessionId);
    // P1-6：Vue 的 emit('send') 返回 void，await nextTick() 只等 DOM flush、等不到
    // conversation/sendMessage 完成 → clear 的 cancelStream 会抢在落盘前跑。
    // 这里改走父级 onSend 监听器（见 dispatchSendAwaitable）拿到它的 Promise，
    // 等 /goal clear 的 sendMessage 真正落定后再 cancelStream。
    await runGoalClearSequence(
      () => dispatchSendAwaitable(command),
      async () => {
        try {
          await call('conversation/cancelStream', { sessionId: props.sessionId });
        } catch (e) {
          // 当前没有在跑的轮次（cancelStream 幂等，但接口可能返回非 0）——
          // 这不是错误，静默即可，不能让"清除"因为中止失败而报红。
          console.warn('[goal] 清除后中止当前轮失败（通常是无活跃轮次）', e);
        }
      },
    );
    return;
  }
  if (command === '/goal resume') {
    // CV-S15：恢复同一目标会轮换 goal id，但步骤延续，保留步骤视图
    markGoalEditResume(props.sessionId);
  }
  emit('send', command);
}

/**
 * 调父级 @send 监听器并拿回它的 Promise（P1-6）。
 *
 * emit() 是同步 void，拿不到 ConversationView.onSend 的 async 返回值；
 * 模板 `@send="onSend"` 编译后就在 vnode.props.onSend 上，直接调用即可拿到
 * 整条发送链（含 conversation/sendMessage）的 Promise。
 */
function dispatchSendAwaitable(text: string): void | Promise<unknown> {
  const handler = currentInstance?.vnode.props?.onSend as unknown;
  if (typeof handler === 'function') return (handler as (t: string) => void | Promise<unknown>)(text);
  emit('send', text);
  return undefined;
}

// ===== 目标模式（goal 接入，2026-11-03 第二轮）=====
/**
 * 是否处于「目标模式」（GPT 式模式开关，用户 2026-11-03 截图定稿）。
 *
 * 语义：开启后输入框里的内容**直接就是目标**，发送时自动包成 `/goal <目标>`；
 * placeholder 同步切成目标提示，用户不需要记命令、也不弹任何对话框。
 *
 * 为什么是模式而不是弹框：用户在别处（弹框）写一遍目标，输入框的指引就白费了；
 * 而且目标本质上就是"这一轮要对 AI 说什么"，天然属于输入框。
 */
const goalMode = ref(false);

/** 本次目标模式承载的是「编辑已有目标」还是「新建目标」（决定发 /goal edit 还是 /goal） */
const goalModeIsEdit = ref(false);

/** 编辑目标时 goal/status 取回的快照：供用量摘要展示；离开目标模式即清（P1-5） */
const goalSnapshot = ref<GoalStatusSnapshot | null>(null);

/** 用量摘要（AC-CV-062）：轮次/token/时长/熔断计数，字段全部来自 pi-goal 快照 */
const goalUsage = computed(() =>
  goalMode.value ? goalUsageItems(goalSnapshot.value, parseGoalStatus(goalStatusText.value)?.turnLabel ?? null) : [],
);

/** 输入框占位：目标模式优先（用户看到的是"这里写目标"） */
const placeholderText = computed<string>(() => {
  if (isStreaming.value) return t('input.placeholder.streaming', { frame: spinnerFrame.value });
  if (compacting.value || autoCompacting.value) return t('input.placeholder.compacting');
  if (goalMode.value) return t('input.goal.placeholder');
  return t('input.placeholder.default');
});

/**
 * 进入目标模式（浮窗里选中「目标」）。
 *
 * 不弹任何对话框：标记出现 + placeholder 切换，用户**在输入框里直接写目标**，
 * Enter 发送时自动包成 `/goal <目标>`。
 */
function enableGoalMode(): void {
  // 已有目标在跑：不静默忽略，明确告诉用户去标记上操作
  if (isGoalEntryBlocked(goalStatusText.value)) {
    toastError(t('input.goal.alreadyRunning'));
    return;
  }
  goalMode.value = true;
  goalModeIsEdit.value = false; // 新建入口不能继承上一次编辑态的残留（P1-4）
  goalSnapshot.value = null;
  nextTick(() => textareaRef.value?.focus());
}

/** 点标记的 × 退出目标模式（此时还没有目标在跑，不产生任何会话动作） */
function cancelGoalMode(): void {
  goalMode.value = false;
  goalModeIsEdit.value = false; // 退出编辑态必须一起复位（P1-4）
  goalSnapshot.value = null;
}

/**
 * 目标快照（编辑场景预留）：`goal/status` 读 pi-goal 写在会话转录里的 goal-state。
 * 目前主链路（新建目标）不需要它；保留给「编辑目标」这类需要回填全文的动作。
 */
async function loadGoalSnapshot(): Promise<GoalStatusSnapshot | null> {
  try {
    const res = await call<{ goal: GoalStatusSnapshot | null }>('goal/status', {
      sessionId: props.sessionId,
    });
    return res.goal ?? null;
  } catch (e) {
    console.warn('[goal] 读取目标失败', e);
    return null;
  }
}

/**
 * 编辑目标：把当前目标全文回填进输入框并进入目标模式，由用户改完按 Enter 发送。
 *
 * 为什么不直接发 `/goal edit`：pi-goal 的 edit 命令**必须自带目标全文**
 * （`Usage: /goal edit <goal_to_complete>`），它不会从已有状态里回填。
 * 直接发裸命令只会得到一行 Usage 提示 —— 这就是用户截图里的那个故障。
 *
 * 也不走弹框：用户在输入框里改目标，和其他消息一致；Enter 直接提交
 * （发送时会被包成 `/goal edit <全文>`）。
 */
async function editGoal(): Promise<void> {
  const goal = await loadGoalSnapshot();
  if (goal === null) {
    toastError(t('input.goal.editUnavailable'));
    return;
  }
  text.value = goal.text;
  goalSnapshot.value = goal; // 用量摘要的数据源（P1-5）
  goalMode.value = true;
  // 标记「这次的目标模式承载的是一次 edit」，发送时用 /goal edit 而不是 /goal
  goalModeIsEdit.value = true;
  nextTick(() => {
    const el = textareaRef.value;
    if (el === null) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
    autoGrow();
  });
}

/**
 * `/goal <正文>` 才是「启动新目标」：裸 /goal、控制子命令（pause/resume/clear/status/stop）
 * 与 /goal edit 都不算 —— 前两类不能解除清除抑制，edit 改的是已有目标而不是新目标。
 */
function isNewGoalText(input: string): boolean {
  const trimmed = input.trim();
  return trimmed.startsWith('/goal ') && !isSilentControlCommand(trimmed);
}

/**
 * 编辑 / 恢复同一目标（CV-S15）：`/goal edit <全文>`、`/goal resume` 会轮换 goal id，
 * 但语义是同一目标延续，步骤视图必须保留（与「新建清空」区分开）。
 */
function isGoalEditOrResume(input: string): boolean {
  const trimmed = input.trim();
  return trimmed === '/goal resume' || trimmed.startsWith('/goal edit');
}

function onSend(): void {
  if (!canSend.value) return;
  const trimmed = text.value.trim();
  const atts = attachments.value;
  // CV-S09 队列上限：忙时入队前校验（软校验，双窗口极端并发可能超 1 条）
  if (isStreaming.value && queueList.value.length >= QUEUE_MAX) {
    toastError(t('input.queueFull', { max: QUEUE_MAX }));
    return;
  }
  // 密钥嗅探确认：flagged 附件（路径对应文件含疑似凭据）出域前需确认
  const flagged = atts.filter((a) => a.flagged);
  if (flagged.length > 0 && !window.confirm(
    t('input.secretConfirm', { names: flagged.map((a) => a.name).join('、') }),
  )) {
    return;
  }
  const paths = atts.map((a) => a.path);
  text.value = '';
  attachments.value = [];
  attachError.value = null;
  // 发送成功后入栈输入历史（未跳过验证 / 文本非空 / 有 sessionId）
  pushHistory(trimmed);
  nextTick(autoGrow);
  // 附件行追加在正文后（换行分隔），@ 前缀是附件协议标记：@开头=附件，
  // 手敲裸路径=正文，展示层零歧义；模型据此自行 read，纯附件消息就是纯附件行
  const payload = paths.length > 0 ? `${trimmed}\n${paths.map((p) => `@${p}`).join('\n')}` : trimmed;

  // 目标模式：把这段文本包成 `/goal <目标>` 交给 pi-goal（它自己启动目标并续跑）。
  // 编辑场景用 `/goal edit <目标>` —— 裸 `/goal edit` 不带全文会被 pi-goal 拒（Usage）。
  // 附件行不参与目标文本 —— 附件是 @路径 协议标记，不是目标内容的一部分。
  if (goalMode.value) {
    const isEdit = goalModeIsEdit.value;
    goalMode.value = false;
    goalModeIsEdit.value = false;
    goalSnapshot.value = null;
    // 新建目标：解除上一轮 clear 的抑制（AC-CV-061；编辑不是新目标，不解）
    if (isEdit) markGoalEditResume(props.sessionId); // CV-S15：编辑是同一目标延续，步骤保留
    else markGoalStarting(props.sessionId);
    emit('send', isEdit ? `/goal edit ${trimmed}` : `/goal ${trimmed}`);
    return;
  }

  // 普通输入里手敲的 /goal 命令同样要走状态守卫：清除抑制 / 新目标解除抑制。
  // 编辑/恢复必须排在「新目标」之前：`/goal edit <全文>` 也以 `'/goal '` 开头，
  // 但它是同一目标延续，步骤必须保留（CV-S15）。
  if (isGoalEditOrResume(trimmed)) markGoalEditResume(props.sessionId);
  else if (isNewGoalText(trimmed)) markGoalStarting(props.sessionId);
  else if (trimmed === '/goal clear') markGoalClearing(props.sessionId);
  emit('send', payload);
}

// ===== CV-S09 队列编辑：删除 / 「↵立即」（打断当前轮并直发该条） =====

/** 删除第 i 条；失败（UI 镜像过期等）toast 提示，队列以 queueUpdated 事件全量自愈 */
async function onQueueRemove(i: number): Promise<void> {
  if (!props.sessionId) return;
  try {
    await call('conversation/queueRemove', { sessionId: props.sessionId, index: i });
  } catch (e) {
    toastError(e instanceof Error ? e.message : t('input.queue.editFailed'));
  }
}

/**
 * 「↩ 取回编辑」：把第 i 条移出队列并回填输入框（与 Esc 停止回填同一套 prependQueuedText 语义）。
 * 面板保持打开——用户往往要连着取回几条，关掉反而多一次点击。
 */
async function onQueueRestore(i: number): Promise<void> {
  const item = queueList.value[i];
  if (typeof item !== 'string') return;
  // 先取文本再删：删除成功后 queueUpdated 到达会让后续条目左移，index 不再指向同一条
  await onQueueRemove(i);
  restoreQueuedText([item]);
}

/** 「↵立即」：立即发送第 i 条，交给上层（user 气泡要本地补进会话消息列表，输入框够不着） */
function onQueueSendNow(i: number): void {
  emit('queue-send-now', i);
}

/** 把一批路径加入待发区（格式白名单 + 主进程密钥嗅探后返回标记）；返回是否全部成功 */
async function addPaths(paths: string[]): Promise<boolean> {
  if (paths.length === 0) return true;
  // 格式白名单（v3.19 用户需求）：选择/粘贴/拖拽三入口统一在此把关（选择器的 dialog filter 仅是软过滤）
  const accepted = paths.filter((p) => isAllowedAttachmentPath(p));
  const rejected = paths.filter((p) => !isAllowedAttachmentPath(p));
  if (rejected.length > 0) {
    const names = rejected.slice(0, 3).map(baseName).join('、');
    showAttachError(
      t('input.unsupportedFormat', { names }) +
        (rejected.length > 3 ? t('input.unsupportedFormatMore', { count: rejected.length }) : ''),
    );
  }
  if (accepted.length === 0) return false;
  const all = [...attachments.value, ...accepted];
  if (all.length > MAX_ATTACHMENTS) {
    showAttachError(t('input.attach.maxSkipped', { max: MAX_ATTACHMENTS }));
    return false;
  }
  try {
    const scanned = await window.forge.file.scanAttachments(accepted);
    // 图片附加载缩略图（点击放大用）；非图片/读取失败保持 icon chip
    const entries: PendingAttachment[] = [];
    for (const s of scanned) {
      const dataUrl = isImagePath(s.name) ? await window.forge.file.readImage(s.path).catch(() => null) : null;
      entries.push({ ...s, dataUrl: dataUrl ?? undefined });
    }
    attachments.value = [...attachments.value, ...entries];
    attachError.value = null;
    return true;
  } catch (e) {
    showAttachError(e instanceof Error ? e.message : t('input.attach.scanFailed'));
    return false;
  }
}

/** 选择附件（统一给路径：只拿路径，不读内容） */
async function pickAttachments(): Promise<void> {
  if (inputLocked.value) return;
  try {
    const files = await window.forge.dialog.selectFiles();
    if (files.length === 0) return;
    await addPaths(files);
  } catch (e) {
    showAttachError(e instanceof Error ? e.message : t('input.attach.readFailed'));
  }
}

// ===== 截图/文件 粘贴（Ctrl+V / ⌘V）+ 拖拽：统一收集路径 =====

/** 待发图片预览弹窗（点击缩略图打开，null = 关闭） */
const lightboxSrc = ref<string | null>(null);

/** 单条消息附件总数上限 */
const MAX_ATTACHMENTS = 10;

/** Blob 读取为纯 base64（去掉 data URL 前缀，供主进程落盘） */
function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const r = reader.result;
      if (typeof r === 'string' && r.includes(',')) {
        resolve(r.slice(r.indexOf(',') + 1));
      } else {
        reject(new Error(t('input.image.readFailed')));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error(t('input.image.readFailed')));
    reader.readAsDataURL(blob);
  });
}

/**
 * 单个文件加入待发区：有盘路径直接给路径；无盘图片（粘贴截图）先落盘再给路径。
 * 返回是否已受理（路径收集成功/已入队）。
 */
async function collectFile(f: File, paths: string[]): Promise<void> {
  const diskPath = window.forge.file.getPathForFile(f);
  if (diskPath !== '') {
    paths.push(diskPath);
    return;
  }
  // 无盘文件：仅支持图片（剪贴板截图），先落盘临时文件；其余格式拒绝并提示
  if (!f.type.startsWith('image/')) {
    showAttachError(t('input.unsupportedFormat', { names: f.name || t('input.unknownFile') }));
    return;
  }
  const mimeType = f.type || 'image/png';
  const ext = (mimeType.split('/')[1] ?? 'png').split('+')[0] ?? 'png';
  const data = await blobToBase64(f);
  const saved = await window.forge.file.savePasteImage(data, ext);
  if (!saved) {
    showAttachError(t('input.screenshotSaveFailed'));
    return;
  }
  // base64 已在手，缩略图直接本地拼 data URL，不再走 IPC 回读
  attachments.value = [
    ...attachments.value,
    { path: saved.path, name: saved.name, flagged: false, dataUrl: `data:${mimeType};base64,${data}` },
  ];
}

/**
 * 粘贴事件（三路）：
 * - 剪贴板无文本：拦截文件/截图为路径附件；
 * - 纯文本超长（>PASTE_TEXT_TO_FILE_CHARS）：拦截并落盘临时 txt，转附件 chip；
 * - 其余文本：默认粘贴（如从 Excel 复制的小表）。
 */
async function onPaste(ev: ClipboardEvent): Promise<void> {
  if (inputLocked.value) return;
  const cd = ev.clipboardData;
  if (!cd) return;
  const pastedText = cd.getData('text/plain');
  if (pastedText.trim() === '') {
    const files: File[] = [];
    for (const item of cd.items) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length === 0) return;
    ev.preventDefault();
    const diskPaths: string[] = [];
    for (const f of files) {
      try {
        await collectFile(f, diskPaths);
      } catch (e) {
        showAttachError(e instanceof Error ? e.message : t('input.image.readFailed'));
      }
    }
    await addPaths(diskPaths);
    return;
  }
  if (!shouldConvertPasteToFile(pastedText)) return;
  ev.preventDefault();
  await convertPastedTextToFile(pastedText);
}

/**
 * 超长粘贴文本落盘转附件：主进程写临时 txt → addPaths（白名单+密钥嗅探）→ chip。
 * 落盘失败/附件位满时降级：原文仍在剪贴板，提示用户分段粘贴（内容优先不丢）。
 */
async function convertPastedTextToFile(pastedText: string): Promise<void> {
  let saved: { path: string; name: string } | null = null;
  try {
    saved = await window.forge.file.savePastedText(pastedText);
  } catch {
    saved = null;
  }
  if (!saved) {
    insertTextAtCaret(pastedText);
    showAttachError(t('input.pasteConvertFailed'));
    return;
  }
  const ok = await addPaths([saved.path]);
  if (!ok) {
    showAttachError(t('input.pasteNotSaved'));
  }
}

/** 光标处手动插入文本（落盘失败降级用，等价默认粘贴；超限由下次 onInput 截断） */
function insertTextAtCaret(insertion: string): void {
  const el = textareaRef.value;
  const caret = el ? (el.selectionStart ?? text.value.length) : text.value.length;
  const end = el ? (el.selectionEnd ?? caret) : caret;
  text.value = text.value.slice(0, caret) + insertion + text.value.slice(end);
  autoGrow();
  nextTick(() => {
    if (!el) return;
    el.focus();
    const pos = caret + insertion.length;
    el.setSelectionRange(pos, pos);
  });
}

/** 拖拽悬停高亮态 */
const dragOver = ref(false);

/** 拖拽悬停：仅当拖入的是文件时高亮并允许放置 */
function onDragOver(ev: DragEvent): void {
  if (inputLocked.value) return;
  const types = ev.dataTransfer?.types;
  if (!types || !Array.from(types).includes('Files')) return;
  ev.preventDefault();
  if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
  dragOver.value = true;
}

/** 拖拽离开：越过子元素内部移动不取消高亮 */
function onDragLeave(ev: DragEvent): void {
  const el = inputBoxRef.value;
  if (el && ev.relatedTarget && el.contains(ev.relatedTarget as Node)) return;
  dragOver.value = false;
}

/** 放置：拖入的文件统一收集路径（截图类无盘文件先落盘） */
async function onDrop(ev: DragEvent): Promise<void> {
  if (inputLocked.value) return;
  dragOver.value = false;
  const files = Array.from(ev.dataTransfer?.files ?? []);
  if (files.length === 0) return;
  ev.preventDefault();
  const diskPaths: string[] = [];
  for (const f of files) {
    try {
      await collectFile(f, diskPaths);
    } catch (e) {
      showAttachError(e instanceof Error ? e.message : t('input.image.readFailed'));
    }
  }
  await addPaths(diskPaths);
}

/** 从待发区移除附件（失败/误选可移除重试） */
function removeAttachment(index: number): void {
  attachments.value = attachments.value.filter((_, i) => i !== index);
}

function showAttachError(msg: string): void {
  attachError.value = msg;
  if (attachErrorTimer) clearTimeout(attachErrorTimer);
  attachErrorTimer = setTimeout(() => {
    attachError.value = null;
  }, 4000);
}

function onCancel(): void {
  emit('cancel');
}

/**
 * 生效配置的模型 ID（派生值）：思考等级查询要的是模型 ID 而非别名锚点。
 * 设置里改了配置内的模型 ID 后，上层重查会送回新解析值，锚点不变（自动跟随）。
 */
const currentModelId = computed(
  () => props.modelOptions.find((o) => o.providerId === props.currentProviderId)?.model ?? null,
);

function onModelChange(providerId: string): void {
  emit('model-change', providerId);
}

function toggleModelMenu(): void {
  modelMenuOpen.value = !modelMenuOpen.value;
}

function selectModel(providerId: string): void {
  modelMenuOpen.value = false;
  if (providerId !== props.currentProviderId) onModelChange(providerId);
}

// ===== MP-S05：加载并切换思考级别 =====
/**
 * 加载当前会话的思考级别状态：
 * - model/getModelThinkingLevels 得可用级别（失败 → 隐藏切换器，降级不阻塞输入）
 * - model/getSessionThinkingLevel 得当前生效级别（失败仅降级回显，不隐藏切换器）
 * 草稿态（新会话未创建，sessionId 缺省）同样渲染切换器：级别列表只依赖模型
 * （草稿用全局默认模型）；级别回显传空参查全局默认（新会话继承全局，TD-MP-05）。
 * 仅当生效模型解析不到时回退空态。
 * 金色扫光动画仅在用户主动选择切到 max 时触发（见 selectLevel）；
 * 加载/重载（包括切换会话、切换模型）落出 max 不触发，避免每次进会话都闪一次。
 */
async function loadThinkingState(): Promise<void> {
  const gen = ++tlGen;
  const modelId = currentModelId.value;
  if (!modelId) {
    availableLevels.value = [];
    currentLevel.value = null;
    return;
  }
  try {
    const res = await call<ModelThinkingLevels>('model/getModelThinkingLevels', {
      model: modelId,
    });
    if (gen !== tlGen) return;
    availableLevels.value = res.levels ?? [];
  } catch (e) {
    if (gen !== tlGen) return;
    console.warn('[thinkingLevel] 查询可用级别失败，隐藏切换器', e);
    availableLevels.value = [];
    currentLevel.value = null;
    return;
  }
  try {
    // 草稿态无 sessionId：传空参查全局默认（后端语义见 docs/api/05_model.md §9）
    const res = await call<SessionThinkingLevel>(
      'model/getSessionThinkingLevel',
      props.sessionId ? { sessionId: props.sessionId } : {},
    );
    if (gen !== tlGen) return;
    currentLevel.value = res.level ?? null;
  } catch (e) {
    if (gen !== tlGen) return;
    console.warn('[thinkingLevel] 查询当前思考级别失败（降级回显）', e);
    currentLevel.value = null;
  }
}

/** 触发器/选项高亮展示的级别：会话级 off 在菜单不可选时回退最小可用级别（MP-S07 对话框不出现 off） */
const displayLevel = computed<ThinkingLevel | null>(() => {
  const cur = currentLevel.value;
  if (cur === null) {
    return null;
  }
  if (availableLevels.value.includes(cur)) {
    return cur;
  }
  return availableLevels.value[0] ?? cur;
});

function toggleLevelMenu(): void {
  levelMenuOpen.value = !levelMenuOpen.value;
  if (levelMenuOpen.value) {
    // 展开：重置方向基准，下一帧无动画贴到当前级别（浮窗已有入场动画，不再叠一次水滴），
    // 并把焦点交给分段条
    levelPillFrom = null;
    void nextTick(() => {
      moveLevelPill(false);
      watchLevelSegSize();
      levelSegEl.value?.focus({ preventScroll: true });
    });
  }
}

/** 级别/挡位集在浮窗开着时变化（点击、键盘、会话重载、模型切换）→ 高亮块滑到新位置（带水滴）。
    展开时（levelMenuOpen 变 true）不参与：首贴由 toggleLevelMenu 里的无动画分支处理。 */
watch([displayLevel, () => availableLevels.value.length], () => {
  if (!levelMenuOpen.value) return;
  void nextTick(() => moveLevelPill(true));
});

/* 分段滑条浮窗（MP-S05 方案 D）：浮窗里是横向分段滑条，高亮块用「左右两条边分别动画」的水滴果冻
   机制（与 App.vue 项目/任务切换同款），几何由 --pill-l / --pill-r 给出：
   向前进方向那条边先行（带回弹），另一条边延迟 70ms 追随，途中被拉长成水滴。 */
const levelSegEl = ref<HTMLElement | null>(null);
/** 触发器（Esc 收起后归还焦点） */
const levelTriggerEl = ref<HTMLButtonElement | null>(null);
/** 上一次高亮块左边界（null = 本次展开的首贴，不判方向） */
let levelPillFrom: number | null = null;

/** 按 active 按钮实测几何贴高亮块；animate=false 用于首贴/重建（不播水滴） */
function moveLevelPill(animate: boolean): void {
  const seg = levelSegEl.value;
  if (!seg) return;
  const btn = seg.querySelector<HTMLElement>('.level-item.on');
  if (!btn || btn.offsetWidth === 0) return;
  const l = btn.offsetLeft;
  const r = seg.clientWidth - l - btn.offsetWidth;
  if (!animate) seg.classList.add('no-anim');
  // 方向决定谁先动：向右滑 → 右边先行（fwd）；向左滑 → 回到基态（左边先行）
  seg.classList.remove('fwd');
  if (levelPillFrom !== null && l > levelPillFrom) {
    void seg.offsetWidth; // 强制回流：让方向类变更重新触发 transition
    seg.classList.add('fwd');
  }
  seg.style.setProperty('--pill-l', `${l}px`);
  seg.style.setProperty('--pill-r', `${r}px`);
  levelPillFrom = l;
  if (!animate) requestAnimationFrame(() => seg.classList.remove('no-anim'));
}

/** 分段条键盘操作：←/→ 换挡、Home/End 首末档、Esc 收起并把焦点还给触发器 */
function onLevelSegKey(e: KeyboardEvent): void {
  const ls = availableLevels.value;
  if (ls.length === 0) return;
  const cur = displayLevel.value;
  let idx = ls.indexOf(cur ?? 'off');
  if (idx < 0) idx = 0;
  const go = (n: number) => {
    const lv = ls[Math.max(0, Math.min(ls.length - 1, n))];
    if (lv) selectLevel(lv);
  };
  switch (e.key) {
    case 'ArrowRight':
    case 'ArrowUp':
      go(idx + 1);
      break;
    case 'ArrowLeft':
    case 'ArrowDown':
      go(idx - 1);
      break;
    case 'Home':
      go(0);
      break;
    case 'End':
      go(ls.length - 1);
      break;
    case 'Escape':
      levelMenuOpen.value = false;
      levelTriggerEl.value?.focus();
      return;
    default:
      return;
  }
  e.preventDefault();
}

/** max 反馈动画（方案 A，替代原悬浮「M A X」文字）：在 max 档位自身就地做一次
 *  金色流光扫过 + 格子轻弹；全程锚在分段条内部，
 *  不产生任何浮层（不再侵入输入正文区），重入时先清 class 再回流重启。 */
function flashMaxCell(): void {
  if (maxSweepTimer) clearTimeout(maxSweepTimer);
  maxSweepOn.value = false;
  void nextTick(() => {
    maxSweepOn.value = true;
    maxSweepTimer = setTimeout(() => {
      maxSweepOn.value = false;
    }, 1250);
  });
}

/** 选择思考级别：乐观更新本地 + 写当前会话（同步全局默认由后端处理）；
 *  草稿态（无 sessionId）仅本地记录，随会话创建由 ConversationView 落库（见其草稿发送分支）；
 *  切到 max 触发就地金色扫光。浮窗保持展开（方便连续换挡、看清水滴滑动） */
function selectLevel(level: ThinkingLevel): void {
  const prev = currentLevel.value;
  if (level === prev) return;
  currentLevel.value = level; // 乐观更新，不弹 toast
  if (level === 'max') flashMaxCell();
  if (!props.sessionId) return; // 草稿态：无会话可写，留给发送时随会话创建落库
  call('model/setSessionThinkingLevel', { sessionId: props.sessionId, level }).catch((e) => {
    console.warn('[thinkingLevel] 切换思考级别失败（静默降级）', e);
  });
}

/** 点击浮窗外部关闭模型菜单 */
function onDocClick(e: MouseEvent): void {
  const el = e.target as HTMLElement | null;
  const inModel = el && typeof el.closest === 'function' && el.closest('.model-wrap');
  const inLevel = el && typeof el.closest === 'function' && el.closest('.level-wrap');
  const inProj = el && typeof el.closest === 'function' && el.closest('.proj-wrap');
  // 面板已是 .compose-box 直接子节点，不再嵌在 .queue-wrap 内，命中判定要认它自己
  const inQueue = el && typeof el.closest === 'function' && el.closest('.queue-wrap, .queue-panel');
  if (inModel || inLevel || inProj || inQueue) return;
  modelMenuOpen.value = false;
  levelMenuOpen.value = false;
  projMenuOpen.value = false;
  queuePanelOpen.value = false;
  window.removeEventListener('resize', onQueueViewportResize);
}

/**
 * 停止时回填被清空的待发队列文本（CV-S09，pi TUI ESC 同款）：
 * 队列文本按空行段落拼接，置于当前输入内容之前（对齐 TUI [queued, current] 顺序）。
 */
function restoreQueuedText(items: string[]): void {
  text.value = prependQueuedText(text.value, items);
  queuePanelOpen.value = false;
  window.removeEventListener('resize', onQueueViewportResize);
  nextTick(() => {
    autoGrow();
    focus();
  });
}

function focus(): void {
  textareaRef.value?.focus();
}

/** 点「新会话」时由上层显式调用：无输入内容且无附件才把拖高过的盒子/textarea 还原为自然高度 */
function resetHeightIfEmpty(): void {
  if (text.value !== '' || attachments.value.length > 0) return;
  if (inputBoxRef.value) inputBoxRef.value.style.height = '';
  if (textareaRef.value) textareaRef.value.style.height = '';
}

// currentLevel 供父组件读取：草稿态发送首条消息时随新会话写入（见 ConversationView.onSend）
// CV-S15：editGoal / sendGoalCommand 供目标跟踪抽屉底部操作区复用同一套行为
// （编辑回填全文、清除走取消流时序守卫 AC-CV-061），不另写一份命令逻辑。
defineExpose({ focus, currentLevel, restoreQueuedText, resetHeightIfEmpty, editGoal, sendGoalCommand });

// 压缩事件订阅的卸载句柄（onMounted 内赋值）
let unsubCompacted: (() => void) | null = null;
let unsubCompacting: (() => void) | null = null;
let unsubCompactError: (() => void) | null = null;
/** 命令上报扩展（slashCommandsUpdated）订阅：收到后清空命令缓存，下次触发重拉（AC-CV-032） */
let unsubSlash: (() => void) | null = null;

onMounted(() => {
  nextTick(autoGrow);
  document.addEventListener('click', onDocClick);
  if (props.sessionId) void refreshUsage();
  void loadThinkingState();
  // 命令上报扩展到达：失效该会话命令清单缓存（草稿态无 sessionId 时全局接受）
  unsubSlash = subscribe('conversation.slashCommandsUpdated', (payload) => {
    const p = payload as { sessionId?: string };
    if (props.sessionId && p.sessionId && p.sessionId !== props.sessionId) return;
    commands.value = [];
  });
  // 自动压缩（运行时按阈值/溢出触发）没有 RPC 入口，只能靠事件感知：
  // compacting → 锁定输入 + 压缩中横幅；compacted → 解锁 + 刷新用量 + 收掉横幅
  unsubCompacting = subscribe('conversation.compacting', (payload) => {
    const p = payload as { sessionId?: string };
    if (p.sessionId !== props.sessionId) return;
    autoCompacting.value = true;
    if (props.sessionId) markCompacting(props.sessionId);
  });
  unsubCompacted = subscribe('conversation.compacted', (payload) => {
    const p = payload as { sessionId?: string };
    if (p.sessionId !== props.sessionId) return;
    autoCompacting.value = false;
    void refreshUsage();
    // 压缩结束的反馈由内联分隔条 + toast 承担，横幅随事件收掉
    // （手动压缩 RPC 返回时也会清一次，幂等）
    if (props.sessionId) clearCompactBanner(props.sessionId);
  });
  // 压缩失败收尾（A-CV-010：失败只发 error 不发 compacted）：终态 error 即压缩
  // 区间的终点，按载荷 sessionId 收横幅+解锁（后台会话的失败也要收，否则切回
  // 时旧横幅挂底）；retry 载荷轮次未终止（压缩摘要请求正在重连），不收。
  unsubCompactError = subscribe('conversation.error', (payload) => {
    const p = payload as { sessionId?: string; retry?: unknown };
    if (typeof p.sessionId !== 'string' || p.retry !== undefined) return;
    clearCompactBanner(p.sessionId);
    if (p.sessionId === props.sessionId) {
      autoCompacting.value = false;
      void refreshUsage();
    }
  });
});

/** 浮窗开合时观察分段条尺寸：等宽字体异步加载 / 窗口缩放会改档位宽窄，
 *  高亮块几何是从实测值写入的 CSS 变量，尺寸一变就得重贴（无动画，避免打断正在播的水滴）。
 * 只在浮窗展开时挂在窗口上。 */
let levelSegRO: ResizeObserver | null = null;
function watchLevelSegSize(): void {
  levelSegRO?.disconnect();
  levelSegRO = null;
  const seg = levelSegEl.value;
  if (!seg || typeof ResizeObserver === 'undefined') return;
  levelSegRO = new ResizeObserver(() => moveLevelPill(false));
  levelSegRO.observe(seg);
}

watch(levelMenuOpen, (open) => {
  if (!open) {
    levelSegRO?.disconnect();
    levelSegRO = null;
  }
});

onUnmounted(() => {
  document.removeEventListener('click', onDocClick);
  window.removeEventListener('resize', onQueueViewportResize);
  unsubCompacted?.();
  unsubCompacting?.();
  unsubCompactError?.();
  unsubSlash?.();
  if (attachErrorTimer) clearTimeout(attachErrorTimer);
  if (maxSweepTimer) clearTimeout(maxSweepTimer);
  if (spinnerTimer) clearInterval(spinnerTimer);
  levelSegRO?.disconnect();
});

// 会话回到空闲时自动聚焦输入框；一轮回复完成后刷新上下文用量（P3-A）。
// 同时兜底解除自动压缩锁定与横幅：compaction 被中止时 compacted 事件不成对发射
//（aborted 路径无事件，失败路径由上方 conversation.error 订阅收尾），
// 轮次结束即可安全解锁收横幅（压缩不可能跨轮次存活）
watch(
  () => props.sessionStatus,
  (s) => {
    if (s === 'idle' || s === 'done') {
      autoCompacting.value = false;
      if (props.sessionId) clearCompactBanner(props.sessionId);
      nextTick(focus);
      void refreshUsage();
    }
  },
);

// 草稿实时落仓（flush post：会话切换 watch 的 pre 回填先跑，本 watch 只会把
// 回填值原样再存一次，无副作用）。↑↓ 翻历史时 text 里是历史条目不是草稿，
// 落仓用进历史前暂存的 pendingDraft。
watch(
  [text, () => attachments.value],
  () => {
    saveDraft(draftKeyOf(props.sessionId), {
      text: historyCursor.value >= 0 ? pendingDraft : text.value,
      attachments: attachments.value,
    });
  },
  { flush: 'post' },
);

// 切换会话：重载输入历史（不同会话的历史独立存储）；输入缓冲改为按会话从
// 草稿仓库回填（不再清空——修「跨会话串味/草稿被带跑」，也覆盖设置页往返、
// 多窗口聚焦层等一切卸载重挂：卸载时仓库已是最新，immediate 回填即恢复）。
watch(
  () => props.sessionId,
  (sid) => {
    const d = loadDraft(draftKeyOf(sid));
    const changed = d.text !== text.value || d.attachments.length !== attachments.value.length;
    text.value = d.text;
    attachments.value = d.attachments;
    pendingDraft = '';
    historyCursor.value = -1;
    // 目标模式是**会话内**的临时输入状态，不跨会话存续（2026-11-03）。
    // 不复位的话：在 A 会话开了目标模式没提交，切到 B 会话后 placeholder
    // 还提示「描述你的目标…」，用户一按回车就把普通消息发成了 /goal。
    goalMode.value = false;
    goalModeIsEdit.value = false;
    goalSnapshot.value = null;
    if (changed) {
      // 切到新会话：textarea 自然回落（autoGrow 已处理）+ 手动拖高过的 compose-box 也回到自然高度，
      // 否则下次打开会按上次拖的高度撑开。border / 抬升投影（v6.4 的 --elev-*）不用清：
      // 走的是 class 与 CSS 变量，盒子上没有内联样式。
      nextTick(() => {
        autoGrow();
        if (inputBoxRef.value) inputBoxRef.value.style.height = '';
      });
    }
    loadHistory(sid);
  },
  { immediate: true },
);

// 会议切换 / sessionId 变化时重新拉取用量（横幅状态在 useCompactBanner 内按会话隔离保留）
watch(
  () => props.sessionId,
  () => {
    usage.value = null;
    autoCompacting.value = false;
    commandPanelOpen.value = false;
    commands.value = []; // 切换会话 → 命令清单缓存失效，下次触发重拉
    if (props.sessionId) void refreshUsage();
  },
);

// 切换项目 → @ 候选缓存失效 + 浮窗关闭
watch(
  () => props.projectPath,
  () => {
    atPanelOpen.value = false;
    atCandidates.value = [];
    atLoadedFor.value = null;
  },
);

// 会话 / 生效模型 ID 变化时重新加载思考级别状态（MP-S05）。
// 盯派生的模型 ID 而非锚点：设置里只改配置内的模型 ID 时锚点不变，但级别列表必须重查。
watch(
  () => [currentModelId.value, props.sessionId] as const,
  () => {
    levelMenuOpen.value = false;
    void loadThinkingState();
  },
);
</script>

<template>
  <div
    ref="inputBoxRef"
    class="compose-box"
    :class="{ streaming: isStreaming, focused, dragover: dragOver }"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
  >
    <!-- 上边沿：透明拖拽带，悬停显示 row-resize，可拖拽调整整个输入框高度 -->
    <div
      class="cb-resize"
      :title="t('input.resizeHint')"
      @pointerdown="onResizeDown"
      @pointermove="onResizeMove"
      @pointerup="onResizeUp"
    ></div>
    <!-- 进行中：实线边框 + 呼吸效果（CSS 动画） -->
    <!-- 附件待发区（统一给路径）：图片 = 64px 缩略图（点击放大）；其他 = 胶囊 chip（icon+文件名）；可移除 -->
    <div ref="attachRowRef" class="attach-row">
      <template v-for="(att, i) in attachments" :key="att.path + i">
        <div v-if="att.dataUrl" class="attach-image" :title="att.name">
          <img
            class="attach-image-img"
            :src="att.dataUrl"
            alt=""
            draggable="false"
            @click="lightboxSrc = att.dataUrl ?? null"
          />
          <button class="attach-remove" :title="t('input.attach.remove')" @click.stop="removeAttachment(i)">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
        <div v-else class="attach-chip" :class="{ flagged: att.flagged }" :title="att.path">
          <span class="attach-icon">
            <svg v-if="isImagePath(att.name)" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <circle cx="8.5" cy="8.5" r="1.5" />
              <polyline points="21 15 16 10 5 21" />
            </svg>
            <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
            </svg>
          </span>
          <span class="attach-name" :title="att.flagged ? t('input.attach.flaggedName', { name: att.name }) : att.name">{{ att.name }}</span>
          <button class="attach-remove" :title="t('input.attach.remove')" @click="removeAttachment(i)">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      </template>
      <div v-if="attachError" class="attach-error">{{ attachError }}</div>
    </div>

    <textarea
      ref="textareaRef"
      v-model="text"
      class="compose-input"
      data-test="instruction-input"
      :placeholder="placeholderText"
      :disabled="inputLocked"
      :rows="3"
      spellcheck="false"
      @input="onInput"
      @keydown="onKeydown"
      @keyup="onCursorMove"
      @click="onCursorMove"
      @paste="onPaste"
      @focus="focused = true"
      @blur="onBlur"
    ></textarea>

    <!-- 用量摘要（AC-CV-062 / P1-5）：目标模式里展示 pi-goal 快照的 轮次/token/时长/熔断 -->
    <div v-if="goalMode && goalUsage.length > 0" class="goal-usage" aria-label="目标用量">
      <span v-for="item in goalUsage" :key="item.key" class="goal-usage-item">{{ item.label }} {{ item.value }}</span>
    </div>

    <!-- 斜杠命令浮窗（CV-S08，AC-CV-026~030/032/033）：向上弹出、行首 / 触发，命令=原始串替换 -->
    <div
      v-if="commandPanelOpen"
      class="slash-menu"
      @mousedown.prevent
    >
      <div v-if="commands.length === 0" class="slash-empty">
        {{ slashLoading ? t('input.slash.loading') : t('input.slash.empty') }}
      </div>
      <template v-else>
        <button
          v-for="(item, i) in filteredCommands"
          :key="item.name"
          class="slash-item"
          :class="{ highlighted: i === highlightIndex }"
          type="button"
          @click="applyCommand(item)"
        >
          <span class="slash-main">
            <span class="slash-name" :class="'is-' + item.source">{{ formatCommandLabel(item.name) }}</span>
            <span class="slash-tag" :class="'tag-' + item.source">{{ SOURCE_LABELS[item.source] }}</span>
          </span>
          <span v-if="item.description" class="slash-desc">{{ item.description }}</span>
        </button>
        <div v-if="filteredCommands.length === 0" class="slash-empty">{{ t('input.slash.noMatch') }}</div>
      </template>
    </div>

    <!-- @ 文件补全浮窗（CV-S01 扩展 v3.30）：行内 @ 触发，选中进待发区（发送时拼 @ 路径行） -->
    <div
      v-if="atPanelOpen"
      class="slash-menu at-menu"
      @mousedown.prevent
    >
      <div v-if="atFiltered.length === 0" class="slash-empty">{{ t('input.at.noMatch') }}</div>
      <button
        v-for="(p, i) in atFiltered"
        :key="p"
        class="slash-item at-item"
        :class="{ highlighted: i === atHighlight }"
        type="button"
        :title="p"
        @click="applyAtFile(p)"
      >
        <span class="slash-main">
          <span class="at-icon" aria-hidden="true">
            <svg v-if="isImagePath(p)" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <circle cx="8.5" cy="8.5" r="1.5" />
              <polyline points="21 15 16 10 5 21" />
            </svg>
            <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
            </svg>
          </span>
          <span class="at-name">{{ atItemParts(p).name }}</span>
          <span v-if="atItemParts(p).dir" class="at-dir">{{ atItemParts(p).dir }}</span>
        </span>
      </button>
    </div>

    <!-- @ 成员候选浮窗（P4b 群话题）：只列 participants ∩ 群成员、不含管理员；
         选中插入 @名字，发送仍走 conversation/sendMessage（不调 topic/dispatch） -->
    <div
      v-if="mentionPanelOpen"
      class="slash-menu at-menu mention-menu"
      data-test="mention-menu"
      @mousedown.prevent
    >
      <div v-if="mentionFiltered.length === 0" class="slash-empty">{{ t('input.at.noMatch') }}</div>
      <button
        v-for="(m, i) in mentionFiltered"
        :key="m.botId"
        class="slash-item at-item"
        :class="{ highlighted: i === mentionHighlight }"
        type="button"
        :data-test="`mention-item-${m.botId}`"
        @click="applyMention(m)"
      >
        <span class="slash-main">
          <span class="mention-avatar" aria-hidden="true">{{ m.name.slice(0, 1) }}</span>
          <span class="at-name">{{ m.name }}</span>
        </span>
      </button>
    </div>

    <div class="compose-bar">
      <div class="compose-links">
        <!-- 「+」浮窗（附件 / 目标）+ 可取消的目标标记（goal 接入，2026-11-03 第三版）。
             形态按用户给的 GPT 截图：Goal 是浮窗里的一项，选中后工具行出现
             `[⊗ 目标]` 标记，× 可取消；目标跑起来后同一标记显示轮次。 -->
        <GoalTools
          :status-text="goalStatusText"
          :goal-mode="goalMode"
          hide-status-chip
          @pick-attachment="pickAttachments"
          @enable-goal-mode="enableGoalMode"
          @cancel-goal-mode="cancelGoalMode"
          @edit-goal="editGoal"
          @command="sendGoalCommand"
          @open-tracker="emit('open-goal-tracker')"
        />

        <!-- 模型：点击字样弹浮窗切换。触发器与选项只显示别名——这一行很窄，
             「别名 · 模型 ID」会把触发器撑到 190px 以上（原型实测），别名足以指认配置 -->
        <div class="model-wrap">
          <button
            class="meta-link"
            type="button"
            @click.stop="toggleModelMenu"
          >
            <span>{{ currentProviderId ?? t('input.model.select') }}</span>
          </button>
          <div v-if="modelMenuOpen" class="model-menu">
            <div class="menu-hint">{{ t('input.model.hint') }}</div>
            <button
              v-for="o in modelOptions"
              :key="o.providerId"
              class="menu-item"
              :class="{ active: o.providerId === currentProviderId }"
              type="button"
              @click="selectModel(o.providerId)"
            >
              {{ o.providerId }}
            </button>
          </div>
        </div>

        <!-- 思考级别：模型选择旁紧凑切换器
        显示条件：含任一非 off 挡位即显示（非推理模型 levels=["off"] 隐藏；
        推理模型即使只剩单个挡位如 ["max"] 也显示，MP-S07） -->
        <div v-if="availableLevels.some((l) => l !== 'off')" class="level-wrap" :class="{ 'is-max': displayLevel === 'max', 'is-open': levelMenuOpen }">
          <button
            ref="levelTriggerEl"
            class="meta-link"
            :class="{ 'is-max': displayLevel === 'max' }"
            type="button"
            :aria-expanded="levelMenuOpen"
            aria-haspopup="true"
            @click.stop="toggleLevelMenu"
          >
            <span class="level-t">{{ displayLevel ?? 'off' }}</span>
            <svg class="level-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
          </button>
          <!-- max 反馈动画（方案 A）：金色流光扫过 max 档位自身，见 flashMaxCell -->
          <!-- 浮窗：横向分段滑条（方案 D）。高亮块为水滴果冻块（左右两条边分别动画，同 App.vue 项目/任务切换），
               JS 按 active 按钮实测几何写 --pill-l/--pill-r；几何在事件回调里直接写，不进响应式系统。 -->
          <div v-if="levelMenuOpen" class="level-pop">
            <div
              ref="levelSegEl"
              class="level-seg no-anim"
              role="radiogroup"
              tabindex="0"
              :aria-label="t('input.level.aria', { level: displayLevel ?? 'off' })"
              @keydown="onLevelSegKey"
            >
              <span class="level-pill" aria-hidden="true"></span>
              <button
                v-for="lv in availableLevels"
                :key="lv"
                class="level-item"
                :class="{ on: lv === displayLevel, 'off-only': lv === 'off', 'lv-max': lv === 'max', sweep: lv === 'max' && maxSweepOn }"
                type="button"
                role="radio"
                :aria-checked="lv === displayLevel"
                @click="selectLevel(lv)"
              >
                <span class="level-t">{{ lv }}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <div class="compose-actions">
        <!-- CV-S09 待发送队列徽标：面板已是 .compose-box 直接子节点（见下方 queue-panel），
             这里只留触发器；队列编辑（取回 / 删除 / 「↵立即」-打断当前轮）经 conversation/queue* RPC -->
        <div v-if="queueList.length > 0" class="queue-wrap">
          <button
            class="queue-badge"
            type="button"
            :aria-expanded="queuePanelOpen"
            aria-haspopup="true"
            :data-tooltip="t('input.queue.tooltip')"
            @click.stop="toggleQueuePanel"
          >
            {{ t('input.queue.badge', { count: queueList.length }) }}
          </button>
        </div>

        <!-- 发送/停止 -->
        <button
          v-if="!isStreaming"
          class="send-btn"
          :disabled="!canSend"
          :aria-label="t('input.send.aria')"
          :data-tooltip="t('input.send.tooltip')"
          @click="onSend"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <line x1="22" y1="2" x2="11" y2="13" />
            <polygon points="22 2 15 22 11 13 2 9 22 2" />
          </svg>
        </button>
        <button
          v-if="isStreaming && canSend"
          class="send-btn queue-send"
          :aria-label="t('input.queueSend.aria')"
          :data-tooltip="t('input.queueSend.tooltip')"
          @click="onSend"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <line x1="22" y1="2" x2="11" y2="13" />
            <polygon points="22 2 15 22 11 13 2 9 22 2" />
          </svg>
        </button>
        <button v-if="isStreaming" class="cancel-btn" :aria-label="t('input.stop.aria')" :data-tooltip="t('input.stop.tooltip')" @click="onCancel">
          <svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2" /></svg>
        </button>
      </div>
    </div>

    <!-- CV-S09 待发送队列面板：挂在 .compose-box 而不是徽标上——
         left/right 对齐输入框文字列（面板宽 = 文字列宽），长路径 / 代码不再逐字符折行；
         每条固定一行（超出用省略号，悬停出原生 title 看全文），序号表达派发顺序。 -->
    <div v-if="queueList.length > 0 && queuePanelOpen" ref="queuePanelRef" class="queue-panel">
      <div class="queue-panel-head">{{ t('input.queue.hint') }}</div>
      <div class="queue-list">
        <div
          v-for="(item, i) in queueList"
          :key="`${i}-${item}`"
          class="queue-item"
          :data-index="i"
        >
          <span class="queue-idx" aria-hidden="true">{{ i + 1 }}</span>
          <div class="queue-item-main">
            <!-- 超出才挂 title：能一行读完的条目悬停不该再弹一次一模一样的全文。
                 2026-09-29 反馈去掉了「展开/收起」按钮 -->
            <div
              class="queue-item-text"
              :class="{ mono: looksMonospace(item) }"
              :title="isQueueClamped(i) ? item : undefined"
            >{{ item }}</div>
          </div>
          <span class="queue-item-actions">
            <button type="button" class="queue-act queue-act-now" @click.stop="onQueueSendNow(i)">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="9 10 4 15 9 20" />
                <path d="M20 4v7a4 4 0 0 1-4 4H4" />
              </svg>
              <span>{{ t('input.queue.sendNow') }}</span>
            </button>
            <button type="button" class="queue-act" :aria-label="t('input.queue.restore')" :data-tooltip="t('input.queue.restoreHint')" @click.stop="onQueueRestore(i)">
              <!-- 铅笔图标：与 ProjectTree 的重命名图标同款。原用「回转箭头」，和左侧
                   「立即」的 ↵ 撞脸，两个左箭头摆一起根本分不出谁是谁 -->
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
              </svg>
            </button>
            <button type="button" class="queue-act queue-act-danger" :data-tooltip="t('input.queue.remove')" @click.stop="onQueueRemove(i)">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
              </svg>
            </button>
          </span>
        </div>
      </div>
    </div>

    <!-- 图片预览弹窗（待发缩略图点击打开，滚轮缩放，Esc/点遮罩关闭） -->
    <ImageLightbox :src="lightboxSrc" @close="lightboxSrc = null" />
  </div>

  <!-- 输入框下方状态行：左=项目选择器（SM-S01 v3.21，草稿=选归属；会话中=信息态）+ git 分支徽标（PM-S05），
       右=上下文用量+压缩。与 compose-box 为兄弟节点（组件多根 fragment），浮窗仍向上弹、盖在输入框之上 -->
  <div class="compose-status">
    <div v-if="projectPicker" class="proj-wrap">
      <button
        type="button"
        class="meta-link proj-pill"
        :class="{ 'proj-pill-static': projectPicker.mode === 'session' }"
        :data-tooltip="projectPicker.mode === 'draft' ? t('input.project.draftTooltip') : t('input.project.sessionTooltip')"
        @click="toggleProjMenu"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path v-if="projMenuOpen && projectPicker.mode === 'draft'" d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2" />
          <path v-else d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
        </svg>
        <span>{{ projectPicker.currentName }}</span>
      </button>
      <div v-if="projMenuOpen && projectPicker.mode === 'draft'" class="model-menu proj-menu">
        <div class="menu-hint">{{ t('input.project.hint') }}</div>
        <!-- 自由对话（v0.3）：不选项目的归属选项，置顶；freeOption 由上层按 draft 态给出 -->
        <button
          v-if="projectPicker.freeOption === true"
          type="button"
          class="proj-item"
          :class="{ active: projectPicker.currentPath === null }"
          @click="onPickProject(null)"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4z" />
          </svg>
          <span class="proj-item-main">
            <span class="proj-item-name">{{ t('project.freeChat') }}</span>
          </span>
        </button>
        <div v-if="projectPicker.items.length > 0" class="proj-menu-sep"></div>
        <button
          v-for="it in projectPicker.items"
          :key="it.path"
          type="button"
          class="proj-item"
          :class="{ active: it.path === projectPicker.currentPath }"
          @click="onPickProject(it.path)"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
          </svg>
          <span class="proj-item-main">
            <span class="proj-item-name">{{ it.name }}</span>
            <span class="proj-item-path" :title="it.path">{{ it.path }}</span>
          </span>
          <span
            class="proj-item-del"
            :class="{ confirming: projDeleteConfirmPath === it.path }"
            :title="projDeleteConfirmPath === it.path ? t('input.project.removeConfirmTooltip') : t('input.project.removeTooltip')"
            role="button"
            @click.stop.prevent="onProjDelete(it.path)"
          >
            <span v-if="projDeleteConfirmPath === it.path" class="confirm-text">{{ t('common.confirm') }}</span>
            <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </span>
        </button>
        <div class="proj-menu-sep"></div>
        <button type="button" class="proj-item" @click="onOpenProjectPicker">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          <span class="proj-item-main"><span class="proj-item-name">{{ t('input.project.open') }}</span></span>
        </button>
      </div>
      <!-- git 分支徽标（PM-S05）：非 git 项目组件内部不渲染 -->
      <BranchBadge
        v-if="gitProjectPath"
        :project-path="gitProjectPath"
        :busy="gitBusy"
        :project-name="projectPicker?.currentName"
        :session-id="sessionId"
        @git-repo="gitIsRepo = $event"
      />
      <!-- goal 接入：目标状态位由 compose-bar 里的 GoalTools 承载（2026-11-03 移到工具行，
           与「+」圆钮同一组件），状态行不再重复挂载。 -->
      <!-- 提交或推送入口（GC-S11）：与分支徽标同排，busy 禁用同款灰置；hero 空态隐藏 -->
      <button
        v-if="gitProjectPath && gitIsRepo && commitEntry !== false"
        type="button"
        class="meta-link push-pill"
        :class="{ 'is-busy': gitBusy }"
        :aria-disabled="gitBusy"
        @click="openCommitDialog"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="4" />
          <line x1="12" y1="2" x2="12" y2="8" />
          <line x1="12" y1="16" x2="12" y2="22" />
        </svg>
        <span>{{ t('git.entryLabel') }}</span>
      </button>
    </div>

    <!-- 上下文用量 + 压缩：从框内操作条挪到状态行右侧 -->
    <div class="ctx-wrap">
      <div
        class="ctx"
        :class="{ 'ctx-warn': usageWarning }"
        :title="usageError || t('input.ctx.hint')"
        :data-tooltip="t('input.ctx.tooltip')"
      >
        <span class="ctx-num">{{ usageLabel }}</span>
        <div class="ctx-track">
          <div
            class="ctx-fill"
            :class="{ warn: usageWarning }"
            :style="{ width: usagePct + '%' }"
          ></div>
        </div>
        <span
          class="ctx-cmp"
          :class="{ disabled: compactDisabled }"
          :title="compactTitle"
          @click="onCompact"
        >{{ compactLabel }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.compose-box {
  position: relative;
  /* 底部预留：给钉在底部的操作行留空间（操作行实高约 26 + bottom 12 = 38，余量 ~16px）。
     这三个数与 .compose-input 的 min-height: 68px 一起决定静息总高：
       12(上内边距) + 68(输入区) + 54(底部预留) + 2(border) = 136px
     136 同时是拖拽下限（minBoxHeight，见脚本区），即「默认高度 = 最小高度」，
     上边沿往下拖不会有任何变化，默认就是用户认可的那个高度。 */
  padding: 12px 14px 54px;
  border-radius: 16px;
  border: 1px solid var(--input);
  /* 静息态抬升 level 1（2026-09-30 用户选定「C 中悬浮」）：
     旧实现是 background: var(--background)，浅色主题下与页面底**完全同色**，
     盒子只剩一圈 1px 灰线，读起来是「画在页面上的矩形」而不是「浮着的一层」。
     改 --card + --elev-1：底色差定深度、投影定离地、inset 白线定受光，三个信号齐了才浮得起来。
     深色主题下 --card 比 --background 亮一档，方向一致（盒子比页面亮）。
     注意：投影靠 --elev-* 令牌，深浅主题两套值，不在组件里写第二套色值。 */
  background: var(--card);
  box-shadow: var(--elev-1);
  display: flex;
  flex-direction: column;
  transition: border-color var(--transition-fast), box-shadow var(--transition-fast);
}

/* 上边沿调整带：把命中区对准输入框外层 border 的顶部边沿（不再画内层线） */
.cb-resize {
  position: absolute;
  top: -5px;
  left: 0;
  right: 0;
  height: 10px;
  cursor: row-resize;
  touch-action: none;
  z-index: 2;
}

/* 与侧栏右缘同款「流光」：110px 两端渐隐柔光段压在边框线上，中心前景色，--seg-x 由
   pointermove 写入鼠标 X，停哪亮哪，不自动流动 */
.cb-resize::after {
  content: '';
  position: absolute;
  left: var(--seg-x, 50%);
  top: 50%;
  width: 110px;
  height: 2px;
  transform: translate(-50%, -50%);
  border-radius: 1px;
  background: linear-gradient(90deg, transparent, color-mix(in oklab, var(--foreground) 65%, transparent) 50%, transparent);
  opacity: 0;
  transition: opacity var(--transition-fast);
  pointer-events: none;
}

.cb-resize:hover::after,
.cb-resize:active::after {
  opacity: 1;
}

/* 聚焦态 = 抬升升到 level 2（2026-09-30 用户要求去掉焦点边框变色）。
   旧实现是 border-color: var(--brand)：--brand 浅色主题是深灰、深色主题是近白，
   同一语义在两种主题下亮度方向相反，边框一变就像闪了一下；而且它和 .dragover
   （边框品牌色 + 底色提示）撞语义——拖拽和聚焦用同一个信号。
   改为投影加深一档：边框始终是那条发丝边，焦点由「盒子被抬高」表达，
   跨主题一致、也不和拖拽态抢信号。 */
.compose-box:focus-within {
  box-shadow: var(--elev-2);
}

/* 输入框下方状态行（左：项目+分支，右：上下文用量+压缩）：贴紧盒子下缘。
   max-width 与过渡对齐 .compose-box（ConversationView hero 收窄），保证两行同步动画 */
.compose-status {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  max-width: 100cqw;
  margin-top: 2px;
  padding: 0 8px;
  transition: max-width var(--transition-decelerate);
}

/* ctx 恒靠右：窄窗格项目区缺失时（如多窗口无归属路径）也不跟着左移 */
.compose-status .ctx-wrap {
  margin-left: auto;
}

/* 进行中（streaming）= 抬升在 --elev-2 ↔ --elev-2-active 之间呼吸（2026-09-30 用户选定方案 A）。
   旧实现是动画 border-color（--foreground 35% ↔ 85%）：实测那条 1px 线在深色主题下
   从 rgb(89,91,94) 摆到 rgb(163,166,169)，**亮度摆幅 1.9 倍**，在暗底上比盒内的柔和投影
   显眼得多——人眼先读到「一个忽明忽暗的亮框」，读不到「浮着的一层」。根因是它占了「轮廓」
   这个信号位：盒子轮廓同时只能讲一件事，要么是「受光的发丝边 + 柔和投影」（= 浮起来），
   要么是「一条会呼吸的实线」（= 一个框）。
   现在把「进行中」挪到投影层：边框全程不动（与静息/聚焦完全一致），只让环境阴影缓慢加深外扩。
   注意「进行中」信号本来是冗余的——框内有 ⠋ 转轮 + 「助手回复中，Enter 排队发送…」文案、
   框外有「助手正在思考」计时、右下角有红色停止按钮，边框呼吸是第四个，却占用了最贵的位置。
   呼吸是有意慢的（2.4s）：这是「在工作」的氛围提示，不是加载进度，不该催人。 */
.compose-box.streaming {
  animation: stream-breathe 2.4s ease-in-out infinite;
}

@keyframes stream-breathe {
  0%, 100% {
    box-shadow: var(--elev-2);
  }
  50% {
    box-shadow: var(--elev-2-active);
  }
}

/* 拖拽悬停与流式同时发生（转发中把文件拖进输入框）：两者都要投影，
   各写一条 box-shadow 会互相盖掉，动画还会持续覆盖拖拽态——停掉动画、落回静态抬升档。 */
.compose-box.streaming.dragover {
  animation: none;
  box-shadow: var(--elev-2);
}

/* 拖拽图片悬停高亮：边框品牌色 + 轻微底色提示可放置。
   底色混的基色用 --card（盒子自身底色），不是 --background——否则拖拽态会把
   盒子的抬升底色抹掉，变成比页面还暗的一块，和静息态接不上。 */
.compose-box.dragover {
  border-color: var(--brand);
  background: color-mix(in oklab, var(--brand) 4%, var(--card));
}

/* 紧凑模式（多窗口）：与单窗口输入框高度规则保持一致（可拖拽调整） */

/* 附件待发区 */
.attach-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0 0 10px;
}

.attach-row:empty {
  display: none;
}

.attach-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 260px;
  padding: 4px 8px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 999px;
  font-size: 12px;
  color: var(--foreground);
}

/* 命中密钥嗅探的附件：警示色边框提醒 */
.attach-chip.flagged {
  border-color: color-mix(in oklab, var(--warning, #d97706) 60%, var(--border));
}

.attach-icon {
  display: inline-flex;
  color: var(--muted-foreground);
  flex-shrink: 0;
}

/* 图片附件：固定 64px 正方形缩略图卡片；点击弹窗预览，× 悬浮右上角（hover 显示） */
.attach-image {
  position: relative;
  width: 64px;
  height: 64px;
  border: 1px solid var(--border);
  border-radius: 10px;
  overflow: hidden;
  flex-shrink: 0;
}

.attach-image-img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  cursor: zoom-in;
  user-select: none;
}

.attach-image .attach-remove {
  position: absolute;
  top: 3px;
  right: 3px;
  width: 18px;
  height: 18px;
  background: color-mix(in oklab, var(--background) 75%, transparent);
  color: var(--foreground);
  opacity: 0;
  transition: opacity var(--transition-fast);
}

.attach-image:hover .attach-remove,
.attach-image .attach-remove:focus-visible {
  opacity: 1;
}

.attach-image .attach-remove:hover {
  color: var(--destructive);
  background: color-mix(in oklab, var(--destructive) 18%, var(--background));
}

.attach-icon svg {
  width: 12px;
  height: 12px;
}

.attach-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.attach-remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  padding: 0;
  background: transparent;
  border: none;
  border-radius: 4px;
  color: var(--muted-foreground);
  cursor: pointer;
  flex-shrink: 0;
}

.attach-remove:hover {
  color: var(--destructive);
  background: color-mix(in oklab, var(--destructive) 10%, transparent);
}

.attach-remove svg {
  width: 11px;
  height: 11px;
}

.attach-error {
  font-size: 12px;
  color: var(--destructive);
  padding: 2px 4px;
}

.compose-input {
  display: block;
  width: 100%;
  border: none;
  outline: none;
  background: transparent;
  color: var(--foreground);
  font-size: 14px;
  line-height: 1.6;
  font-family: var(--font-sans);
  flex: 1 1 auto;
  min-height: 68px;
  max-height: 360px;
  resize: none; /* 去掉右下角缩放手柄，高度统一由上边沿拖拽控制 */
  user-select: text;
}

.compose-input::placeholder {
  color: var(--muted-foreground);
}

.compose-input:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

/* 用量摘要（AC-CV-062）：目标模式里一行只读摘要，与输入框同语言 */
.goal-usage {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  padding: 2px 4px 0;
  font-size: 12px;
  line-height: 1.4;
  color: var(--muted-foreground);
}
.goal-usage-item {
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.compose-input:focus {
  /* 内圈文本区不出任何焦点边框/光环：聚焦反馈只由外圈 .compose-box 的抬升档位表达
     （v6.4 起不再换边框色，见 .compose-box:focus-within 注释）。
     必须写成显式属性、不能只留注释交给 global.css 的 textarea:focus 让位：
     那条全局规则会给 textarea 上 1px 品牌色边框 + 3px 光环，靠 scoped 特异性压住它
     属于「隐式依赖」——这里把契约写死，将来改全局规则不会穿透到输入框内圈。 */
  border: none;
  border-color: transparent;
  outline: none;
  box-shadow: none;
}

/* 底部操作条：钉在输入框最底部，无论盒子高度如何都不再移动 */
.compose-bar {
  position: absolute;
  left: 14px;
  right: 14px;
  bottom: 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.compose-links {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
}

.meta-link {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: var(--muted-foreground);
  padding: 4px 6px;
  border: none;
  background: transparent;
  border-radius: 6px;
  line-height: 1;
  cursor: pointer;
}

.meta-link:hover:not(:disabled) {
  color: var(--foreground);
  background: var(--card);
  border-color: transparent;
}

.meta-link:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.meta-link svg {
  width: 13px;
  height: 13px;
  flex-shrink: 0;
}

/* 窄窗格（多窗口分屏）下禁止逐字换行：固定文案整体不折行，项目名见下方 ellipsis 截断 */
.meta-link span {
  white-space: nowrap;
}

/* 提交或推送入口 busy 禁用态：与 BranchBadge .git-pill.is-busy 同款 */
.push-pill.is-busy {
  opacity: 0.6;
  cursor: not-allowed;
}

/* 模型浮窗菜单（对齐原型 .menu：向上弹、点外部关） */
.model-wrap {
  position: relative;
}

/* CV-S09 待发送队列：面板挂在 .compose-box 上（宽度对齐输入框文字列），
   徽标只负责开合（.queue-wrap 不再包面板） */
.queue-wrap {
  position: relative;
}

.queue-badge {
  flex-shrink: 0;
  padding: 3px 10px;
  font-size: 12px;
  font-weight: 600;
  color: var(--foreground);
  background: color-mix(in oklab, var(--primary) 12%, var(--background));
  border: 1px solid color-mix(in oklab, var(--primary) 30%, var(--border));
  border-radius: 999px;
  cursor: pointer;
  white-space: nowrap;
}

.queue-badge:hover {
  background: color-mix(in oklab, var(--primary) 20%, var(--background));
}

/* 面板：left/right 15px = 1px 边框×2 + 14px 内边距×2，宽度精确等于输入框文字列。
   旧实现挂在徽标上（right:0 + min/max 220–340），长路径逐字符折行且左缘飞出输入框 */
.queue-panel {
  position: absolute;
  left: 15px;
  right: 15px;
  bottom: calc(100% + 8px);
  display: flex;
  flex-direction: column;
  max-height: min(52vh, 380px); /* 总高封顶：面板只向上弹，短窗口不能顶出屏幕 */
  background: var(--popover);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-lg);
  z-index: 700;
  animation: menu-rise 0.15s ease both;
}

.queue-panel-head {
  flex-shrink: 0;
  padding: 7px 12px;
  font-size: 11.5px;
  color: var(--muted-foreground);
  border-bottom: 1px solid var(--border);
}

.queue-list {
  overflow-y: auto;
  padding: 3px;
}

.queue-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 6px 4px 6px 8px;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--foreground);
  border-radius: var(--radius-sm);
}

/* 分隔线用 inset 阴影而非 border-top：条目有圆角，border 会在左右角上断开 */
.queue-item + .queue-item {
  box-shadow: inset 0 1px 0 var(--border);
}

/* 序号：队列的核心语义是「按序派发」，没有序号就看不出哪条先走 */
.queue-idx {
  flex-shrink: 0;
  width: 14px;
  margin-top: 2px;
  font-size: 10.5px;
  line-height: 1.6;
  font-variant-numeric: tabular-nums;
  text-align: right;
  color: var(--muted-foreground);
}

.queue-item-main {
  flex: 1;
  min-width: 0;
}

/* 收趟态：强制一行，超出用省略号（用户 2026-09-29 定的口径「内容放在一行，不要换行」）。
   不用 -webkit-line-clamp：它是纵向折行钳制，这里要的是 nowrap + 横向省略，
   长粘贴/代码块不会把面板撑成好几行高 */
.queue-item-text {
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--foreground);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 路径 / 代码：切等宽（启发式见 utils/looksMonospace），混排中文的条目不走这里 */
.queue-item-text.mono {
  font-family: var(--font-mono);
  font-size: 12px;
}

/* 队列编辑动作（立即 / 取回 / 删除）：常驻（静止 55% 不透明，hover 提亮）。
   旧实现 hover 才 display，行一高就跟文字对不上 */
.queue-item-actions {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 2px;
  opacity: 0.55;
  transition: opacity 0.12s ease;
}

.queue-item:hover .queue-item-actions,
.queue-item:focus-within .queue-item-actions {
  opacity: 1;
}

.queue-act {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 20px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--muted-foreground);
  cursor: pointer;
  border-radius: 4px;
}
.queue-act svg {
  width: 13px;
  height: 13px;
}

/* 「↵ 立即」：带文字的动作，宽度随文字 */
.queue-act-now {
  width: auto;
  padding: 0 6px;
  gap: 3px;
  font-size: 11.5px;
  line-height: 1;
  font-weight: 600;
  color: var(--foreground);
}

.queue-act-now svg {
  width: 12px;
  height: 12px;
}

.queue-act:hover {
  background: color-mix(in oklab, var(--primary) 14%, transparent);
  color: var(--foreground);
}

.queue-act-danger:hover {
  background: color-mix(in oklab, var(--destructive) 14%, transparent);
  color: var(--destructive);
}

.queue-send {
  margin-right: 2px;
}

.model-menu {
  position: absolute;
  left: 0;
  bottom: calc(100% + 10px);
  min-width: 190px;
  background: var(--popover);
  border: 1px solid var(--border);
  border-radius: 10px;
  box-shadow: var(--shadow-lg);
  padding: 4px;
  z-index: 700;
  animation: menu-rise 0.15s ease both;
}

/* 项目选择器（SM-S01 v3.21）：pill + 下拉 */
.proj-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  /* 允许在状态行内收缩，项目名超长时走 ellipsis 而不是挤压右侧按钮 */
  min-width: 0;
}

.proj-pill {
  font-weight: 600;
  min-width: 0;
  /* 覆盖 .meta-link 的 line-height: 1：按钮内 SVG(13×13) > 1×font-size(12)，
     否则 flex 容器会被父级 line-height 约束导致 icon 顶部与英文 ascender 一起被切 */
  line-height: min-content;
}

/* 项目名可收缩截断（完整名见 data-tooltip）；「提交或推送」标签恒不收缩。
   必须显式 line-height: normal——否则会继承 .meta-link 的 line-height:1，
   12px 行盒装不下字体包围盒，overflow:hidden 把英文字下缘（如 y 的降部）裁掉。
   注意：line-height 不接受 min-content 这类内在尺寸关键字，写了会被整条丢弃 */
.proj-pill span {
  display: block;
  min-width: 0;
  line-height: normal;
  overflow: hidden;
  text-overflow: ellipsis;
}

.push-pill {
  flex-shrink: 0;
}

/* 会话中归属只读：不弹浮窗、去除可点反馈 */
.proj-pill-static {
  cursor: default;
}

.proj-pill-static:hover {
  background: transparent;
}

.proj-menu {
  min-width: 280px;
  max-height: 320px;
  overflow-y: auto;
}

.proj-item {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  padding: 7px 10px;
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--foreground);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  transition: background var(--transition-fast);
}

.proj-item:hover {
  background: color-mix(in oklab, var(--surface-hover) 55%, transparent);
}

.proj-item.active {
  background: color-mix(in oklab, var(--surface-active) 55%, transparent);
}

/* 上下相邻两项同为焦点（active/hover）时留 1px 缝，避免高亮块粘连 */
:is(.proj-item.active, .proj-item:hover) + :is(.proj-item.active, .proj-item:hover) {
  margin-top: 1px;
}

.proj-item svg {
  width: 14px;
  height: 14px;
  flex: 0 0 auto;
  color: var(--muted-foreground);
}

.proj-item-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.proj-item-name {
  font-size: 12.5px;
  font-weight: 600;
}

.proj-item-path {
  font-size: 10.5px;
  color: var(--muted-foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  direction: rtl; /* 超长路径保尾段（目录名）可见 */
  text-align: left;
}

/* 移除按钮：悬停=裸 × 无底色；确认态=红色「确认」胶囊（同删除会话款） */
.proj-item-del {
  flex: 0 0 auto;
  display: none;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  height: 22px;
  padding: 0 4px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: transparent;
  color: var(--destructive);
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
  transition: background var(--transition-fast), color var(--transition-fast), border-color var(--transition-fast);
}

.proj-item:hover .proj-item-del {
  display: inline-flex;
}

.proj-item-del svg {
  width: 12px;
  height: 12px;
}

.proj-item-del.confirming {
  display: inline-flex;
  background: var(--destructive);
  color: #fff;
  border-color: var(--destructive);
  font-weight: 500;
  padding: 0 8px;
  min-width: 44px;
}

.proj-item-del.confirming:hover {
  background: color-mix(in oklab, var(--destructive) 85%, black);
}

.confirm-text {
  font-size: 11px;
  white-space: nowrap;
}

.proj-menu-sep {
  height: 1px;
  background: var(--border);
  margin: 3px 6px;
}

.menu-hint {
  padding: 8px 12px 2px;
  font-size: 11px;
  color: var(--muted-foreground);
}

.menu-item {
  width: 100%;
  text-align: left;
  padding: 8px 12px;
  border: none;
  background: transparent;
  border-radius: 6px;
  font-size: 12px;
  color: var(--foreground);
}

.menu-item:hover {
  background: var(--muted);
  color: var(--foreground);
  border-color: transparent;
}

.menu-item.active {
  font-weight: 500;
}

@keyframes menu-rise {
  from { opacity: 0; transform: translateY(6px); }
  to { opacity: 1; transform: translateY(0); }
}

/* 斜杠命令浮窗（CV-S08）：向上弹出、对齐 .model-menu 视觉，位置由外层 .compose-box 绝对定位 */
.slash-menu {
  position: absolute;
  left: 0;
  bottom: calc(100% + 10px);
  min-width: 220px;
  max-width: 100%; /* 封顶=输入框宽度：长描述不再把浮窗撑得比输入框宽，超出由条目 ellipsis 截断 */
  max-height: 40vh;
  overflow-y: auto;
  background: var(--popover);
  border: 1px solid var(--border);
  border-radius: 10px;
  box-shadow: var(--shadow-lg);
  padding: 4px;
  z-index: 700;
  animation: menu-rise 0.15s ease both;
}

.slash-item {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  width: 100%;
  text-align: left;
  padding: 7px 10px;
  border: none;
  background: transparent;
  border-radius: 8px;
  cursor: pointer;
}

.slash-item.highlighted,
.slash-item:hover {
  background: var(--muted);
}

.slash-main {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.slash-name {
  font-size: 13px;
  color: var(--foreground);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 来源样式：技能=加粗+品牌色；扩展=普通前景；模板=弱化前景 */
.slash-name.is-skill {
  font-weight: 700;
  color: var(--brand);
}
.slash-name.is-extension {
  color: var(--foreground);
}
.slash-name.is-prompt {
  color: var(--muted-foreground);
}

.slash-tag {
  flex-shrink: 0;
  font-size: 10px;
  line-height: 1;
  padding: 3px 6px;
  border-radius: 999px;
  color: var(--muted-foreground);
  background: var(--muted);
}
.slash-tag.tag-skill {
  color: var(--brand);
  background: color-mix(in oklab, var(--brand) 14%, transparent);
}
.slash-tag.tag-extension {
  color: var(--foreground);
  background: var(--muted);
}
.slash-tag.tag-prompt {
  color: var(--muted-foreground);
  background: var(--muted);
}

.slash-desc {
  margin-top: 4px;
  font-size: 11px;
  line-height: 1.4;
  color: var(--muted-foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* @ 文件补全条目：图标 + 文件名 + 去项目前缀的目录提示（复用 slash-menu 容器样式） */
.at-item .slash-main {
  align-items: baseline;
}
/* @ 成员候选：头像与名字垂直居中对齐 */
.mention-menu .slash-main {
  align-items: center;
  gap: 7px;
}
/* @ 成员候选：小圆头像（首字） */
.mention-avatar {
  width: 20px;
  height: 20px;
  flex: none;
  border-radius: 50%;
  background: var(--brand);
  color: #fff;
  font-size: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.at-icon {
  display: inline-flex;
  align-self: center;
  flex: none;
}
.at-icon svg {
  width: 13px;
  height: 13px;
  color: var(--muted-foreground);
}
.at-name {
  font-size: 13px;
  color: var(--foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.at-dir {
  flex: 1;
  min-width: 0;
  text-align: right;
  font-size: 11px;
  color: var(--muted-foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.slash-empty {
  padding: 12px;
  text-align: center;
  font-size: 12px;
  color: var(--muted-foreground);
}

/* 思考级别切换器（MP-S05）：紧凑胶囊，紧邻模型选择，弹层样式对齐 .model-menu */
.level-wrap {
  position: relative;
}

/* 思考级别浮窗（MP-S05 方案 D）：向上弹出，只包一层皮，内容是横向分段滑条 */
.level-pop {
  position: absolute;
  left: 0;
  bottom: calc(100% + 10px);
  min-width: 190px;
  background: var(--popover);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: var(--shadow-lg);
  padding: 5px;
  z-index: 700;
  animation: menu-rise 0.15s ease both;
}

/* 分段滑条：档位等分，高亮块绝对定位覆盖在 active 档位上 */
.level-seg {
  position: relative;
  display: flex;
  gap: 2px;
  padding: 3px;
  border-radius: 9px;
  background: color-mix(in oklab, var(--muted) 70%, transparent);
}

.level-seg:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
}

/* 水滴果冻高亮块（与 App.vue .view-seg::before 同机制）：不做整体平移，而是左右两条边各自动画——
   先行边带轻微回弹，另一条边延迟 70ms 追随，途中被拉长成水滴，落位时两头先后回弹。
   几何由 JS 实测 active 按钮后写入 --pill-l / --pill-r。 */
.level-pill {
  position: absolute;
  top: 3px;
  bottom: 3px;
  left: var(--pill-l, 3px);
  right: var(--pill-r, calc(100% - 3px));
  border-radius: 7px;
  background: var(--surface-active);
  box-shadow: var(--shadow-sm);
  pointer-events: none;
  transition:
    left 240ms cubic-bezier(0.34, 1.45, 0.64, 1),
    right 260ms cubic-bezier(0.22, 0.61, 0.36, 1) 70ms;
}

/* 滑向右 → 右边先行；滑向左 → 回到基态（左边先行） */
.level-seg.fwd .level-pill {
  transition:
    right 240ms cubic-bezier(0.34, 1.45, 0.64, 1),
    left 260ms cubic-bezier(0.22, 0.61, 0.36, 1) 70ms;
}

/* 浅色主题：--surface-active 中灰贴在白色浮窗上是一块灰斑（用户反馈难看）——
   高亮块改白底凸起（同 iOS 分段控件的白胶囊 + 浅灰轨道）；深色主题维持微亮灰块 */
:root[data-theme='light'] .level-pill {
  background: var(--background);
}

/* 首贴 / 挡位集重建：不播水滴动画 */
.level-seg.no-anim .level-pill {
  transition: none;
}

.level-item {
  position: relative;
  z-index: 1;
  flex: 1;
  min-width: 34px;
  padding: 5px 8px;
  border: 0;
  background: transparent;
  border-radius: 7px;
  font-family: var(--font-mono);
  font-size: 11px;
  line-height: 1;
  color: var(--muted-foreground);
  cursor: pointer;
  transition: color var(--transition-fast);
}

.level-item:hover {
  color: var(--foreground);
  background: transparent;
  border-color: transparent;
}

.level-item.on {
  color: var(--foreground);
  font-weight: 500;
}

/* 档位自身不出焦点环：当前位置已由水滴高亮块表达 */
.level-item:focus,
.level-item:focus-visible {
  outline: none;
}

/* 最高思考级别：金色文字（--gold 系，与扫光同一套金）；描边金环已按用户要求去掉 */
.level-wrap.is-max .level-item.on {
  color: var(--gold);
}

/* 思考级别胶囊：默认前景色（黑）；当前级别为 max 时金黄色，与扫光同色，提示已启用最强推理 */
.level-wrap .meta-link {
  color: var(--foreground);
}
.level-wrap .meta-link.is-max {
  color: var(--gold);
}
/* 胶囊上的 max 与浮窗静止态（.level-wrap.is-max .level-item.on .level-t）同一套金色渐变 */
.level-wrap .meta-link.is-max .level-t {
  background-image: linear-gradient(90deg,
    var(--gold-fade) 0%,
    var(--gold) 50%,
    var(--gold-fade) 100%);
  background-size: 200% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  -webkit-text-fill-color: transparent;
}

/* 展开指示三角：随浮窗开合旋转（纯提示，不占位）。
   下移 1px：flex 居中按 em 盒算，而小写「max」的视觉中心低于 em 盒中心，
   三角看着贴在字上方。用 relative 而非 transform，避免与 is-open 的 rotate 顶掉。 */
.level-chev {
  width: 9px;
  height: 9px;
  position: relative;
  top: 1px;
  opacity: 0.55;
  transition: transform var(--transition-fast);
}
.level-wrap.is-open .level-chev {
  transform: rotate(180deg);
}

/* 档位文字的内层 span：扫光渐变挂在它身上而不是整个按钮——按钮比「max」三个字母宽 2 倍多，
   渐变若铺在按钮上会得到一条比字形宽得多的宽带（看着不像「这几个字被点亮」）。 */
.level-t {
  display: inline-block;
}

/* max 反馈（方案 A，同 prototypes/thinking-level-max-shimmer-demo.html）：选到 max 时
   在 max 档位自身就地做一次金色流光扫过 + 轻弹。
   全部锚在分段条内部——不新增浮层、不侵入输入正文区，
   也不依赖浮窗高度测量（原悬浮「M A X」文字方案已下线）。
   高亮块金环脉冲已按用户要求去掉（金环本身也已移除，见 .level-wrap.is-max）。 */

/* max 格未选中时也常驻金色渐变（原型 .goldtext）：展开浮窗即提示这是最高挡位。
   中间高亮带走 --gold-hi：深色主题混白发亮、浅色主题混黑变暗（白底上白带不可见） */
.level-seg .level-item.lv-max .level-t {
  background-image: linear-gradient(90deg,
    var(--gold-fade) 0%,
    var(--gold) 30%,
    var(--gold-hi) 50%,
    var(--gold) 70%,
    var(--gold-fade) 100%);
  background-size: 200% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  -webkit-text-fill-color: transparent;
}

.level-item.on.sweep {
  animation: level-cell-pop 0.32s cubic-bezier(0.34, 1.45, 0.64, 1);
}

/* 扫光态：流动的是下方静止态的三段渐变（background-position 0% → 200%，金带完整穿过
   「max」三个字母）。方向随主题：深色主题「深灰尾 → 亮金」暗底反差最大；浅色主题白底上
   白带不可见（用户反馈），尾色/高亮带走 --gold-fade/--gold-hi 的暗色值，暗带扫过金字。
   这里只挂 animation：若再声明 background-image，会与下方等权重静止态规则互相顶掉。 */
.level-wrap .level-item.on.sweep .level-t {
  animation: level-max-flow 1.15s linear;
}

/* 扫光结束后停在 LOGO 同款三段渐变上，而非突然变回素色 */
.level-wrap.is-max .level-item.on .level-t {
  background-image: linear-gradient(90deg,
    var(--gold-fade) 0%,
    var(--gold) 50%,
    var(--gold-fade) 100%);
  background-size: 200% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  -webkit-text-fill-color: transparent;
}

@keyframes level-max-flow {
  0% { background-position: 0% 0; }
  100% { background-position: 200% 0; }
}

@keyframes level-cell-pop {
  0% { transform: scale(1); }
  45% { transform: scale(1.14); }
  100% { transform: scale(1); }
}

.compose-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* 上下文用量容器 */
.ctx-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
}

/* 上下文用量（发送左侧、去边框） */
.ctx {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--muted-foreground);
  white-space: nowrap;
}

.ctx.warn .ctx-num {
  color: var(--warning);
}

.ctx-num {
  font-size: 12px;
  color: var(--muted-foreground);
  font-variant-numeric: tabular-nums;
}

.ctx-track {
  width: 50px;
  height: 4px;
  border-radius: 999px;
  background: var(--muted);
  overflow: hidden;
}

.ctx-fill {
  height: 100%;
  width: 0%;
  border-radius: 999px;
  background: var(--brand);
  transition: width 300ms ease;
}

.ctx-fill.warn {
  background: var(--warning);
}

.ctx-cmp {
  padding: 3px 5px;
  border-radius: 5px;
  font-size: 12px;
  color: var(--muted-foreground);
  cursor: pointer;
  /* 暂时隐藏手动压缩入口（低使用率）；onCompact/超限自动压缩逻辑保留 */
  display: none;
}

.ctx-cmp:hover {
  color: var(--foreground);
  background: var(--muted);
}

.ctx-cmp.disabled {
  opacity: 0.5;
  cursor: default;
}

/* 发送/停止（对齐原型：常显品牌色，禁用态灰） */
.send-btn {
  flex-shrink: 0;
  width: 34px;
  height: 34px;
  padding: 0;
  display: grid;
  place-items: center;
  background: var(--brand);
  border: none;
  border-radius: 999px;
  color: var(--brand-foreground);
  cursor: pointer;
  transition: background var(--transition-fast), color var(--transition-fast);
}

.send-btn svg {
  width: 16px;
  height: 16px;
}

.send-btn:hover:not(:disabled) {
  background: var(--brand-hover);
}

.send-btn:disabled {
  opacity: 1;
  background: var(--muted);
  color: var(--muted-foreground);
  cursor: default;
}

.cancel-btn {
  flex-shrink: 0;
  width: 34px;
  height: 34px;
  padding: 0;
  display: grid;
  place-items: center;
  color: var(--destructive);
  background: color-mix(in oklab, var(--destructive) 10%, var(--background));
  border: 1px solid color-mix(in oklab, var(--destructive) 22%, var(--border));
  border-radius: 999px;
}

.cancel-btn svg {
  width: 14px;
  height: 14px;
}
</style>
