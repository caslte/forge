/**
 * forge-store 类型骨架。
 *
 * 仅定义与 docs/db/forge-store/schema.md 各表字段一一对应的 TypeScript 接口，
 * 供后续工作单元实现 forge-store 读写时使用。本文件不包含任何实现逻辑。
 */

/** 项目信任状态缓存（权威值在 pi，此处仅展示缓存，见 schema.md project 表） */
export type TrustState = 'untrusted' | 'asking' | 'trusted' | 'rejected';

/**
 * 项目元数据（对应 schema.md project 表）。
 * @param path 项目目录规范化绝对路径，主键
 * @param alias 项目别名（默认取目录名，可编辑）
 * @param createdAt 创建时间（ISO8601）
 * @param lastOpenedAt 最近打开时间（ISO8601），未打开过为 null
 * @param trustState 信任状态缓存
 * @param priority 手动排序优先级（拖拽钉扎）：数字越小越靠前；null/缺省=未钉扎，按最近打开倒序排钉扎项目之后
 */
export interface ProjectRecord {
  path: string;
  alias: string;
  createdAt: string;
  lastOpenedAt: string | null;
  trustState: TrustState;
  priority?: number | null;
}

/**
 * 会话种类（FORGE-004 / 契约 §1.1）。
 * - `single`：普通会话（绑定项目或自由会话）
 * - `bot`：Bot 单聊（`botId` 必填）
 * - `group-topic`：群话题（`topicId` 必填，会话由群管理员引擎持有）
 */
export type SessionKind = 'single' | 'bot' | 'group-topic';

/**
 * 会话元数据（对应 schema.md session 表，只存元信息不存消息内容）。
 * @param sessionId pi session ID（对应 pi session 目录名），主键
 * @param projectPath 所属项目绝对路径；null = 自由会话（不绑定项目，创建时未选择
 *   项目的对话）。自由会话的 pi 引擎 cwd 由桌面壳映射到 userData 下专用目录
 *   free-workspace（转录/子 agent 输出目录因此固定可预测）。归属可经
 *   session/updateSessionProject 在 null ↔ 项目间双向变更（只改元数据，
 *   历史转录文件留在创建时的目录，读取侧多候选解析）。
 * @param alias 会话别名（默认取首条用户消息摘要，可编辑），可为 null
 * @param lastActiveAt 最近活动时间（ISO8601），会话列表排序用：创建时写一次，
 *   之后每轮会话开始（状态转 running）由 SessionService.setSessionStatus touch，
 *   故 listSessions 的"最近活动在前"在重启后依然成立
 * @param createdAt 创建时间（ISO8601）
 * @param modelOverride 会话级模型覆盖（模块 05；空则用全局默认）
 * @param thinkingLevel 会话级思考级别覆盖（模块 05 MP-S05：off/minimal/low/medium/high/xhigh/max；空则用全局默认）
 * @param doneReadAt 最近一次查看完成结果时间（ISO8601，会话树绿点已读落盘）。
 *   null/缺省=完成结果未读（绿点显示）；新一轮完成（状态转 done）时由服务层清回 null。
 *   可选字段：旧数据无此字段，视为未读。
 */
export interface SessionRecord {
  sessionId: string;
  projectPath: string | null;
  alias: string | null;
  lastActiveAt: string;
  createdAt: string;
  modelOverride: string | null;
  thinkingLevel: string | null;
  doneReadAt?: string | null;
  /**
   * 会话种类（契约 §1.1）。缺省视为 `single`：旧 v1 数据由 store 迁移回填，
   * 新建会话由服务层显式写入。`kind !== 'single'` 的会话不得进入项目级联。
   */
  kind?: SessionKind;
  /** Bot 单聊所属 Bot（`kind='bot'` 必填），其他种类为 null */
  botId?: string | null;
  /** 群话题所属话题（`kind='group-topic'` 必填），其他种类为 null */
  topicId?: string | null;
  /**
   * 会话 cwd 覆盖（契约 §1.1 / §8.2）：Bot 单聊取 `bots.workDir`、群话题取
   * `groups.workDir`；非空即直接用该目录，空则回退 `projectPath`，再回退
   * free-workspace（三级解析见 forge-desktop `piSessionPaths.resolveSessionCwd`）。
   */
  workDir?: string | null;
  /** 会话引擎（创建时定死；缺省 `pi`） */
  engine?: string;
  /** 归档时间（ISO8601）；非空 = 只读（契约 §8.5） */
  archivedAt?: string | null;
}

/** 文件认领条目（`topics.claims` 元素，契约 §1.2 / §2.1） */
export interface TopicClaim {
  /** 话题内相对/绝对文件路径（比对前统一 normalize + 小写） */
  path: string;
  /** 认领者 Bot */
  botId: string;
  /** 认领时间（ISO8601） */
  claimedAt: string;
}

/**
 * Bot 记录（对应 schema.md bot 表，契约 §1.2）。
 * 私有记忆路径由 `botId` 推导，**不存** `memoryPath`。
 */
export interface BotRecord {
  botId: string;
  name: string;
  role: string;
  color: string;
  engine: string;
  model: string | null;
  thinking: string | null;
  instructions: string;
  /** Bot 默认工作目录；null = Bot 单聊用 free-workspace（不读项目 AGENTS.md） */
  workDir?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** 群记录（契约 §1.2） */
export interface GroupRecord {
  groupId: string;
  name: string;
  /** 群公告纯文本（≤2000，不算记忆） */
  notice: string;
  /** 管理员 Bot（群话题会话由它的引擎持有；必须 engine='pi'） */
  adminBotId: string;
  /** 群工作目录：群话题与成员 spawn 的 cwd（必填非空） */
  workDir: string;
  createdAt: string;
}

/** 群成员关系（`groupId+botId` 联合主键，契约 §1.2） */
export interface GroupMemberRecord {
  groupId: string;
  botId: string;
  joinedAt: string;
}

/**
 * 群话题记录（契约 §1.2）。
 * `sessionId` 建话题时写入且唯一：话题会话即该会话，`topicId→sessionId` 直取；
 * `SessionRecord.topicId` 保留作反查冗余。
 */
export interface TopicRecord {
  topicId: string;
  groupId: string;
  sessionId: string;
  title: string;
  objective: string;
  /** 参与成员 botId 列表 */
  participants: string[];
  /** 文件认领表，默认 []；随话题归档保留、删话题时一并删 */
  claims: TopicClaim[];
  state: 'open' | 'archived';
  createdAt: string;
  archivedAt: string | null;
  /** 归档结论（话题元数据，不是记忆） */
  conclusion: string | null;
}

/**
 * settings 表当前键集合（schema.md 设计说明）
 *
 * `memory.autoReview` = 自动复盘开关（契约 §3.6.9，默认**开**）。
 * 缺省视为开：老数据里没有这个键 = 还没人关过它。
 */
export type StoreKey = 'defaultModel' | 'thinkingLevel' | 'schemaVersion' | 'memory.autoReview';

/**
 * 全局偏好记录（对应 schema.md settings 表，单例 key-value）。
 * @param key 设置键，主键
 * @param value 设置值（schema 定义为 any；骨架阶段保持与文档一致）
 */
export interface SettingsRecord {
  key: StoreKey;
  value: any;
}

/**
 * forge-store.json 整体结构（单文件原子写，含 schemaVersion 支持迁移）。
 * @param schemaVersion 存储结构版本（当前为 2；v1 文件读取时自动迁移并备份）
 * @param projects 项目元数据列表
 * @param sessions 会话元数据列表
 * @param settings 全局偏好列表
 * @param bots Bot 列表（v2 新增；旧文件缺省视为空）
 * @param groups 群列表（v2 新增；旧文件缺省视为空）
 * @param groupMembers 群成员关系（v2 新增；旧文件缺省视为空）
 * @param topics 群话题（v2 新增；旧文件缺省视为空）
 */
export interface ForgeStoreData {
  schemaVersion: number;
  projects: ProjectRecord[];
  sessions: SessionRecord[];
  settings: SettingsRecord[];
  bots?: BotRecord[];
  groups?: GroupRecord[];
  groupMembers?: GroupMemberRecord[];
  topics?: TopicRecord[];
}