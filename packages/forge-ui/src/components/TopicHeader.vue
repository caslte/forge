<script setup lang="ts">
/**
 * 话题头（FORGE-010 / P3b，契约 §3.5）。
 * 群名 / 话题名 / 状态（进行中 | 已归档·只读）；不显示全局 agent/引擎标记；
 * 右侧「侧栏」开关 + 「完成并归档」贴最右。本轮归档只做入口占位（P5 接确认流），
 * 不得静默假归档；已归档话题显示只读态。
 */
import type { PropType } from 'vue';
import { useI18n } from '../i18n/index.ts';
import type { TopicRecord } from '../botOrgApi';

const { t } = useI18n();

const props = defineProps({
  topic: { type: Object as PropType<TopicRecord>, required: true },
  groupName: { type: String, default: '' },
  sidebarOpen: { type: Boolean, default: true },
  /** 壳层的只读判定（topic.state==='archived' 或对应会话已归档）——头与正文只读条必须一致 */
  readOnly: { type: Boolean, default: false },
});
const emit = defineEmits<{
  (e: 'toggle-sidebar'): void;
  (e: 'archive'): void;
  (e: 'toast', message: string): void;
}>();

const archived = () => props.readOnly || props.topic.state === 'archived';

function onArchive(): void {
  if (archived()) {
    emit('toast', t('botOrg.topic.alreadyArchived'));
    return;
  }
  // P5 才接归档确认流；本轮只给说明，不调用 topic/archiveTopic。
  emit('toast', t('botOrg.topic.archivePlaceholder'));
}
</script>

<template>
  <div class="topic-header" data-test="topic-head">
    <div class="l1">
      <span class="nm" data-test="sess-title">{{ groupName }} / {{ topic.title }}</span>
      <span v-if="archived()" class="badge archived" data-test="topic-state">{{ t('botOrg.topic.archived') }}</span>
      <span v-else class="badge open" data-test="topic-state">{{ t('botOrg.topic.running') }}</span>
      <span class="spacer"></span>
      <button
        class="side-toggle"
        :class="{ on: sidebarOpen }"
        :aria-pressed="sidebarOpen ? 'true' : 'false'"
        data-test="side-toggle"
        @click="emit('toggle-sidebar')"
      >{{ t('botOrg.topic.sidebar') }}</button>
      <button class="archive-btn" data-test="topic-archive" @click="onArchive">{{ t('botOrg.topic.archive') }}</button>
    </div>
    <div class="obj">{{ t('botOrg.topic.objective') }}<b>{{ topic.objective }}</b></div>
  </div>
</template>

<style scoped>
.topic-header { border-bottom: 1px solid var(--border); padding: 10px 14px; }
.l1 { display: flex; align-items: center; gap: 10px; }
.nm { font-size: 13px; font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.spacer { flex: 1; }
.badge { font-size: 10px; border-radius: 999px; padding: 2px 8px; flex: none; }
.badge.open { color: var(--brand-accent); background: color-mix(in oklab, var(--brand-accent) 12%, transparent); }
.badge.archived { color: var(--muted-foreground); background: var(--muted); }
.side-toggle, .archive-btn { border: 1px solid var(--border); background: var(--card); color: var(--foreground); border-radius: var(--radius-sm); padding: 3px 10px; font-size: 11px; cursor: pointer; flex: none; }
.side-toggle.on { color: var(--brand); border-color: var(--brand); }
.obj { font-size: 11px; color: var(--muted-foreground); margin-top: 4px; }
.obj b { color: var(--foreground); font-weight: 500; }
</style>
