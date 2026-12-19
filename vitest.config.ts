import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const sharedResolve = {
  alias: {
    '@': path.resolve(__dirname, 'src'),
  },
};

export default defineConfig({
  resolve: sharedResolve,
  test: {
    globals: true,
    projects: [
      {
        resolve: sharedResolve,
        test: {
          name: 'node',
          environment: 'node',
          include: [
            'tests/contracts/**/*.test.ts',
            'tests/storage/**/*.test.ts',
            'tests/export/**/*.test.ts',
          ],
        },
      },
      {
        resolve: sharedResolve,
        test: {
          name: 'dom',
          environment: 'jsdom',
          include: [
            'tests/engine/**/*.test.{ts,tsx}',
            'tests/ui/**/*.test.{ts,tsx}',
          ],
        },
      },
    ],
  },
});
