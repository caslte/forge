/**
 * 灵动岛 ask 请求卡的纯逻辑（生产实现 ②，任务卡 island-impl-request-cards-20261221.md）。
 *
 * 只做「逐题草稿 + 当前题号」的状态迁移，共享 `utils/askUserQuestion.ts` 的判定与
 * 载荷组装规则（推荐标记、answers 三态、submit 可用性、autoAdvance、倒计时）。
 * 组件只负责把这些函数接到渲染与 emit 上，不直接调 IPC。
 */

import type { AskUserQuestionAnswer, AskUserQuestionItem } from '../bridge';
import {
  buildAskUserAnswers,
  canSubmitAnswers,
  emptyDraft,
  isDraftAnswered,
  shouldAutoAdvance,
  type AskDraft,
  type AskUserAnsweredState,
} from './askUserQuestion.ts';

/**
 * 请求卡契约里的「已答载荷」类型名。仓库既有类型叫 `AskUserAnsweredState`
 *（store 的 answered computed），这里按任务卡名字导出别名，避免组件再自造一套结构。
 */
export type AskUserQuestionAnsweredPayload = AskUserAnsweredState;

/** 容器（GoalIsland.vue）按既有 store 类型声明 asked 行，这里做一次转出避免两处 import 源漂移 */
export type { AskUserAnsweredState };

/** 岛内 ask 卡状态：当前题号 + 每题独立草稿 */
export interface IslandAskState {
  current: number;
  drafts: AskDraft[];
}

/** 新请求：从第 1 题开始，每题一个空草稿 */
export function createIslandAskState(questions: AskUserQuestionItem[]): IslandAskState {
  return { current: 0, drafts: questions.map(() => emptyDraft()) };
}

/** tab 切题：越界/负数不动（返回同一引用，便于调用方跳过重渲染） */
export function islandAskGoTo(
  state: IslandAskState,
  index: number,
  questions: AskUserQuestionItem[],
): IslandAskState {
  if (index < 0 || index >= questions.length) return state;
  return { ...state, current: index };
}

/** 下一题（末题不动） */
export function islandAskAdvance(
  state: IslandAskState,
  questions: AskUserQuestionItem[],
): IslandAskState {
  return islandAskGoTo(state, state.current + 1, questions);
}

/** 是否最后一步 */
export function islandAskIsLast(state: IslandAskState, questions: AskUserQuestionItem[]): boolean {
  return state.current >= questions.length - 1;
}

/** 该题是否已作答（选项或自定义任一有内容） */
export function islandAskIsAnswered(state: IslandAskState, index: number): boolean {
  return isDraftAnswered(state.drafts[index]);
}

/**
 * 点普通选项：
 * - 单选：与自定义互斥（选中即清文本），并按 shouldAutoAdvance 自动进下一题（末题不前进）；
 * - 多选：同一项 toggle，不前进，自定义文本保持并列。
 * 越界下标直接忽略（防御畸形渲染数据）。
 */
export function islandAskSelectOption(
  state: IslandAskState,
  questions: AskUserQuestionItem[],
  optionIndex: number,
): IslandAskState {
  const question = questions[state.current];
  if (question === undefined) return state;
  if (optionIndex < 0 || optionIndex >= question.options.length) return state;
  const current = state.drafts[state.current] ?? emptyDraft();
  let next: AskDraft;
  if (question.multiSelect === true) {
    const selected = current.selected.includes(optionIndex)
      ? current.selected.filter((i) => i !== optionIndex)
      : [...current.selected, optionIndex];
    next = { selected, custom: current.custom };
  } else {
    next = { selected: [optionIndex], custom: '' };
  }
  const drafts = [...state.drafts];
  drafts[state.current] = next;
  const updated: IslandAskState = { ...state, drafts };
  if (shouldAutoAdvance(question.multiSelect === true, state.current, questions.length)) {
    return islandAskAdvance(updated, questions);
  }
  return updated;
}

/**
 * 输入「其他」：
 * - 单选：与选项互斥（输入即清空已选）；
 * - 多选：与选项并列（不动 selected，答案组装时作为 selected 末位）。
 */
export function islandAskSetCustom(
  state: IslandAskState,
  questions: AskUserQuestionItem[],
  text: string,
): IslandAskState {
  const question = questions[state.current];
  if (question === undefined) return state;
  const current = state.drafts[state.current] ?? emptyDraft();
  const drafts = [...state.drafts];
  drafts[state.current] = {
    selected: question.multiSelect === true ? current.selected : [],
    custom: text,
  };
  return { ...state, drafts };
}

/** 草稿 → details.answers（复用 askUserQuestion 的确定性组装，只收已作答题） */
export function islandAskBuildAnswers(
  state: IslandAskState,
  questions: AskUserQuestionItem[],
): AskUserQuestionAnswer[] {
  const drafts: Record<number, AskDraft> = {};
  state.drafts.forEach((draft, index) => {
    drafts[index] = draft;
  });
  return buildAskUserAnswers(questions, drafts);
}

/** 提交按钮可用性：以真正会发出去的 payload 是否为空为准 */
export function islandAskCanSubmit(state: IslandAskState, questions: AskUserQuestionItem[]): boolean {
  return canSubmitAnswers(islandAskBuildAnswers(state, questions));
}

/** 提交载荷（cancelled=false） */
export function islandAskSubmitPayload(
  state: IslandAskState,
  questions: AskUserQuestionItem[],
): { answers: AskUserQuestionAnswer[]; cancelled: boolean } {
  return { answers: islandAskBuildAnswers(state, questions), cancelled: false };
}

/** 取消载荷：cancelled=true，仍带已答部分（与现有 AskUserQuestionPanel.collectPayload(true) 同口径） */
export function islandAskCancelPayload(
  state: IslandAskState,
  questions: AskUserQuestionItem[],
): { answers: AskUserQuestionAnswer[]; cancelled: boolean } {
  return { answers: islandAskBuildAnswers(state, questions), cancelled: true };
}
