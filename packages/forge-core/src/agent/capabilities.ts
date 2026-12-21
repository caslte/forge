/**
 * 引擎能力表（P1b，契约 §8.1）。
 *
 * 引擎差异只在这里声明，不散落到 UI / 服务层判断：
 * - `goal`：目标状态可读可写（pi 有 pi-goal 扩展）；
 * - `todo`：步骤快照可读（pi 有 rpiv-todo 扩展）；
 * - `askUser`：模型可向用户提问（pi 有 ask_user_question 内联扩展）；
 * - `approval`：工具审批能内联到岛的请求行（非 pi 引擎没有这条总线，降级为终端确认）；
 * - `subagents`：引擎能派子代理（群话题成员执行的前提）。
 *
 * v1 只接入 pi：`AGENT_ENGINES` 只有它一条；第三方 CLI 适配器单独立卡（12–18 人日），
 * 不进本轮。UI 的引擎下拉只列 {@link AGENT_ENGINES} 里 `available` 的项。
 */

/** 引擎 ID（会话 `SessionRecord.engine` 的取值域；缺省 pi） */
export type AgentEngineId = 'pi';

/**
 * 单个引擎的能力声明。
 *
 * 布尔字段一律显式给出（不用可选字段）：漏写就是漏能力，宁可让类型系统在新增引擎时
 * 逼着填满，也不要让「没写 = 不知道」流到 UI。
 */
export interface AgentCapabilities {
  /** 引擎显示名（UI 引擎下拉用） */
  label: string;
  /** 是否已接入（v1 只有 pi 为 true；第三方 CLI 适配器未做） */
  available: boolean;
  /** 目标（目标徽标 / 目标卡） */
  goal: boolean;
  /** 步骤（步骤轨道） */
  todo: boolean;
  /** 向用户提问（请求行） */
  askUser: boolean;
  /** 工具审批能内联到岛的请求行；false = 只能终端确认 */
  approval: boolean;
  /** 能派子代理（群话题成员） */
  subagents: boolean;
}

/**
 * 引擎能力表（唯一事实来源）。
 *
 * 新增引擎时同时改这里与 {@link AgentEngineId}，并在 desktop 层注册对应 adapter；
 * 只改一处会让 `agent/queryAgentList` 与真实可路由集合漂移。
 */
export const AGENT_ENGINES: Readonly<Record<AgentEngineId, AgentCapabilities>> = {
  pi: {
    label: 'pi',
    available: true,
    goal: true,
    todo: true,
    askUser: true,
    approval: true,
    subagents: true,
  },
};

/** 引擎清单项（`agent/queryAgentList` 的返回元素） */
export interface AgentEngineInfo extends AgentCapabilities {
  /** 引擎 ID（会话创建时写入 `SessionRecord.engine`） */
  engine: AgentEngineId;
}

/**
 * 已接入引擎清单（UI 引擎下拉 / 会话创建校验的唯一数据源）。
 *
 * 只返回 `available === true` 的引擎：未接入的引擎出现在下拉里 = 用户选中后建会话
 * 直接失败（v1 没有任何第三方 CLI 适配器）。
 */
export function listAvailableEngines(): AgentEngineInfo[] {
  return (Object.entries(AGENT_ENGINES) as Array<[AgentEngineId, AgentCapabilities]>)
    .filter(([, caps]) => caps.available)
    .map(([engine, caps]) => ({ engine, ...caps }));
}

/** 引擎 ID 是否合法（会话创建 / 恢复时的入参校验） */
export function isAgentEngineId(value: unknown): value is AgentEngineId {
  return typeof value === 'string' && Object.hasOwn(AGENT_ENGINES, value);
}
