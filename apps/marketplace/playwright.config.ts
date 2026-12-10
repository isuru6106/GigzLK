import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: './tests', testIgnore: '**/unit/**', fullyParallel: true, forbidOnly: !!process.env.CI, retries: process.env.CI ? 1 : 0,
  workers: 1,
  use: { baseURL: 'http://127.0.0.1:3000', trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 } } }
  ],
  webServer: { command: 'npm run start', url: 'http://127.0.0.1:3000', reuseExistingServer: false, env: { NEXT_TELEMETRY_DISABLED: '1' } }
});
