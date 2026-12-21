/**
 * 归档只读门禁（FORGE-007 / P2b，契约 §8.5）。
 *
 * 为什么不是一个「单一入口」：写路径分散在三个服务里——`ConversationService` 的
 * 发送/压缩/回填/队列编辑、`SessionService.updateSessionAlias`、`ModelService` 的
 * 会话级模型与思考级别写入。其中 `ConversationService` 不持有 store（只通过注入的
 * 端口判会话存在性），所以门禁不能写在某个 RPC handler 上，必须是 core 内一个
 * 可复用的纯函数，由三处各自在**副作用之前**调用。
 *
 * 语义边界（故意很窄）：
 * - 只看 `archivedAt` 非空 → 返回 1007「该会话已归档，只读」；
 * - 会话不存在时**放行**（返回 ok），不存在性由调用方先判 1002 —— 门禁不越权造
 *   第二个错误口径，否则「归档 + 删掉的会话」会报成 1007，误导用户；
 * - 只读（历史 / 用量 / 目标 / 步骤 / 斜杠命令 / 状态）不走这里。
 */
import type { ForgeStore } from '../store/index.ts';
import type { SessionRecord } from '../types/forge-store.ts';

/** 门禁结果：通过 / 1007 只读 */
export type WritableCheck = { ok: true } | { ok: false; code: 1007; message: string };

/** 会话读取端口（ForgeStore 直接满足；测试可注入最小实现） */
export interface SessionReadable {
  getSession(sessionId: string): SessionRecord | undefined;
}

/** 归档拒绝文案（UI 直接展示这句，不弹裸错误码，契约 §8.5 末条） */
export const ARCHIVED_SESSION_MESSAGE = '该会话已归档，只读';

/**
 * 断言会话可写。
 * @param sessions 会话读取端口（生产传 ForgeStore）
 * @param sessionId 会话 ID
 * @returns 可写 `{ ok: true }`；已归档 `{ ok: false, code: 1007, message }`
 */
export function assertWritable(sessions: SessionReadable, sessionId: string): WritableCheck {
  const session = sessions.getSession(sessionId);
  if (session === undefined) {
    return { ok: true };
  }
  const archivedAt = session.archivedAt;
  if (typeof archivedAt === 'string' && archivedAt.trim() !== '') {
    return { ok: false, code: 1007, message: ARCHIVED_SESSION_MESSAGE };
  }
  return { ok: true };
}

/**
 * 绑定 store 的门禁工厂（注入给 ConversationService 等不持 store 的服务）。
 * @param store forge-store 实例
 * @returns `(sessionId) => WritableCheck`
 */
export function createWritableGuard(store: ForgeStore): (sessionId: string) => WritableCheck {
  return (sessionId: string) => assertWritable(store, sessionId);
}
