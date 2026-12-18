# ELECTRON_RUN_AS_NODE 导致 dev 起不来（2026-11-03）

## 现象

从宿主终端执行 `npm run dev`，构建全部通过、vite 就绪、第 5 步启动 electron 后立刻崩：

```
file:///C:/works/ai_work/forge/packages/forge-desktop/dist/notifyToast.js:29
import { BrowserWindow, ipcMain, screen } from 'electron';
         ^^^^^^^^^^^^^
SyntaxError: The requested module 'electron' does not provide an export named 'BrowserWindow'

Node.js v24.14.1
```

## 破案关键

崩溃栈里那行 **`Node.js v24.14.1`** 就是答案 —— **node 才是 v24，项目里的 electron 是 v40.9.3**。
也就是说：electron 二进制根本没以 Electron 模式运行，而是被当成 node 跑了。

实测同一个 electron cli：

```powershell
$env:ELECTRON_RUN_AS_NODE = "1"
& node packages\forge-desktop\node_modules\electron\cli.js --version   # → v24.14.1   （node！）
Remove-Item Env:\ELECTRON_RUN_AS_NODE
& node packages\forge-desktop\node_modules\electron\cli.js --version   # → v40.9.3    （electron）
```

## 根因机制

`ELECTRON_RUN_AS_NODE=1` 让 electron 二进制以**纯 node 模式**启动。此时
`require('electron')` 返回的是一个**路径字符串**（exe 所在目录），不是 API 对象：

```
typeof electron export = string     ← 带变量
（正常时是 object，含 BrowserWindow/ipcMain/...）
```

从一个字符串里做具名导入 `import { BrowserWindow } from 'electron'` → 必然抛
「does not provide an export named」。

## 变量从哪来（不是 forge 写的）

| 作用域 | 值 |
| --- | --- |
| User（持久化） | 未设置 |
| Machine（持久化） | 未设置 |
| **当前进程** | `1` |

进程链：`pwsh.exe` ← **`DeepSeek Harness.exe`**。即从 **Electron 宿主应用（DSH）的内建终端**
里开的 shell 继承了该变量 —— 宿主给自己派生的 CLI 子进程设它，好让 `spawn('node', …)`
走纯 node；代价是**同一个 shell 里所有 electron 也被改写语义**。

判别方法：在独立 cmd / Windows Terminal 里跑 `npm run dev` 不复现，从宿主内建终端跑必崩。

## 修法

`scripts/dev.js` 新增 `buildElectronEnv()`：spawn electron 时**派生出新环境对象并删掉该键**，
其余环境（PATH 等）原样保留。

- 不在 main 进程里 `delete process.env.X`：那会污染 dev.js 自己的后续行为，也让测试无法断言原始环境
- 不持久化删系统变量：User/Machine 级本来就没设，改系统设置既无效也越权

## 回归守卫

`scripts/dev.test.mjs` 三条：

1. 摘掉继承来的 `ELECTRON_RUN_AS_NODE`（否则 electron 退化成 node）
2. 注入 dev server 地址；无该变量时也不出错
3. 不修改传入的原始环境对象（派生而非就地删除）

## 顺带踩到的第二个坑：残留 vite 占端口

第一次修复后重跑 dev，报 `端口 51731 已被占用（PID xxx）`。查证：那是**上一次 dev 崩溃后留下的
vite 孤儿**（父 cmd 还在，electron 已崩），仍在旧代码上服务。

`dev.js` 的端口预检（2026-10-13 加的那道）正确拦下了它 —— 否则 electron 会连到旧服务、
界面看起来一切正常却是旧代码。清掉后重跑即通过。

处理：`taskkill /PID <pid> /T /F`，或 `npm run dev -- --free-port`。
