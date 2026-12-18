/**
 * forge-ui Playwright E2E 配置。
 *
 * 目标：浏览器级验收（docs/test/{02_session,03_conversation,04_tool}/e2e.md 的
 * mock-backend 用例）。UI 在 Electron 内通过 preload 桥走真实 IPC；纯浏览器场景
 * 由 mock-bridge.ts 在 FORGE_DEV_SERVER_ORIGIN 匹配时注入可编程 mock，经
 * window.__forgeMock 驱动流式/工具/删除等事件序列。
 *
 * - webServer：vite dev（默认端口 51731，与 scripts/dev.js 一致），
 *   FORGE_DEV_SERVER_ORIGIN 指向该端口以启用 mock-bridge
 * - 目录：packages/forge-ui/e2e/{smoke,interaction,regression,helpers}
 * - 失败证据：trace + screenshot（on failure 自动）
 *
 * 端口可覆盖（FORGE_E2E_PORT）：开发机上 51731 常被 `npm run dev` 占着，
 * 而**那个 vite 是用户手动起的、没有 FORGE_DEV_SERVER_ORIGIN** ⇒ mock-bridge
 * 不注入 ⇒ `window.__forgeMock` 永远 undefined ⇒ 所有 e2e 在 waitForMock 处
 * 超时失败。此时不能让用户停掉正在用的 dev server，改用另一个端口起一份
 * 带 mock 环境的 vite：`FORGE_E2E_PORT=51732 npx playwright test ...`。
 * 不设该变量时行为与从前完全一致（51731）。
 */
import { defineConfig, devices } from '@playwright/test';

const DEV_PORT = Number(process.env.FORGE_E2E_PORT ?? 51731);
const DEV_URL = `http://localhost:${DEV_PORT}`;

export default defineConfig({
  testDir: './e2e',
  testMatch: ['**/*.spec.ts'],
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 8_000 },
  retries: 0,
  reporter: [
    ['list'],
    ['html', { outputFolder: 'e2e-report', open: 'never' }],
  ],
  use: {
    baseURL: DEV_URL,
    // 模块 08 i18n：偏好默认 system 按 navigator.language 判定；Playwright 默认 en-US
    // 会把整页渲染成英文，打爆全部中文文本选择器。钉死 zh-CN 保持既有用例语义
    // （语言切换本身由 SettingsPanel 语言行用例覆盖）。
    locale: 'zh-CN',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'on-first-retry',
  },
  webServer: {
    command: `npx vite --port ${DEV_PORT} --strictPort`,
    url: DEV_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
    env: {
      FORGE_VITE_PORT: String(DEV_PORT),
      FORGE_DEV_SERVER_ORIGIN: DEV_URL,
    },
  },
  projects: [
    {
      name: 'msedge',
      use: { ...devices['Desktop Edge'], channel: 'msedge' },
    },
  ],
});