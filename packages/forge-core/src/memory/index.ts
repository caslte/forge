/**
 * 记忆层出口（memory 自有 barrel，契约 §3.6）。
 *
 * 供 memoryBridge（P1b）/ 复盘（P2b）/ RPC 装配消费；`src/index.ts` 的对外导出
 * 由该文件维护者统一追加，本 barrel 不直接并入。
 */

export {
  MEMORY_LIMITS,
  createEntry,
  deriveEntryId,
  isExpired,
  matchEntry,
  parseMemoryFile,
  serializeEntry,
  serializeMemoryFile,
  textChars,
  today,
  totalChars,
} from './memoryFormat.ts';
export type { MemoryEntry, MemorySource } from './memoryFormat.ts';

export { MemoryStore, scopeKey } from './memoryStore.ts';
export type {
  MemoryAppendInput,
  MemoryReadData,
  MemoryRemoveSelector,
  MemoryResult,
  MemoryScope,
  MemoryScopeKind,
  MemoryWriteData,
  MemoryWriteOptions,
} from './memoryStore.ts';

export { MemoryService } from './memoryService.ts';
export type {
  MemoryScopeReadData,
  MemoryScopeWriteData,
  MemorySessionStore,
} from './memoryService.ts';
