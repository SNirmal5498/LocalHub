import { defineConfig } from '@playwright/test';

const E2E_PORT = Number(process.env.E2E_PORT || 4179);
const E2E_BASE_URL = `http://127.0.0.1:${E2E_PORT}`;

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 75_000,
  expect: {
    timeout: 12_000,
  },
  outputDir: 'test-results/artifacts',
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'playwright-report' }],
    ['json', { outputFile: 'test-results/e2e-results.json' }],
  ],
  use: {
    baseURL: E2E_BASE_URL,
    channel: 'chrome',
    headless: true,
    viewport: { width: 1366, height: 850 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    actionTimeout: 12_000,
    navigationTimeout: 20_000,
  },
  webServer: {
    command: 'npx tsx tests/e2e/startE2eServer.ts',
    url: `${E2E_BASE_URL}/api/health`,
    reuseExistingServer: false,
    timeout: 90_000,
    env: {
      E2E_PORT: String(E2E_PORT),
      NODE_ENV: 'test',
      DISABLE_HMR: 'true',
      MONGO_URI: 'mongodb://127.0.0.1:27017/localhub_test_e2e',
      JWT_SECRET: 'localhub_e2e_jwt_secret_key_for_isolated_tests_01',
      REFRESH_TOKEN_SECRET: 'localhub_e2e_refresh_secret_key_for_isolated_tests_01',
      CLIENT_URL: E2E_BASE_URL,
      APP_BASE_URL: E2E_BASE_URL,
      CORS_ORIGINS: E2E_BASE_URL,
      PAYMENT_GATEWAY_MODE: 'mock',
      DELIVERY_PROVIDER_MODE: 'mock',
      EMAIL_PROVIDER: 'mock',
      SMS_PROVIDER: '',
      WHATSAPP_PROVIDER: '',
      CLOUDINARY_CLOUD_NAME: '',
      CLOUDINARY_API_KEY: '',
      CLOUDINARY_API_SECRET: '',
      RATE_LIMIT_ENABLED: 'true',
      RATE_LIMIT_STORE: 'memory',
      RATE_LIMIT_AUTH_LOGIN_MAX: '120',
      RATE_LIMIT_AUTH_REGISTER_MAX: '120',
      RATE_LIMIT_PUBLIC_SEARCH_MAX: '500',
    },
  },
});
