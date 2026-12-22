<script setup lang="ts">
/**
 * 群话题消息流（FORGE-017 / P4b）。
 *
 * 纯展示组件：条目来自 `useTopicStream`（唯一显示源 = 话题日志）。
 * - role user/admin/member 三态：成员显示 Bot 头像 + 名字，找不到 Bot 显示「已删除成员」；
 * - `injected: true` 行标「系统汇总」（P4a 落日志时已带 injected 标记，这里只渲染标注，
 *   不改日志时序）；
 * - 时间显示可读时钟，完整时间在 title。
 */
import { useI18n } from '../i18n/index.ts';
import type { TopicMessage } from '../composables/useTopicStream.ts';

/** 只读所需的 Bot 字段（BotRecord 结构兼容） */
interface BotLike {
  botId: string;
  name: string;
  color?: string | null;
}

const props = defineProps<{
  entries: TopicMessage[];
  /** 群成员 Bot 表（名字/头像色）；缺省时成员行显示 botId */
  bots?: BotLike[];
  /** 管理员显示名（缺省「管理员」） */
  adminName?: string;
}>();

const { t } = useI18n();

function botOf(botId: string | undefined): BotLike | null {
  if (botId === undefined) return null;
  return props.bots?.find((b) => b.botId === botId) ?? null;
}

/** 说话者展示：名字 + 头像色 */
function speaker(entry: TopicMessage): { name: string; color: string | null; initial: string } {
  if (entry.role === 'user') {
    const name = t('botOrg.stream.you');
    return { name, color: null, initial: name.slice(0, 1) };
  }
  if (entry.role === 'admin') {
    const name = props.adminName || t('botOrg.stream.admin');
    return { name, color: null, initial: name.slice(0, 1) };
  }
  const bot = botOf(entry.botId);
  if (bot !== null) return { name: bot.name, color: bot.color ?? null, initial: bot.name.slice(0, 1) };
  const name = t('botOrg.stream.deletedMember');
  return { name, color: null, initial: name.slice(0, 1) };
}

/** 时间：显示时:分:秒（完整时间在 title，不显示原始时间戳） */
function timeText(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
function fullTime(ts: string): string {
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? ts : d.toLocaleString();
}
</script>

<template>
  <div class="topic-stream" data-test="topic-stream">
    <div v-if="entries.length === 0" class="ts-empty" data-test="topic-stream-empty">
      {{ t('botOrg.stream.empty') }}
    </div>
    <div
      v-for="entry in entries"
      :key="`${entry.seq}`"
      class="ts-row"
      :class="[`role-${entry.role}`, { injected: entry.injected === true }]"
      :data-test="`topic-msg-${entry.seq}`"
      :data-role="entry.role"
      :data-seq="entry.seq"
    >
      <span class="ts-avatar" :style="speaker(entry).color ? { background: speaker(entry).color! } : undefined">
        {{ speaker(entry).initial }}
      </span>
      <div class="ts-body">
        <div class="ts-meta">
          <span class="ts-name" :data-test="`topic-msg-name-${entry.seq}`">{{ speaker(entry).name }}</span>
          <span class="ts-seq">#{{ entry.seq }}</span>
          <span v-if="entry.injected" class="ts-badge" data-test="topic-msg-injected">{{ t('botOrg.stream.systemSummary') }}</span>
          <span class="ts-time" :title="fullTime(entry.ts)">{{ timeText(entry.ts) }}</span>
        </div>
        <div class="ts-text">{{ entry.text }}</div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.topic-stream { display: flex; flex-direction: column; gap: 8px; }
.ts-empty { font-size: 11.5px; color: var(--muted-foreground); padding: 8px 2px; }
.ts-row { display: flex; gap: 8px; align-items: flex-start; }
.ts-avatar {
  width: 24px; height: 24px; flex: none; border-radius: 50%;
  background: var(--brand); color: #fff; font-size: 10.5px;
  display: inline-flex; align-items: center; justify-content: center;
}
.ts-body {
  min-width: 0; flex: 1; background: var(--card); border: 1px solid var(--border);
  border-radius: var(--radius-md); padding: 6px 9px;
}
.ts-row.role-user .ts-body { background: color-mix(in oklab, var(--brand) 8%, var(--card)); }
.ts-row.injected .ts-body { border-style: dashed; }
.ts-meta { display: flex; align-items: baseline; gap: 6px; font-size: 10.5px; color: var(--muted-foreground); }
.ts-name { font-weight: 600; color: var(--foreground); }
.ts-seq { opacity: 0.7; }
.ts-badge {
  border: 1px solid var(--border); border-radius: 999px; padding: 0 6px;
  font-size: 9.5px; color: var(--brand-accent);
}
.ts-time { margin-left: auto; flex: none; }
.ts-text { font-size: 12px; line-height: 1.55; white-space: pre-wrap; word-break: break-word; margin-top: 2px; }
</style>
