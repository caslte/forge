<script setup lang="ts">
/**
 * 「完成并归档」确认对话框（FORGE-019 / P5a）。
 *
 * 手填结论（可编辑）→ 确认 → topic/archiveTopic → 只读归档 → 回群页/继续新话题。
 * 状态机在 useArchiveFlow（可单测）；本组件只负责渲染、i18n 与把结果转成事件。
 * 不假归档：只有 RPC 成功才显示完成态；1007 收敛为关闭+提示；1008/其它留在对话框。
 */
import { computed, watch } from 'vue';
import { useI18n } from '../i18n/index.ts';
import { archiveTopic } from '../botOrgApi';
import type { TopicRecord } from '../botOrgApi';
import { countConclusion, useArchiveFlow } from '../composables/useArchiveFlow.ts';

const props = defineProps<{
  open: boolean;
  topic: TopicRecord;
}>();
const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'back'): void;
  (e: 'archived', topicId: string): void;
  (e: 'next-topic'): void;
  (e: 'toast', message: string): void;
  (e: 'refresh'): void;
}>();

const { t } = useI18n();

const flow = useArchiveFlow({
  archive: async (topicId, conclusion) => {
    try {
      const res = await archiveTopic(topicId, conclusion);
      if (res.ok) return { ok: true, memoryAppended: res.data.memoryAppended };
      const data = res.data as { reason?: string } | undefined;
      return { ok: false, code: res.code, message: res.message, reason: data?.reason };
    } catch (err) {
      // 传输层异常（IPC reject 等）：转 5000，行内提示 + 重拉，不把对话框卡在「归档中」
      const detail = err instanceof Error ? err.message : String(err);
      return { ok: false, code: 5000, message: `归档失败：${detail}` };
    }
  },
});
const { state, conclusion, slow, errorCode, errorReason, errorMessage, backToGroup, doneMemory } = flow;

/** 结论正文计数（与归档同一口径：单行、剥行首 `- `） */
const count = computed(() => countConclusion(conclusion.value));

const errorText = computed(() => {
  if (errorReason.value === 'conclusion-too-long') return t('botOrg.archive.tooLong');
  if (errorReason.value === 'memory-full') return t('botOrg.archive.memoryFull');
  return errorMessage.value || t('botOrg.archive.failed');
});

watch(
  () => props.open,
  (open) => {
    if (open) flow.open(props.topic.topicId);
    else flow.close();
  },
  { immediate: true },
);

watch(state, (s) => {
  if (s === 'done') emit('archived', props.topic.topicId);
});
watch(flow.notice, (n) => {
  if (n !== 'archived-elsewhere') return;
  emit('toast', t('botOrg.archive.movedElsewhere'));
  emit('close');
});
// 5000（落盘异常）：行内错误 + 重拉话题校正——真实归档状态以重拉结果为准
watch(flow.needsRefresh, (need) => {
  if (need) emit('refresh');
});

function onCancel(): void {
  if (flow.close()) emit('close');
}
</script>

<template>
  <div v-if="open" class="mask" data-test="archive-dialog">
    <div class="dlg" role="dialog" aria-modal="true">
      <div class="hd">
        <span class="ttl">{{ t('botOrg.archive.title') }}</span>
        <span class="nm">{{ topic.title }}</span>
      </div>

      <template v-if="state !== 'done'">
        <p class="desc">{{ t('botOrg.archive.desc') }}</p>
        <label class="lbl">
          <span>{{ t('botOrg.archive.conclusionLabel') }}</span>
          <textarea
            v-model="conclusion"
            rows="4"
            data-test="archive-conclusion"
            :disabled="state === 'archiving'"
          ></textarea>
        </label>
        <div class="meta">
          <span class="cnt" :class="{ over: count > 300 }" data-test="archive-count">{{ count }}/300</span>
          <span class="hint">{{ t('botOrg.archive.conclusionHint') }}</span>
        </div>
        <p v-if="state === 'archiving'" class="ing" data-test="archive-archiving">{{ t('botOrg.archive.archiving') }}</p>
        <p v-if="slow" class="slow" data-test="archive-slow">{{ t('botOrg.archive.slow') }}</p>
        <p v-if="state === 'error'" class="err" data-test="archive-error">{{ errorText }}</p>
        <div class="ft">
          <button
            data-test="archive-cancel"
            :disabled="state === 'archiving' && !slow"
            @click="onCancel"
          >{{ t('botOrg.archive.cancel') }}</button>
          <button
            v-if="backToGroup"
            data-test="archive-back"
            @click="emit('close'); emit('back')"
          >{{ t('botOrg.archive.backGroup') }}</button>
          <button
            class="primary"
            data-test="archive-confirm"
            :disabled="state === 'archiving'"
            @click="flow.confirm()"
          >{{ t('botOrg.archive.confirm') }}</button>
        </div>
      </template>

      <template v-else>
        <p class="ok" data-test="archive-done">{{ doneMemory ? t('botOrg.archive.doneMemory') : t('botOrg.archive.doneEmpty') }}</p>
        <div class="ft">
          <button class="primary" data-test="archive-close" @click="emit('back')">{{ t('botOrg.archive.close') }}</button>
          <button data-test="archive-next" @click="emit('next-topic')">{{ t('botOrg.archive.next') }}</button>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.mask { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.35); display: flex; align-items: center; justify-content: center; z-index: 40; }
.dlg { width: min(520px, calc(100vw - 48px)); background: var(--card); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 14px 16px; display: flex; flex-direction: column; gap: 8px; }
.hd { display: flex; align-items: baseline; gap: 8px; }
.ttl { font-size: 14px; font-weight: 600; }
.nm { font-size: 11px; color: var(--muted-foreground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.desc { font-size: 11px; color: var(--muted-foreground); margin: 0; }
.lbl { display: flex; flex-direction: column; gap: 4px; font-size: 11px; color: var(--muted-foreground); }
.lbl textarea { font: inherit; font-size: 12px; color: var(--foreground); background: var(--background); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 6px 8px; resize: vertical; }
.meta { display: flex; align-items: center; gap: 8px; font-size: 10.5px; color: var(--muted-foreground); }
.cnt.over { color: var(--destructive); }
.ing, .slow { font-size: 11px; margin: 0; color: var(--muted-foreground); }
.err { font-size: 11px; margin: 0; color: var(--destructive); }
.ok { font-size: 12px; margin: 4px 0; }
.ft { display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px; }
.ft button { border: 1px solid var(--border); background: var(--card); color: var(--foreground); border-radius: var(--radius-sm); padding: 4px 12px; font-size: 11px; cursor: pointer; }
.ft button.primary { color: var(--brand); border-color: var(--brand); }
.ft button:disabled { opacity: 0.5; cursor: default; }
</style>
