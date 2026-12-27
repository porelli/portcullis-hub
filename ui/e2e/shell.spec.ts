/**
 * Both shells (the Hub listener's and the people listener's) in every
 * project: they load with no console error and no CSP violation (the
 * helpers' guard), axe finds nothing in either theme, the logo arch takes
 * each theme's colour (inline, and through a <symbol>/<use> copy), the
 * drawer works at phone size (the sidebar at desktop size), the theme
 * toggle switches <html data-theme> and the choice survives a reload, and the
 * 60-character portal name and user never make the page scroll sideways.
 */
import type { Page } from '@playwright/test';
import { inflateSync } from 'node:zlib';
import { routeApps } from './apps-fixtures';
import { HUB_HEADER, HUB_URL, LONG_EMAIL, LONG_PORTAL_NAME, PEOPLE_URL } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, settle, test } from './helpers';

const shells = [
  // The Hub header is "Hub · <domain>" (Plan 11 Task 4); the 60-character portal name is the confirm page's.
  { name: 'hub', url: HUB_URL, item: 'Updates', path: '/updates/', title: HUB_HEADER },
  // The people header is "People · <domain>" (Plan 9.0), not the portal name.
  { name: 'people', url: PEOPLE_URL, item: 'Groups', path: '/groups/', title: 'People · example.org' },
] as const;

/**
 * The [r, g, b] of one CSS pixel, from a 1x1 PNG screenshot. With a single
 * pixel every PNG filter reduces to the raw bytes, so no decoder is needed.
 */
async function pixelAt(page: Page, x: number, y: number): Promise<number[]> {
  const png = await page.screenshot({ clip: { x, y, width: 1, height: 1 }, scale: 'css' });
  const idat: Buffer[] = [];
  for (let at = 8; at < png.length;) {
    const len = png.readUInt32BE(at);
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') idat.push(png.subarray(at + 8, at + 8 + len));
    at += 12 + len;
  }
  expect(png.readUInt32BE(16), 'screenshot width').toBe(1);
  expect(png.readUInt8(24), 'bit depth').toBe(8);
  const raw = inflateSync(Buffer.concat(idat));
  return [...raw.subarray(1, 4)]; // byte 0 = filter type
}

/**
 * A mark drawn through <symbol>/<use> (as the Plan 3 mockups do): a square
 * arch shape at the top-left corner, above everything else.
 */
async function injectUseMark(page: Page) {
  await page.evaluate(() => {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('id', 'pc-use-probe');
    svg.setAttribute('viewBox', '0 0 32 32');
    svg.setAttribute('width', '40');
    svg.setAttribute('height', '40');
    svg.setAttribute('style', 'position:fixed;left:0;top:0;z-index:2147483647');
    const symbol = document.createElementNS(ns, 'symbol');
    symbol.setAttribute('id', 'pc-use-probe-mark');
    symbol.setAttribute('viewBox', '0 0 32 32');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('class', 'pc-mark-arch');
    path.setAttribute('d', 'M0 0h32v32H0z');
    symbol.append(path);
    const use = document.createElementNS(ns, 'use');
    use.setAttribute('href', '#pc-use-probe-mark');
    use.setAttribute('width', '32');
    use.setAttribute('height', '32');
    svg.append(symbol, use);
    document.body.append(svg);
  });
}

/**
 * The shell is up: the session is loaded and the header shows its title (the
 * Hub's: the portal name). The Hub's / opens Apps (as the old Hub did), so
 * its shell is checked there, the Apps API routed (apps-fixtures' idle).
 */
async function openShell(page: Page, shell: (typeof shells)[number]) {
  if (shell.name === 'hub') {
    await routeApps(page, 'idle');
    await page.goto(shell.url);
    await page.waitForURL(`${HUB_URL}apps/`);
  } else {
    await page.goto(shell.url);
  }
  await expect(page.getByTestId('pc-session-loading')).toHaveCount(0);
  await expect(page.locator('header').getByText(shell.title)).toBeVisible();
  await settle(page);
}

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

for (const shell of shells) {
  test.describe(`${shell.name} shell`, () => {
    test('loads with the session, no errors and no CSP violations', async ({ page }) => {
      await openShell(page, shell);
      await expect(page.locator('header').getByText(LONG_EMAIL)).toBeVisible();
      await expect(page.locator('main')).toBeVisible();
    });

    for (const colorScheme of ['light', 'dark'] as const) {
      test(`axe finds no violations (${colorScheme} theme)`, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        await openShell(page, shell);
        await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
        await expectNoA11yViolations(page);
      });
    }

    // The arch is coloured by a class rule (fill: var(--arch)), which also
    // reaches a <symbol>/<use> copy of the shape.
    for (const [colorScheme, arch] of [
      ['light', 'rgb(23, 23, 23)'],
      ['dark', 'rgb(232, 237, 245)'],
    ] as const) {
      test(`the logo arch takes the ${colorScheme} theme's colour`, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        await openShell(page, shell);
        await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
        const mark = page.locator('header .pc-mark-arch');
        await expect(mark).toHaveCount(1);
        await expect(mark).toHaveCSS('fill', arch);
      });

      test(`a <symbol>/<use> copy of the arch takes the ${colorScheme} theme's colour`, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        await openShell(page, shell);
        await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
        await injectUseMark(page);
        // The clone lives in the <use> element's closed shadow tree, so its
        // computed style is out of reach: read the painted pixel instead.
        const want = arch.match(/\d+/g)!.map(Number);
        const got = await pixelAt(page, 20, 20);
        for (const [i, v] of got.entries()) expect(Math.abs(v - want[i]!), `${got} vs ${want}`).toBeLessThanOrEqual(2);
      });
    }

    test('navigation: the drawer at phone size, the sidebar at desktop size', async ({ page }) => {
      await openShell(page, shell);
      const open = page.getByRole('button', { name: 'Open navigation' });
      if (isPhone(page)) {
        await expect(page.locator('#pc-sidebar')).toBeHidden();
        await open.click();
        const drawer = page.getByRole('dialog', { name: 'Navigation' });
        await expect(drawer).toBeVisible();
        await expectNoA11yViolations(page);
        await settle(page);
        await drawer.getByRole('link', { name: shell.item }).click();
        await expect(drawer).toBeHidden();
        await expect(page).toHaveURL(new URL(shell.path, shell.url).href);
        await expect(open).toBeVisible();
      } else {
        await expect(open).toHaveCount(0);
        const sidebar = page.locator('#pc-sidebar');
        await expect(sidebar).toBeVisible();
        await settle(page);
        await sidebar.getByRole('link', { name: shell.item }).click();
        await expect(page).toHaveURL(new URL(shell.path, shell.url).href);
        await expect(sidebar.getByRole('link', { name: shell.item })).toHaveAttribute('aria-current', 'page');
      }
    });

    test('the theme toggle switches data-theme and persists across a reload', async ({ page }) => {
      await openShell(page, shell);
      const html = page.locator('html');
      const before = await html.getAttribute('data-theme');
      expect(before === 'light' || before === 'dark', `data-theme ${before}`).toBe(true);
      const after = before === 'dark' ? 'light' : 'dark';
      await page.getByRole('button', { name: `Switch to ${after} theme` }).click();
      await expect(html).toHaveAttribute('data-theme', after);
      await settle(page);
      await page.reload();
      // /theme-init.js sets it before paint; still so once the shell is up.
      await expect(html).toHaveAttribute('data-theme', after);
      await expect(page.locator('header').getByText(shell.title)).toBeVisible();
      await expect(html).toHaveAttribute('data-theme', after);
      await expect(page.getByRole('button', { name: `Switch to ${before} theme` })).toBeVisible();
    });

    test('a 60-character portal name and user never scroll sideways', async ({ page }) => {
      expect(LONG_PORTAL_NAME).toHaveLength(60);
      expect(LONG_EMAIL).toHaveLength(60);
      await openShell(page, shell);
      await expectNoHorizontalScroll(page);
    });
  });
}
