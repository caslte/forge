/**
 * goal（pi-goal）状态的 UI 侧状态管理（goal 接入，2026-10-10）。
 *
 * 职责：
 * 1. 订阅 `goal.statusChanged` → 每会话一份紧凑状态串（喂给 GoalBadge）。
 * 2. 订阅 `goal.uiRequested` → 每会话一份待裁决请求（喂给 GoalDialog）+ 倒计时。
 * 3. 订阅 `goal.notified` / `goal.uiTimedOut` → 转发到 toast（用户可见）。
 * 4. 回填 `goal/uiReply` 并在超时/回填后清掉请求。
 *
 * 会话隔离：与 askQuestionStore 同一纪律 —— 按 sessionId 存 Map，
 * 多窗格各自订阅并按 sessionId 认领，避免「N 个窗格弹 N 份确认框」。
 *
 * 超时纪律（ask_user_question 同款，契约硬约束）：倒计时归零必须**主动回填**
 * `cancelled: true`，否则扩展侧只能看到空快照；且不能只回填不撤面板。
 * 宿主侧另有宽限兜底（GOAL_UI_REPLY_GRACE_MS），两侧独立收敛、幂等。
 */
import { onBeforeUnmount, ref } from 'vue';

import type { GoalUiReplyParams, GoalUiRequestedPayload } from '../bridge';
import { localizeGoalNotice } from '../utils/goalNotice.ts';
import { useToast } from './useToast.ts';

/** 单会话的 goal 状态 */
interface GoalSessionState {
  /** pi-goal 的紧凑状态串原文；null 表示无目标 */
  statusText: string | null;
  /**
   * 清除后的抑制标记：用户已发起 `/goal clear`，迟到的非空 statusChanged 不得把
   * 已清除的状态位复活。直到新目标启动（markGoalStarting）才解除（AC-CV-061）。
   */
  statusSuppressed: boolean;
  /**
   * 步骤视图的清空代次（CV-S15）：用户发起新建 / 清除目标时自增，UI 看到变化
   * 立刻清空步骤，防止新目标串旧步骤。编辑 / 恢复不自增（同一目标延续，步骤保留）。
   */
  stepsEpoch: number;
  /** 编辑 / 恢复已发出、下次读到轮换的 goal id 时应保留步骤（一次性，消费即清） */
  preserveStepsOnce: boolean;
  /** 上次从 goal/status 转录读到的 goal id（读取失败时保留，不误删） */
  goalId: string | null;
  /** 待裁决请求；null 表示当前无请求 */
  request: GoalUiRequestedPayload | null;
  /** 倒计时截止时间戳（Date.now() 口径） */
  deadline: number;
}

/** 目标区状态（按 sessionId 隔离） */
const sessions = ref<Map<string, GoalSessionState>>(new Map());

/** 驱动倒计时的 tick（秒）；仅在有请求时递增，秒级粒度足够（不逐毫秒重渲染） */
const tick = ref(0);

function ensure(sessionId: string): GoalSessionState {
  const existing = sessions.value.get(sessionId);
  if (existing !== undefined) return existing;
  const created: GoalSessionState = {
    statusText: null,
    statusSuppressed: false,
    stepsEpoch: 0,
    preserveStepsOnce: false,
    goalId: null,
    request: null,
    deadline: 0,
  };
  sessions.value.set(sessionId, created);
  return created;
}

/** 某会话的状态（不存在时返回 null，不创建 —— 渲染层不应因读而写） */
export function goalStatusOf(sessionId: string | null | undefined): string | null {
  if (!sessionId) return null;
  return sessions.value.get(sessionId)?.statusText ?? null;
}

/**
 * 用户发起「清除目标」（点 × 或手敲 `/goal clear`）时先落抑制：
 * 立刻撤下状态位，并挡住 cancelStream 未落定 / 失败 / 迟到 statusChanged
 * 把旧目标重新挂回来（AC-CV-061 / BC-CV-009）。
 */
export function markGoalClearing(sessionId: string | null | undefined): void {
  if (!sessionId) return;
  const state = ensure(sessionId);
  state.statusText = null;
  state.statusSuppressed = true;
  // CV-S15：清除目标立即清空步骤视图（防串旧目标，AC-CV-071）
  state.stepsEpoch += 1;
  state.preserveStepsOnce = false;
  state.goalId = null;
}

/**
 * 编辑 / 恢复同一目标（goal id 会轮换）：不清空步骤，标记下次读到新 id 时保留（AC-CV-071）。
 */
export function markGoalEditResume(sessionId: string | null | undefined): void {
  if (!sessionId) return;
  ensure(sessionId).preserveStepsOnce = true;
}

/** 步骤视图的清空代次（ConversationView 监听其变化即清空步骤） */
export function goalStepsEpochOf(sessionId: string | null | undefined): number {
  if (!sessionId) return 0;
  return sessions.value.get(sessionId)?.stepsEpoch ?? 0;
}

/** 消费一次性的「编辑/恢复保留步骤」标记 */
export function consumeGoalStepsPreserve(sessionId: string | null | undefined): boolean {
  if (!sessionId) return false;
  const state = sessions.value.get(sessionId);
  if (state === undefined || !state.preserveStepsOnce) return false;
  state.preserveStepsOnce = false;
  return true;
}

/** 记住 / 读取上次从 goal/status 转录读到的 goal id（读失败时保守保留旧值） */
export function setGoalId(sessionId: string | null | undefined, goalId: string | null): void {
  if (!sessionId) return;
  ensure(sessionId).goalId = goalId;
}

export function goalIdOf(sessionId: string | null | undefined): string | null {
  if (!sessionId) return null;
  return sessions.value.get(sessionId)?.goalId ?? null;
}

/**
 * 是否处于「用户已发起清除」的抑制期（AC-CV-061）。
 *
 * 抑制期内状态串为 null，但旧的 goal/status 快照可能还残留 active：
 * 岛的快照兜底必须尊重它，否则清除后的目标行会被旧快照复活。
 */
export function goalSuppressedOf(sessionId: string | null | undefined): boolean {
  if (!sessionId) return false;
  return sessions.value.get(sessionId)?.statusSuppressed ?? false;
}

/**
 * 新目标启动（发送 `/goal <正文>`）时解除清除抑制 —— 否则新目标的状态会被
 * 上一轮 clear 的守卫永久吞掉（「除非这是新目标」）。
 */
export function markGoalStarting(sessionId: string | null | undefined): void {
  if (!sessionId) return;
  const state = ensure(sessionId);
  state.statusSuppressed = false;
  // CV-S15：新建目标清空步骤视图（AC-CV-071）
  state.stepsEpoch += 1;
  state.preserveStepsOnce = false;
  state.goalId = null;
}

/** 某会话的待裁决请求 */
export function goalRequestOf(sessionId: string | null | undefined): GoalUiRequestedPayload | null {
  if (!sessionId) return null;
  return sessions.value.get(sessionId)?.request ?? null;
}

/** 某会话的剩余秒数（无请求返回 0） */
export function goalRemainingOf(sessionId: string | null | undefined): number {
  if (!sessionId) return 0;
  const state = sessions.value.get(sessionId);
  if (state === undefined || state.request === null) return 0;
  return Math.max(0, Math.ceil((state.deadline - Date.now()) / 1000));
}

/**
 * 处理目标状态行更新。
 *
 * 载荷 text 为 null 表示清除徽标（pi-goal 在无目标 / clear 时会这么调）。
 * 这里如实存 null —— 不做「保留旧值」兜底：那会让清除目标后徽标永久残留，
 * 是比「徽标消失」严重得多的错（用户会以为目标还在跑）。
 *
 * 清除抑制（AC-CV-061）：用户已经发起 `/goal clear` 后，cancelStream 失败/迟到
 * 的旧 `active …` 事件不得把状态位复活；只在新目标启动时解除抑制。
 */
export function applyGoalStatus(sessionId: string, text: string | null | undefined): void {
  const state = ensure(sessionId);
  const next = typeof text === 'string' ? text.trim() : '';
  if (next === '') {
    state.statusText = null;
    return;
  }
  if (state.statusSuppressed) return;
  state.statusText = typeof text === 'string' ? text : null;
}

/**
 * 处理用户裁决请求。
 *
 * 同会话已有未决请求时**新请求覆盖旧的**：pi-goal 的 confirm/input 是串行的，
 * 真出现并发说明上游有异常；覆盖比排队更安全（避免旧的永远等不到、新的永远排不上）。
 */
export function applyGoalRequest(sessionId: string, payload: GoalUiRequestedPayload): void {
  const state = ensure(sessionId);
  state.request = payload;
  state.deadline = Date.now() + payload.timeoutMs;
}

/** 清掉某会话的待裁决请求（回填成功 / 会话切换后不再需要） */
export function clearGoalRequest(sessionId: string): void {
  const state = sessions.value.get(sessionId);
  if (state === undefined) return;
  state.request = null;
  state.deadline = 0;
}

/**
 * 回填裁决结果。
 *
 * 失败（delivered=false）不静默：会话可能已删或该请求已被宿主宽限收敛。
 * 这时清面板是安全的（请求已不存在），但要提示用户「没送出去」。
 * @returns 是否投递成功
 */
export async function replyGoalUi(
  sessionId: string,
  requestId: string,
  value: string | boolean | null,
  cancelled: boolean,
): Promise<boolean> {
  const params: GoalUiReplyParams = { sessionId, requestId, value, cancelled };
  try {
    const res = await window.forge.goal.uiReply(params);
    clearGoalRequest(sessionId);
    return res.code === 0 && res.data?.delivered === true;
  } catch {
    clearGoalRequest(sessionId);
    return false;
  }
}

/**
 * 订阅四条 goal 事件。返回退订函数。
 *
 * 在组件 setup 里调用（`onBeforeUnmount` 自动退订）。多条订阅互不干扰，
 * 重复调用会各自退订干净。
 */
export function useGoalEvents(): void {
  const unsubs: Array<() => void> = [];
  const toast = useToast();

  unsubs.push(
    window.forge.goal.onStatus((payload) => {
      applyGoalStatus(payload.sessionId, payload.text);
    }),
  );

  unsubs.push(
    window.forge.goal.onNotified((payload) => {
      // 启动播报不再弹右下角 toast（2026-12-21 用户反馈）：灵动岛的目标行已经表达
      // 「目标已启动」，右下角再弹一张卡是重复打扰。原文仍打到 console 备查；
      // 暂停 / 恢复 / 受阻 / 预算 / 上限等其它播报保持现状照常弹。
      if (/^Goal started:/.test(payload.message)) {
        console.debug('[goal] pi-goal 原文:', payload.message);
        return;
      }
      // pi-goal 的原文是英文（它只服务 TUI，不区分 locale），这里做展示层本地化
      // （2026-11-03 用户反馈"右下角提示全是英文"）。
      // 匹配不上时**原样透出**英文 —— 宁可让用户看到原文，也不能给一个译错的
      // 安全提示（blocked / 预算耗尽这类）。原文保留在 toast 的 title 里备查。
      const localized = localizeGoalNotice(payload.message);
      // toast 只收一个字符串参数，原文无法挂在 title 上 —— 未命中翻译时
      // localized.text 本身就是原文；命中时把原文打到 console 备查（排障仍可搜到）。
      if (localized.translated && localized.raw !== localized.text) {
        console.debug('[goal] pi-goal 原文:', localized.raw);
      }
      if (payload.level === 'error') toast.error(localized.text);
      else toast.info(localized.text);
    }),
  );

  unsubs.push(
    window.forge.goal.onUiRequested((payload) => {
      applyGoalRequest(payload.sessionId, payload);
    }),
  );

  unsubs.push(
    window.forge.goal.onUiTimedOut((payload) => {
      // 宿主宽限已把 confirm 当作「否」收敛 —— 必须让用户知道，
      // 否则就是「我明明看到弹窗了，但目标怎么没换」的静默拒绝。
      toast.info(`「${payload.title}」等待超时，已按取消处理`);
    }),
  );

  onBeforeUnmount(() => {
    for (const off of unsubs) {
      try { off(); } catch { /* 退订失败不影响卸载 */ }
    }
  });
}

/**
 * 倒计时心跳。
 *
 * 只做「到点回填」这一件事，不驱动重渲染倒计时数字本身（组件自带 remainingSec 计算）。
 * 用 1s 间隔轮询而非每请求一个 setInterval：请求数少、且会话切换后旧定时器要能自然失效。
 */
export function startGoalCountdown(): void {
  const timer = window.setInterval(() => {
    tick.value += 1;
    const now = Date.now();
    for (const [sessionId, state] of sessions.value) {
      const req = state.request;
      if (req === null) continue;
      if (state.deadline > now) continue;
      // 到点：先撤面板再回填，避免用户点到一个已失效的弹窗。
      clearGoalRequest(sessionId);
      void replyGoalUi(sessionId, req.requestId, null, true);
    }
  }, 1000);
  onBeforeUnmount(() => window.clearInterval(timer));
}
