<script setup lang="ts">
/**
 * 「＋ 新建」三线浮层（FORGE-009 / P3a）：普通会话 / Bot 单聊 / 群话题。
 *
 * 交互照原型 `prototypes/bot-org-v2.html` 六段旅程 ①⑤⑥，视觉复用现有 dialog 样式；
 * 三个页签同屏可切，不切整窗模式。只调既有 RPC（botOrgApi），校验走服务端，
 * 失败一律中文提示，不弹裸错误码。
 *
 * FORGE-022：群话题页在「无群」时就地建群（NewGroupInline）——选管理员＋成员＋
 * 第一句话一次提交，不跳群管理页、不被群名/工作目录挡住。
 */
import { computed, ref, watch } from 'vue';
import type { ProjectItem } from '../types';
import type { BotOption, EngineOption, GroupOption, BotOrgResult, CreatedSession } from '../botOrgApi';
import { createBotSession, createGroupTopic, createPlainSession } from '../botOrgApi';
import { useI18n } from '../i18n/index.ts';
import NewGroupInline from './NewGroupInline.vue';

const { t } = useI18n();

type Tab = 'plain' | 'bot' | 'group';

const props = defineProps<{
  visible: boolean;
  projects: ProjectItem[];
  bots: BotOption[];
  groups: GroupOption[];
  engines: EngineOption[];
  /** 群成员（话题参与者默认值），由 App 层用 group/getGroup 预取 */
  groupMembers?: Record<string, string[]>;
  /** Bot 显示名（参与者列表用，避免显示裸 botId） */
  botNames?: Record<string, string>;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'created', sessionId: string, kind: Tab): void;
  /** 旧入口：草稿态新建（不真建 pi 会话），保持既有行为可用 */
  (e: 'quick-draft'): void;
}>();

const tab = ref<Tab>('plain');
const projectPath = ref<string | null>(null);
const engine = ref('pi');
const botId = ref('');
const groupId = ref('');
const title = ref('');
const objective = ref('');
const participants = ref<string[]>([]);
const error = ref('');
const busy = ref(false);
/** FORGE-024 D-01：就地建群在途时锁住无群分支，避免 group.changed 卸载 NewGroupInline 使 created 失效 */
const inlineCreating = ref(false);

const hasGroups = computed(() => props.groups.length > 0 && !inlineCreating.value);
const memberOptions = computed(() => props.groupMembers?.[groupId.value] ?? []);

/** 切页清错误；引擎默认取清单第一项（v1 只有 pi） */
watch(
  () => props.visible,
  (open) => {
    if (!open) {
      inlineCreating.value = false;
      return;
    }
    error.value = '';
    if (props.engines.length > 0 && !props.engines.some((e) => e.engine === engine.value)) {
      engine.value = props.engines[0]!.engine;
    }
  },
);

/** 选群时把参与者重置为该群成员（默认全选，可手动取消） */
watch(groupId, (id) => {
  participants.value = [...(props.groupMembers?.[id] ?? [])];
});

/**
 * 执行一次创建：统一信封版 API 失败时带 code + 中文 message，
 * 直接展示 message（错误码映射在 botOrgApi 一处，不在这里维护第二套）。
 */
async function finish(run: () => Promise<BotOrgResult<CreatedSession>>, kind: Tab): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    const created = await run();
    if (!created.ok) {
      error.value = created.message;
      return;
    }
    emit('created', created.data.sessionId, kind);
  } finally {
    busy.value = false;
  }
}

function createPlain(): void {
  void finish(() => createPlainSession(projectPath.value, engine.value), 'plain');
}

function createBot(): void {
  if (botId.value === '') {
    error.value = t('app.botNotFound');
    return;
  }
  void finish(() => createBotSession(botId.value), 'bot');
}

function createGroup(): void {
  if (groupId.value === '' || title.value.trim() === '') {
    error.value = t('app.createFailed');
    return;
  }
  void finish(
    () =>
      createGroupTopic({
        groupId: groupId.value,
        title: title.value.trim(),
        objective: objective.value.trim(),
        participants: [...participants.value],
      }),
    'group',
  );
}

function toggleParticipant(id: string): void {
  participants.value = participants.value.includes(id)
    ? participants.value.filter((p) => p !== id)
    : [...participants.value, id];
}
</script>

<template>
  <div v-if="visible" class="overlay" data-testid="new-session-overlay" @click.self="emit('close')">
    <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="new-session-title">
      <header class="dialog-header">
        <h2 id="new-session-title" class="dialog-title">{{ t('app.newSessionDialogTitle') }}</h2>
        <button class="dialog-close" :aria-label="t('common.close')" @click="emit('close')">×</button>
      </header>

      <div class="ns-tabs" role="tablist">
        <button
          v-for="item in (['plain', 'bot', 'group'] as Tab[])"
          :key="item"
          type="button"
          class="ns-tab"
          :class="{ active: tab === item }"
          :data-testid="`ns-tab-${item}`"
          role="tab"
          :aria-selected="tab === item"
          @click="tab = item; error = ''"
        >
          {{ t(item === 'plain' ? 'app.tabPlain' : item === 'bot' ? 'app.tabBotChat' : 'app.tabGroupTopic') }}
        </button>
      </div>

      <div class="ns-body">
        <!-- 普通会话：项目/自由 + 引擎清单（只列 available） -->
        <div v-if="tab === 'plain'" class="ns-pane" data-testid="ns-pane-plain">
          <label class="ns-field">
            <span>{{ t('app.selectProject') }}</span>
            <select v-model="projectPath" data-testid="ns-project">
              <option :value="null">{{ t('app.freeSession') }}</option>
              <option v-for="p in projects" :key="p.path" :value="p.path">
                {{ p.alias ?? p.path }}
              </option>
            </select>
          </label>
          <label class="ns-field">
            <span>{{ t('app.selectEngine') }}</span>
            <select v-model="engine" data-testid="ns-engine">
              <option v-for="e in engines" :key="e.engine" :value="e.engine">{{ e.label }}</option>
            </select>
          </label>
          <button class="ns-quick" type="button" data-testid="ns-quick-draft" @click="emit('quick-draft')">
            {{ t('app.quickDraft') }}
          </button>
          <button class="ns-primary" type="button" :disabled="busy" data-testid="ns-create" @click="createPlain">
            {{ t('app.createSession') }}
          </button>
        </div>

        <!-- Bot 单聊：选 Bot 直接开干净新会话 -->
        <div v-else-if="tab === 'bot'" class="ns-pane" data-testid="ns-pane-bot">
          <label class="ns-field">
            <span>{{ t('app.selectBot') }}</span>
            <select v-model="botId" data-testid="ns-bot">
              <option value="">{{ t('app.selectBot') }}</option>
              <option v-for="b in bots" :key="b.botId" :value="b.botId">{{ b.name }}</option>
            </select>
          </label>
          <button class="ns-primary" type="button" :disabled="busy" data-testid="ns-create" @click="createBot">
            {{ t('app.startBotChat') }}
          </button>
        </div>

        <!-- 群话题：选群 + 标题/目标 + 参与者（默认群成员） -->
        <div v-else class="ns-pane" data-testid="ns-pane-group">
          <template v-if="hasGroups">
            <label class="ns-field">
              <span>{{ t('app.selectGroup') }}</span>
              <select v-model="groupId" data-testid="ns-group">
                <option value="">{{ t('app.selectGroup') }}</option>
                <option v-for="g in groups" :key="g.groupId" :value="g.groupId">{{ g.name }}</option>
              </select>
            </label>
            <label class="ns-field">
              <span>{{ t('app.topicTitle') }}</span>
              <input v-model="title" data-testid="ns-topic-title" type="text" maxlength="80" />
            </label>
            <label class="ns-field">
              <span>{{ t('app.topicObjective') }}</span>
              <input v-model="objective" data-testid="ns-topic-objective" type="text" maxlength="500" />
            </label>
            <div class="ns-participants">
              <span>{{ t('app.participants') }}</span>
              <label v-for="id in memberOptions" :key="id" class="ns-check">
                <input
                  type="checkbox"
                  :checked="participants.includes(id)"
                  :data-testid="`ns-participant-${id}`"
                  @change="toggleParticipant(id)"
                />
                <span>{{ botNames?.[id] ?? id }}</span>
              </label>
              <span v-if="memberOptions.length === 0" class="ns-hint">—</span>
            </div>
            <button class="ns-primary" type="button" :disabled="busy" data-testid="ns-create" @click="createGroup">
              {{ t('app.createTopic') }}
            </button>
          </template>
          <!-- FORGE-022：无群时就地建群（选管理员＋成员＋第一句话，一次提交进群话题）；
               不再跳群管理页。有群时保持原有「选群 + 建话题」流程。 -->
          <div v-else class="ns-empty" data-testid="ns-empty-groups">
            <span>{{ t('app.noGroup') }}</span>
            <NewGroupInline
              :bots="bots"
              :groups="groups"
              :projects="projects"
              @creating="inlineCreating = true"
              @created="(sid) => emit('created', sid, 'group')"
            />
          </div>
        </div>

        <p v-if="error" class="ns-error" role="alert" data-testid="ns-error">{{ error }}</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  z-index: 1200;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--overlay);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
}
.dialog {
  width: min(520px, calc(100vw - 32px));
  max-height: calc(100vh - 80px);
  overflow: auto;
  border-radius: var(--radius-xl);
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--foreground);
  box-shadow: var(--shadow-lg);
  padding: 18px 20px 20px;
}
.dialog-header { display: flex; align-items: center; justify-content: space-between; }
.dialog-title { margin: 0; font-size: 14px; font-weight: 600; }
.dialog-close { border: 0; background: transparent; cursor: pointer; font-size: 20px; line-height: 1; color: inherit; }
.ns-tabs { display: flex; gap: 4px; margin: 16px 0 14px; border-bottom: 1px solid var(--border); }
.ns-tab { flex: 1; padding: 8px 6px; border: 0; background: transparent; cursor: pointer; font-size: 13px; color: inherit; opacity: 0.72; }
.ns-tab.active { opacity: 1; font-weight: 600; box-shadow: inset 0 -2px 0 var(--brand-accent); }
.ns-body { display: flex; flex-direction: column; gap: 10px; }
.ns-pane { display: flex; flex-direction: column; gap: 10px; }
.ns-field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; }
.ns-field span { opacity: 0.75; }
.ns-field select, .ns-field input {
  padding: 7px 9px; border: 1px solid var(--border); border-radius: 8px;
  background: var(--background); color: inherit; font-size: 13px;
}
.ns-participants { display: flex; flex-wrap: wrap; gap: 8px; font-size: 12px; }
.ns-check { display: inline-flex; align-items: center; gap: 4px; }
.ns-hint { opacity: 0.5; }
.ns-primary, .ns-secondary, .ns-quick {
  align-self: flex-end; padding: 8px 14px; border-radius: 8px; cursor: pointer; font-size: 13px;
}
.ns-primary { border: 0; background: var(--brand-accent); color: #fff; }
.ns-primary:disabled { opacity: 0.5; cursor: not-allowed; }
.ns-secondary, .ns-quick { border: 1px solid var(--border); background: transparent; color: inherit; }
.ns-quick { align-self: flex-start; }
.ns-empty { display: flex; flex-direction: column; gap: 10px; align-items: flex-start; font-size: 13px; }
.ns-error { margin: 4px 0 0; color: var(--destructive); font-size: 12px; }
</style>
