import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'ui',
          root: './packages/ui',
          environment: 'jsdom',
          setupFiles: ['./vitest.setup.ts'],
          globals: true,
        },
      },
      {
        // The apps' tsconfig says jsx: preserve (Next compiles JSX itself);
        // Vite 8 transforms with oxc, so ask it for the automatic runtime.
        oxc: { jsx: { runtime: 'automatic' } },
        test: {
          name: 'apps',
          root: './apps',
          include: ['*/test/**/*.test.{ts,tsx}', '*/components/**/*.test.{ts,tsx}'],
          environment: 'jsdom',
          setupFiles: ['../packages/ui/vitest.setup.ts'],
          globals: true,
        },
      },
      {
        test: {
          name: 'tokens',
          root: './packages/tokens',
          environment: 'happy-dom',
          globals: true,
        },
      },
      {
        test: {
          name: 'api',
          root: './packages/api',
          environment: 'happy-dom',
          globals: true,
        },
      },
      {
        test: {
          name: 'routes',
          root: './packages/routes',
          environment: 'happy-dom',
          globals: true,
        },
      },
      {
        test: {
          name: 'scripts',
          root: './scripts',
          environment: 'happy-dom',
          globals: true,
        },
      },
    ],
  },
});
