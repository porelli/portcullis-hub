/**
 * Task 6: Every shared class in three engines, two viewports and both color
 * schemes. Runs against the static preview page, using file:// for Chromium
 * (with --allow-file-access-from-files) and HTTP for WebKit/Firefox.
 */
import { test, expect, expectNoA11yViolations, expectNoHorizontalScroll } from './helpers';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const previewPath = resolve(__dirname, '../packages/tokens/preview/shared.html');
const fileURL = pathToFileURL(previewPath).href;
const httpURL = 'http://localhost:9877/packages/tokens/preview/shared.html';

// Use file:// for Chromium (with launch flag), HTTP for WebKit/Firefox
function getPreviewURL(browserName: string): string {
  return browserName === 'chromium' ? fileURL : httpURL;
}

for (const colorScheme of ['dark', 'light'] as const) {
  test.describe(`${colorScheme} scheme`, () => {
    test.use({ colorScheme });

    test('the preview has no a11y violations and no sideways scroll', async ({ page, browserName }) => {
      await page.goto(getPreviewURL(browserName));
      await expectNoA11yViolations(page);
      await expectNoHorizontalScroll(page);
    });

    test('touch targets', async ({ page, browserName }) => {
      // Only check at 390 phone viewport
      const viewport = page.viewportSize();
      if (!viewport || viewport.width !== 390) {
        test.skip();
        return;
      }

      await page.goto(getPreviewURL(browserName));

      // Every button, nav link, input, option and choice must be at least 44px tall
      const selectors = [
        '.pc-btn',
        '.pc-nav a',
        '.pc-input',
        '.pc-option',
        '.pc-choice',
      ];

      for (const selector of selectors) {
        const elements = await page.locator(selector).all();
        for (let i = 0; i < elements.length; i++) {
          const element = elements[i];
          if (!element) continue;
          const box = await element.boundingBox();
          if (!box) {
            throw new Error(`${selector}[${i}] is not visible`);
          }
          expect(box.height, `${selector}[${i}] height`).toBeGreaterThanOrEqual(44);
        }
      }
    });

    test('the brand truncates', async ({ page, browserName }) => {
      // Only check at 390 phone viewport
      const viewport = page.viewportSize();
      if (!viewport || viewport.width !== 390) {
        test.skip();
        return;
      }

      await page.goto(getPreviewURL(browserName));

      // Scroll to the long variant section
      const longVariant = page.locator('#long-variant');
      await longVariant.scrollIntoViewIfNeeded();

      // Find the long variant section's brand
      const longBrand = page.locator('#long-variant .pc-brand');
      const hasOverflow = await longBrand.evaluate((el) => el.scrollWidth > el.clientWidth);
      expect(hasOverflow, '.pc-brand should overflow').toBe(true);

      const textOverflow = await longBrand.evaluate((el) => getComputedStyle(el).textOverflow);
      expect(textOverflow).toBe('ellipsis');

      // Sign out button should be in viewport
      const signOut = page.locator('#pn-sign-out');
      const box = await signOut.boundingBox();
      expect(box, '#pn-sign-out should be visible').not.toBeNull();
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height).toBeLessThanOrEqual(viewport!.height);
    });

    test('focus ring', async ({ page, browserName }) => {
      await page.goto(getPreviewURL(browserName));

      // Tab to the first button
      const firstBtn = page.locator('.pc-btn').first();
      await firstBtn.focus();

      const outlineStyle = await firstBtn.evaluate((el) => getComputedStyle(el).outlineStyle);
      const outlineWidth = await firstBtn.evaluate((el) => getComputedStyle(el).outlineWidth);

      expect(outlineStyle).toBe('solid');
      expect(outlineWidth).toBe('2px');
    });

    test('light art', async ({ page, browserName }) => {
      if (colorScheme !== 'light') {
        test.skip();
        return;
      }

      await page.goto(getPreviewURL(browserName));

      const arch = page.locator('.pc-arch').first();
      const bgImage = await arch.evaluate((el) => getComputedStyle(el).backgroundImage);

      // Should contain a data: URI (the light arch)
      expect(bgImage).toContain('data:image/svg+xml');
      // The data URI should contain the light arch color (iron at 60%: #1c2738)
      // Can be URL-encoded as %231c2738 or base64-encoded
      const hasColor = /fill.*%231c2738/i.test(bgImage) || (() => {
        const base64Match = bgImage.match(/data:image\/svg\+xml;base64,([^)"']+)/);
        if (!base64Match || !base64Match[1]) return false;
        const decoded = Buffer.from(base64Match[1], 'base64').toString('utf-8');
        return /fill.*#1c2738/i.test(decoded);
      })();
      expect(hasColor, 'light arch color #1c2738 should be present').toBe(true);
    });

    test('full-page screenshot', async ({ page, browserName }, testInfo) => {
      await page.goto(getPreviewURL(browserName));
      const screenshot = await page.screenshot({ fullPage: true });
      await testInfo.attach(`screenshot-${colorScheme}`, {
        body: screenshot,
        contentType: 'image/png',
      });
    });
  });
}

test.describe('forced colors (chromium only)', () => {
  test.use({ colorScheme: 'dark', forcedColors: 'active' });

  test('alerts and primary buttons have borders', async ({ page, browserName }) => {
    if (browserName !== 'chromium') {
      test.skip();
      return;
    }

    await page.goto(getPreviewURL(browserName));

    // .pc-alert should have a non-zero border-top-width
    const alert = page.locator('.pc-alert').first();
    const alertBorderWidth = await alert.evaluate((el) => parseInt(getComputedStyle(el).borderTopWidth, 10));
    expect(alertBorderWidth, '.pc-alert border-top-width').toBeGreaterThan(0);

    // .pc-btn--primary should have a non-zero border-top-width
    const primaryBtn = page.locator('.pc-btn--primary').first();
    const btnBorderWidth = await primaryBtn.evaluate((el) => parseInt(getComputedStyle(el).borderTopWidth, 10));
    expect(btnBorderWidth, '.pc-btn--primary border-top-width').toBeGreaterThan(0);
  });
});
