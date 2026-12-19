/**
 * pi-goal 完成报告中文模板（目标完成输出中文化，2026-12-19）。
 *
 * 守护的真实回归：
 * 1. 启动只在 agentDir 写一次模板 + 在 pi-goal.json 指过去，不覆盖用户自定义；
 * 2. pi-goal.json 损坏时绝不覆盖（用户配置优先级高于视觉增强）；
 * 3. 模板标题全中文，不再出现 Goal/Outcome/Changes/Verification/Notes。
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
  GOAL_SUMMARY_TEMPLATE_FILE,
  GOAL_SUMMARY_TEMPLATE_ZH,
  ensureGoalSummaryTemplate,
} from '../../src/pi/piGoalSummaryTemplate.ts';

function tempAgentDir(initial?: unknown): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-goal-summary-'));
  const file = path.join(dir, 'pi-goal.json');
  if (initial !== undefined) fs.writeFileSync(file, JSON.stringify(initial, null, 2));
  return dir;
}

function readSettings(dir: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(dir, 'pi-goal.json'), 'utf8')) as Record<string, unknown>;
}

test('模板正文含五个中文标题，不含 pi-goal 默认英文标题', () => {
  for (const heading of ['## 目标', '## 结果', '## 改动', '## 验证', '## 备注（可选）']) {
    assert.ok(GOAL_SUMMARY_TEMPLATE_ZH.includes(heading), `${heading} 应在模板里`);
  }
  for (const heading of ['## Goal', '## Outcome', '## Changes', '## Verification', '## Notes']) {
    assert.equal(GOAL_SUMMARY_TEMPLATE_ZH.includes(heading), false, `${heading} 不应出现`);
  }
});

test('pi-goal.json 不存在 → 新建并写入中文模板名', () => {
  const dir = tempAgentDir();
  ensureGoalSummaryTemplate(dir);
  assert.equal(fs.existsSync(path.join(dir, GOAL_SUMMARY_TEMPLATE_FILE)), true);
  const raw = readSettings(dir);
  assert.equal((raw.completionSummary as Record<string, unknown>).template, GOAL_SUMMARY_TEMPLATE_FILE);
});

test('首次写入：保留未知键、enabled 与其它键，只补 completionSummary.template', () => {
  const dir = tempAgentDir({
    rpc: { enabled: true },
    completionSummary: { enabled: false },
    futureKey: { keep: 'me' },
  });
  ensureGoalSummaryTemplate(dir);
  const raw = readSettings(dir);
  const summary = raw.completionSummary as Record<string, unknown>;
  assert.equal(summary.template, GOAL_SUMMARY_TEMPLATE_FILE);
  assert.equal(summary.enabled, false, '不得改 completionSummary.enabled');
  assert.deepEqual(raw.rpc, { enabled: true });
  assert.deepEqual(raw.futureKey, { keep: 'me' });
});

test('幂等：重复调用不改动模板文件与 pi-goal.json', () => {
  const dir = tempAgentDir();
  ensureGoalSummaryTemplate(dir);
  const template = fs.readFileSync(path.join(dir, GOAL_SUMMARY_TEMPLATE_FILE), 'utf8');
  const settings = fs.readFileSync(path.join(dir, 'pi-goal.json'), 'utf8');
  ensureGoalSummaryTemplate(dir);
  assert.equal(fs.readFileSync(path.join(dir, GOAL_SUMMARY_TEMPLATE_FILE), 'utf8'), template);
  assert.equal(fs.readFileSync(path.join(dir, 'pi-goal.json'), 'utf8'), settings);
});

test('用户已自定义 template → 原样保留，不覆盖', () => {
  const dir = tempAgentDir({
    completionSummary: { enabled: true, template: 'my-summary.md' },
    futureKey: { keep: 'me' },
  });
  const before = fs.readFileSync(path.join(dir, 'pi-goal.json'), 'utf8');
  ensureGoalSummaryTemplate(dir);
  assert.equal(fs.readFileSync(path.join(dir, 'pi-goal.json'), 'utf8'), before);
});

test('模板文件已被用户改过 → 不覆盖其正文', () => {
  const dir = tempAgentDir();
  const templatePath = path.join(dir, GOAL_SUMMARY_TEMPLATE_FILE);
  fs.writeFileSync(templatePath, '我的自定义模板', 'utf8');
  ensureGoalSummaryTemplate(dir);
  assert.equal(fs.readFileSync(templatePath, 'utf8'), '我的自定义模板');
});

test('pi-goal.json 损坏 → 字节不动，不覆盖坏文件', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-goal-broken-'));
  const file = path.join(dir, 'pi-goal.json');
  fs.writeFileSync(file, '{ not json', 'utf8');
  ensureGoalSummaryTemplate(dir);
  assert.equal(fs.readFileSync(file, 'utf8'), '{ not json');
});

test('completionSummary 是非常规值（字符串）→ 尊重用户配置，不动 JSON', () => {
  const dir = tempAgentDir({ completionSummary: 'custom' });
  const before = fs.readFileSync(path.join(dir, 'pi-goal.json'), 'utf8');
  ensureGoalSummaryTemplate(dir);
  assert.equal(fs.readFileSync(path.join(dir, 'pi-goal.json'), 'utf8'), before);
});
