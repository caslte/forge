/**
 * CV-S15 目标跟踪的纯函数（U-CV-035 / U-CV-037）。
 *
 * 数据源只读：TodoSnapshot.tasks 是 rpiv-todo 的全量任务（completed 只做显示层隐藏，
 * 数据从不删）。这里**不**调用 selectVisibleTasks —— 那会把上一轮已完成项藏掉，
 * 正是「旧步骤消失」的根因。
 *
 * 零依赖纯 TS（Node type stripping 可直跑，照 todoPanel.ts / goalPhase.ts 风格）。
 */
import type { TodoSnapshot, TodoTask } from './todoPanel.ts';

export type GoalStepStatus = 'completed' | 'in_progress' | 'pending';

/** 抽屉里的一行步骤（投影，不改原 task 对象） */
export interface GoalStep {
  id: number;
  subject: string;
  status: GoalStepStatus;
  activeForm?: string;
  /** 当前步 = 第一条 in_progress，供高亮 */
  current: boolean;
}

/** 步骤区视图：全量步骤 + 计数 + 当前步 */
export interface GoalTrackerView {
  steps: GoalStep[];
  completed: number;
  total: number;
  currentId: number | null;
  /** 完成百分比（四舍五入整数；空列表为 0） */
  progressPercent: number;
}

function isTask(value: unknown): value is TodoTask {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof (value as TodoTask).id === 'number' &&
    typeof (value as TodoTask).status === 'string'
  );
}

function isTodoSnapshot(value: unknown): value is TodoSnapshot {
  return value !== null && typeof value === 'object' && Array.isArray((value as TodoSnapshot).tasks);
}

/** 稳定的空视图（每次新建，调用方持有后不会被外部改到） */
function emptyView(): GoalTrackerView {
  return { steps: [], completed: 0, total: 0, currentId: null, progressPercent: 0 };
}

/**
 * 把 TodoSnapshot 投影成目标步骤视图（AC-CV-069）。
 *
 * - 读 tasks 全量（忽略 hiddenCompletedIds / pendingHideCompletedIds，那是 CV-S11
 *   面板的显示层隐藏，目标跟踪要跨轮保留已完成项）；
 * - 过滤 deleted 墓碑与畸形项；
 * - 按 id 升序（不按状态分段，步骤顺序即执行顺序）；
 * - 完成数 / 进度条 / 当前步（第一条 in_progress）。
 */
export function projectGoalSteps(snapshot: TodoSnapshot | null | undefined): GoalTrackerView {
  if (!isTodoSnapshot(snapshot)) return emptyView();
  const tasks = (snapshot as TodoSnapshot).tasks.filter(isTask).filter((t) => t.status !== 'deleted');
  const sorted = tasks.slice().sort((a, b) => a.id - b.id);
  const steps: GoalStep[] = [];
  let completed = 0;
  let currentId: number | null = null;
  for (const t of sorted) {
    if (t.status === 'completed' || t.status === 'in_progress' || t.status === 'pending') {
      const current = t.status === 'in_progress' && currentId === null;
      if (current) currentId = t.id;
      if (t.status === 'completed') completed += 1;
      steps.push({
        id: t.id,
        subject: typeof t.subject === 'string' ? t.subject : '',
        status: t.status,
        ...(current && typeof t.activeForm === 'string' && t.activeForm !== '' ? { activeForm: t.activeForm } : {}),
        current,
      });
    }
  }
  return {
    steps,
    completed,
    total: steps.length,
    currentId,
    progressPercent: steps.length === 0 ? 0 : Math.round((completed / steps.length) * 100),
  };
}

/** 一次目标代次判定（U-CV-037）。 */
export interface GoalOwnershipInput {
  /** 上一次记住的 goal id（null = 还没有目标 / 没读过） */
  prevGoalId: string | null;
  /** 本次从 goal/status 转录读到的 id；null = 读取失败或无目标 */
  nextGoalId: string | null;
  /** 已知的用户意图：新建 / 清除 / 编辑或恢复 / 未知 */
  intent: 'new' | 'clear' | 'edit-resume' | 'unknown';
}

/** 判定结果：reset=true 表示步骤视图必须清空；goalId 是本次生效的代次标识。 */
export interface GoalOwnershipDecision {
  reset: boolean;
  goalId: string | null;
}

/**
 * 步骤归属判定（AC-CV-071）。
 *
 * 口径（PRD CV-S15 / 调研 §3）：
 * - goal id 从会话转录 goal/status 读，普通 `/goal` 文本启动的状态通道不带 id；
 * - 新建目标 / 清除目标 → 清空步骤（防串旧目标）；
 * - 编辑 / 恢复同一目标虽然轮换 id，语义是延续 → 保留步骤；
 * - id 读取失败（nextGoalId=null 且不是明确清除）→ 保守保留，不做清空动作。
 */
export function decideGoalStepOwnership(input: GoalOwnershipInput): GoalOwnershipDecision {
  const { prevGoalId, nextGoalId, intent } = input;
  if (nextGoalId === null) {
    // 读取失败 / 无目标：只有明确的清除才允许清空，其余保守保留。
    return { reset: intent === 'clear', goalId: intent === 'clear' ? null : prevGoalId };
  }
  if (prevGoalId === null) return { reset: false, goalId: nextGoalId };
  if (prevGoalId === nextGoalId) return { reset: false, goalId: nextGoalId };
  // id 变了：只有明确「新建」才清空；edit/resume 是同一目标延续要保留；
  // 未知原因（如续跑也可能轮换实例 id）保守保留，绝不误清正在跑的步骤。
  return { reset: intent === 'new', goalId: nextGoalId };
}

/**
 * 实时 tool.completed 快照与 RPC 恢复快照的合并（AC-CV-072）。
 *
 * 重启 / 切回历史会话时用 RPC 恢复；但本会话一旦有实时快照就更新鲜，
 * 绝不能拿 RPC 的旧结果反覆盖（调研 §1 缺口 B）。代次清空标记（blocked）
 * 期间两者都不用 —— 防止新目标刚建好又被转录里的旧步骤填回来。
 */
export function mergeGoalTodoSnapshots(
  live: TodoSnapshot | null,
  rpc: TodoSnapshot | null,
  blocked: boolean,
): TodoSnapshot | null {
  if (blocked) return null;
  return live ?? rpc;
}
