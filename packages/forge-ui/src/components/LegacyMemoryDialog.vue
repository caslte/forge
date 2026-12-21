<script setup lang="ts">
/**
 * 旧记忆（只读）查看弹窗（FORGE-011 / P3c，契约 §3.6.6 旧数据行）。
 *
 * 列出 pi-memory 留下的 SCRATCHPAD.md / daily/ / recovery/ 并查看内容；
 * **没有任何写入口**：不导入、不改写、不删除（后端 RPC 也只有 list/read）。
 */
import { onMounted, onUnmounted, ref, watch } from 'vue';
import { invokeRaw } from '../bridge';
import { useI18n } from '../i18n/index.ts';

const props = defineProps<{ visible: boolean }>();
const emit = defineEmits<{ (e: 'close'): void }>();
const { t } = useI18n();

interface LegacyItem {
  path: string;
  name: string;
  kind: 'scratchpad' | 'daily' | 'recovery';
  size: number;
  mtime: number;
}

const items = ref<LegacyItem[]>([]);
const selected = ref<string | null>(null);
const content = ref<string>('');
const loading = ref(false);
const error = ref<string | null>(null);
/** 请求序号：快速连点文件时只让最后一次响应回写（防旧响应覆盖新选择） */
let readSeq = 0;

/** 加载列表；首次打开（或原选中项已不在列表）时选中第一条 */
async function loadList(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    const res = await invokeRaw<{ items: LegacyItem[] }>('memory/listLegacy');
    if (res.code !== 0) {
      error.value = res.message;
      items.value = [];
      return;
    }
    items.value = res.data?.items ?? [];
    // 重开时原选中项可能已被删除：不在列表就重选
    if (selected.value !== null && !items.value.some((i) => i.path === selected.value)) {
      selected.value = null;
      content.value = '';
    }
    if (items.value.length > 0 && selected.value === null) {
      await open(items.value[0]!.path);
    }
  } catch (err) {
    // 桥接层抛错（窗口关闭 / IPC 异常）：给提示，不留未捕获异常
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    loading.value = false;
  }
}

/** 读一个文件（只读）；只让最后一次请求回写 */
async function open(path: string): Promise<void> {
  const seq = ++readSeq;
  selected.value = path;
  error.value = null;
  try {
    const res = await invokeRaw<{ text: string }>('memory/readLegacy', { path });
    if (seq !== readSeq) return;
    if (res.code === 0) {
      content.value = res.data?.text ?? '';
      error.value = null;
    } else {
      content.value = '';
      error.value = res.message;
    }
  } catch (err) {
    if (seq !== readSeq) return;
    content.value = '';
    error.value = err instanceof Error ? err.message : String(err);
  }
}

/** 字节数 → 可读大小 */
function sizeLabel(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

/** 毫秒时间戳 → 可读日期（团队规范：不直接显示时间戳） */
function timeLabel(ms: number): string {
  const d = new Date(ms);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

watch(
  () => props.visible,
  (visible) => {
    if (visible) void loadList();
  },
);

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape' && props.visible) emit('close');
}
onMounted(() => window.addEventListener('keydown', onKeydown));
onUnmounted(() => window.removeEventListener('keydown', onKeydown));
</script>

<template>
  <div v-if="visible" class="lm-overlay" role="dialog" aria-modal="true" @click.self="emit('close')">
    <div class="lm-box">
      <div class="lm-head">
        <span class="lm-title">{{ t('legacyMemory.title') }}</span>
        <button class="lm-close" :aria-label="t('legacyMemory.close')" @click="emit('close')">✕</button>
      </div>
      <p class="lm-note">{{ t('legacyMemory.readOnlyNote') }}</p>
      <div v-if="loading" class="lm-empty">{{ t('legacyMemory.loading') }}</div>
      <template v-else>
        <div v-if="items.length === 0" class="lm-empty">{{ t('legacyMemory.empty') }}</div>
        <div v-else class="lm-body">
          <div class="lm-list">
            <button
              v-for="item in items"
              :key="item.path"
              class="lm-item"
              :class="{ active: item.path === selected }"
              @click="open(item.path)"
            >
              <span class="lm-item-name">{{ item.path }}</span>
              <span class="lm-item-meta">{{ sizeLabel(item.size) }} · {{ timeLabel(item.mtime) }}</span>
            </button>
          </div>
          <pre class="lm-content">{{ content }}</pre>
        </div>
      </template>
      <div v-if="error" class="lm-error">{{ error }}</div>
    </div>
  </div>
</template>

<style scoped>
.lm-overlay {
  position: fixed;
  inset: 0;
  z-index: 2000;
  background: var(--overlay);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  display: flex;
  align-items: center;
  justify-content: center;
  animation: fadeIn var(--transition-base);
}
.lm-box {
  width: 720px;
  max-width: calc(100vw - 48px);
  max-height: 80vh;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--radius-3xl);
  box-shadow: var(--shadow-lg);
  padding: 22px 24px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.lm-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.lm-title {
  font-size: 14px;
  font-weight: 600;
}
.lm-close {
  background: none;
  border: none;
  color: var(--muted-foreground);
  cursor: pointer;
  font-size: 14px;
}
.lm-note {
  margin: 0;
  font-size: 12px;
  color: var(--muted-foreground);
}
.lm-empty {
  padding: 24px 0;
  text-align: center;
  color: var(--muted-foreground);
  font-size: 12px;
}
.lm-body {
  display: flex;
  gap: 12px;
  min-height: 0;
  flex: 1;
}
.lm-list {
  width: 260px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
  border-right: 1px solid var(--border);
  padding-right: 8px;
}
.lm-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  text-align: left;
  background: none;
  border: none;
  border-radius: 6px;
  padding: 6px 8px;
  cursor: pointer;
  color: var(--foreground);
}
.lm-item:hover,
.lm-item.active {
  background: var(--surface-hover);
}
.lm-item-name {
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.lm-item-meta {
  font-size: 11px;
  color: var(--muted-foreground);
}
.lm-content {
  flex: 1;
  min-width: 0;
  margin: 0;
  overflow: auto;
  font-size: 12px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}
.lm-error {
  font-size: 12px;
  color: var(--destructive);
}
</style>
