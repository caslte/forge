/**
 * 引擎 RPC 方法层（P1b，契约 §8.1）。
 *
 * 只暴露一个方法 `agent/queryAgentList`：UI 的引擎下拉与会话创建校验都读它。
 * 不读磁盘、不碰 store、无参数 —— 数据源是 `capabilities.ts` 的编译期常量表，
 * 因此任意时刻可调用（包括会话创建前、迁移前后）。
 *
 * 为什么不做 `agent/getAgent` 之类：v1 只有 pi 一个引擎，多方法只是把同一张表
 * 换个形状再发一遍；等第三方 CLI 适配器落地（单独立卡）再按需加。
 */
import type { RpcResult } from './projectMethods.ts';
import { listAvailableEngines, type AgentEngineInfo } from '../agent/capabilities.ts';

/** 构造成功信封（与其余 RPC 模块同形） */
function ok<T>(data: T): RpcResult<T> {
  return { code: 0, message: 'success', data };
}

/**
 * 引擎 RPC 方法层。
 *
 * 无构造参数：能力表是常量。保留函数形态而不是导出裸对象，是为了与
 * `createProjectApi` / `createSessionApi` 等既有方法层的装配方式一致
 * （传输层按 `api.methods[method](params)` 统一调度）。
 */
export class AgentApi {
  /** 方法映射：方法名 -> handler(params) -> 统一信封 */
  readonly methods: Record<string, (params: unknown) => RpcResult>;

  constructor() {
    this.methods = {
      'agent/queryAgentList': () => this.queryAgentList(),
    };
  }

  /**
   * 已接入引擎清单。
   *
   * 只返回 `available === true`：未接入引擎出现在下拉里 = 用户选中后建会话直接失败。
   */
  private queryAgentList(): RpcResult<AgentEngineInfo[]> {
    return ok(listAvailableEngines());
  }
}

/** 工厂函数（与其它 RPC 方法层命名一致） */
export function createAgentApi(): AgentApi {
  return new AgentApi();
}
