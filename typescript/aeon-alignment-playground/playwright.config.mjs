import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/browser',
  forbidOnly: true,
  reporter: [['list'], ['./tests/browser/require-all-tests.mjs']],
  use: { browserName: 'chromium', headless: true },
  webServer: {
    command: 'npm run build && npm run preview -- --host 127.0.0.1 --port 0 --strictPort',
    wait: { stdout: /127\.0\.0\.1:(?<alignment_port>\d+)\// },
    env: { AEON_PACKAGE_SOURCE: 'npm' },
    reuseExistingServer: false,
  },
});
