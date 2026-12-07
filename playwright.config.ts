import { defineConfig } from '@playwright/test';

const PORT = 8788;
export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'off',
    launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
  },
  webServer: {
    // Builds the app, then serves it from the real server with a throwaway database.
    command: 'npm run build && node apps/server/dist/index.js',
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    env: {
      NODE_ENV: 'production', PORT: String(PORT), HOST: '127.0.0.1', PUBLIC_URL: `http://127.0.0.1:${PORT}`,
      TERRAIN_SECRET: 'e2e-only-secret-e2e-only-secret-e2e-only', DATA_DIR: '.data-e2e', WEB_DIST: 'apps/web/dist',
    },
  },
});
