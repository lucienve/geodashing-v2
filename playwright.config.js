const { defineConfig, devices } = require('@playwright/test');
const os = require('os');

module.exports = defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI
    ? 2
    : Math.min(6, Math.max(2, Math.floor(os.cpus().length / 2))),
  reporter: [['html', { open: 'never' }]],
  use: {
    baseURL: 'http://localhost:8081',
    trace: process.env.CI ? 'on-first-retry' : 'retain-on-failure',
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'iPhone 12',
      use: { ...devices['iPhone 12'] },
    },
    {
      name: 'Pixel 7',
      use: { ...devices['Pixel 7'] },
    },
  ],

  globalSetup: require.resolve('./e2e/global-setup.js'),

  webServer: {
    command:
      'docker compose -f e2e/docker-compose.yml up --build 2>/dev/null || docker-compose -f e2e/docker-compose.yml up --build',
    url: 'http://localhost:8081',
    reuseExistingServer: true,
  },
});
