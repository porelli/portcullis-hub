/**
 * Settings → Sign-in (Plan 7a) in every project ({chromium, webkit,
 * firefox} × {phone 390×844, desktop 1440×900}) and both themes, against
 * the fixture Hub with hub-settings-signin-fixtures.ts' scenarios: the
 * section and its status line, a method switched off that blocks people
 * (Cancel focused, then Switch off anyway), the locked YubiKey touch
 * (Review Focus 2), a new template in the editor sheet (the live score and
 * sentence; full screen on a phone), who-it-blocks unknown and 40 long
 * (Review Focus 3 and 5), the limits out of bounds, a refusal and a failed
 * read, stopping an impersonation, hostile text (Review Focus 4) and an
 * impersonating admin (Review Focus 6). The helpers' guard fails any test
 * on a console error or CSP violation.
 */
import type { Locator, Page } from '@playwright/test';
import { allowFailedLoad, readRecorded } from './apps-fixtures';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, test } from './helpers';
import { isPhone, openSettings } from './hub-settings-fixtures';
import { expectReadOnly } from './plan5-fixtures';
import {
  EMPTY_GROUP,
  HOSTILE,
  LOAD_ERROR,
  RECORDED_SIGNIN,
  RECORDED_SIGNIN_VIEW,
  REFUSED_OFF,
  UNKNOWN_IMPACT,
  routeSignin,
} from './hub-settings-signin-fixtures';
import { LIMITS_WARNING, LOCK_WHY, MDS_WARNING, METRICS_WARNING, RECORDED_NOW } from '../apps/hub/test/fixtures/signin';

const root = (page: Page) => page.locator('#signin-root');
const status = (page: Page) => page.locator('[data-settings-status]');
const methodSwitch = (page: Page, id: string) => page.locator(`[data-signin-action="method"][data-method="${id}"]`);
const impact = (page: Page) => page.locator('[data-signin-impact]');
const editor = (page: Page) => page.locator('[data-signin-editor]');
const toast = (page: Page, text: string) => page.locator('[data-sonner-toast]').filter({ hasText: text });

/** /settings/?section=signin with the five cards drawn. */
async function openSignin(page: Page) {
  await openSettings(page, '?section=signin');
  await expect(root(page).locator('#methods')).toBeVisible();
  await expect(root(page).locator('#impersonation')).toBeVisible();
}

/** The element's box never scrolls sideways. */
async function expectFits(el: Locator) {
  const { sw, cw } = await el.evaluate((e) => ({ sw: e.scrollWidth, cw: e.clientWidth }));
  expect(sw, `scrollWidth ${sw} > clientWidth ${cw}`).toBeLessThanOrEqual(cw);
}

/** The innermost elements that reach past the page's right edge (what makes it scroll sideways). */
function overflowing(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const w = document.documentElement.clientWidth;
    const out: string[] = [];
    for (const e of document.querySelectorAll<HTMLElement>('#signin-root *')) {
      if (e.getBoundingClientRect().right <= w + 0.5) continue;
      // Inside a strip that scrolls on its own (the jump links on a phone): the page doesn't.
      let scroller = false;
      for (let a = e.parentElement; a && a.id !== 'signin-root'; a = a.parentElement) {
        if (['auto', 'scroll'].includes(getComputedStyle(a).overflowX)) scroller = true;
      }
      if (scroller) continue;
      if ([...e.children].some((c) => c.getBoundingClientRect().right > w + 0.5)) continue;
      const hooks = [...e.attributes].filter((a) => a.name.startsWith('data-')).map((a) => a.name).join(',');
      out.push(`${e.tagName.toLowerCase()}[${hooks}] "${(e.textContent || '').slice(0, 40)}"`);
    }
    return out;
  });
}

test('the Sign-in recorded fixtures match their data', () => {
  for (const [name, want] of Object.entries(RECORDED_SIGNIN)) expect(readRecorded(name), name).toEqual(want);
});

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    test('sign-in section', async ({ page }) => {
      await page.clock.setFixedTime(new Date(RECORDED_NOW));
      const routes = await routeSignin(page, 'base');
      await openSignin(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

      // The five cards in order, and the jump links to them.
      expect(await root(page).locator('section[id]').evaluateAll((s) => s.map((e) => e.id))).toEqual([
        'methods',
        'si-limits',
        'templates',
        'core-pages',
        'impersonation',
      ]);
      await expect(root(page).getByRole('navigation', { name: 'On this page' }).getByRole('link')).toHaveText([
        'Methods',
        'Limits',
        'Templates',
        'Core pages',
        'Signing in as someone else',
      ]);
      await expect(status(page)).toHaveText(
        '7 methods, 6 on · 6 templates, the default is Strong (4.0 / 5) · root is signed in as alice (26 min left)'
      );

      // What the recorded view draws.
      await expect(root(page).locator('[data-signin-method-row]')).toHaveCount(7);
      await expect(root(page).locator('[data-signin-mds]')).toHaveText(MDS_WARNING + ' Doctor →');
      await expect(root(page).locator('[data-signin-limits-warning]')).toHaveText(LIMITS_WARNING);
      await expect(root(page).locator('[data-signin-corewarn="metrics"]')).toHaveText(METRICS_WARNING);
      await expect(root(page).locator('[data-signin-core-row]')).toHaveCount(6);
      if (!isPhone(page)) await expect(root(page).locator('[data-signin-template-row]')).toHaveCount(6);
      const row = root(page).locator('[data-signin-imp-row="imp-1"]');
      await expect(row).toContainText('root is signed in as alice');
      await expect(row).toContainText('26 min left');
      await expect(row).toContainText("since 14:02 · reason “checking her quota” · until 14:32 (the Hub's time zone)");

      expect(routes.sent).toEqual([]);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('switch off a method that blocks people', async ({ page }) => {
      const routes = await routeSignin(page, 'blocked');
      await openSignin(page);
      const pw = methodSwitch(page, 'password');
      await expect(pw).toHaveAttribute('aria-checked', 'true');

      // The dialog names who it blocks, with Cancel focused; Cancel changes nothing.
      await pw.click();
      await expect(impact(page)).toBeVisible();
      await expect(impact(page)).toContainText('Switch off Password?');
      await expect(impact(page)).toContainText('3 people would no longer be able to sign in:');
      await expect(impact(page)).toContainText('Jellyfin: bob (password only) · dave (password only)');
      await expect(impact(page)).toContainText('Mealie: bob (password only) · erin (password only)');
      await expect(impact(page).locator('[data-signin-action="impact-cancel"]')).toBeFocused();
      await expectNoA11yViolations(page);
      await impact(page).locator('[data-signin-action="impact-cancel"]').click();
      await expect(impact(page)).toHaveCount(0);
      await expect(pw).toHaveAttribute('aria-checked', 'true');
      expect(routes.sent.map((s) => `${s.method} ${s.path}`)).toEqual(['POST /api/signin/impact']);

      // Again, and Switch off anyway: off, with the toast.
      await pw.click();
      await expect(impact(page)).toBeVisible();
      await impact(page).locator('[data-signin-action="impact-apply"]').click();
      await expect(pw).toHaveAttribute('aria-checked', 'false');
      await expect(toast(page, 'Password is switched off.')).toBeVisible();
      expect(routes.sent.map((s) => `${s.method} ${s.path}`)).toEqual([
        'POST /api/signin/impact',
        'POST /api/signin/impact',
        'PUT /api/signin/methods/password',
      ]);
      expect(routes.sent[1]!.body).toEqual({ method: 'password', on: false });
      expect(routes.sent[2]!.body).toEqual({ on: false });
      await expectNoHorizontalScroll(page);
    });

    test('locked method', async ({ page }) => {
      await routeSignin(page, 'base');
      await openSignin(page);
      const yk = methodSwitch(page, 'security_key');
      await expect(yk).toBeDisabled();
      await expect(yk).toHaveAttribute('aria-checked', 'true');
      const why = root(page).locator('[data-signin-method-row="security_key"] [data-locked="last_admin_method"]');
      await expect(why).toBeVisible();
      await expect(why).toHaveText(`Can't be switched off: ${LOCK_WHY}.`);
      await expect(yk).toHaveAccessibleDescription(new RegExp(LOCK_WHY));
      // On the page under it, never off the edge of a phone.
      const box = await why.boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
      await expectNoHorizontalScroll(page);
    });

    test('new template', async ({ page, pageErrors }) => {
      const routes = await routeSignin(page, 'base');
      await openSignin(page);
      await root(page).locator('[data-signin-action="new"]').click();
      const sheet = editor(page);
      await expect(sheet).toBeVisible();
      await expect(sheet.getByRole('heading', { name: 'New template' })).toBeVisible();
      await expect(sheet.locator('[data-signin-field="name"]')).toBeFocused();
      if (isPhone(page)) {
        // Full screen at 390 px.
        const box = await sheet.boundingBox();
        const vp = page.viewportSize()!;
        expect(Math.round(box!.width)).toBe(vp.width);
        expect(Math.round(box!.height)).toBe(vp.height);
      }

      // The recorded preview of the new rule.
      await expect(sheet.locator('[data-signin-score]')).toHaveText('2.0 / 5');
      await expect(sheet.locator('[data-signin-sentence]')).toHaveText('Any passkey (synced, device-bound or a YubiKey touch).');
      await sheet.locator('[data-signin-field="name"]').fill('Family plus');
      await expect(sheet.locator('[data-signin-field="id"]')).toHaveValue('family-plus');

      // Add a group: an empty group is the Hub's 400, said, and Save is off.
      await sheet.locator('[data-signin-tree] [data-signin-action="add-group"]').first().click();
      const group = sheet.locator('[data-signin-node][data-path="1"]');
      await expect(group).toBeVisible();
      await expect(sheet.locator('[data-signin-problem]')).toContainText(EMPTY_GROUP);
      await expect(sheet.locator('[data-signin-action="save"]')).toBeDisabled();

      // A chip in it: the score and the sentence follow.
      await group.locator('[data-signin-action="add-method"]').selectOption('password');
      await expect(group.locator('[data-signin-node][data-leaf]')).toHaveCount(1);
      await expect(sheet.locator('[data-signin-score]')).toHaveText('1.0 / 5');
      await expect(sheet.locator('[data-signin-sentence]')).toHaveText('Any of: a passkey, Password.');
      await expect(sheet.locator('[data-signin-problem]')).toHaveText('');
      await expect(group.locator('[data-signin-gscore]')).toHaveText('1.0');
      await expectFits(sheet);
      await expectNoA11yViolations(page);

      await sheet.locator('[data-signin-action="save"]').click();
      await expect(sheet).toHaveCount(0);
      await expect(toast(page, 'Template saved.')).toBeVisible();
      if (isPhone(page)) await root(page).getByRole('button', { name: /^Show \d+ more templates?$/ }).click();
      const added = root(page).locator('[data-signin-template-row="family-plus"]');
      await expect(added).toBeVisible();
      await expect(added).toContainText('Family plus');
      const post = routes.sent.find((s) => s.method === 'POST' && s.path === '/api/signin/templates');
      expect(post!.body).toEqual({
        id: 'family-plus',
        name: 'Family plus',
        rule: { op: 'any', items: ['family:passkey', { op: 'all', items: ['password'] }] },
      });
      await expectNoHorizontalScroll(page);
      allowFailedLoad(pageErrors, 400);
    });

    test('unknown: who it blocks is not known, applying is allowed', async ({ page }) => {
      const routes = await routeSignin(page, 'unknown');
      await openSignin(page);
      const def = root(page).locator('select[data-signin-action="default"]');
      await def.selectOption('passkey');
      await expect(impact(page)).toBeVisible();
      await expect(impact(page)).toContainText('Make Passkey the default?');
      await expect(impact(page)).toContainText(
        "Who this change blocks isn't known: " + UNKNOWN_IMPACT.unknown
      );
      await expect(impact(page)).toContainText('Applying it anyway is allowed.');
      await expect(impact(page).locator('[data-signin-action="impact-cancel"]')).toBeFocused();
      await impact(page).locator('[data-signin-action="impact-cancel"]').click();
      await expect(impact(page)).toHaveCount(0);
      await expect(def).toHaveValue('strong');
      expect(routes.sent.map((s) => s.path)).toEqual(['/api/signin/impact']);
      expect(routes.sent[0]!.body).toEqual({ default: 'passkey' });
    });

    test('long lists: 40 blocked', async ({ page }) => {
      await routeSignin(page, 'long-list');
      await openSignin(page);
      await methodSwitch(page, 'password').click();
      const dlg = impact(page);
      await expect(dlg).toBeVisible();
      await expect(dlg).toContainText('40 people would no longer be able to sign in:');
      const names = Array.from({ length: 12 }, (_, i) => `person${String(i + 1).padStart(2, '0')} (password only)`);
      await expect(dlg.locator('li')).toHaveText(['Jellyfin: ' + names.join(' · ') + ' · and 28 more']);
      await expect(dlg).not.toContainText('person13');
      // The dialog's own box: on a phone a bottom sheet that scrolls inside itself.
      const box = dlg;
      const vp = page.viewportSize()!;
      const b = (await box.boundingBox())!;
      expect(b.y + b.height).toBeLessThanOrEqual(vp.height + 1);
      if (isPhone(page)) {
        expect(Math.round(b.y + b.height)).toBe(vp.height);
        expect(Math.round(b.width)).toBe(vp.width);
        expect(await box.evaluate((e) => getComputedStyle(e).overflowY)).toBe('auto');
      }
      await expectFits(box);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      await dlg.locator('[data-signin-action="impact-cancel"]').click();
      await expect(dlg).toHaveCount(0);
    });

    test('limits out of bounds', async ({ page }) => {
      const routes = await routeSignin(page, 'base');
      await openSignin(page);
      const days = root(page).locator('[data-signin-limit="browser_cert_days"]');
      const save = root(page).locator('[data-signin-action="limits-save"]');
      await expect(days).toHaveValue('30');
      await expect(save).toBeDisabled();
      await days.fill('45');
      await expect(root(page).locator('#si-lim-browser_cert_days-err')).toHaveText(
        'Browser certificate lifetime must be a whole number from 1 to 30.'
      );
      await expect(days).toHaveAttribute('aria-invalid', 'true');
      await expect(save).toBeDisabled();
      // In bounds: Save limits sends the three numbers.
      await days.fill('14');
      await expect(root(page).locator('#si-lim-browser_cert_days-err')).toHaveText('');
      await expect(save).toBeEnabled();
      await save.click();
      await expect(toast(page, 'Limits saved.')).toBeVisible();
      expect(routes.sent.filter((s) => s.path === '/api/signin/limits').map((s) => s.body)).toEqual([
        { browser_cert_days: 14, browser_cert_max_active: 3, history_days: 365 },
      ]);
      await expect(save).toBeDisabled();
      await expectNoHorizontalScroll(page);
    });

    test('a refusal goes back to what the Hub holds', async ({ page, pageErrors }) => {
      await routeSignin(page, 'refused');
      await openSignin(page);
      const pw = methodSwitch(page, 'password');
      await pw.click();
      const err = root(page).locator('[data-signin-err="method:password"]');
      await expect(err).toHaveText(REFUSED_OFF);
      await expect(err).toHaveAttribute('role', 'alert');
      await expect(pw).toHaveAttribute('aria-checked', 'true');
      await expect(page.locator('[data-signin-impact]')).toHaveCount(0);
      allowFailedLoad(pageErrors, 409);
    });

    test('load error', async ({ page, pageErrors }) => {
      await routeSignin(page, 'load-error');
      await openSettings(page, '?section=signin');
      const alert = root(page).locator('[data-signin-load-error]');
      await expect(alert).toContainText(`Settings → Sign-in couldn't be loaded: 500 ${LOAD_ERROR}.`);
      await expect(alert.getByRole('button', { name: 'Try again' })).toBeVisible();
      // The impersonation card loads on its own.
      await expect(root(page).locator('[data-signin-imp-row="imp-1"]')).toBeVisible();
      await expectNoA11yViolations(page);
      allowFailedLoad(pageErrors, 500);
    });

    test('stop an impersonation', async ({ page }) => {
      await page.clock.setFixedTime(new Date(RECORDED_NOW));
      const routes = await routeSignin(page, 'base');
      await openSignin(page);
      const stop = root(page).locator('[data-signin-action="imp-stop"][data-user="alice"][data-admin="root"]');
      await stop.click();
      const dlg = page.locator('[data-signin-imp-stop]');
      await expect(dlg).toBeVisible();
      await expect(dlg).toContainText('Stop root signing in as alice?');
      await expect(dlg).toContainText('Their session as alice ends now; root is signed back in as themselves.');
      await expect(dlg.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await dlg.getByRole('button', { name: 'Stop', exact: true }).click();
      await expect(toast(page, 'root is no longer signed in as alice.')).toBeVisible();
      await expect(root(page).locator('[data-signin-imp-none]')).toBeVisible();
      await expect(root(page).locator('[data-signin-imp-row]')).toHaveCount(0);
      expect(routes.sent.map((s) => `${s.method} ${s.path}`)).toEqual(['POST /api/directory/users/alice/impersonation/stop']);
      await expect(status(page)).toHaveText('7 methods, 6 on · 6 templates, the default is Strong (4.0 / 5)');
      await expectNoHorizontalScroll(page);
    });

    test('hostile text', async ({ page }) => {
      await routeSignin(page, 'hostile');
      await openSignin(page);
      const H = (w: string) => w + ' ' + HOSTILE;
      await expect(root(page).locator('[data-signin-mds]')).toContainText(H('FIDO'));
      await expect(root(page).locator('[data-signin-limits-warning]')).toHaveText(H('Limits'));
      await expect(root(page).locator('[data-signin-corewarn="metrics"]')).toHaveText(H('Core warning'));
      await expect(root(page).locator('[data-signin-imp-row]')).toContainText(H('reason'));
      await expect(root(page).locator('[data-signin-method-row="security_key"]')).toContainText(H('YubiKey touch'));
      await methodSwitch(page, 'password').click();
      await expect(impact(page)).toContainText(H('user'));
      await expect(page.locator('img, [data-pwned]')).toHaveCount(0);
      expect(await page.evaluate(() => (window as { __pcPwned?: number }).__pcPwned)).toBeUndefined();
      await impact(page).locator('[data-signin-action="impact-cancel"]').click();
      await expect(impact(page)).toHaveCount(0);
      expect(await overflowing(page), 'elements past the right edge').toEqual([]);
      await expectNoHorizontalScroll(page);
    });

    test('impersonating', async ({ page }) => {
      const routes = await routeSignin(page, 'impersonating');
      await openSignin(page);
      await expect(page.locator('#pc-imp-banner')).toBeVisible();

      // Every switch and select, Save and Discard, New template… and Stop….
      const switches = root(page).getByRole('switch');
      // 7 methods, the templates (the first 4 on a phone), Adding a stronger method, signing in as someone else.
      expect(await switches.count()).toBe(isPhone(page) ? 13 : 15);
      for (const s of await switches.all()) await expectReadOnly(s);
      const selects = root(page).locator('select[data-signin-action="default"], select[data-signin-action="core"]');
      await expect(selects).toHaveCount(7);
      for (const s of await selects.all()) await expectReadOnly(s);
      await expectReadOnly(root(page).locator('[data-signin-action="limits-save"]'));
      await expectReadOnly(root(page).locator('[data-signin-limits-foot]').getByRole('button', { name: 'Discard' }));
      await expectReadOnly(root(page).locator('[data-signin-action="new"]'));
      await expectReadOnly(root(page).locator('[data-signin-action="imp-stop"]'));

      // Edit… still opens the editor, which asks for no preview (the Hub
      // refuses it while impersonating): the saved score and sentence show;
      // its Save and Delete are off.
      await root(page).locator('[data-signin-action="edit"][data-id="family"]').click();
      const sheet = editor(page);
      await expect(sheet).toBeVisible();
      const family = RECORDED_SIGNIN_VIEW.templates.find((t) => t.id === 'family')!;
      await expect(sheet.locator('[data-signin-score]')).toHaveText(
        Math.floor(family.score.tenths / 10) + '.' + (family.score.tenths % 10) + ' / 5'
      );
      await expect(sheet.locator('[data-signin-sentence]')).toHaveText(family.sentence);
      await expect(sheet.locator('[data-signin-affects]')).toHaveText(
        "Read-only while impersonating: who it affects shows when you're signed in as yourself."
      );
      await expect(sheet.locator('[data-signin-problem]')).toHaveText(family.problem ?? '');
      await expectReadOnly(sheet.locator('[data-signin-action="save"]'));
      await expectReadOnly(sheet.locator('[data-signin-action="delete"]'));
      // An edit asks for nothing either (past the preview's 300 ms).
      await sheet.locator('[data-signin-field="name"]').fill('Family easier');
      await page.waitForTimeout(600);
      await expect(sheet.locator('[data-signin-score]')).toHaveText(
        Math.floor(family.score.tenths / 10) + '.' + (family.score.tenths % 10) + ' / 5'
      );
      await sheet.locator('[data-signin-action="cancel"]').click();
      await expect(sheet).toHaveCount(0);

      // Nothing was sent: no preview, no write.
      expect(routes.sent).toEqual([]);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });
  });
}
