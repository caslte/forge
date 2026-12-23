/**
 * 草稿态斜杠命令轻量资源查询（WU-CV08-05，docs/api/03_conversation.md §9 桥接约定）。
 *
 * 职责：提供 SlashCommandResources port（forge-core ConversationService 注入用）——
 * 只枚举 skills + prompt 模板，不加载扩展、不创建会话（TD-CV-08）。会话模式上报未到
 * 时降级、草稿态模式直查均经此 port。
 *
 * 实现：每个查询用真实 pi DefaultResourceLoader（cwd=projectPath ?? process.cwd()，
 * agentDir 由工厂解析，noExtensions/noThemes/noContextFiles 轻量化）reload 后映射：
 * - skills -> name=`skill:<name>`，source='skill'
 * - prompts -> name=模板名，source='prompt'
 * 扩展包里**已安装**的 skills/模板照常收集，只跳过会触发 npm 安装的缺失包
 * （FORGE-027：否则首次查询会执行安装，验收沙箱冷启动实测 40–60 秒）。
 * 扫描 2 秒超时兜底为空清单（超时后丢弃该 loader，结果不缓存、不复用），成功结果按 cwd 缓存 30 秒。
 * 任何失败（loader 创建、reload、超时、getSkills/getPrompts 抛错）console.warn 英文日志后
 * 返回 []（不抛错，AC-CV-033：枚举失败不阻塞输入）。
 *
 * SettingsManager 在 DefaultResourceLoader 构造中可选，loader 不依赖注入也可工作。
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DefaultResourceLoader, SettingsManager } from '@earendil-works/pi-coding-agent';
import type { SlashCommand } from '@forge/core';
import { resolvePiAgentDir } from './piSessionPaths.ts';

/** 轻量查询超时（毫秒）：超过即降级空清单，不阻塞输入（AC-CV-033，FORGE-027） */
const LIST_TIMEOUT_MS = 2000;
/** 结果缓存有效期（毫秒）：同一 cwd 重复打开浮窗复用，避免反复扫盘 */
const CACHE_TTL_MS = 30_000;

/** 从 `npm:name@version` / `npm:@scope/name@version` 的 spec 里取包名 */
function npmPackageName(spec: string): string | null {
  const s = spec.trim();
  if (s === '') return null;
  const at = s.indexOf('@', s.startsWith('@') ? 1 : 0);
  const name = at === -1 ? s : s.slice(0, at);
  return name === '' ? null : name;
}

/**
 * 扩展包来源是否已安装（按 pi 的托管 npm 布局）：user `<agentDir>/npm/node_modules/<name>`、
 * project `<cwd>/.pi/npm/node_modules/<name>`。local 来源不触发安装直接放行；
 * 其它来源（git 等）无法廉价判定安装路径，保守跳过，避免触发安装。
 */
function packageSourceIsInstalled(source: unknown, cwd: string, agentDir: string): boolean {
  const str = typeof source === 'string' ? source : (source as { source?: unknown } | null)?.source;
  if (typeof str !== 'string') return false;
  if (str.startsWith('npm:')) {
    const name = npmPackageName(str.slice('npm:'.length));
    if (name === null) return false;
    return (
      existsSync(join(agentDir, 'npm', 'node_modules', name)) ||
      existsSync(join(cwd, '.pi', 'npm', 'node_modules', name))
    );
  }
  return !str.includes(':') || existsSync(str);
}

/**
 * settings 适配视图（FORGE-027 / QA P1+P2）：只把 packages 过滤成「已安装的来源」，
 * 其余属性和方法全部原样转发给真实 SettingsManager（Proxy 转发，不是手写 6 方法的假对象）。
 * 这样包内的 skills/模板仍会被 loader 收集，而缺失的包不会被 resolve() 触发安装。
 */
function settingsWithoutInstalls(base: SettingsManager, cwd: string, agentDir: string): SettingsManager {
  const filter = (settings: ReturnType<SettingsManager['getGlobalSettings']>) => ({
    ...settings,
    packages: (settings.packages ?? []).filter((pkg) => packageSourceIsInstalled(pkg, cwd, agentDir)),
  });
  return new Proxy(base, {
    get(target, prop) {
      if (prop === 'getGlobalSettings') {
        return () => filter(target.getGlobalSettings());
      }
      if (prop === 'getProjectSettings') {
        return () => filter(target.getProjectSettings());
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

/** 草稿态资源查询 port（与 forge-core SlashCommandResources 同构） */
export interface SlashCommandResources {
  listCommands(projectPath?: string): Promise<SlashCommand[]>;
}

/** loader 可注入的最小形态（生产走真实 pi DefaultResourceLoader；测试可传 fake） */
export interface FakeResourceLoader {
  reload(): Promise<void>;
  getSkills(): {
    skills: Array<{ name: string; description: string }>;
    diagnostics: unknown[];
  };
  getPrompts(): {
    prompts: Array<{ name: string; description: string }>;
    diagnostics: unknown[];
  };
}

/** createSlashCommandResources 选项（loader 工厂为内部测试接缝） */
export interface SlashCommandResourceOptions {
  /** pi agent 目录（生产由工厂注入；未注入回退 resolvePiAgentDir 缺省，仅 dev/测试） */
  agentDir?: string;
  /** 测试接缝：替换 loader 创建逻辑（缺省走真实 DefaultResourceLoader） */
  loaderFactory?: (cwd: string, agentDir: string) => FakeResourceLoader;
}

/** 生产 loader：真实 pi DefaultResourceLoader，轻量化装配（不加载扩展/主题/上下文文件，不安装扩展包） */
function defaultLoaderFactory(cwd: string, agentDir: string): FakeResourceLoader {
  return new DefaultResourceLoader({
    cwd,
    agentDir,
    settingsManager: settingsWithoutInstalls(SettingsManager.create(cwd, agentDir), cwd, agentDir),
    noExtensions: true,
    noThemes: true,
    noContextFiles: true,
  });
}

/**
 * 创建草稿态斜杠命令资源查询 port。
 * @param agentDir pi agent 目录（生产恒由 createForgeCore 注入）；也可传选项对象（含内部测试接缝）
 * @returns SlashCommandResources（listCommands）
 */
export function createSlashCommandResources(agentDir?: string): SlashCommandResources;
export function createSlashCommandResources(
  options: SlashCommandResourceOptions,
): SlashCommandResources;
export function createSlashCommandResources(
  arg?: string | SlashCommandResourceOptions,
): SlashCommandResources {
  const options: SlashCommandResourceOptions =
    typeof arg === 'string' ? { agentDir: arg } : (arg ?? {});
  const agentDir = options.agentDir ?? resolvePiAgentDir();
  const loaderFactory = options.loaderFactory ?? defaultLoaderFactory;
  /** cwd → 最近一次成功结果（短 TTL，FORGE-027） */
  const cache = new Map<string, { at: number; commands: SlashCommand[] }>();

  return {
    async listCommands(projectPath?: string): Promise<SlashCommand[]> {
      const cwd = projectPath ?? process.cwd();
      const cached = cache.get(cwd);
      if (cached !== undefined && Date.now() - cached.at < CACHE_TTL_MS) {
        return cached.commands.map((c) => ({ ...c }));
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const loader = loaderFactory(cwd, agentDir);
        // 超时兜底：资源扫描异常时降级空清单，绝不挂住输入（AC-CV-033）
        await Promise.race([
          loader.reload(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(new Error(`resource scan timed out after ${LIST_TIMEOUT_MS}ms`)),
              LIST_TIMEOUT_MS,
            );
          }),
        ]);
        const skills: SlashCommand[] = loader
          .getSkills()
          .skills.map((s) => ({
            name: `skill:${s.name}`,
            description: s.description && s.description.trim() !== '' ? s.description : null,
            source: 'skill' as const,
          }));
        const prompts: SlashCommand[] = loader
          .getPrompts()
          .prompts.map((p) => ({
            name: p.name,
            description: p.description && p.description.trim() !== '' ? p.description : null,
            source: 'prompt' as const,
          }));
        const commands = [...skills, ...prompts];
        cache.set(cwd, { at: Date.now(), commands });
        return commands.map((c) => ({ ...c }));
      } catch (err) {
        console.warn('[slashCommandResources] failed to enumerate slash commands:', err);
        return [];
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    },
  };
}
