/**
 * Both shells (the Hub listener's and the people listener's) in every
 * project: they load with no console error and no CSP violation (the
 * helpers' guard), axe finds nothing in either theme, the logo arch takes
 * each theme's colour, the drawer works at phone size (the sidebar at
 * desktop size), the theme toggle switches
 * <html data-theme> and the choice survives a reload, and the
 * 60-character portal name and user never make the page scroll sideways.
 */
import type { Page } from '@playwright/test';
import { HUB_URL, LONG_EMAIL, LONG_PORTAL_NAME, PEOPLE_URL } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, settle, test } from './helpers';

const shells = [
  { name: 'hub', url: HUB_URL, item: 'Updates', path: '/updates/' },
  { name: 'people', url: PEOPLE_URL, item: 'Groups', path: '/groups/' },
] as const;

/** The shell is up: the session is loaded and the header shows the portal name. */
async function openShell(page: Page, url: string) {
  await page.goto(url);
  await expect(page.getByTestId('pc-session-loading')).toHaveCount(0);
  await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
  await settle(page);
}

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

for (const shell of shells) {
  test.describe(`${shell.name} shell`, () => {
    test('loads with the session, no errors and no CSP violations', async ({ page }) => {
      await openShell(page, shell.url);
      await expect(page.locator('header').getByText(LONG_EMAIL)).toBeVisible();
      await expect(page.locator('main')).toBeVisible();
    });

    for (const colorScheme of ['light', 'dark'] as const) {
      test(`axe finds no violations (${colorScheme} theme)`, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        await openShell(page, shell.url);
        await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
        await expectNoA11yViolations(page);
      });
    }

    // The arch is coloured by a class rule (fill: var(--arch)), which also
    // reaches a <symbol>/<use> copy; a presentation fill attribute does not.
    for (const [colorScheme, arch] of [
      ['light', 'rgb(23, 23, 23)'],
      ['dark', 'rgb(232, 237, 245)'],
    ] as const) {
      test(`the logo arch takes the ${colorScheme} theme's colour`, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        await openShell(page, shell.url);
        await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
        const mark = page.locator('header .pc-mark-arch');
        await expect(mark).toHaveCount(1);
        await expect(mark).toHaveCSS('fill', arch);
      });
    }

    test('navigation: the drawer at phone size, the sidebar at desktop size', async ({ page }) => {
      await openShell(page, shell.url);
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
      await openShell(page, shell.url);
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
      await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
      await expect(html).toHaveAttribute('data-theme', after);
      await expect(page.getByRole('button', { name: `Switch to ${before} theme` })).toBeVisible();
    });

    test('a 60-character portal name and user never scroll sideways', async ({ page }) => {
      expect(LONG_PORTAL_NAME).toHaveLength(60);
      expect(LONG_EMAIL).toHaveLength(60);
      await openShell(page, shell.url);
      await expectNoHorizontalScroll(page);
    });
  });
}
