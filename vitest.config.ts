import path from 'node:path';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

const aliasConfig = {
  '@': path.resolve(import.meta.dirname, '.'),
};

export default defineConfig({
  resolve: {
    alias: aliasConfig,
  },
  test: {
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary', 'lcov'],
      reportsDirectory: 'coverage',
      include: [
        'server/routes/**/*.ts',
        'server/middleware/**/*.ts',
        'server/services/**/*.ts',
        'src/pages/**/*.tsx',
        'src/components/**/*.tsx',
        'src/context/**/*.tsx',
        'src/utils/**/*.ts',
      ],
      exclude: [
        '**/*.d.ts',
        'server/tests/**',
        'server/scripts/**',
      ],
    },
    projects: [
      {
        resolve: {
          alias: aliasConfig,
        },
        test: {
          name: 'backend',
          environment: 'node',
          include: ['tests/backend/**/*.test.ts'],
          setupFiles: ['tests/setup/backendSetup.ts'],
          fileParallelism: false,
          testTimeout: 25000,
          hookTimeout: 25000,
        },
      },
      {
        plugins: [react()],
        resolve: {
          alias: aliasConfig,
        },
        test: {
          name: 'frontend',
          environment: 'jsdom',
          include: ['tests/frontend/**/*.test.tsx'],
          setupFiles: ['tests/setup/frontendSetup.ts'],
          testTimeout: 15000,
        },
      },
    ],
  },
});
