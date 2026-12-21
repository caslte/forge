/**
 * 灵动岛 ask 请求卡纯逻辑单测（生产实现 ②，任务卡 island-impl-request-cards-20261221.md）。
 *
 * 守护的是「岛内卡」与现有 AskUserQuestionPanel 的行为一致性：
 * - 逐题草稿互不串扰、tab 切换不丢答案；
 * - 单选作答后按 shouldAutoAdvance 自动进下一题，末题不前进；
 * - 多选 toggle 多项、与自定义文本并列、不自动前进；
 * - 单选自定义与选项互斥；
 * - 提交载荷只含已作答题，空 payload 禁用提交；
 * - 取消仍带已答部分（与现有面板 collectPayload(true) 同口径）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  createIslandAskState,
  islandAskAdvance,
  islandAskBuildAnswers,
  islandAskCancelPayload,
  islandAskCanSubmit,
  islandAskGoTo,
  islandAskIsAnswered,
  islandAskIsLast,
  islandAskSelectOption,
  islandAskSetCustom,
  islandAskSubmitPayload,
} from '../src/utils/islandAsk.ts';
import type { AskUserQuestionItem } from '../src/bridge.ts';

const QUESTIONS: AskUserQuestionItem[] = [
  {
    question: '用哪个方案？',
    header: '方案',
    options: [
      { label: 'A 方案', description: '快', recommended: true },
      { label: 'B 方案', description: '稳' },
    ],
  },
  {
    question: '要保留哪些？',
    header: '保留项',
    multiSelect: true,
    options: [{ label: '缓存' }, { label: '日志' }, { label: '指标' }],
  },
];

test('初始状态：每题一个空草稿，停在第 1 题', () => {
  const s = createIslandAskState(QUESTIONS);
  assert.equal(s.current, 0);
  assert.deepEqual(s.drafts, [
    { selected: [], custom: '' },
    { selected: [], custom: '' },
  ]);
});

test('tab 切题：只改当前题号，不越界、不丢已答草稿', () => {
  const s0 = createIslandAskState(QUESTIONS);
  const s1 = islandAskSelectOption(s0, QUESTIONS, 0);
  const s2 = islandAskGoTo(s1, 1, QUESTIONS);
  assert.equal(s2.current, 1);
  assert.deepEqual(s2.drafts[0], { selected: [0], custom: '' });
  assert.equal(islandAskGoTo(s2, 9, QUESTIONS), s2, '越界不动');
  assert.equal(islandAskGoTo(s2, -1, QUESTIONS), s2, '负号不动');
});

test('单选：点选项即作答并自动进下一题；末题不前进', () => {
  const s1 = islandAskSelectOption(createIslandAskState(QUESTIONS), QUESTIONS, 0);
  assert.equal(s1.current, 1, '第 1 题单选后自动到第 2 题');
  assert.deepEqual(s1.drafts[0], { selected: [0], custom: '' });

  const s2 = islandAskGoTo(s1, 1, QUESTIONS);
  const s3 = islandAskSelectOption(s2, QUESTIONS, 1);
  assert.equal(s3.current, 1, '末题（多选）不前进');
});

test('单选：自定义文本与选项互斥（输入清选项，选选项清文本）', () => {
  const s0 = createIslandAskState(QUESTIONS);
  const withCustom = islandAskSetCustom(s0, QUESTIONS, '我自己写');
  assert.deepEqual(withCustom.drafts[0], { selected: [], custom: '我自己写' });
  const back = islandAskSelectOption(withCustom, QUESTIONS, 0);
  assert.deepEqual(back.drafts[0], { selected: [0], custom: '' });
});

test('多选：勾多项不自动前进，同一项再点取消，且与自定义文本并列', () => {
  const s0 = islandAskGoTo(createIslandAskState(QUESTIONS), 1, QUESTIONS);
  const s1 = islandAskSelectOption(s0, QUESTIONS, 0);
  const s2 = islandAskSelectOption(s1, QUESTIONS, 2);
  assert.equal(s2.current, 1);
  assert.deepEqual(s2.drafts[1], { selected: [0, 2], custom: '' });
  const s3 = islandAskSetCustom(s2, QUESTIONS, '再加一条');
  assert.deepEqual(s3.drafts[1], { selected: [0, 2], custom: '再加一条' }, '多选自定义不动已勾选项');
  const s4 = islandAskSelectOption(s3, QUESTIONS, 0);
  assert.deepEqual(s4.drafts[1], { selected: [2], custom: '再加一条' }, '再点取消勾选');
});

test('提交载荷：只含已作答题，multi 组装 selected（含自定义末位），custom 独立成条', () => {
  const s0 = createIslandAskState(QUESTIONS);
  const s1 = islandAskSelectOption(s0, QUESTIONS, 0); // 第 1 题单选 A
  const s2 = islandAskGoTo(s1, 1, QUESTIONS);
  const s3 = islandAskSelectOption(s2,QUESTIONS, 0);
  const s4 = islandAskSelectOption(s3, QUESTIONS, 2);
  const s5 = islandAskSetCustom(s4, QUESTIONS, '再加一条');
  const answers = islandAskBuildAnswers(s5, QUESTIONS);
  assert.deepEqual(answers, [
    { questionIndex: 0, question: '用哪个方案？', kind: 'option', answer: 'A 方案' },
    {
      questionIndex: 1,
      question: '要保留哪些？',
      kind: 'multi',
      answer: null,
      selected: ['缓存', '指标', '再加一条'],
    },
  ]);
  assert.equal(islandAskCanSubmit(s5, QUESTIONS), true);
});

test('提交禁用：空草稿产出空 payload（与 canSubmitAnswers 同口径）', () => {
  const s = createIslandAskState(QUESTIONS);
  assert.deepEqual(islandAskBuildAnswers(s, QUESTIONS), []);
  assert.equal(islandAskCanSubmit(s, QUESTIONS), false);
});

test('取消语义：cancelled=true 且仍带已答部分（对齐现有面板 collectPayload）', () => {
  const s = islandAskSelectOption(createIslandAskState(QUESTIONS), QUESTIONS, 1);
  const submit = islandAskSubmitPayload(s, QUESTIONS);
  assert.equal(submit.cancelled, false);
  assert.equal(submit.answers.length, 1);
  const cancel = islandAskCancelPayload(s, QUESTIONS);
  assert.equal(cancel.cancelled, true);
  assert.deepEqual(cancel.answers, submit.answers);
});

test('末题与前进边界：isLast / advance 不越界', () => {
  const s = createIslandAskState(QUESTIONS);
  assert.equal(islandAskIsLast(s, QUESTIONS), false);
  const s2 = islandAskAdvance(s, QUESTIONS);
  assert.equal(s2.current, 1);
  assert.equal(islandAskIsLast(s2, QUESTIONS), true);
  assert.equal(islandAskAdvance(s2, QUESTIONS), s2, '末题再前进不动');
});

test('已答题判定：选项或自定义任一有内容即已答', () => {
  const s = createIslandAskState(QUESTIONS);
  assert.equal(islandAskIsAnswered(s, 0), false);
  assert.equal(islandAskIsAnswered(islandAskSetCustom(s, QUESTIONS, 'x'), 0), true);
});
