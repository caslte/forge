/**
 * 设计令牌守卫：组件里 `var(--x)` 引用的每一个变量，必须在源码里真实定义过。
 *
 * 守护的真实回归（2026-11-03 发现）：`GoalBadge.vue` / `GoalDialog.vue` 一直在用
 * `--bg-secondary` / `--border-tertiary` / `--text-primary` 等 **design-tokens.css 里
 * 并不存在** 的变量名，全部走 `var(--x, fallback)` 的兜底字面量（米色 #f7f7f5 + 紫色
 * #534ab7），于是这两个组件在真机上与页面其余部分（近黑白 + 青瓷绿）不是一家人；
 * 更要命的是 `GoalDialog` 的主按钮 `background: var(--accent, #534ab7)` —— 浅色主题下
 * `--accent` 是极浅灰，配白字基本看不清。
 *
 * 这类缺陷不会报错、不会崩、单测也测不到，只能靠"引用的变量必须存在"这条静态约束
 * 拦住。新增组件时若误用了别处抄来的变量名，这里会红。
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');

/**
 * 已知的、不属于本次修复范围的幻影令牌（各自记录成因，避免白名单变成垃圾桶）。
 * 只允许在此登记**已确认存在且有归属问题单**的项；修好后必须删除对应行。
 */
const KNOWN_PHANTOMS = new Set<string>([
  // ProjectTree.vue 的圆角令牌从未定义，回落到浏览器默认 0 —— 与目标面板无关，另行处理
  '--radius-full',
]);

/**
 * 去掉块注释与整行注释后再扫描。
 *
 * 必要性：`var(--x)` 出现在注释里是常见写法（BootWelcome 用 `calc(var(--wm-op) * x)`
 * 描述动效等价关系），那是文档而不是引用；不剥离会让守卫为一个假阳性开白名单，
 * 白名单一膨胀就失去约束力。
 */
function stripComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => (line.trimStart().startsWith('//') ? '' : line))
    .join('\n');
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(vue|ts|css)$/.test(entry.name)) out.push(full);
  }
  return out;
}

/** 收集所有"已定义"的令牌：CSS 声明、模板/JS 的对象键、setProperty 调用 */
function collectDeclared(files: string[]): Set<string> {
  const declared = new Set<string>();
  for (const file of files) {
    const text = stripComments(readFileSync(file, 'utf8'));
    // `--x:` 形式（CSS 声明）以及 `'--x':` 形式（Vue :style 绑定的对象键）
    for (const m of text.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)) declared.add(m[1]!);
    for (const m of text.matchAll(/['"](--[a-zA-Z0-9_-]+)['"]\s*:/g)) declared.add(m[1]!);
    for (const m of text.matchAll(/setProperty\(\s*['"](--[a-zA-Z0-9_-]+)['"]/g)) declared.add(m[1]!);
  }
  return declared;
}

/** 收集所有被引用的令牌，并记录引用方，便于失败时直接指路 */
function collectUsed(files: string[]): Map<string, Set<string>> {
  const used = new Map<string, Set<string>>();
  for (const file of files) {
    const text = stripComments(readFileSync(file, 'utf8'));
    for (const m of text.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)/g)) {
      const name = m[1]!;
      if (!used.has(name)) used.set(name, new Set());
      used.get(name)!.add(path.relative(SRC, file));
    }
  }
  return used;
}

test('组件引用的设计令牌必须真实存在（禁止靠 var() 兜底字面量活着）', () => {
  const files = walk(SRC);
  assert.ok(files.length > 0, '未扫描到任何源码文件，路径解析有问题');

  const declared = collectDeclared(files);
  assert.ok(declared.size > 0, '未收集到任何令牌定义，扫描逻辑有问题');

  const phantom: string[] = [];
  for (const [name, owners] of collectUsed(files)) {
    if (declared.has(name)) continue;
    if (KNOWN_PHANTOMS.has(name)) continue;
    phantom.push(`${name}（引用方：${[...owners].sort().join('、')}）`);
  }

  assert.deepEqual(
    phantom.sort(),
    [],
    `以下令牌被 var() 引用但从未定义，只会走兜底字面量，导致组件脱离设计系统：\n${phantom.sort().join('\n')}`,
  );
});
