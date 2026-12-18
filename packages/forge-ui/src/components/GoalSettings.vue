<!--
  设置 · 个性化 → 目标卡（goal 接入，2026-11-03）。

  为什么用 pi-goal 自己的配置文件：它没有暴露设置写入的 RPC / 命令，唯一入口就是
  `<agentDir>/pi-goal.json`。forge 走「读-改-写」并保留未知键（见 piGoalSettings.ts）。

  两个字段的口径（都是用户 2026-11-03 拍板的）：
  - 自动轮次上限 **默认留空**：留空 = 不写该键 → pi-goal 用它自己的默认 25 轮。
    留空**不是**「不限」—— 真正的不限是写 `null`，代价是失去轮次熔断这层兜底，
    只剩无进展熔断。UI 上必须写清楚，否则用户以为留空就是无限跑。
  - 无进展熔断 **默认 3**：读不到键时显示 3（pi-goal 的默认值），保存时显式写入。

  还必须提示"新开会话生效"：pi-goal 只在会话启动 / 重载时读设置（其 lifecycle.ts:69），
  改完当前会话不会变 —— 不提示就是一次静默的"我改了但没生效"。
-->
<script setup lang="ts">
import { onMounted, ref } from 'vue';

import { call } from '../bridge';
import { useToast } from '../composables/useToast';
import { useI18n } from '../i18n/index.ts';

const { t } = useI18n();
const toast = useToast();

/** 服务端返回的设置（字段缺失 = 沿用 pi-goal 默认） */
interface GoalSettingsPayload {
  automaticTurns?: number;
  noProgressTurns?: number;
}

/** 输入框文本（空串 = 未设置）。type="number" 的 v-model 会把值转成 number。 */
const turnsInput = ref<string | number>('');
const noProgressInput = ref<string | number>('3');
const loading = ref(true);
const saving = ref(false);

/** pi-goal 的默认值（读不到时给用户看这个，而不是空白） */
const DEFAULT_NO_PROGRESS = 3;

/** 数字 → 输入框文本（undefined 显示为空） */
function toText(value: number | undefined): string {
  return value === undefined ? '' : String(value);
}

/** 拉当前设置 */
async function load(): Promise<void> {
  loading.value = true;
  try {
    const res = await call<{ settings: GoalSettingsPayload }>('goal/getSettings', {});
    turnsInput.value = toText(res.settings.automaticTurns);
    noProgressInput.value = toText(res.settings.noProgressTurns ?? DEFAULT_NO_PROGRESS);
  } catch (e) {
    console.warn('[goal settings] 读取失败', e);
    turnsInput.value = '';
    noProgressInput.value = String(DEFAULT_NO_PROGRESS);
  } finally {
    loading.value = false;
  }
}

/**
 * 输入框文本 → 写入载荷。
 * 空串传 null（= 删除该键，回落 pi-goal 默认），不是 0 —— 0 会被 pi-goal 判非法。
 * type="number" 的 v-model 在 Vue 里会把值转成 number，所以这里必须 string | number 通吃。
 */
function parseField(text: string | number): number | null | 'invalid' {
  const trimmed = String(text).trim();
  if (trimmed === '') return null;
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value <= 0) return 'invalid';
  return value;
}

async function save(): Promise<void> {
  if (saving.value) return;
  const automaticTurns = parseField(turnsInput.value);
  const noProgressTurns = parseField(noProgressInput.value);
  if (automaticTurns === 'invalid' || noProgressTurns === 'invalid') {
    toast.error(t('settings.goal.invalid'));
    return;
  }
  saving.value = true;
  try {
    const res = await call<{ settings: GoalSettingsPayload }>('goal/saveSettings', {
      automaticTurns,
      noProgressTurns: noProgressTurns ?? DEFAULT_NO_PROGRESS,
    });
    turnsInput.value = toText(res.settings.automaticTurns);
    noProgressInput.value = toText(res.settings.noProgressTurns ?? DEFAULT_NO_PROGRESS);
    toast.info(t('settings.goal.saved'));
  } catch (e) {
    toast.error(e instanceof Error ? e.message : t('settings.goal.saveFailed'));
  } finally {
    saving.value = false;
  }
}

onMounted(() => {
  void load();
});
</script>

<template>
  <section class="goal-settings">
    <div class="goal-head">
      <span class="goal-title">{{ t('settings.goal.title') }}</span>
      <span class="goal-desc">{{ t('settings.goal.desc') }}</span>
    </div>

    <div class="goal-row">
      <label class="goal-label" for="goal-turns">{{ t('settings.goal.turnsLabel') }}</label>
      <input
        id="goal-turns"
        v-model="turnsInput"
        class="goal-input"
        type="number"
        min="1"
        step="1"
        :disabled="loading"
        :placeholder="t('settings.goal.turnsPlaceholder')"
      />
      <span class="goal-hint">{{ t('settings.goal.turnsHint') }}</span>
    </div>

    <div class="goal-row">
      <label class="goal-label" for="goal-no-progress">{{ t('settings.goal.noProgressLabel') }}</label>
      <input
        id="goal-no-progress"
        v-model="noProgressInput"
        class="goal-input"
        type="number"
        min="1"
        step="1"
        :disabled="loading"
      />
      <span class="goal-hint">{{ t('settings.goal.noProgressHint') }}</span>
    </div>

    <div class="goal-foot">
      <span class="goal-note">{{ t('settings.goal.note') }}</span>
      <button class="goal-save" type="button" :disabled="saving || loading" @click="save">
        {{ t('settings.goal.save') }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.goal-settings {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.goal-head {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.goal-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--foreground);
}

.goal-desc {
  font-size: 12px;
  color: var(--muted-foreground);
}

.goal-row {
  display: flex;
  align-items: center;
  gap: 12px;
}

.goal-label {
  flex: 1;
  font-size: 13px;
  color: var(--foreground);
}

.goal-input {
  width: 92px;
  height: 28px;
  padding: 0 9px;
  box-sizing: border-box;
  font-size: 12px;
  font-family: inherit;
  color: var(--foreground);
  background: var(--card);
  border: 1px solid var(--input);
  border-radius: 6px;
  outline: none;
  font-variant-numeric: tabular-nums;
}
.goal-input:focus { border-color: var(--brand-accent); }
.goal-input:disabled { opacity: 0.5; }

.goal-hint {
  width: 210px;
  font-size: 11.5px;
  color: var(--muted-foreground);
}

.goal-foot {
  display: flex;
  align-items: center;
  gap: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
}

.goal-note {
  flex: 1;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--muted-foreground);
}

.goal-save {
  height: 28px;
  padding: 0 14px;
  border: 1px solid var(--primary);
  border-radius: 6px;
  background: var(--primary);
  color: var(--primary-foreground);
  font-size: 12px;
  cursor: pointer;
}
.goal-save:disabled { opacity: 0.5; cursor: not-allowed; }
</style>
