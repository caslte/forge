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
  MemoryBridgeReader,
} from './extension.ts';
export {
  computeResidentChars,
  MEMORY_SCOPE_CAPS,
  RESIDENT_CHARS_FLOOR,
} from './scope.ts';
export type { MemoryScope, MemoryScopeKind, MemoryScopeResolver } from './scope.ts';
