/**
 * 阶段2 A 包：组件接线守卫（forge-ui 没有组件单测设施，纯函数层之外用源码级断言钉住接线）。
 * 每一条在修前都应当红：旧源码里还保留着对应的旧写法。
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (rel: string): string => readFileSync(path.resolve(HERE, '..', rel), 'utf8');
const inputSrc = read('src/components/InstructionInput.vue');
const toolsSrc = read('src/components/GoalTools.vue');

function functionBody(src: string, signature: string): string {
  const start = src.indexOf(signature);
  assert.ok(start >= 0, `找不到 ${signature}`);
  // 粗切到下一个同级的 "\n}" 前（足够做关键字断言，不追求 AST）
  const end = src.indexOf('\n}', start);
  return src.slice(start, end);
}

test('R04 接线：两处入口门禁改用 isGoalEntryBlocked，不再 goalStatusText !== null 一刀切', () => {
  assert.equal((inputSrc.match(/isGoalEntryBlocked\(goalStatusText\.value\)/g) ?? []).length, 2);
  assert.equal(inputSrc.includes('goalStatusText.value !== null'), false);
});

test('R05 接线：GoalTools 的相位改走 goalBadgeStatePhase（含 waiting）', () => {
  assert.ok(toolsSrc.includes('goalBadgeStatePhase(view.value?.state)'));
  assert.equal(toolsSrc.includes('goalSlotPhase('), false);
});

test('R07 接线：goalModeIsEdit 在进入/退出目标模式的入口都复位', () => {
  const cancelBody = functionBody(inputSrc, 'function cancelGoalMode');
  assert.ok(cancelBody.includes('goalModeIsEdit.value = false'), 'cancelGoalMode 没复位 goalModeIsEdit');
  const enableBody = functionBody(inputSrc, 'function enableGoalMode');
  assert.ok(enableBody.includes('goalModeIsEdit.value = false'), 'enableGoalMode 没复位 goalModeIsEdit');
  // 全文件 5 处：onSend 1 + 切会话 1 + enable 1 + applyCommand 1 + cancel 1
  assert.ok((inputSrc.match(/goalModeIsEdit\.value = false/g) ?? []).length >= 5);
});

test('R08 接线：InstructionInput 引入 goalUsageItems 并渲染用量摘要区', () => {
  assert.ok(inputSrc.includes('goalUsageItems'));
  assert.ok(inputSrc.includes('class="goal-usage"'));
  assert.ok(inputSrc.includes('goalSnapshot'));
});

test('R09 接线：sendGoalCommand 走 runGoalClearSequence + 可 await 的 send，不再 await nextTick', () => {
  const body = functionBody(inputSrc, 'async function sendGoalCommand').replace(/^\s*\/\/.*$/gm, '');
  assert.ok(body.includes('runGoalClearSequence'));
  assert.ok(body.includes('dispatchSendAwaitable'));
  assert.equal(body.includes('nextTick'), false);
  assert.ok(inputSrc.includes('getCurrentInstance'));
});

test('AC-CV-061 接线：clear 前标记抑制；新目标发送前解除抑制（含手动输入的 /goal）', () => {
  const body = functionBody(inputSrc, 'async function sendGoalCommand');
  assert.ok(body.includes('markGoalClearing'), 'sendGoalCommand 的 clear 分支没标记抑制');
  // 双入口：目标模式发送 1 处 + 普通输入里手敲 /goal 正文 1 处
  assert.ok((inputSrc.match(/markGoalStarting\(/g) ?? []).length >= 2, '新目标启动没有解除抑制');
});

test('CV-S15 接线：手敲 /goal edit 的判定先于「新目标」，步骤不会被误清', () => {
  const body = functionBody(inputSrc, 'function onSend');
  const editAt = body.indexOf('isGoalEditOrResume(trimmed)');
  const newAt = body.indexOf('isNewGoalText(trimmed)');
  assert.ok(editAt >= 0, 'onSend 没处理 /goal edit|resume');
  assert.ok(newAt >= 0);
  assert.ok(editAt < newAt, '/goal edit 也以 "/goal " 开头，必须先判编辑/恢复再判新目标');
});
