/**
 * memoryBridge 导出入口（契约 §3.6.7）。
 */
export {
  applyMemoryBridge,
  createMemoryBridgeExtension,
  MemoryBridgeStore,
} from './extension.ts';
export type {
  ApplyMemoryBridgeOptions,
  CreateMemoryBridgeExtensionOptions,
  ExtraSystemBlocksProvider,
  MemoryBridgeReader,
  SystemBlock,
} from './extension.ts';
export {
  computeResidentChars,
  MEMORY_SCOPE_CAPS,
  RESIDENT_CHARS_FLOOR,
} from './scope.ts';
export type { MemoryScope, MemoryScopeKind, MemoryScopeResolver } from './scope.ts';

/** 记忆写工具 remember/forget/recall（契约 §3.6.4；作用域服务端锁死） */
export {
  FORGET_TOOL_NAME,
  RECALL_TOOL_NAME,
  REMEMBER_TOOL_NAME,
  runForget,
  runRecall,
  runRemember,
} from './tools.ts';
export type {
  ForgetParams,
  MemoryToolDeps,
  MemoryToolPort,
  MemoryToolResult,
  MemoryToolScopeResolver,
  RecallParams,
  RememberParams,
} from './tools.ts';
