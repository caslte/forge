<script setup lang="ts">
/**
 * 「群话题 → ＋ 新建群」就地分支（FORGE-022）。
 *
 * 选 pi 管理员 + ≥1 成员 + 第一句话 → 一次提交：
 * `group/createGroup`（群名自动生成、公告空、工作目录取默认）→
 * `group/createTopic`（第一句话作标题/目标，用返回的 groupId）→
 * 首条消息 → emit('created', sessionId)。失败给中文提示、不进入空会话；
 * 建话题失败时把刚建的群删掉，不留半建群。
 *
 * submit 一开始就 emit('creating')：父级据此保持就地分支挂载，避免
 * group.changed → hasGroups 翻真卸载本组件导致 emit('created') 失效（FORGE-024 D-01）。
 *
 * 不新增 RPC：全部走既有 botOrgApi 封装（+ invoke 发首条消息）。
 * 文案在组件内本地化：本卡文件所有权只允许动本目录，不碰 i18n 域文件。
 */
import { computed, ref, watch } from 'vue';
import type { ProjectItem } from '../types';
import type { BotOption, GroupOption } from '../botOrgApi';
import { createGroupTopic, deleteGroup, errorMessage, invoke } from '../botOrgApi';
import { useI18n } from '../i18n/index.ts';
import {
  GROUP_MEMBER_LIMIT,
  adminCandidates,
  autoGroupName,
  memberCandidates,
  memberTotal,
  topicTitleFrom,
  uniqueGroupName,
  validateNewGroup,
  type NewGroupError,
} from './newGroupInline.ts';

const props = defineProps<{
  bots: BotOption[];
  groups: GroupOption[];
  projects: ProjectItem[];
}>();

const emit = defineEmits<{
  /** 提交开始：父级据此锁住就地分支，不被 group.changed 卸载 */
  (e: 'creating'): void;
  (e: 'created', sessionId: string): void;
}>();

const { activeLocale } = useI18n();
const isEn = computed(() => activeLocale.value === 'en');

/** 本组件的文案（i18n 域文件不在本卡文件所有权内 → 本地表） */
const TEXT = {
  title: { zh: '＋ 新建群', en: '+ New group' },
  hint: {
    zh: '选管理员和成员，说第一句话就成组并进话题；群名自动生成。',
    en: 'Pick an admin and members, say the first sentence — the group and topic are created at once.',
  },
  admin: { zh: '管理员（pi 引擎）', en: 'Admin (pi engine)' },
  adminPlaceholder: { zh: '请选择', en: 'Select one' },
  members: { zh: '成员', en: 'Members' },
  membersHint: { zh: '管理员自动计入，至少再选 1 位', en: 'Admin counts automatically; pick at least 1 more' },
  firstMessage: { zh: '第一句话（话题标题/目标）', en: 'First sentence (topic title / objective)' },
  firstMessagePlaceholder: { zh: '例如：帮我排查登录接口的 500 报错', en: 'e.g. Debug the 500 error on the login endpoint' },
  workDir: { zh: '工作目录', en: 'Working directory' },
  workDirHint: { zh: '默认取第一个项目；无项目取自由工作区，可改', en: 'Defaults to the first project, or the free workspace; editable' },
  submit: { zh: '建群并进入话题', en: 'Create group and open topic' },
  submitting: { zh: '创建中…', en: 'Creating…' },
  count: { zh: '已选 {count} / 12', en: 'Selected {count} / 12' },
  over: { zh: '（超出上限）', en: ' (over limit)' },
  noAdmin: { zh: '没有 pi 引擎的 Bot 可当管理员，请先创建一个', en: 'No pi-engine Bot available as admin; create one first' },
  errAdmin: { zh: '请选择管理员（须为 pi 引擎的 Bot）', en: 'Select an admin (a pi-engine Bot)' },
  errMembers: { zh: '至少再选 1 位成员（管理员之外，至少 2 个 Bot）', en: 'Pick at least 1 more member (2 bots minimum)' },
  errMessage: { zh: '请先输入第一句话', en: 'Type the first sentence' },
  errWorkDir: { zh: '工作目录不能为空', en: 'Working directory is required' },
  rollbackFailed: {
    zh: '（已建的群未能删除，请在群管理页清理）',
    en: ' (the created group could not be removed; clean it up in group settings)',
  },
  submitFailed: { zh: '建群失败：', en: 'Failed to create the group: ' },
} as const;

type TextKey = keyof typeof TEXT;
function L(key: TextKey, params?: Record<string, string | number>): string {
  const entry = TEXT[key];
  const text = isEn.value ? entry.en : entry.zh;
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m));
}

const adminId = ref('');
const selected = ref<string[]>([]);
const firstMessage = ref('');
const workDir = ref('');
const error = ref('');
const busy = ref(false);

const admins = computed(() => adminCandidates(props.bots));
const members = computed(() => memberCandidates(props.bots, adminId.value));
const total = computed(() => memberTotal(adminId.value, selected.value));
const overLimit = computed(() => total.value > 12);

/** 工作目录默认取第一个项目（用户不必填）；没有项目时留空，由服务端回落自由工作区 */
watch(
  () => props.projects,
  (list) => {
    if (workDir.value === '' && list.length > 0) workDir.value = list[0]!.path;
  },
  { immediate: true },
);

/** 换管理员：把已选成员里刚被选成管理员的那位移出成员 */
watch(adminId, (id) => {
  if (id !== '') selected.value = selected.value.filter((x) => x !== id);
  error.value = '';
});

function toggleMember(id: string): void {
  selected.value = selected.value.includes(id)
    ? selected.value.filter((x) => x !== id)
    : [...selected.value, id];
  error.value = '';
}

const ERROR_TEXT: Record<NewGroupError, TextKey> = {
  'admin-required': 'errAdmin',
  'members-required': 'errMembers',
  'message-required': 'errMessage',
  'workdir-required': 'errWorkDir',
  'over-limit': 'over', // 超限单独渲染（带计数），这里兜底
};

async function submit(): Promise<void> {
  if (busy.value) return;
  error.value = '';
  const hasProject = props.projects.length > 0;
  const bad = validateNewGroup(
    {
      adminBotId: adminId.value,
      memberIds: selected.value,
      firstMessage: firstMessage.value,
      workDir: workDir.value,
    },
    GROUP_MEMBER_LIMIT,
    hasProject,
  );
  if (bad !== null) {
    error.value = bad === 'over-limit' ? `${L('count', { count: total.value })}${L('over')}` : L(ERROR_TEXT[bad]);
    return;
  }
  busy.value = true;
  emit('creating');
  /** 已建成的群（用于失败回滚）；话题建成后清空，不再回滚 */
  let createdGroupId = '';
  try {
    const adminName = props.bots.find((b) => b.botId === adminId.value)?.name ?? '';
    const memberNames = selected.value.map((id) => props.bots.find((b) => b.botId === id)?.name ?? id);
    const name = uniqueGroupName(
      autoGroupName(adminName, memberNames),
      props.groups.map((g) => g.name),
    );
    const workDirValue = workDir.value.trim();
    const group = await invoke<{ group: { groupId: string } }>('group/createGroup', {
      name,
      notice: '',
      adminBotId: adminId.value,
      ...(workDirValue !== '' ? { workDir: workDirValue } : {}),
      members: [...selected.value],
    });
    if (!group.ok) {
      error.value = group.code === 1011 ? errorMessage(1011) : group.message;
      return;
    }
    createdGroupId = group.data.group.groupId;
    const topic = await createGroupTopic({
      groupId: createdGroupId,
      title: topicTitleFrom(firstMessage.value),
      objective: firstMessage.value.trim(),
      participants: [...selected.value],
    });
    if (!topic.ok) {
      // 不留半建群：话题没建成就把刚建的群删掉（级联它自己的会话/记忆）
      const rollback = await deleteGroup(createdGroupId);
      createdGroupId = '';
      error.value = topic.message + (rollback.ok ? '' : L('rollbackFailed'));
      return;
    }
    createdGroupId = '';
    // P1-1：先切会话再发首条消息。真实 pi 适配器会 await 整轮回复，
    // 不能让它把用户卡在「创建中…」的浮层里。
    const sessionId = topic.data.sessionId;
    emit('created', sessionId);
    void invoke('conversation/sendMessage', {
      sessionId,
      content: firstMessage.value.trim(),
    })
      .then((sent) => {
        if (!sent.ok) console.warn('[new-group] 首条消息发送失败:', sent.message);
      })
      .catch((err: unknown) => console.warn('[new-group] 首条消息发送失败:', err));
  } catch (err) {
    // 建群/建话题抛错（IPC reject，非信封）：有已建群就回滚，不留半建群
    let extra = '';
    if (createdGroupId !== '') {
      const rollback = await deleteGroup(createdGroupId);
      if (!rollback.ok) extra = L('rollbackFailed');
    }
    // 中文框架 + 原始信息，不泄内部栈
    error.value = `${L('submitFailed')}${err instanceof Error ? err.message : String(err)}${extra}`;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="ng" data-testid="ns-new-group">
    <div class="ng-head">
      <b>{{ L('title') }}</b>
      <span class="ng-hint">{{ L('hint') }}</span>
    </div>

    <label class="ng-field">
      <span>{{ L('admin') }}</span>
      <select v-model="adminId" data-testid="ns-ng-admin" :disabled="busy">
        <option value="">{{ L('adminPlaceholder') }}</option>
        <option v-for="b in admins" :key="b.botId" :value="b.botId">{{ b.name }}</option>
      </select>
      <span v-if="admins.length === 0" class="ng-warn" data-testid="ns-ng-no-admin">{{ L('noAdmin') }}</span>
    </label>

    <div class="ng-members">
      <span>{{ L('members') }}<em class="ng-hint"> · {{ L('membersHint') }}</em></span>
      <div class="ng-grid">
        <label v-for="b in members" :key="b.botId" class="ng-check">
          <input
            type="checkbox"
            :checked="selected.includes(b.botId)"
            :disabled="busy"
            :data-testid="`ns-ng-member-${b.botId}`"
            @change="toggleMember(b.botId)"
          />
          <span>{{ b.name }}</span>
        </label>
        <span v-if="members.length === 0" class="ng-hint">—</span>
      </div>
      <span class="ng-count" :class="{ over: overLimit }" data-testid="ns-ng-count">{{ L('count', { count: total }) }}{{ overLimit ? L('over') : '' }}</span>
    </div>

    <label class="ng-field">
      <span>{{ L('firstMessage') }}</span>
      <input
        v-model="firstMessage"
        type="text"
        maxlength="500"
        :placeholder="L('firstMessagePlaceholder')"
        :disabled="busy"
        data-testid="ns-ng-message"
      />
    </label>

    <label class="ng-field">
      <span>{{ L('workDir') }} <em class="ng-hint">{{ L('workDirHint') }}</em></span>
      <input v-model="workDir" type="text" :disabled="busy" data-testid="ns-ng-workdir" />
    </label>

    <p v-if="error" class="ng-error" role="alert" data-testid="ns-ng-error">{{ error }}</p>

    <button class="ng-primary" type="button" :disabled="busy" data-testid="ns-ng-create" @click="submit">
      {{ busy ? L('submitting') : L('submit') }}
    </button>
  </div>
</template>

<style scoped>
.ng { display: flex; flex-direction: column; gap: 10px; width: 100%; }
.ng-head { display: flex; flex-direction: column; gap: 2px; font-size: 13px; }
.ng-hint { opacity: 0.6; font-size: 11px; font-style: normal; font-weight: 400; }
.ng-warn { color: var(--destructive); font-size: 11px; }
.ng-field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; }
.ng-field span { opacity: 0.75; }
.ng-field select, .ng-field input {
  padding: 7px 9px; border: 1px solid var(--border); border-radius: 8px;
  background: var(--background); color: inherit; font-size: 13px;
}
.ng-members { display: flex; flex-direction: column; gap: 6px; font-size: 12px; }
.ng-grid { display: flex; flex-wrap: wrap; gap: 8px; }
.ng-check { display: inline-flex; align-items: center; gap: 4px; }
.ng-count { opacity: 0.7; }
.ng-count.over { color: var(--destructive); opacity: 1; }
.ng-error { margin: 0; color: var(--destructive); font-size: 12px; }
.ng-primary {
  align-self: flex-end; padding: 8px 14px; border: 0; border-radius: 8px;
  background: var(--brand-accent); color: #fff; cursor: pointer; font-size: 13px;
}
.ng-primary:disabled { opacity: 0.5; cursor: not-allowed; }
</style>
