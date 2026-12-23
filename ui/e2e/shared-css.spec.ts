/**
 * Task 6: Every shared class in three engines, two viewports and both color
 * schemes. Runs against the static preview page (file://), not the Hub.
 */
import { test, expect, expectNoA11yViolations, expectNoHorizontalScroll } from './helpers';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';
import { readFileSync } from 'node:fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const previewPath = resolve(__dirname, '../packages/tokens/preview/shared.html');
const previewURL = pathToFileURL(previewPath).href;
const baseCSSPath = resolve(__dirname, '../dist/shared/portcullis-base.css');

for (const colorScheme of ['dark', 'light'] as const) {
  test.describe(`${colorScheme} scheme`, () => {
    test.use({ colorScheme });

    test('the preview has no a11y violations and no sideways scroll', async ({ page }) => {
      await page.goto(previewURL);
      await expectNoA11yViolations(page, { preload: false });
      await expectNoHorizontalScroll(page);

      // The preview must have no style=, script or on* attributes
      const html = readFileSync(previewPath, 'utf-8');
      expect(html).not.toMatch(/<[^>]+\s+style\s*=/i);
      expect(html).not.toMatch(/<script/i);
      expect(html).not.toMatch(/<[^>]+\s+on\w+\s*=/i);
    });

    test('touch targets', async ({ page }) => {
      // Only check at 390 phone viewport
      const viewport = page.viewportSize();
      if (!viewport || viewport.width !== 390) {
        test.skip();
        return;
      }

      await page.goto(previewURL);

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
          expect(Math.round(box.height), `${selector}[${i}] height`).toBeGreaterThanOrEqual(44);
        }
      }
    });

    test('the brand truncates', async ({ page }) => {
      // Only check at 390 phone viewport
      const viewport = page.viewportSize();
      if (!viewport || viewport.width !== 390) {
        test.skip();
        return;
      }

      await page.goto(previewURL);

      // Scroll to the long variant section
      const longVariant = page.locator('#long-variant');
      await longVariant.scrollIntoViewIfNeeded();

      // The long-variant username must be exactly 40 characters
      const username = await page.locator('#long-variant .pc-who b').textContent();
      expect(username?.length, 'username length').toBe(40);

      // Find the long variant section's brand
      const longBrand = page.locator('#long-variant .pc-brand');
      const hasOverflow = await longBrand.evaluate((el) => el.scrollWidth > el.clientWidth);
      expect(hasOverflow, '.pc-brand should overflow').toBe(true);

      // text-overflow only acts on a block container's inline content: on a
      // flex box the text is an anonymous flex item and is hard-clipped.
      const brandStyle = await longBrand.evaluate((el) => {
        const s = getComputedStyle(el);
        return { display: s.display, textOverflow: s.textOverflow, overflowX: s.overflowX, whiteSpace: s.whiteSpace };
      });
      expect(brandStyle.textOverflow).toBe('ellipsis');
      expect(brandStyle.overflowX).toBe('hidden');
      expect(brandStyle.whiteSpace).toBe('nowrap');
      expect(brandStyle.display, '.pc-brand display').not.toMatch(/flex/);

      // The mark keeps its drawn size (it once shrank to 0x22).
      const mark = await page.locator('#long-variant .pc-brand .mark').boundingBox();
      expect(mark, 'mark box').not.toBeNull();
      expect(Math.round(mark!.width), 'mark width').toBe(22);
      expect(Math.round(mark!.height), 'mark height').toBe(22);

      // The ellipsis is painted: the brand looks different with
      // text-overflow: clip. (Clipped text looks the same either way.)
      const ellipsized = await longBrand.screenshot({ animations: 'disabled' });
      const clip = await page.addStyleTag({ content: '#long-variant .pc-brand { text-overflow: clip !important; }' });
      const clipped = await longBrand.screenshot({ animations: 'disabled' });
      await clip.evaluate((el) => (el as Element).remove());
      expect(ellipsized.equals(clipped), 'the ellipsis renders').toBe(false);

      // Sign out button must be fully inside the viewport (both vertically and horizontally)
      const signOut = page.locator('#pn-sign-out');
      const box = await signOut.boundingBox();
      expect(box, '#pn-sign-out should be visible').not.toBeNull();
      expect(box!.x, '#pn-sign-out x').toBeGreaterThanOrEqual(0);
      expect(box!.y, '#pn-sign-out y').toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, '#pn-sign-out right').toBeLessThanOrEqual(viewport!.width);
      expect(box!.y + box!.height, '#pn-sign-out bottom').toBeLessThanOrEqual(viewport!.height);

      // Assert the drawn wrap: brand and who on the first row, nav on its own row below
      const brandBox = await longBrand.boundingBox();
      const whoBox = await page.locator('#long-variant .pc-who').boundingBox();
      const navBox = await page.locator('#long-variant .pc-nav').boundingBox();
      expect(brandBox, 'brand box').not.toBeNull();
      expect(whoBox, 'who box').not.toBeNull();
      expect(navBox, 'nav box').not.toBeNull();

      // Brand and who should be on the same row (y within 15px tolerance)
      expect(Math.abs(brandBox!.y - whoBox!.y), 'brand and who on same row').toBeLessThanOrEqual(15);

      // Nav should be below both (at least 10px lower)
      expect(navBox!.y, 'nav below brand').toBeGreaterThan(brandBox!.y + 10);
      expect(navBox!.y, 'nav below who').toBeGreaterThan(whoBox!.y + 10);
    });

    test('focus ring', async ({ page, browserName }) => {
      await page.goto(previewURL);

      // Press Tab (or Alt+Tab for WebKit) until the first .pc-btn is focused (bounded loop)
      // WebKit's Tab moves only between form fields, not buttons or links
      const tabKey = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
      let attempts = 0;
      const maxAttempts = 100;
      while (attempts < maxAttempts) {
        await page.keyboard.press(tabKey);
        const activeElement = await page.evaluate(() => {
          const el = document.activeElement;
          return el?.classList.contains('pc-btn') ? true : false;
        });
        if (activeElement) break;
        attempts++;
      }

      expect(attempts, `should find .pc-btn within ${maxAttempts} ${tabKey} presses`).toBeLessThan(maxAttempts);

      // The focused element should be the first .pc-btn
      const focusedBtn = await page.evaluate(() => {
        const buttons = Array.from(document.querySelectorAll('.pc-btn'));
        const focused = document.activeElement;
        return buttons.indexOf(focused!) === 0;
      });
      expect(focusedBtn, 'focused element should be the first .pc-btn').toBe(true);

      // Check the focused element's outline
      const outlineStyle = await page.evaluate(() => {
        return getComputedStyle(document.activeElement!).outlineStyle;
      });
      const outlineWidth = await page.evaluate(() => {
        return getComputedStyle(document.activeElement!).outlineWidth;
      });

      expect(outlineStyle).toBe('solid');
      expect(outlineWidth).toBe('2px');
    });

    test('light art', async ({ page }) => {
      if (colorScheme !== 'light') {
        test.skip();
        return;
      }

      await page.goto(previewURL);

      const arch = page.locator('.pc-arch').first();
      const bgImage = await arch.evaluate((el) => getComputedStyle(el).backgroundImage);

      // Should contain a data: URI (the light arch)
      expect(bgImage).toContain('data:image/svg+xml');

      // Read the expected data URI from the built CSS
      const baseCSS = readFileSync(baseCSSPath, 'utf-8');
      const archLightMatch = baseCSS.match(/--pc-art-light:\s*url\(([^)]+)\)/);
      expect(archLightMatch, 'should find --pc-art-light in base.css').not.toBeNull();

      // The computed background-image should match the arch-light data URI
      const expectedDataURI = archLightMatch![1];
      expect(bgImage).toContain(expectedDataURI);
    });

    test('full-page screenshot', async ({ page }, testInfo) => {
      await page.goto(previewURL);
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

    await page.goto(previewURL);

    // .pc-alert should have a non-zero border-top-width
    const alert = page.locator('.pc-alert').first();
    const alertBorderWidth = await alert.evaluate((el) => parseFloat(getComputedStyle(el).borderTopWidth));
    expect(alertBorderWidth, '.pc-alert border-top-width').toBeGreaterThan(0);

    // .pc-btn--primary should have a non-zero border-top-width
    const primaryBtn = page.locator('.pc-btn--primary').first();
    const btnBorderWidth = await primaryBtn.evaluate((el) => parseFloat(getComputedStyle(el).borderTopWidth));
    expect(btnBorderWidth, '.pc-btn--primary border-top-width').toBeGreaterThan(0);

    // .pc-input should have a border or outline
    const input = page.locator('.pc-input').first();
    const inputBorderWidth = await input.evaluate((el) => {
      const style = getComputedStyle(el);
      return parseFloat(style.borderTopWidth) + parseFloat(style.outlineWidth);
    });
    expect(inputBorderWidth, '.pc-input border or outline width').toBeGreaterThan(0);

    // .pc-nav a[aria-current=page] should have a border or outline
    const navCurrent = page.locator('.pc-nav a[aria-current=page]').first();
    const navBorderWidth = await navCurrent.evaluate((el) => {
      const style = getComputedStyle(el);
      return parseFloat(style.borderTopWidth) + parseFloat(style.outlineWidth);
    });
    expect(navBorderWidth, '.pc-nav a[aria-current=page] border or outline width').toBeGreaterThan(0);

    // .pc-imp should have a border-top-width
    const imp = page.locator('.pc-imp').first();
    const impBorderWidth = await imp.evaluate((el) => parseFloat(getComputedStyle(el).borderTopWidth));
    expect(impBorderWidth, '.pc-imp border-top-width').toBeGreaterThan(0);
  });
});
