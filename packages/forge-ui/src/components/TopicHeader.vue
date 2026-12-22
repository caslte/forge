<script setup lang="ts">
/**
 * 话题头（FORGE-010 / P3b，契约 §3.5）。
 * 群名 / 话题名 / 状态（进行中 | 已归档·只读）；不显示全局 agent/引擎标记；
 * 右侧「侧栏」开关 + 「完成并归档」贴最右。本轮归档只做入口占位（P5 接确认流），
 * 不得静默假归档；已归档话题显示只读态。
 */
import { computed, ref, type PropType } from 'vue';
import { useI18n } from '../i18n/index.ts';
import type { BotRecord, TopicRecord } from '../botOrgApi';
import type { TopicMemberStatus } from '../composables/topicMemberStore.ts';

const { t } = useI18n();

const props = defineProps({
  topic: { type: Object as PropType<TopicRecord>, required: true },
  groupName: { type: String, default: '' },
  sidebarOpen: { type: Boolean, default: true },
  /** 壳层的只读判定（topic.state==='archived' 或对应会话已归档）——头与正文只读条必须一致 */
  readOnly: { type: Boolean, default: false },
  /** 群成员（右栏同一份数据；话题头成员条） */
  members: { type: Array as PropType<BotRecord[]>, default: () => [] },
  /** 成员最新运行状态（botId → status）；缺省 = 待命 */
  memberStatuses: {
    type: Object as PropType<Record<string, { status: TopicMemberStatus }>>,
    default: () => ({}),
  },
});
const emit = defineEmits<{
  (e: 'toggle-sidebar'): void;
  (e: 'archive'): void;
  (e: 'toast', message: string): void;
}>();

/** 成员状态词：无运行记录显示待命 */
function stateOf(botId: string): TopicMemberStatus | 'standby' {
  return props.memberStatuses[botId]?.status ?? 'standby';
}
function stateText(botId: string): string {
  const state = stateOf(botId);
  return state === 'standby' ? t('botOrg.side.standby') : t(`botOrg.member.${state}`);
}

const archived = () => props.readOnly || props.topic.state === 'archived';

function onArchive(): void {
  if (archived()) {
    emit('toast', t('botOrg.topic.alreadyArchived'));
    return;
  }
  emit('archive');
}

/** 归档结论：单行收起 80 字，点击展开/收起（P5a） */
const conclusionExpanded = ref(false);
const conclusionOneLine = computed(() => {
  const text = (props.topic.conclusion ?? '').replace(/\s+/g, ' ').trim();
  return text.length > 80 ? `${text.slice(0, 80)}…` : text;
});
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
      <button
        class="archive-btn"
        :class="{ disabled: archived() }"
        :aria-disabled="archived() ? 'true' : 'false'"
        data-test="topic-archive"
        @click="onArchive"
      >{{ t('botOrg.topic.archive') }}</button>
    </div>
    <div class="obj">{{ t('botOrg.topic.objective') }}<b>{{ topic.objective }}</b></div>
    <div
      v-if="topic.state === 'archived' && topic.conclusion"
      class="conclusion"
      data-test="topic-conclusion"
      @click="conclusionExpanded = !conclusionExpanded"
    >
      <span class="lbl">{{ t('botOrg.topic.conclusion') }}</span>
      <span class="txt">{{ conclusionExpanded ? topic.conclusion : conclusionOneLine }}</span>
    </div>
    <!-- 成员条（P4b）：状态随 topic.memberStatus 实时更新，queued（无 agentId）也显示 -->
    <div v-if="members.length" class="member-strip" data-test="topic-members">
      <span
        v-for="m in members"
        :key="m.botId"
        class="member-chip"
        :data-status="stateOf(m.botId)"
        :data-test="`topic-member-${m.botId}`"
      >
        <span class="dot" :class="stateOf(m.botId)"></span>
        <span class="chip-name">{{ m.name }}</span>
        <span class="chip-state">{{ stateText(m.botId) }}</span>
      </span>
    </div>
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
.archive-btn.disabled { opacity: 0.55; cursor: default; }
.conclusion { display: flex; gap: 6px; margin-top: 4px; font-size: 11px; color: var(--muted-foreground); cursor: pointer; min-width: 0; }
.conclusion .lbl { flex: none; }
.conclusion .txt { color: var(--foreground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.obj { font-size: 11px; color: var(--muted-foreground); margin-top: 4px; }
.obj b { color: var(--foreground); font-weight: 500; }
.member-strip { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
.member-chip {
  display: inline-flex; align-items: center; gap: 5px;
  border: 1px solid var(--border); border-radius: 999px;
  padding: 1px 8px 1px 6px; font-size: 10.5px; background: var(--card);
}
.member-chip .chip-name { color: var(--foreground); max-width: 96px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.member-chip .chip-state { color: var(--muted-foreground); }
.member-chip .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--muted-foreground); flex: none; }
.member-chip .dot.running { background: var(--brand-accent); animation: chip-pulse 1.2s ease-in-out infinite; }
.member-chip .dot.queued { background: #d97706; }
.member-chip .dot.completed { background: #16a34a; }
.member-chip .dot.failed { background: var(--destructive); }
.member-chip .dot.stopped { background: var(--muted-foreground); }
@keyframes chip-pulse { 50% { opacity: 0.35; } }
</style>
