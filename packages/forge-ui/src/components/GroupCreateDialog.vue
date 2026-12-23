<script setup lang="ts">
/**
 * 建群对话框（FORGE-010 / P3b，契约 §2.1）。
 * 群名唯一（1003）、公告 ≤2000、工作目录必填已存在、管理员必须 pi 引擎、
 * 成员多选 ≤12（管理员自动计入；超限 1011 中文提示，不弹裸码）。
 */
import { ref, computed, type PropType } from 'vue';
import { useI18n } from '../i18n/index.ts';
import { createGroup, errorMessage, type BotRecord, type GroupRecord } from '../botOrgApi';

const { t } = useI18n();

const props = defineProps({
  bots: { type: Array as PropType<BotRecord[]>, default: () => [] },
});
const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'created', group: GroupRecord): void;
  (e: 'toast', message: string): void;
}>();

const name = ref('');
const notice = ref('');
const workDir = ref('');
const adminBotId = ref('');
const selected = ref<string[]>([]);
const hint = ref('');
const hintTone = ref<'normal' | 'error'>('normal');
const busy = ref(false);

const piBots = computed(() => props.bots.filter((b) => b.engine === 'pi'));
const total = computed(() => {
  const ids = [adminBotId.value, ...selected.value].filter(Boolean);
  return new Set(ids).size;
});
const overLimit = computed(() => total.value > 12);

function toggle(botId: string): void {
  if (selected.value.includes(botId)) {
    selected.value = selected.value.filter((id) => id !== botId);
  } else {
    selected.value = [...selected.value, botId];
  }
}

async function submit(): Promise<void> {
  if (busy.value) return;
  hint.value = '';
  hintTone.value = 'normal';
  if (!name.value.trim()) { hintTone.value = 'error'; hint.value = t('botOrg.groupCreate.nameRequired'); return; }
  if (!workDir.value.trim()) { hintTone.value = 'error'; hint.value = t('botOrg.groupCreate.workDirRequired'); return; }
  if (!adminBotId.value) { hintTone.value = 'error'; hint.value = t('botOrg.groupCreate.adminRequired'); return; }
  if (overLimit.value) {
    hintTone.value = 'error';
    hint.value = errorMessage(1011);
    return;
  }
  busy.value = true;
  const res = await createGroup({
    name: name.value.trim(),
    notice: notice.value,
    workDir: workDir.value.trim(),
    adminBotId: adminBotId.value,
    // 浅拷贝：Vue 响应式数组是 Proxy，跨 IPC 结构化克隆会抛「An object could not be cloned」
    members: [...selected.value],
  });
  busy.value = false;
  if (!res.ok) {
    hintTone.value = 'error';
    hint.value = res.code === 1011 ? errorMessage(1011) : res.message;
    return;
  }
  emit('created', res.data.group);
}
</script>

<template>
  <div class="overlay" @click.self="emit('close')">
    <div class="dialog" role="dialog" aria-modal="true" data-test="group-create-dialog">
      <header class="dialog-header">
        <h2>{{ t('botOrg.groupCreate.title') }}</h2>
        <button class="dialog-close" :aria-label="t('botOrg.close')" @click="emit('close')">×</button>
      </header>
      <p class="sub">{{ t('botOrg.groupCreate.sub') }}</p>

      <label class="field"><span>{{ t('botOrg.groupCreate.name') }}</span><input v-model="name" data-test="group-name" :placeholder="t('botOrg.groupCreate.namePlaceholder')" /></label>
      <label class="field"><span>{{ t('botOrg.groupCreate.notice') }}</span><textarea v-model="notice" rows="3" data-test="group-notice"></textarea></label>
      <label class="field"><span>{{ t('botOrg.groupCreate.workDir') }}</span><input v-model="workDir" data-test="group-workdir" :placeholder="t('botOrg.groupCreate.workDirPlaceholder')" /></label>
      <label class="field">
        <span>{{ t('botOrg.groupCreate.admin') }}</span>
        <select v-model="adminBotId" data-test="group-admin">
          <option value="">{{ t('botOrg.groupCreate.adminPlaceholder') }}</option>
          <option v-for="b in piBots" :key="b.botId" :value="b.botId">{{ b.name }}</option>
        </select>
      </label>

      <div class="block">
        <h5>{{ t('botOrg.side.members') }}<span class="sub">{{ t('botOrg.groupCreate.membersSub') }}</span></h5>
        <div class="member-grid">
          <label v-for="b in bots" :key="b.botId" class="member-check">
            <input type="checkbox" :checked="selected.includes(b.botId)" :disabled="b.botId === adminBotId" @change="toggle(b.botId)" />
            <span>{{ b.name }}</span>
          </label>
        </div>
        <div class="count" :class="{ over: overLimit }" data-test="group-member-count">{{ t('botOrg.groupCreate.count', { count: total }) }}{{ overLimit ? t('botOrg.groupCreate.over') : '' }}</div>
      </div>

      <div v-if="hint" class="hint error" data-test="group-hint">{{ hint }}</div>
      <footer class="dialog-footer">
        <button @click="emit('close')">{{ t('botOrg.side.cancel') }}</button>
        <button class="primary" :disabled="busy" data-test="group-create-submit" @click="submit">{{ t('botOrg.groupCreate.submit') }}</button>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.overlay { position: fixed; inset: 0; background: var(--overlay); backdrop-filter: blur(10px); z-index: 2000; display: flex; align-items: center; justify-content: center; }
.dialog { width: 480px; max-width: calc(100vw - 48px); max-height: 88vh; overflow-y: auto; background: var(--card); border: 1px solid var(--border); border-radius: var(--radius-xl); box-shadow: var(--shadow-lg); padding: 18px 20px; }
.dialog-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }
.dialog-header h2 { margin: 0; font-size: 15px; }
.dialog-close { border: none; background: none; color: var(--muted-foreground); font-size: 20px; cursor: pointer; line-height: 1; }
.sub { font-size: 11px; color: var(--muted-foreground); margin: 0 0 12px; line-height: 1.5; }
.field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 10px; font-size: 11px; color: var(--muted-foreground); }
.field input, .field textarea, .field select { width: 100%; box-sizing: border-box; background: var(--card); color: var(--foreground); border: 1px solid var(--input); border-radius: var(--radius-md); padding: 6px 8px; font: inherit; resize: vertical; }
.block { margin-top: 12px; }
.block h5 { margin: 0 0 6px; font-size: 12px; display: flex; gap: 8px; }
.sub { font-size: 10.5px; font-weight: 400; color: var(--muted-foreground); }
.member-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.member-check { display: flex; align-items: center; gap: 6px; font-size: 11.5px; cursor: pointer; }
.count { margin-top: 8px; font-size: 11px; color: var(--muted-foreground); }
.count.over { color: var(--destructive); }
.hint { margin-top: 10px; font-size: 11px; }
.hint.error { color: var(--destructive); }
.dialog-footer { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
.dialog-footer button { border: 1px solid var(--border); background: var(--card); color: var(--foreground); border-radius: var(--radius-sm); padding: 5px 14px; cursor: pointer; font-size: 12px; }
.dialog-footer button.primary { background: var(--brand); color: var(--brand-foreground); border-color: var(--brand); }
</style>
