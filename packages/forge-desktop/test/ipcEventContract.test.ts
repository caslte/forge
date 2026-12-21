/**
 * IPC 事件转发契约测试。
 *
 * main.ts 只把 FORGE_EVENTS 白名单内的事件转发给渲染进程（registerIpc 遍历注册）。
 * forge-core 新增 events.emit 通道若漏登白名单，事件在真实 Electron 主进程中静默丢失
 * （mock-bridge 不经 IPC，浏览器 dev/e2e 测不出——CV-S09 queueUpdated 徽标即此因）。
 * 本测试静态扫描 forge-core 源码的全部 events.emit('<channel>') 字面量，
 * 断言每个通道都已登记 FORGE_EVENTS，守住 ipc-contract 顶部注释声明的一致性。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FORGE_EVENTS } from '../src/ipc-contract.ts';
import { FORGE_METHOD_NAMES } from '@forge/core';

const desktopRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/** 递归收集目录下全部 .ts 源文件（不含 .d.ts） */
function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectTsFiles(full));
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) out.push(full);
  }
  return out;
}

test('forge-core 发出的全部事件通道均已登记 FORGE_EVENTS 转发白名单', () => {
  const coreSrc = path.resolve(desktopRoot, '../forge-core/src');
  assert.equal(fs.existsSync(coreSrc), true, `forge-core 源码目录不存在: ${coreSrc}`);

  const emitted = new Set<string>();
  // 机制断言（P4a，QA P2-11）：不只看 `events.emit` 字面量。运行时经端口发事件
  // （`this.ports.emit('topic.message', …)`）时，只扫 events.emit 的旧正则完全守不住。
  const re = /\bemit\(\s*'([^']+)'/g;
  for (const file of collectTsFiles(coreSrc)) {
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(re)) emitted.add(m[1]!);
  }
  assert.ok(emitted.size > 0, '未扫描到任何 events.emit 通道，正则或目录可能失效');

  const registered = new Set<string>(FORGE_EVENTS);
  // 显式判重（Set 去重会掩盖重复）：main.ts 按数组逐条注册监听，重复项 → 事件转发两次
  assert.equal(
    FORGE_EVENTS.length,
    registered.size,
    `FORGE_EVENTS 含重复项（主进程会重复转发）: ${
      FORGE_EVENTS.filter((ev, i) => FORGE_EVENTS.indexOf(ev) !== i).join(', ')
    }`,
  );
  const missing = [...emitted].filter((ch) => !registered.has(ch));
  assert.deepEqual(
    missing,
    [],
    `forge-core 发出但未登记 FORGE_EVENTS 的通道（主进程不转发，渲染进程收不到）: ${missing.join(', ')}`,
  );
});

test('goal 接入：desktop 与 UI 两侧的 ForgeEvent 集合一致（goal.* 四条）', () => {
  // goal 接入的双向契约：desktop 侧 ipc-contract 决定「主进程转发什么」，
  // UI 侧 bridge.ts 决定「渲染进程认什么」。两侧不同步 = 事件静默丢失，
  // 而这类错在浏览器 dev 下测不出（mock-bridge 不经 IPC）。
  const uiBridgeSrc = fs.readFileSync(
    path.resolve(desktopRoot, '../forge-ui/src/bridge.ts'),
    'utf8',
  );
  const goalEvents = ['goal.statusChanged', 'goal.notified', 'goal.uiRequested', 'goal.uiTimedOut'];

  const registered = new Set<string>(FORGE_EVENTS);
  for (const ev of goalEvents) {
    assert.ok(registered.has(ev), `desktop 侧 FORGE_EVENTS 缺 ${ev}（主进程不会转发）`);
    assert.ok(uiBridgeSrc.includes(`'${ev}'`), `UI 侧 ForgeEvent 缺 ${ev}（渲染进程认不出）`);
  }
});

test('goal 接入：goal/uiReply 已在两侧登记（回填通道漏登记 = 弹窗点确定无反应）', () => {
  const uiBridgeSrc = fs.readFileSync(
    path.resolve(desktopRoot, '../forge-ui/src/bridge.ts'),
    'utf8',
  );
  const desktopSrc = fs.readFileSync(
    path.resolve(desktopRoot, 'src/ipc-contract.ts'),
    'utf8',
  );
  // FORGE-014：方法清单已收归 @forge/core/ipc，两侧只 re-export；登记与否查同一份清单
  assert.ok(
    FORGE_METHOD_NAMES.includes('goal/uiReply'),
    'ForgeMethod 清单缺 goal/uiReply（preload 发不出 invoke）',
  );
  assert.ok(desktopSrc.includes("from '@forge/core/ipc'"), 'desktop 侧未引用统一清单');
  assert.ok(uiBridgeSrc.includes("from '@forge/core/ipc'"), 'UI 侧未引用统一清单');
});
