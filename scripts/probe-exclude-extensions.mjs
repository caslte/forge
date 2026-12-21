/**
 * §6-A 子代理 exclude_extensions 生效实测（FORGE-011 / P3c 门禁，临时脚本）。
 *
 * 复刻 pi-subagents agent-runner.js:781-810 的 exclude 语义：
 *   excludeNames = Set(excludeExtensions.map(lowercase))
 *   extensionsOverride = (base) => base.extensions.filter(e =>
 *       !canonicalNames(e.path).some(n => excludeNames.has(n)))
 * 真实 DefaultResourceLoader 加载**真实 agentDir 的只读副本**（含 pi-memory），
 * 抓装配后的工具清单 before/after。不删 env、不建会话、不发模型请求、不改真实文件。
 *
 * canonical name 口径照 agent-runner.js:30-39：目录扩展取父目录名，单文件取 basename 去后缀。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MAIN = pathToFileURL('C:/works/ai_work/forge/node_modules').href;
const { DefaultResourceLoader, SettingsManager } = await import(`${MAIN}/@earendil-works/pi-coding-agent/dist/index.js`);

const REAL_AGENT = 'C:\\Users\\chenmo\\.pi\\agent';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-exclude-probe-'));
const agentDir = path.join(tmp, 'agent');
// 只复制 settings.json + npm 包目录（符号链接到真实包，只读），不写真实目录
fs.mkdirSync(agentDir, { recursive: true });
fs.copyFileSync(path.join(REAL_AGENT, 'settings.json'), path.join(agentDir, 'settings.json'));
const npmSrc = path.join(REAL_AGENT, 'npm', 'node_modules');
const npmDst = path.join(agentDir, 'npm', 'node_modules');
fs.mkdirSync(path.dirname(npmDst), { recursive: true });
for (const name of fs.readdirSync(npmSrc)) {
  const src = path.join(npmSrc, name);
  const dst = path.join(npmDst, name);
  try { fs.symlinkSync(src, dst, 'junction'); } catch { /* ignore */ }
}

const result = { tmp, steps: {}, conclusion: null };

function canonicalNames(extPath) {
  const base = path.basename(extPath).replace(/\.(ts|js|mjs)$/, '');
  const parent = path.basename(path.dirname(extPath));
  return [base, parent].map((n) => n.toLowerCase());
}
function memoryTools(loaded) {
  const names = new Set();
  for (const ext of loaded.extensions) {
    for (const name of ext.tools?.keys?.() ?? []) {
      if (/^memory_|^scratchpad$/i.test(name)) names.add(name);
    }
  }
  return [...names].sort();
}

try {
  const settingsManager = SettingsManager.create(tmp, agentDir, { projectTrusted: true });
  const loaderA = new DefaultResourceLoader({ settingsManager, cwd: tmp, agentDir, noPromptTemplates: true });
  await loaderA.reload();
  const loadedA = loaderA.getExtensions();
  const toolsA = memoryTools(loadedA);
  const piMemoryA = loadedA.extensions.map((e) => e.path).filter((p) => canonicalNames(p).includes('pi-memory'));

  const excludeNames = new Set(['pi-memory']);
  const overrideB = (base) => ({
    ...base,
    extensions: base.extensions.filter((e) => !canonicalNames(e.path).some((n) => excludeNames.has(n))),
  });
  const loaderB = new DefaultResourceLoader({
    settingsManager, cwd: tmp, agentDir, noPromptTemplates: true, extensionsOverride: overrideB,
  });
  await loaderB.reload();
  const loadedB = loaderB.getExtensions();
  const toolsB = memoryTools(loadedB);
  const piMemoryB = loadedB.extensions.map((e) => e.path).filter((p) => canonicalNames(p).includes('pi-memory'));

  result.steps.A = { extCount: loadedA.extensions.length, piMemoryExt: piMemoryA, memoryTools: toolsA,
    errors: loadedA.errors?.length ?? 0 };
  result.steps.B = { extCount: loadedB.extensions.length, piMemoryExt: piMemoryB, memoryTools: toolsB,
    errors: loadedB.errors?.length ?? 0 };
  result.conclusion = {
    piMemoryDiscovered: piMemoryA.length > 0,
    excludeRemovesPiMemory: piMemoryB.length === 0,
    childToolsNoMemoryPrefix: toolsB.length === 0,
    toolsBefore: toolsA,
    toolsAfter: toolsB,
    extCountBefore: loadedA.extensions.length,
    extCountAfter: loadedB.extensions.length,
  };
} catch (err) {
  result.error = err instanceof Error ? `${err.message}\n${err.stack}` : String(err);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
  result.tmpCleaned = !fs.existsSync(tmp);
}

console.log(JSON.stringify(result, null, 2));
if (result.error !== undefined || !result.conclusion?.childToolsNoMemoryPrefix) process.exitCode = 1;
