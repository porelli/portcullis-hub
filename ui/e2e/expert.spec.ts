/**
 * The instance page's Expert tab (Plan 3c) in every project ({chromium,
 * webkit, firefox} × {phone 390×844, desktop 1440×900}) and both themes,
 * against the fixture Hub with the scenarios of settings-fixtures.ts:
 * the env-override table (a name the server refuses is refused inline
 * and nothing is sent; my_var and MY_VAR are PUT, ruling R40), Restart
 * app… (202 with its operation: the progress sheet on its id), the
 * container shell (its output as text, its colours readable in both
 * themes) and impersonation (Review Focus 6). The helpers' guard fails
 * any test on a console error or CSP violation.
 */
import type { Locator, Page } from '@playwright/test';
import { HUB_URL, LONG_PORTAL_NAME } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, test } from './helpers';
import { FAMILY, RESTART_OP_ID, SHELL_OUTPUT, routeSettings } from './settings-fixtures';

const READ_ONLY = 'Read-only while impersonating';
const RULE = ": names are A–Z, a–z, 0–9 and “_” (up to 128), and can't start with PORTCULLIS_.";

async function openExpert(page: Page) {
  await page.goto(new URL(`apps/instance/?id=${FAMILY}&tab=expert`, HUB_URL).href);
  await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
  await expect(page.locator('[data-ipane=expert]')).toBeVisible();
  await expect(page.locator('[data-env-row="PHP_MEMORY_LIMIT"]')).toBeVisible();
  await expect(page.locator('[data-x-override]')).toBeVisible();
}

/** The progress sheet (the dialog with the sheet's footer). */
const sheetOf = (page: Page) =>
  page.getByRole('dialog').filter({ has: page.locator('[data-opp-close], [data-opp-stop-cancel]') });

/** A write control: disabled, and described by a "Read-only while impersonating" line. */
async function expectReadOnly(control: Locator) {
  await expect(control).toBeDisabled();
  const ids = ((await control.getAttribute('aria-describedby')) || '').split(/\s+/).filter(Boolean);
  const reasons = await control.page().evaluate((list) => list.map((id) => document.getElementById(id)?.textContent || ''), ids);
  expect(reasons, 'the read-only reason it points at').toContain(READ_ONLY);
}

/** The WCAG contrast ratio of el's text against the first opaque background behind it. */
const textContrast = (el: Locator) =>
  el.evaluate((e) => {
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    const rgba = (css: string) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = '#000';
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data);
    };
    const lum = ([r, g, b]: number[]) => {
      const [R, G, B] = [r!, g!, b!].map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * R! + 0.7152 * G! + 0.0722 * B!;
    };
    let bg: number[] = rgba(getComputedStyle(document.body).backgroundColor);
    for (let n: Element | null = e; n; n = n.parentElement) {
      const v = getComputedStyle(n).backgroundColor;
      if (v && v !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(v)) {
        bg = rgba(v);
        break;
      }
    }
    const [a, b] = [lum(rgba(getComputedStyle(e).color)), lum(bg)].sort((x, y) => y - x);
    return (a! + 0.05) / (b! + 0.05);
  });

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    test('expert: a refused name sends nothing; my_var and MY_VAR are PUT', async ({ page }) => {
      const routes = await routeSettings(page, 'nextcloud');
      await openExpert(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(page.locator('[data-env-row]')).toHaveCount(7);
      // A Hub-set row says why it is locked.
      await expect(page.locator('[data-env-row="NEXTCLOUD_TRUSTED_DOMAINS"] [data-env-lock]')).toContainText(
        "set by the Hub — can't be overridden"
      );
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      const envWrites = () => routes.sent.filter((s) => s.path.includes('/env/'));
      const name = page.locator('[data-env-new-name]');
      const value = page.locator('[data-env-new-value]');
      const form = page.locator('[data-env-add-form]');

      // Names the server refuses: inline, and nothing is sent.
      await page.locator('[data-env-add-open]').click();
      await expect(name).toBeFocused();
      for (const bad of ['1X', 'A-B', 'PORTCULLIS_X']) {
        await name.fill(bad);
        await value.fill('1');
        await page.locator('[data-env-add]').click();
        await expect(form.getByRole('alert')).toHaveText(bad + RULE);
      }
      await name.fill('');
      await page.locator('[data-env-add]').click();
      await expect(form.getByRole('alert')).toHaveText('MY_VARIABLE' + RULE);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      expect(envWrites()).toEqual([]);

      // Lower case is the server's rule too (ruling R40): my_var, then MY_VAR.
      for (const [n, v] of [
        ['my_var', 'on'],
        ['MY_VAR', '42'],
      ] as const) {
        if (!(await form.isVisible())) await page.locator('[data-env-add-open]').click();
        await name.fill(n);
        await value.fill(v);
        await page.locator('[data-env-add]').click();
        await expect(page.locator('[data-env-msg]')).toHaveText(`${n} saved — the app restarts.`);
        await expect(form).toHaveCount(0);
      }
      expect(envWrites()).toEqual([
        { method: 'PUT', path: `/api/instances/${FAMILY}/env/my_var`, body: { value: 'on' } },
        { method: 'PUT', path: `/api/instances/${FAMILY}/env/MY_VAR`, body: { value: '42' } },
      ]);
      await expectNoHorizontalScroll(page);
    });

    test('expert: Restart app… asks, then the progress sheet follows its operation', async ({ page }) => {
      const routes = await routeSettings(page, 'nextcloud');
      await openExpert(page);
      await page.locator('[data-x-restart]').click();
      const ask = page.getByRole('dialog', { name: `Restart ${FAMILY}?` });
      await expect(ask).toContainText(`Restart ${FAMILY} (every container stops, the selected ones start again)?`);
      await expect(ask.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await expectNoA11yViolations(page);
      expect(routes.sent.filter((s) => s.path.includes('/restart/'))).toEqual([]);
      await ask.getByRole('button', { name: 'Restart' }).click();
      await expect
        .poll(() => routes.sent.filter((s) => s.path.includes('/restart/')))
        .toEqual([{ method: 'POST', path: `/api/templates/restart/${FAMILY}`, body: null }]);
      const sheet = sheetOf(page);
      await expect(sheet).toBeVisible();
      await expect(sheet).toContainText('Stop the containers');
      await expect
        .poll(() => page.evaluate(() => performance.getEntriesByType('resource').map((e) => e.name)))
        .toContainEqual(expect.stringContaining(`/api/instances/${FAMILY}/op?op_id=${RESTART_OP_ID}`));
      await expectNoHorizontalScroll(page);
    });

    test('expert: the container shell shows its output as text, readable in both themes', async ({ page }) => {
      const routes = await routeSettings(page, 'nextcloud');
      await openExpert(page);
      const out = page.locator('[data-x-term-out]');
      await expect(page.locator('[data-x-term-svc]')).toHaveValue('app');
      await page.locator('[data-x-term-cmd]').fill('uname -a');
      await page.locator('[data-x-term-cmd]').press('Enter');
      await expect(out).toContainText('app $ uname -a');
      await expect(out).toContainText(SHELL_OUTPUT.split('\n')[1]!);
      // The markup-looking line is its characters, never an element.
      await expect(out.locator('b')).toHaveCount(0);
      expect(routes.sent.filter((s) => s.path.includes('/exec/'))).toEqual([
        { method: 'POST', path: `/api/templates/exec/${FAMILY}`, body: { service: 'app', command: 'uname -a' } },
      ]);
      // The colours are the theme's: the output and the prompt at least 4.5:1 against the shell's background.
      expect(await textContrast(out)).toBeGreaterThanOrEqual(4.5);
      expect(await textContrast(out.locator('span').first())).toBeGreaterThanOrEqual(4.5);
      await expect(page.locator('[data-x-term-cmd]')).toHaveValue('');
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('impersonating: every write on the Expert tab is read-only, the tab still reads', async ({ page }) => {
      const routes = await routeSettings(page, 'impersonating');
      await openExpert(page);
      await expect(page.locator('#pc-imp-banner')).toBeVisible();

      // Review Focus 6: Override… / Save / Reset / Remove, Add, Save override, Restart app…, Run.
      await expectReadOnly(page.locator('[data-env-row="OVERWRITEPROTOCOL"] [data-env-override]'));
      await expectReadOnly(page.locator('[data-env-row="PHP_MEMORY_LIMIT"] [data-env-set]'));
      await expectReadOnly(page.locator('[data-env-row="PHP_MEMORY_LIMIT"] [data-env-reset]'));
      await expect(page.locator('[data-env-row="MY_DEBUG_FLAG"] [data-env-reset]')).toHaveText('Remove');
      await expectReadOnly(page.locator('[data-env-row="MY_DEBUG_FLAG"] [data-env-reset]'));
      await expectReadOnly(page.locator('[data-env-add-open]'));
      for (const input of await page.locator('[data-env-input]').all()) await expect(input).toBeDisabled();
      await expectReadOnly(page.locator('[data-x-save-override]'));
      await expectReadOnly(page.locator('[data-x-restart]'));
      await expect(page.locator('[data-x-override]')).toHaveAttribute('readonly', '');
      await expectReadOnly(page.getByRole('button', { name: 'Run', exact: true }));

      // The tab still reads: the rows, the layers and the files.
      await expect(page.locator('[data-env-row]')).toHaveCount(7);
      await expect(page.locator('[data-x-files]')).toContainText('templates/nextcloud/compose.yml');
      await expect(page.locator('[data-x-override]')).toHaveValue(/LOG_LEVEL: debug/);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      expect(routes.sent).toEqual([]);
    });
  });
}
