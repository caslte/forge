/**
 * GoalSettings 设置卡（R11 / AC-CV-063）——数字框保存不能崩。
 *
 * 2026-12-18 复现：`<input type="number" v-model="turnsInput">` 在 Vue 里会把值转成
 * number，`parseField(text: string)` 却直接 `text.trim()` →
 * TypeError: text.trim is not a function，点保存就崩。
 *
 * 这里从 SFC 源码抽出 parseField 纯函数，按 Vue 实际传入的 number / string 两种
 * 形态跑行为断言（修前 number 入参即抛 TypeError，修后通过）。
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const SFC = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../src/components/GoalSettings.vue',
);
const source = readFileSync(SFC, 'utf8');

function loadParseField(): (value: string | number) => number | null | 'invalid' {
  const start = source.indexOf('function parseField(');
  assert.ok(start >= 0, 'GoalSettings.vue 里找不到 parseField');
  const open = source.indexOf('{', start);
  let depth = 0;
  let end = -1;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }
  assert.ok(end > 0, 'parseField 函数体没有闭合');
  const js = ts.transpileModule(source.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
  return new Function(`${js}; return parseField;`)() as (value: string | number) => number | null | 'invalid';
}

test('R11 复现：type=number 的 v-model 传进 number 时 parseField 不得 text.trim 崩', () => {
  const parseField = loadParseField();
  assert.equal(parseField(25), 25); // 修前：TypeError: text.trim is not a function
  assert.equal(parseField(3), 3);
});

test('R11：parseField 兼容 string 与 number，边界校验不变', () => {
  const parseField = loadParseField();
  assert.equal(parseField('25'), 25);
  assert.equal(parseField(' 25 '), 25);
  assert.equal(parseField(''), null);
  assert.equal(parseField('   '), null);
  assert.equal(parseField(0), 'invalid');
  assert.equal(parseField(-1), 'invalid');
  assert.equal(parseField(1.5), 'invalid');
  assert.equal(parseField('abc'), 'invalid');
});

test('R11 现场条件：两个数字框都是 type="number" + v-model（Vue 会把值转 number）', () => {
  for (const id of ['goal-turns', 'goal-no-progress']) {
    const at = source.indexOf(`id="${id}"`);
    assert.ok(at >= 0, `找不到 #${id}`);
    const block = source.slice(at, at + 300);
    assert.match(block, /type="number"/, `#${id} 应为 type=number`);
    assert.match(block, /v-model=/, `#${id} 应绑定 v-model`);
  }
});
