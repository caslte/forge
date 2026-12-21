/**
 * §6-A 子代理 exclude_extensions 生效实测（FORGE-011 / P3c 门禁，临时脚本）。
 *
 * 做法（全程不碰真实 agentDir）：
 * 1. agentDir 参数化：默认 Forge 的 `<userData>/agent`（可用 --agent-dir 或
 *    FORGE_PROBE_AGENT_DIR 覆盖），**不硬编码**任何用户目录；
 * 2. 只读复制 settings.json + npm 包 junction + agents 目录到临时目录；
 * 3. 用 memberAgentFile 模板在副本里生成 `agents/bot-probe.md`；
 * 4. 真实 pi-subagents `loadCustomAgents()` 解析它，取 `excludeExtensions`；
 * 5. 真实 `extensionCanonicalNames()` + 与 agent-runner 同语义的过滤，对比
 *    真实 DefaultResourceLoader 装配后的扩展/工具清单 before/after。
 *
 * 真实 spawn 的工具清单要等 P4 生成 Bot agent 后才能做（本脚本输出 realSpawn: "P4"）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// 仓库根由脚本位置推导（scripts/ 的上一级），不硬编码 worktree 路径：换机/清理 wt 后仍可用
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAIN = pathToFileURL(path.join(ROOT, 'node_modules')).href;
const argAgentDir = process.argv.indexOf('--agent-dir') !== -1 ? process.argv[process.argv.indexOf('--agent-dir') + 1] : undefined;
const REAL_AGENT = path.resolve(
  argAgentDir ?? process.env.FORGE_PROBE_AGENT_DIR ?? path.join(os.homedir(), 'AppData', 'Roaming', 'Electron', 'agent'),
);

const { DefaultResourceLoader, SettingsManager } = await import(`${MAIN}/@earendil-works/pi-coding-agent/dist/index.js`);
const { buildMemberAgentMarkdown } = await import(`${pathToFileURL(path.join(ROOT, 'packages/forge-desktop/src/pi/memberAgentFile.ts')).href}`);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-exclude-probe-'));
const agentDir = path.join(tmp, 'agent');
fs.mkdirSync(agentDir, { recursive: true });

// 只复制 settings.json；npm 包目录用 junction（只读）；agents 目录只读复制
fs.copyFileSync(path.join(REAL_AGENT, 'settings.json'), path.join(agentDir, 'settings.json'));
const npmSrc = path.join(REAL_AGENT, 'npm', 'node_modules');
const npmDst = path.join(agentDir, 'npm', 'node_modules');
fs.mkdirSync(path.dirname(npmDst), { recursive: true });
for (const name of fs.readdirSync(npmSrc)) {
  if (name === '@tintinweb') continue; // 下面复制（junction 会按 realpath 解析依赖，必须落在临时目录内）
  try { fs.symlinkSync(path.join(npmSrc, name), path.join(npmDst, name), 'junction'); } catch { /* ignore */ }
}
// pi-subagents 复制到临时目录：真实解析器要有可解析的依赖链，且不能碰真实包
const subSrc = path.join(npmSrc, '@tintinweb', 'pi-subagents');
const subDst = path.join(npmDst, '@tintinweb', 'pi-subagents');
fs.mkdirSync(path.dirname(subDst), { recursive: true });
fs.cpSync(subSrc, subDst, { recursive: true });
// 它的 peer 依赖由宿主提供：从 wt8 的 node_modules 补 junction（同版本 pi 1.10）
const hostDeps = path.join(npmDst, '@earendil-works');
fs.mkdirSync(hostDeps, { recursive: true });
for (const dep of ['pi-coding-agent', 'pi-ai']) {
  const src = path.join(ROOT, 'node_modules', '@earendil-works', dep);
  const dst = path.join(hostDeps, dep);
  if (fs.existsSync(src) && !fs.existsSync(dst)) {
    try { fs.symlinkSync(src, dst, 'junction'); } catch { /* ignore */ }
  }
}
// 普通依赖（ajv/croner/nanoid）也从 wt8 补（真实 agentDir 里由 pi 安装管理）
for (const dep of ['ajv', 'croner', 'nanoid', 'typebox']) {
  const src = path.join(ROOT, 'node_modules', dep);
  const dst = path.join(npmDst, dep);
  if (fs.existsSync(src) && !fs.existsSync(dst)) {
    try { fs.symlinkSync(src, dst, 'junction'); } catch { /* ignore */ }
  }
}
// 从临时副本加载真实 pi-subagents（依赖链都落在临时目录，不碰真实包）
const { loadCustomAgents } = await import(`${pathToFileURL(path.join(subDst, 'dist', 'custom-agents.js')).href}`);
const { extensionCanonicalNames } = await import(`${pathToFileURL(path.join(subDst, 'dist', 'agent-runner.js')).href}`);
const agentsSrc = path.join(REAL_AGENT, 'agents');
const agentsDst = path.join(agentDir, 'agents');
fs.mkdirSync(agentsDst, { recursive: true });
if (fs.existsSync(agentsSrc)) {
  for (const f of fs.readdirSync(agentsSrc)) {
    const full = path.join(agentsSrc, f);
    if (fs.statSync(full).isFile()) fs.copyFileSync(full, path.join(agentsDst, f));
  }
}
// 成员模板（P4 将写入同一位置）：探针在副本里生成并解析
fs.writeFileSync(
  path.join(agentsDst, 'bot-probe.md'),
  buildMemberAgentMarkdown({
    botId: 'probe',
    name: '探针成员',
    role: '探针',
    instructions: '只做派给你的任务。',
    tools: ['read', 'ext:forge-memory/remember'],
  }),
);
// 副本内的记忆根，避免 pi-memory factory 触碰真实文件
const memoryCopy = path.join(agentDir, 'memory');
fs.mkdirSync(memoryCopy, { recursive: true });
process.env.PI_MEMORY_DIR = memoryCopy;
process.env.PI_CODING_AGENT_DIR = agentDir;

const result = { agentDirSource: REAL_AGENT, tmp, steps: {}, conclusion: null };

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
  // ① 真实 pi-subagents 解析器读成员模板
  const agents = loadCustomAgents(tmp, false);
  const probeAgent = agents.get('bot-probe');
  const excludeExtensions = probeAgent?.excludeExtensions ?? [];
  const disallowedTools = probeAgent?.disallowedTools ?? [];

  // ② 真实 loader 装配（A：不过滤）
  const settingsManager = SettingsManager.create(tmp, agentDir, { projectTrusted: true });
  const loaderA = new DefaultResourceLoader({ settingsManager, cwd: tmp, agentDir, noPromptTemplates: true });
  await loaderA.reload();
  const loadedA = loaderA.getExtensions();

  // ③ agent-runner 同语义过滤：excludeNames = lowercase(exclude_extensions)，按 canonical names
  const excludeNames = new Set(excludeExtensions.map((n) => n.toLowerCase()));
  const overrideB = (base) => ({
    ...base,
    extensions: base.extensions.filter((e) => !extensionCanonicalNames(e.path).some((n) => excludeNames.has(n))),
  });
  const loaderB = new DefaultResourceLoader({
    settingsManager, cwd: tmp, agentDir, noPromptTemplates: true, extensionsOverride: overrideB,
  });
  await loaderB.reload();
  const loadedB = loaderB.getExtensions();

  const piMemoryA = loadedA.extensions.map((e) => e.path).filter((p) => extensionCanonicalNames(p).includes('pi-memory'));
  const piMemoryB = loadedB.extensions.map((e) => e.path).filter((p) => extensionCanonicalNames(p).includes('pi-memory'));
  const toolsA = memoryTools(loadedA);
  const toolsB = memoryTools(loadedB);

  result.steps.parsedAgent = {
    name: probeAgent?.name,
    excludeExtensions,
    disallowedTools,
    promptMode: probeAgent?.promptMode,
  };
  result.steps.A = { extCount: loadedA.extensions.length, piMemoryExt: piMemoryA, memoryTools: toolsA, errors: loadedA.errors?.length ?? 0 };
  result.steps.B = { extCount: loadedB.extensions.length, piMemoryExt: piMemoryB, memoryTools: toolsB, errors: loadedB.errors?.length ?? 0 };
  result.conclusion = {
    realParserReadTemplate: probeAgent !== undefined && excludeExtensions.includes('pi-memory'),
    piMemoryDiscovered: piMemoryA.length > 0,
    excludeRemovesPiMemory: piMemoryB.length === 0,
    childToolsNoMemoryPrefix: toolsB.length === 0,
    toolsBefore: toolsA,
    toolsAfter: toolsB,
    extCountBefore: loadedA.extensions.length,
    extCountAfter: loadedB.extensions.length,
    realSpawn: 'P4（生成 Bot agent 后跑真实 spawn 工具清单；本轮只到 loader + 真实解析器）',
  };
} catch (err) {
  result.error = err instanceof Error ? `${err.message}\n${err.stack}` : String(err);
} finally {
  delete process.env.PI_MEMORY_DIR;
  delete process.env.PI_CODING_AGENT_DIR;
  fs.rmSync(tmp, { recursive: true, force: true });
  result.tmpCleaned = !fs.existsSync(tmp);
}

console.log(JSON.stringify(result, null, 2));
if (result.error !== undefined || result.conclusion?.childToolsNoMemoryPrefix !== true || result.conclusion?.realParserReadTemplate !== true) process.exitCode = 1;
