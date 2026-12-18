/**
 * 命令气泡判定单测（2026-11-03，第三版）。
 *
 * 三轮的真实反馈：
 * 1. 所有命令都补气泡 → 点暂停/恢复/清除时聊天里多出 `Goal pause` 气泡 + 黄色横幅。
 * 2. 所有命令都不补气泡 → 连 `/goal 循环1-5` 启动记录也没了，聊天从助手第一句开始。
 * 3. 正解：**承载用户意图的留气泡，纯控制动作只走横幅**。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isSilentControlCommand } from '../src/utils/commandInput.ts';

test('编辑目标 → 不留气泡（改同一实体的属性，不是发起新工作）', () => {
  // 2026-11-03 用户裁定：留在聊天里会读成"开了第二个目标"，
  // 而且把 `/goal edit` 这种机器协议文本暴露给了用户。
  assert.equal(isSilentControlCommand('/goal edit 循环1-6'), true);
  assert.equal(isSilentControlCommand('/goal edit 写一个for循环 1-10'), true);
});

test('启动目标（带目标正文）→ 留气泡（用户要看得到自己起了什么目标）', () => {
  assert.equal(isSilentControlCommand('/goal 循环1-5'), false);
  assert.equal(isSilentControlCommand('/goal 写一个for循环 1-5'), false);
});

test('暂停 / 恢复 / 清除 → 只走横幅，不留气泡', () => {
  for (const cmd of ['/goal pause', '/goal resume', '/goal clear', '/goal status', '/goal stop']) {
    assert.equal(isSilentControlCommand(cmd), true, cmd);
  }
});

test('裸 /goal（查询菜单）→ 不留气泡', () => {
  assert.equal(isSilentControlCommand('/goal'), true);
  assert.equal(isSilentControlCommand('/goal   '), true);
});

test('控制命令后还带正文 → 视为意图表达，仍留气泡', () => {
  assert.equal(isSilentControlCommand('/goal pause 顺手把测试跑了'), false);
});

test('其它斜杠命令维持原行为（留气泡，不在本次改动范围内）', () => {
  assert.equal(isSilentControlCommand('/compact'), false);
  assert.equal(isSilentControlCommand('/skill:review'), false);
});

test('普通对话不是控制命令', () => {
  assert.equal(isSilentControlCommand('写一个for循环'), false);
  assert.equal(isSilentControlCommand(''), false);
  assert.equal(isSilentControlCommand(undefined as unknown as string), false);
});
