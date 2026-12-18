/**
 * scripts/dev.js 端口预检逻辑的测试。
 *
 * 为什么值得单测：2026-10-13 真机故障里，端口预检的**漏判**比误判更危险——
 * 残留 vite 只 LISTEN 在 [::1]（IPv6），只探 127.0.0.1 的探测会报「空闲」，
 * 于是 electron 连到旧服务且看起来一切正常。这里用真实 socket 锁双栈探测，
 * 并用实测 netstat 行锁 PID 解析格式。
 *
 * 运行：node --test scripts/dev.test.mjs（scripts/ 不是 workspace，
 * 根 package.json 的 test 脚本里单独挂了这个 glob）。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';

import { probePort, parseListenPid, buildElectronEnv } from './dev.js';

/** 起一个只监听指定地址的服务，返回 { port, close }。 */
function listen(host) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, host, () => {
      const { port } = server.address();
      resolve({ port, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

test('空闲端口探测为未占用', async () => {
  const { port, close } = await listen('127.0.0.1');
  await close();
  // 关掉再探：极少数情况内核还没回收，重试几次兜底
  for (let i = 0; i < 10 && (await probePort(port)); i += 1) {
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(await probePort(port), false);
});

test('IPv4 占用能探到', async () => {
  const srv = await listen('127.0.0.1');
  try {
    assert.equal(await probePort(srv.port), true);
  } finally {
    await srv.close();
  }
});

test('IPv6-only 占用也能探到（残留 vite 的真实形态，漏判会连到旧服务）', async () => {
  // 2026-10-13 实测：残留 vite 只 LISTEN 在 [::1]:51731。
  let srv;
  try {
    srv = await listen('::1');
  } catch {
    // 环境不支持 IPv6（极少见）：跳过而非误绿
    return;
  }
  try {
    assert.equal(await probePort(srv.port), true);
  } finally {
    await srv.close();
  }
});

test('parseListenPid：解析实测 netstat 行（IPv6 地址形态）', () => {
  const text = [
    '  TCP    [::1]:9781             [::1]:51731            TIME_WAIT       0',
    '  TCP    [::1]:51731            [::]:0                 LISTENING       8908',
    '  TCP    127.0.0.1:51731        0.0.0.0:0              LISTENING       1234',
  ].join('\r\n');
  assert.equal(parseListenPid(text, 51731), 8908);
});

test('parseListenPid：只认 LISTENING 行，同端口的 TIME_WAIT/连接行不算占用', () => {
  const text = '  TCP    127.0.0.1:6000        1.2.3.4:80            ESTABLISHED     999';
  assert.equal(parseListenPid(text, 6000), undefined);
});

test('parseListenPid：端口不匹配或无 netstat 输出时返回 undefined（不抛）', () => {
  assert.equal(parseListenPid('', 51731), undefined);
  assert.equal(parseListenPid('  TCP    [::1]:9999            [::]:0                 LISTENING       1', 51731), undefined);
});

/**
 * ELECTRON_RUN_AS_NODE 守卫（2026-11-03 真机故障）。
 *
 * 故障现象：`npm run dev` 起 electron 时崩在
 *   SyntaxError: The requested module 'electron' does not provide an export named 'BrowserWindow'
 * 崩溃栈里是 `Node.js v24.14.1` —— 那是 **node** 的版本，而 electron 是 v40.9.3。
 *
 * 机制（已实测）：`ELECTRON_RUN_AS_NODE=1` 会让 electron 二进制以纯 node 模式跑，
 * 此时 `require('electron')` 返回 exe 路径字符串，不是 API 对象，于是具名导入必崩。
 * 同一个 electron cli：
 *   带变量 → `v24.14.1`（node）   摘掉 → `v40.9.3`（electron）
 *
 * 变量来源是**父进程继承**（典型：从 Electron 宿主应用内建终端启动），
 * 不是 User/Machine 级持久化 —— 所以只能在 spawn 时摘掉，不能靠"让用户去改系统设置"。
 */
test('buildElectronEnv：摘掉继承来的 ELECTRON_RUN_AS_NODE（否则 electron 退化成 node）', () => {
  const env = buildElectronEnv('http://localhost:51731', {
    ELECTRON_RUN_AS_NODE: '1',
    PATH: '/usr/bin',
    OTHER: 'keep-me',
  });
  assert.equal('ELECTRON_RUN_AS_NODE' in env, false, '必须摘掉，否则 electron 以 node 模式启动');
  // 其余环境原样保留（PATH 之类丢了子进程会起不来）
  assert.equal(env.PATH, '/usr/bin');
  assert.equal(env.OTHER, 'keep-me');
});

test('buildElectronEnv：注入 dev server 地址；无该变量时也不出错', () => {
  const env = buildElectronEnv('http://localhost:51731', { PATH: '/usr/bin' });
  assert.equal(env.FORGE_DEV_SERVER_URL, 'http://localhost:51731');
  assert.equal(env.FORGE_DEV_SERVER_ORIGIN, 'http://localhost:51731');
  assert.equal('ELECTRON_RUN_AS_NODE' in env, false);
});

test('buildElectronEnv：不修改传入的原始环境对象（派生而非就地删除）', () => {
  const base = { ELECTRON_RUN_AS_NODE: '1' };
  buildElectronEnv('http://localhost:51731', base);
  assert.equal(base.ELECTRON_RUN_AS_NODE, '1', '原始 process.env 不能被就地改写');
});
