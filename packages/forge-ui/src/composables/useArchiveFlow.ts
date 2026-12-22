/**
 * 「完成并归档」对话框状态机（FORGE-019 / P5a，设计 v2 §3/§8）。
 *
 * 纯 Vue 响应式 + 可注入计时器：不依赖 DOM，node 测试直接驱动。
 * - 归档请求在途时防重复点击（busy 由 state='archiving' 表达）；
 * - 60s 兜底：归档仍在进行时允许关闭对话框（RPC 无法取消，后台继续，靠事件/重拉收敛）；
 * - 请求代际：关闭后迟到的归档响应不得回填状态；
 * - 失败不假归档：只有 archive 返回 ok 才进入 done。
 */
import { ref, type Ref } from 'vue';

/** 对话框状态 */
export type ArchiveFlowState = 'idle' | 'ready' | 'archiving' | 'error' | 'done';

/** 归档结果（由调用方把 RPC 信封映射成这个最小形状） */
export interface ArchiveFlowOutcome {
  ok: boolean;
  /** 失败错误码（1002/1007/1008/5000…） */
  code?: number;
  /** 失败消息（服务端原文或封装后的中文） */
  message?: string;
  /** 1008 的机器可辨原因（conclusion-too-long / memory-full） */
  reason?: string;
  /** 成功时：结论是否写入群记忆（空结论为 false） */
  memoryAppended?: boolean;
}

/** 依赖 */
export interface ArchiveFlowDeps {
  archive: (topicId: string, conclusion: string) => Promise<ArchiveFlowOutcome>;
  /** 归档超过该毫秒数视为「仍在进行」，可关闭（默认 60s） */
  slowAfterMs?: number;
  setTimeoutFn?: (fn: () => void, ms: number) => unknown;
  clearTimeoutFn?: (handle: unknown) => void;
}

export interface ArchiveFlow {
  state: Ref<ArchiveFlowState>;
  conclusion: Ref<string>;
  /** 已过 60s 兜底窗口 */
  slow: Ref<boolean>;
  errorCode: Ref<number | null>;
  errorReason: Ref<string | null>;
  errorMessage: Ref<string>;
  /** 一次性提示：'archived-elsewhere'（1007 收敛） */
  notice: Ref<string>;
  /** 失败后建议回群页（1002） */
  backToGroup: Ref<boolean>;
  /** 5000 后需要重拉话题校正（设计 v2 §3：5000 → 行内 + 重拉） */
  needsRefresh: Ref<boolean>;
  /** 成功时结论是否写入群记忆（渲染完成文案用） */
  doneMemory: Ref<boolean>;
  open(topicId: string, initial?: string): void;
  /** 关闭对话框；归档中且未到 60s 时拒绝（返回 false） */
  close(): boolean;
  confirm(): Promise<void>;
}

/** 结论正文计数口径（与归档一致：单行、剥行首 `- `） */
export function countConclusion(text: string): number {
  const oneLine = text
    .replace(/\r\n|\r|\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return (oneLine.startsWith('- ') ? oneLine.slice(2) : oneLine).length;
}

export function useArchiveFlow(deps: ArchiveFlowDeps): ArchiveFlow {
  const slowAfterMs = deps.slowAfterMs ?? 60_000;
  const setTimer = deps.setTimeoutFn ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimeoutFn ?? ((handle: unknown) => clearTimeout(handle as never));

  const state = ref<ArchiveFlowState>('idle');
  const conclusion = ref('');
  const slow = ref(false);
  const errorCode = ref<number | null>(null);
  const errorReason = ref<string | null>(null);
  const errorMessage = ref('');
  const notice = ref('');
  const backToGroup = ref(false);
  const needsRefresh = ref(false);
  const doneMemory = ref(false);

  let topicId: string | null = null;
  let slowTimer: unknown;
  /** 请求代际：open/close/confirm 都递增，旧响应丢弃 */
  let generation = 0;

  function clearSlowTimer(): void {
    if (slowTimer !== undefined) {
      clearTimer(slowTimer);
      slowTimer = undefined;
    }
  }

  function open(id: string, initial = ''): void {
    generation += 1;
    clearSlowTimer();
    topicId = id;
    conclusion.value = initial;
    slow.value = false;
    errorCode.value = null;
    errorReason.value = null;
    errorMessage.value = '';
    notice.value = '';
    backToGroup.value = false;
    needsRefresh.value = false;
    doneMemory.value = false;
    state.value = 'ready';
  }

  function close(): boolean {
    if (state.value === 'archiving' && !slow.value) return false;
    generation += 1;
    clearSlowTimer();
    slow.value = false;
    state.value = 'idle';
    return true;
  }

  async function confirm(): Promise<void> {
    if (topicId === null) return;
    if (state.value !== 'ready' && state.value !== 'error') return;
    const id = topicId;
    const gen = (generation += 1);
    state.value = 'archiving';
    errorCode.value = null;
    errorReason.value = null;
    errorMessage.value = '';
    slow.value = false;
    needsRefresh.value = false;
    slowTimer = setTimer(() => {
      slowTimer = undefined;
      if (gen === generation) slow.value = true;
    }, slowAfterMs);

    const outcome = await deps.archive(id, conclusion.value);
    if (gen !== generation) return; // 已关闭/换话题：迟到响应丢弃
    clearSlowTimer();
    slow.value = false;
    if (outcome.ok) {
      doneMemory.value = outcome.memoryAppended === true;
      state.value = 'done';
      return;
    }
    if (outcome.code === 1007) {
      // 已在别处归档：对话框收敛为关闭 + 提示，由调用方刷新
      notice.value = 'archived-elsewhere';
      state.value = 'idle';
      return;
    }
    backToGroup.value = outcome.code === 1002;
    // 5000（落盘异常）：行内错误 + 重拉话题校正（真实状态以重拉为准）
    needsRefresh.value = outcome.code === 5000;
    errorCode.value = outcome.code ?? null;
    errorReason.value = outcome.reason ?? null;
    errorMessage.value = outcome.message ?? '';
    state.value = 'error';
  }

  return { state, conclusion, slow, errorCode, errorReason, errorMessage, notice, backToGroup, needsRefresh, doneMemory, open, close, confirm };
}
