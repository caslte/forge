/**
 * Bot / 群 / 话题 / 记忆 / 归档 的 UI 侧 RPC 封装（FORGE-010 / P3b）。
 *
 * 与 forge-desktop 的 ipc-contract.ts 方法名一致；用 invokeRaw 保留错误码信封，
 * 让 UI 按 code 显示中文文案（1003 重名 / 1011 成员超限 / 1002 不存在或管理员拒绝 /
 * 1008 超字数 / 1009 文件被外部改 / 1007 已归档），不弹裸码。
 *
 * 不新增 RPC、不改 RPC 语义——只是把 P2 已落地的 server 方法接成 renderer 可调用的封装。
 */
import { invokeRaw, type ForgeResult } from './bridge.ts';

/** 服务端返回的错误码（与 docs/api/index.md 一致） */
export type ForgeErrorCode = 1001 | 1002 | 1003 | 1007 | 1008 | 1009 | 1011;

/** 统一调用结果：成功带 data，失败带 code + 中文 message */
export type BotOrgResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: number; message: string; data?: unknown };

/** 错误码 → 中文文案（UI 不弹裸码）。保留服务端 message 作为细节补充。 */
export function errorMessage(code: number, serverMessage?: string): string {
  const base: Record<number, string> = {
    1001: '输入有误，请检查填写内容',
    1002: '对象不存在或需要管理员权限',
    1003: '这个名字已经存在，请换一个',
    1007: '该会话已归档，只读',
    1008: '内容超出上限，请精简后再保存',
    1009: '文件已被改过，请重读后再保存',
    1011: '成员人数已达上限（最多 12 位），请另开一个群',
  };
  const text = base[code] ?? '操作失败，请稍后重试';
  // 服务端对 1002/1001 有针对场景的中文细节（如「请先移交管理员」「workDir 必须是已存在的绝对目录」），
  // 优先展示它；其它码用统一文案避免暴露裸码。
  if ((code === 1001 || code === 1002) && serverMessage && !/^\d+$/.test(serverMessage)) {
    return serverMessage;
  }
  return text;
}

/** 把 RPC 信封转成 UI 结果 */
function unwrap<T>(res: ForgeResult<T>): BotOrgResult<T> {
  return res.code === 0
    ? { ok: true, data: res.data as T }
    : {
        ok: false,
        code: res.code,
        message: errorMessage(res.code, res.message),
        // 失败信封也可能带结构化 data（1008 的 reason 等，P5a）
        ...(res.data !== null && res.data !== undefined ? { data: res.data } : {}),
      };
}

/** 直接调用任意 P2 方法（保留信封，调用方自行处理） */
export async function invoke<T = unknown>(
  method: string,
  params?: Record<string, unknown>,
): Promise<BotOrgResult<T>> {
  const res = await invokeRaw<T>(method as Parameters<typeof invokeRaw>[0], params);
  return unwrap<T>(res);
}

/**
 * 列表型结果的空数据防护：后端方法存在但返回 data:null（如浏览器 mock 未 seed 时的
 * 默认分支）时不能崩，按空列表处理。避免启动期的后台取数把整页打挂。
 */
export function asList<T>(data: T[] | null | undefined): T[] {
  return data ?? [];
}

// ── 记录形状（与 docs/api/14、api/12 对齐） ──────────────────────────────────

export interface BotRecord {
  botId: string;
  name: string;
  role: string;
  color?: string | null;
  engine: string;
  model?: string | null;
  thinking?: string | null;
  instructions?: string | null;
  workDir?: string | null;
  createdAt?: string;
}

export interface GroupRecord {
  groupId: string;
  name: string;
  notice: string;
  adminBotId: string;
  workDir: string;
  createdAt?: string;
}

export interface GroupMemberRecord {
  groupId: string;
  botId: string;
  joinedAt?: string;
}

export interface TopicRecord {
  topicId: string;
  groupId: string;
  sessionId: string;
  title: string;
  objective: string;
  participants: string[];
  claims: unknown[];
  state: 'open' | 'archived';
  createdAt: string;
  archivedAt: string | null;
  conclusion: string | null;
}

export interface MemoryRead {
  text: string;
  mtime: number | null;
  chars?: number;
  cap?: number;
  scope?: { kind: 'user' | 'bot' | 'group'; botId?: string; groupId?: string };
}

// ── Bot ──────────────────────────────────────────────────────────────────────

export function listBots(): Promise<BotOrgResult<{ bots: BotRecord[] }>> {
  return invoke<{ bots?: BotRecord[] } | null>('bot/listBots').then((res) =>
    res.ok ? { ok: true, data: { bots: asList(res.data?.bots) } } : res,
  );
}

export function createBot(input: {
  name: string;
  role?: string;
  color?: string | null;
  engine?: string;
  model?: string;
  thinking?: string;
  instructions?: string;
  workDir?: string | null;
}): Promise<BotOrgResult<{ bot: BotRecord }>> {
  return invoke('bot/createBot', input as Record<string, unknown>);
}

export function updateBot(input: {
  botId: string;
  name?: string;
  role?: string;
  color?: string | null;
  engine?: string;
  model?: string;
  thinking?: string;
  instructions?: string;
  workDir?: string | null;
}): Promise<BotOrgResult<{ bot: BotRecord }>> {
  return invoke('bot/updateBot', input as Record<string, unknown>);
}

export function deleteBot(botId: string): Promise<BotOrgResult<unknown>> {
  return invoke('bot/deleteBot', { botId });
}

export function getBotMemory(botId: string): Promise<BotOrgResult<MemoryRead | null>> {
  return invoke<MemoryRead | null>('bot/getMemory', { botId });
}

export function saveBotMemory(
  botId: string,
  text: string,
  mtime?: number | null,
): Promise<BotOrgResult<MemoryRead | null>> {
  return invoke<MemoryRead | null>('bot/saveMemory', { botId, text, mtime });
}

// ── 群 ──────────────────────────────────────────────────────────────────────

export function listGroups(): Promise<BotOrgResult<{ groups: GroupRecord[] }>> {
  return invoke<{ groups?: GroupRecord[] } | null>('group/listGroups').then((res) =>
    res.ok ? { ok: true, data: { groups: asList(res.data?.groups) } } : res,
  );
}

export function getGroup(groupId: string): Promise<BotOrgResult<{
  group: GroupRecord;
  members: BotRecord[];
  memberRecords: GroupMemberRecord[];
} | null>> {
  return invoke<{
    group?: GroupRecord;
    members?: BotRecord[];
    memberRecords?: GroupMemberRecord[];
  } | null>('group/getGroup', { groupId }).then((res) => {
    if (!res.ok) return res;
    const d = res.data;
    if (!d || !d.group) return { ok: false, code: 1002, message: 'group not found' };
    return {
      ok: true,
      data: {
        group: d.group,
        members: asList(d.members),
        memberRecords: asList(d.memberRecords),
      },
    };
  });
}

export function createGroup(input: {
  name: string;
  notice?: string;
  adminBotId: string;
  workDir: string;
  members?: string[];
}): Promise<BotOrgResult<{ group: GroupRecord; members: BotRecord[] }>> {
  return invoke('group/createGroup', input as Record<string, unknown>);
}

export function updateGroup(input: {
  groupId: string;
  name?: string;
  notice?: string;
  adminBotId?: string;
  workDir?: string;
  members?: string[];
}): Promise<BotOrgResult<{ group: GroupRecord; members: BotRecord[] }>> {
  return invoke('group/updateGroup', input as Record<string, unknown>);
}

export function deleteGroup(groupId: string): Promise<BotOrgResult<unknown>> {
  return invoke('group/deleteGroup', { groupId });
}

export function getGroupMemory(groupId: string): Promise<BotOrgResult<MemoryRead | null>> {
  return invoke<MemoryRead | null>('group/getMemory', { groupId });
}

export function saveGroupMemory(
  groupId: string,
  text: string,
  mtime?: number | null,
): Promise<BotOrgResult<MemoryRead | null>> {
  return invoke<MemoryRead | null>('group/saveMemory', { groupId, text, mtime });
}

// ── 话题 ────────────────────────────────────────────────────────────────────

export function createTopic(input: {
  groupId: string;
  title: string;
  objective?: string;
  participants?: string[];
}): Promise<BotOrgResult<{ topic: TopicRecord; sessionId: string }>> {
  return invoke('topic/createTopic', input as Record<string, unknown>);
}

/** 归档群话题：结论写群记忆（空结论不写），话题与会话归档（终态只读，P5a） */
export function archiveTopic(
  topicId: string,
  conclusion?: string,
): Promise<BotOrgResult<{ topic: TopicRecord; sessionId: string; memoryAppended: boolean }>> {
  return invoke('topic/archiveTopic', conclusion === undefined ? { topicId } : { topicId, conclusion });
}

export function listTopics(groupId: string): Promise<BotOrgResult<{ topics: TopicRecord[] }>> {
  return invoke<{ topics?: TopicRecord[] } | null>('topic/listTopics', { groupId }).then((res) =>
    res.ok ? { ok: true, data: { topics: asList(res.data?.topics) } } : res,
  );
}

// ── 会话记忆与归档 ──────────────────────────────────────────────────────────

export function readMemory(sessionId: string): Promise<BotOrgResult<MemoryRead | null>> {
  return invoke<MemoryRead | null>('memory/read', { sessionId });
}

export function writeMemory(
  sessionId: string,
  text: string,
  mtime?: number | null,
): Promise<BotOrgResult<MemoryRead | null>> {
  return invoke<MemoryRead | null>('memory/write', { sessionId, text, mtime });
}

export function archiveSession(sessionId: string): Promise<BotOrgResult<unknown>> {
  return invoke('session/archiveSession', { sessionId });
}

export function unarchiveSession(sessionId: string): Promise<BotOrgResult<unknown>> {
  return invoke('session/unarchiveSession', { sessionId });
}

/** 引擎清单（只列 available，形状与 api/13 一致） */
export interface AgentOption {
  engine: string;
  label: string;
  available: boolean;
  goal?: boolean;
  todo?: boolean;
  askUser?: boolean;
  approval?: boolean;
  subagents?: boolean;
}

export function queryAgentList(): Promise<BotOrgResult<AgentOption[]>> {
  return invoke<AgentOption[] | null>('agent/queryAgentList').then((res) =>
    res.ok ? { ok: true, data: asList(res.data) } : res,
  );
}

// ── P3a 三线侧栏 / 新建浮层所需（FORGE-009）────────────────────────────────
// 与上面的信封版共用同一文件与同一套错误码映射：不新增第二套信封，失败一律带
// code + 中文 message，调用方展示 message 即可。

/** 引擎清单项（agent/queryAgentList；v1 仅 pi） */
export type EngineOption = AgentOption;

/** 三线视角复用的记录别名（UI 模板调用点只认这些名字） */
export type BotOption = BotRecord;
export type GroupOption = GroupRecord;
export type TopicOption = TopicRecord;

/** 带三线字段的会话（session/querySessionList 的 UI 形状） */
export interface BotOrgSession {
  sessionId: string;
  alias: string | null;
  projectPath: string | null;
  lastActiveAt: string;
  status?: string;
  kind?: 'single' | 'bot' | 'group-topic';
  botId?: string | null;
  topicId?: string | null;
  workDir?: string | null;
  engine?: string | null;
  archivedAt?: string | null;
}

/** 新建三线会话的返回 */
export interface CreatedSession {
  sessionId: string;
}

/** 只列已接入引擎（v1 = pi），引擎下拉的唯一数据源 */
export function listEngines(): Promise<BotOrgResult<EngineOption[]>> {
  return queryAgentList().then((res) =>
    res.ok ? { ok: true, data: res.data.filter((e) => e.available !== false) } : res,
  );
}

/** 建普通会话：engine 来自引擎清单，projectPath=null 表示自由会话 */
export function createPlainSession(
  projectPath: string | null,
  engine: string,
): Promise<BotOrgResult<CreatedSession>> {
  return invoke<{ session: CreatedSession }>('session/createSession', {
    projectPath,
    kind: 'single',
    engine,
  }).then((res) => (res.ok ? { ok: true, data: res.data.session } : res));
}

/** 建 Bot 单聊会话：projectPath 由服务端强制置 null */
export function createBotSession(botId: string): Promise<BotOrgResult<CreatedSession>> {
  return invoke<{ session: CreatedSession }>('session/createSession', { kind: 'bot', botId }).then(
    (res) => (res.ok ? { ok: true, data: res.data.session } : res),
  );
}

/** 建群话题：topic/createTopic 同事务写 SessionRecord，返回 sessionId 即话题会话 ID */
export function createGroupTopic(input: {
  groupId: string;
  title: string;
  objective: string;
  participants: string[];
}): Promise<BotOrgResult<CreatedSession>> {
  return invoke<{ topic: TopicRecord; sessionId: string }>(
    'topic/createTopic',
    input as Record<string, unknown>,
  ).then((res) => (res.ok ? { ok: true, data: { sessionId: res.data.sessionId } } : res));
}
