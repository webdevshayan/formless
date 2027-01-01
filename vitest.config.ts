import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src/', import.meta.url)) },
  },
  esbuild: { jsx: 'automatic' },
  test: {
    // One SQLite file DB shared by all test files → run files sequentially.
    fileParallelism: false,
    globalSetup: './tests/global-setup.ts',
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.{ts,tsx}'],
    environment: 'node',
  },
});
