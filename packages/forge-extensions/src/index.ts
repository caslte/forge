/**
 * forge-extensions 扩展层入口。
 *
 * 按 docs/overview.md 四层架构，本包承载 forge 业务能力（pi 扩展，TS，jiti
 * 加载）。当前实现：命令上报扩展（slashCommandReporter，CV-S08）。
 */

export {
  slashCommandReporter,
  slashCommandReporterExtension,
  SLASH_COMMANDS_REPORTED_CHANNEL,
} from './slashCommandReporter.ts';
export type { ReportedSlashCommand } from './slashCommandReporter.ts';

/** ask_user_question 自建内置扩展（Path 2，契约见 docs/plan/ask-user-question-contract.md） */
export * from './askUserQuestion/index.ts';

/** suggest_next_steps 下一步建议工具（契约见 docs/plan/suggest-next-steps.md） */
export * from './suggestNextSteps/index.ts';

/** canvas_hint：按轮次注入「画图偏好 + 画布输出契约」（契约见 docs/plan/canvas-card.md） */
export * from './canvasHint/index.ts';

/**
 * memoryBridge：按会话作用域注入 MEMORY.md（P1b，契约 §3.6.3）。
 * 只读注入；快照按会话；预算 `clamp(2% × 窗口, 4000, scopeCap)`。
 */
export * from './memoryBridge/index.ts';

/**
 * goalBridge：把 pi-goal 的宿主适配（交互 + 状态）接入 forge GUI，不改 pi-goal 源码。
 * 设计与实测结论见 docs/plan/goal-integration-20261010101023.md。
 */
export * from './goalBridge/index.ts';

/** forge-extensions 包版本号（骨架期占位导出） */
export const FORGE_EXTENSIONS_VERSION = '0.1.0';
