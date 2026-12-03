import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['./tests/globalSetup.ts'],
    setupFiles: ['./tests/setup.ts'],
    fileParallelism: false,
    testTimeout: 20000,
    hookTimeout: 60000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgresql://insurecore:insurecore@localhost:5432/insurecore_test',
      ENGINE_URL: process.env.TEST_ENGINE_URL ?? 'http://127.0.0.1:8102',
      PAYMENT_SANDBOX_AUTO_WEBHOOK: 'false',
      STORAGE_DIR: './.test-storage',
      RUN_WORKER_INLINE: 'false',
      REDIS_URL: 'redis://127.0.0.1:6399',
    },
  },
});
