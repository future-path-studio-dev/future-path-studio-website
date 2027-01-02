import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@\//, replacement: `${root}` },
      // `server-only` throws outside the React Server environment; it only
      // guards bundling, so it is replaced with an empty module in unit tests.
      { find: 'server-only', replacement: `${root}tests/unit/support/empty.ts` },
    ],
  },
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.test.ts'],
    globals: true,
    restoreMocks: true,
    unstubEnvs: true,
  },
});
