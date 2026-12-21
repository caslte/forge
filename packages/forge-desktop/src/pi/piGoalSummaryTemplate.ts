/**
 * pi-goal 完成报告中文模板（目标完成输出中文化，2026-12-19）。
 *
 * pi-goal 的 `completionSummary.template` 是相对 `<agentDir>/pi-goal.json` 的 Markdown
 * 路径（见 pi-goal `src/completion-summary.ts:28-38`）。模板内容作为提示词交给模型，
 * 里面的 `{{ … }}` 是给模型的占位提示、不是代码变量，因此中文化占位名是安全的。
 *
 * 启动维护：模板缺失时写入默认；内容仍是旧默认（`##` 标题版）时升级为新默认；
 * 用户改过则永不再动。pi-goal.json 走读-改-写，只补 `completionSummary.template`，
 * 不动 `enabled`、不动未知键；文件损坏时**原样保留**，视觉增强绝不能覆盖用户配置。
 */

import fs from 'node:fs';
import path from 'node:path';

import { PI_GOAL_SETTINGS_FILE } from './piGoalSettings.ts';
import { resolvePiAgentDir } from './piSessionPaths.ts';

/** 写入 agentDir 的中文模板文件名（也是 pi-goal.json 里 template 的值） */
export const GOAL_SUMMARY_TEMPLATE_FILE = 'forge-goal-summary.zh-CN.md';

/** 与 pi-goal 默认 templates/summary.md 同结构，标题/注释/占位提示全中文。
 *  分节标题用 `**加粗**` 而非 `##` 标题：模板会被模型照抄，Markdown 标题在对话里渲染成大号 h2，
 *  用户口径是「标准字号加粗即可」。 */
export const GOAL_SUMMARY_TEMPLATE_ZH = `**目标**

<!-- 用一句话写清用户最初要达成什么。 -->
{{ 原始目标 }}

**结果**

<!-- 描述最终结果和对用户的影响，有主要交付物就给出链接。 -->
{{ 已验证的结果 }}

**改动**

<!-- 按用途分组，说明关键决策或取舍；调查类任务写发现而不是改动。 -->
- {{ 改动或发现及其意义 }}

**验证**

<!-- 每条要求都要对应实际证据，不要只列命令。 -->
- {{ 执行的检查 }}：{{ 观察到的结果及说明 }}

**备注（可选）**

<!-- 只写与目标完成相关的限制、风险、兼容性或后续事项。 -->
- [用户需要知道或接下来要做的事]
`;

/** 旧默认（`##` 标题版）：只用于识别并迁移到新默认，不再写给新用户。 */
export const GOAL_SUMMARY_TEMPLATE_ZH_LEGACY = `## 目标

<!-- 用一句话写清用户最初要达成什么。 -->
{{ 原始目标 }}

## 结果

<!-- 描述最终结果和对用户的影响，有主要交付物就给出链接。 -->
{{ 已验证的结果 }}

## 改动

<!-- 按用途分组，说明关键决策或取舍；调查类任务写发现而不是改动。 -->
- {{ 改动或发现及其意义 }}

## 验证

<!-- 每条要求都要对应实际证据，不要只列命令。 -->
- {{ 执行的检查 }}：{{ 观察到的结果及说明 }}

## 备注（可选）

<!-- 只写与目标完成相关的限制、风险、兼容性或后续事项。 -->
- [用户需要知道或接下来要做的事]
`;

/** 迁移判定用：统一换行、去首尾空白，避免 CRLF / 尾随空白差异被当成用户自定义。 */
function normalizeTemplate(text: string): string {
  return text.replace(/\r\n?/g, '\n').trim();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 同目录临时文件 + rename，整份 JSON 原子落盘 */
function atomicWriteJson(file: string, value: Record<string, unknown>): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, file);
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      // 清理失败不掩盖原始错误
    }
    throw err;
  }
}

/**
 * 确保 agentDir 下有中文完成报告模板且 pi-goal 指向它。
 *
 * 只在应用启动时调用一次（createForgeCore 解析出 agentDir 后），不在会话/请求里写盘。
 * 任何写盘失败都吞掉：这是显示口径增强，不该让 Forge 起不来。
 */
export function ensureGoalSummaryTemplate(agentDir?: string): void {
  const dir = resolvePiAgentDir(agentDir);
  const templatePath = path.join(dir, GOAL_SUMMARY_TEMPLATE_FILE);
  const settingsPath = path.join(dir, PI_GOAL_SETTINGS_FILE);

  // 模板文件：缺省写入；等于旧默认（## 标题版，忽略 CRLF / 首尾空白）则升级为新默认；用户改过就永远不再覆盖
  try {
    if (!fs.existsSync(templatePath)) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(templatePath, GOAL_SUMMARY_TEMPLATE_ZH, 'utf8');
    } else {
      const current = fs.readFileSync(templatePath, 'utf8');
      if (normalizeTemplate(current) === normalizeTemplate(GOAL_SUMMARY_TEMPLATE_ZH_LEGACY)) {
        fs.writeFileSync(templatePath, GOAL_SUMMARY_TEMPLATE_ZH, 'utf8');
      }
    }
  } catch {
    return;
  }

  // 配置：不存在按空对象起步；损坏 / 非对象 / 非常规 completionSummary 一律不动
  let parsed: unknown = {};
  try {
    parsed = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') return;
  }
  if (!isRecord(parsed)) return;

  const existing = parsed as Record<string, unknown>;
  const summary = existing.completionSummary;
  if (summary !== undefined && summary !== null && !isRecord(summary)) return;
  if (isRecord(summary) && typeof summary.template === 'string' && summary.template.trim() !== '') return;

  const updated: Record<string, unknown> = {
    ...existing,
    completionSummary: {
      ...(isRecord(summary) ? summary : {}),
      template: GOAL_SUMMARY_TEMPLATE_FILE,
    },
  };
  try {
    atomicWriteJson(settingsPath, updated);
  } catch {
    // 配置写失败不影响启动
  }
}
