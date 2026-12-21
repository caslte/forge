/**
 * pi 会话磁盘路径约定（单一定义源）。
 *
 * forge 会话在 pi 侧以 **JSONL 转录文件**落盘，路径规则由 pi 的 SessionManager 固定：
 *   {agentDir}/sessions/{encodeURIComponent(cwd)}/forge-{forgeSessionId}.jsonl
 * - agentDir 生产由 main.ts 注入 <userData>/agent；未注入回退 ~/.pi/agent（仅 dev/测试）
 * - 目录名是 cwd 的 encodeURIComponent（与 pi 逐字节一致，**不能**自己拼 "-"）
 * - 文件名前缀 `forge-` 把 forge 会话与 pi CLI 原生会话（`<ts>_<uuid>.jsonl`）
 *   区分开 —— 这是 forge 删除时只删自己文件的依据，绝不碰 CLI 会话。
 *
 * 该路径此前在 createPiAgentSessionFactory（resolveAgentDir/getDefaultSessionDir）
 * 与 createForgeCore（resolveSessionFile）各写了一份。删除功能要求「建 / 读 / 删」
 * 三处逐字节一致（错一个字符 → 文件永远删不掉），故收敛到本模块。
 */
import path from 'node:path';
import fs from 'node:fs';

/** forge 会话 ID 合法字符集（createSession 产出 UUID，含 `-`） */
const FORGE_SESSION_ID_RE = /^[A-Za-z0-9_-]+$/;

/** pi 会话文件名主体（含前缀）合法形态：pi SessionManager 对文件名的约束 */
const PI_SESSION_FILE_ID_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;

/** 解析 pi agent 目录（生产必须显式注入 <userData>/agent；未注入回退 ~/.pi/agent，仅供 dev/测试隔离） */
export function resolvePiAgentDir(agentDir?: string): string {
  return (
    agentDir ??
    path.join(process.env.USERPROFILE ?? process.env.HOME ?? process.cwd(), '.pi', 'agent')
  );
}

/**
 * 自由会话工作目录：`<userData>/free-workspace`（agentDir = <userData>/agent 的同级目录）。
 *
 * 自由会话（SessionRecord.projectPath = null）没有项目 cwd，pi 引擎又不接受空 cwd
 * （createPiAgentSessionFactory 落到 process.cwd() 兜底 —— Electron 主进程目录，
 * 转录会散落且不可预测）。固定映射到本目录后：转录目录名
 * `{agentDir}/sessions/{encodeURIComponent(freeWorkspace)}` 恒定，历史恢复 / 删除 /
 * 子 agent 输出全部有解。目录惰性创建（ensureFreeWorkspaceDir），不注册进项目表 ——
 * 它是引擎 cwd 的替身，不是用户可见的项目。
 */
export function resolveFreeWorkspaceDir(agentDir?: string): string {
  return path.join(path.dirname(resolvePiAgentDir(agentDir)), 'free-workspace');
}

/** 确保自由工作目录存在（幂等；发送/删除前调用，pi 在其中落转录与临时文件） */
export function ensureFreeWorkspaceDir(agentDir?: string): string {
  const dir = resolveFreeWorkspaceDir(agentDir);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * 会话 cwd 解析输入（契约 §1.1 / §8.2 三级解析）。
 * 直接传 `SessionRecord` 即可（字段兼容）。
 */
export interface SessionCwdSource {
  /** 会话 cwd 覆盖：Bot 单聊 = bots.workDir、群话题 = groups.workDir */
  workDir?: string | null;
  /** 会话归属项目；null/空白 = 自由会话 */
  projectPath?: string | null;
}

/**
 * 会话归属 → pi 引擎 cwd 的单点映射（三级：workDir → projectPath → free-workspace）。
 *
 * 群话题/Bot 单聊的 `projectPath` 恒为 null，cwd 只能来自 `workDir`；只认 projectPath
 * 会让群话题跑在 free-workspace 读不到群目录文件（契约 B1）。
 * @param session 会话 cwd 来源（可为 null，等价于两个字段都为空）
 * @param agentDir pi agent 目录（决定 free-workspace 位置）
 * @returns workDir 原值；否则 projectPath 原值；都为空返回 free-workspace 专用目录
 */
export function resolveSessionCwd(
  session: SessionCwdSource | null | undefined,
  agentDir?: string,
): string {
  const workDir = session?.workDir;
  if (typeof workDir === 'string' && workDir.trim() !== '') {
    return workDir;
  }
  const projectPath = session?.projectPath;
  if (typeof projectPath === 'string' && projectPath.trim() !== '') {
    return projectPath;
  }
  return resolveFreeWorkspaceDir(agentDir);
}

/**
 * 项目会话目录：`{agentDir}/sessions/{encodeURIComponent(cwd)}`。
 * @param cwd 项目工作目录
 * @param agentDir pi agent 目录（未注入回退见 resolvePiAgentDir；相对路径按当前进程 cwd 解析）
 */
export function resolveProjectSessionDir(cwd: string, agentDir?: string): string {
  return path.join(resolvePiAgentDir(agentDir), 'sessions', encodeURIComponent(cwd));
}

/**
 * forge 会话 ID → pi 会话 ID（加 `forge-` 前缀）。
 * 非法 ID 抛错（调用方为建会话路径，必须早失败，避免建出无法定位的文件）。
 * @throws forge 会话 ID 含非法字符，或结果不满足 pi 文件名约束
 */
export function forgePiSessionId(sessionId: string): string {
  if (typeof sessionId !== 'string' || !FORGE_SESSION_ID_RE.test(sessionId)) {
    throw new Error(`非法 forge 会话 ID: ${sessionId ?? '(空)'}`);
  }
  const piSessionId = `forge-${sessionId}`;
  if (!PI_SESSION_FILE_ID_RE.test(piSessionId)) {
    throw new Error(`非法 pi 会话 ID: ${piSessionId}`);
  }
  return piSessionId;
}

/**
 * pi 会话 JSONL 完整路径（建会话用；ID 非法直接抛错）。
 * @param sessionId forge 会话 ID
 * @param cwd 项目工作目录
 * @param agentDir pi agent 目录（未注入回退见 resolvePiAgentDir）
 */
export function resolveForgeSessionFile(
  sessionId: string,
  cwd: string,
  agentDir?: string,
): string {
  return path.join(resolveProjectSessionDir(cwd, agentDir), `${forgePiSessionId(sessionId)}.jsonl`);
}

/**
 * 同 resolveForgeSessionFile，但 ID 非法时返回 null 而非抛错。
 *
 * 删除路径专用：历史脏数据（ID 含非法字符）无法推导路径，此时应当**跳过磁盘清理
 * 继续删除会话**，而不是让用户永远删不掉这个会话。注意它也顺带承担**路径越界防线**
 * ——ID 经字符集校验后才参与拼路径，杜绝 `../` 之类逃逸出 sessions 目录。
 * @returns 路径；ID 非法返回 null
 */
export function tryResolveForgeSessionFile(
  sessionId: string,
  cwd: string,
  agentDir?: string,
): string | null {
  try {
    return resolveForgeSessionFile(sessionId, cwd, agentDir);
  } catch {
    return null;
  }
}
