const { defineConfig } = require('@playwright/test');

// Separate config for QeQaStore so the existing CartJS configuration
// (playwright.config.js) and its tests remain completely untouched.
module.exports = defineConfig({
  testDir: './playwright/qe-tests',
  timeout: 120000,
  workers: 1,
  outputDir: 'test-results/qe',
  expect: {
    timeout: 10000,
  },
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'playwright-report/qe' }],
  ],
  use: {
    baseURL: 'https://qeqastore.myshopify.com',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { browserName: 'chromium' },
    },
  ],
});
