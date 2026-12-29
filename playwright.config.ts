import { defineConfig } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';

const localAppData = process.env.LOCALAPPDATA ?? '';
const cachedChromium = path.join(
  localAppData,
  'ms-playwright',
  'chromium-1259',
  'chrome-win64',
  'chrome.exe'
);
const cachedWebkit = path.join(
  localAppData,
  'ms-playwright',
  'webkit-2405',
  'Playwright.exe'
);

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  expect: {
    timeout: 10_000,
  },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [
    ['list'],
    ['json', { outputFile: 'test-results/playwright-report.json' }],
  ],
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://127.0.0.1:4173',
    headless: true,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    viewport: { width: 1440, height: 900 },
  },
  projects: [
    {
      name: 'chromium',
      use: {
        browserName: 'chromium',
        ...(fs.existsSync(cachedChromium) ? { launchOptions: { executablePath: cachedChromium } } : {}),
      },
    },
    ...(fs.existsSync(cachedWebkit)
      ? [
          {
            name: 'webkit',
            use: {
              browserName: 'webkit' as const,
              launchOptions: { executablePath: cachedWebkit },
            },
          },
        ]
      : []),
  ],
  webServer: process.env.E2E_SKIP_SERVER
    ? undefined
    : {
        command: 'npx vite preview --port 4173 --host 127.0.0.1 --strictPort',
        url: 'http://127.0.0.1:4173',
        reuseExistingServer: true,
        timeout: 30_000,
      },
});
