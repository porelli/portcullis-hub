/**
 * The shell suite: {chromium, webkit, firefox} × {phone 390×844, desktop
 * 1440×900}, against the fixture Hub (fixtures-hub.ts). Run from ui/e2e:
 * `npx playwright test` (after `make ui`: the fixture Hub embeds ui/dist).
 */
import { defineConfig } from '@playwright/test';
import { fixtureHubServer } from './fixtures-hub';

const engines = ['chromium', 'webkit', 'firefox'] as const;
const sizes = {
  phone: { width: 390, height: 844 },
  desktop: { width: 1440, height: 900 },
} as const;

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  outputDir: './test-results',
  use: {
    trace: 'retain-on-failure',
  },
  projects: engines.flatMap((browserName) =>
    Object.entries(sizes).map(([size, viewport]) => ({
      name: `${browserName}-${size}`,
      use: {
        browserName,
        viewport,
        // Allow file:// to load local CSS files for shared-css.spec.ts (Chromium only)
        launchOptions: browserName === 'chromium' ? {
          args: ['--allow-file-access-from-files'],
        } : undefined,
      },
    }))
  ),
  webServer: [
    fixtureHubServer,
    {
      command: 'npx http-server .. -p 9877 --cors -s -c-1',
      port: 9877,
      reuseExistingServer: !process.env.CI,
    },
  ],
});
