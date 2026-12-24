/**
 * The Live page (Plan 5) in every project ({chromium, webkit, firefox} ×
 * {phone 390×844, desktop 1440×900}) and both themes, against the fixture
 * Hub with the scenarios of plan5-fixtures.ts: the strip and every
 * section, the quiet apps' <details> kept open (and focused) across the
 * 10 s poll (advanced with page.clock), the doctor's running scan with its
 * Open link, a failed refresh (a proxy's 502) keeping the last answer with
 * the note, the old #live, and impersonation across the three Plan 5 pages:
 * every write read-only with its reason, the reads still working. The
 * helpers' guard fails any test on a console error or CSP violation.
 */
import type { Page } from '@playwright/test';
import { allowFailedLoad } from './apps-fixtures';
import { HUB_URL, LONG_PORTAL_NAME } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, settle, test } from './helpers';
import {
  FP_DISK,
  FP_HA,
  FP_HOSTNET,
  FP_LEAVER,
  FP_ROOTS,
  IMP_ID,
  expectReadOnly,
  openPage,
  routePlan5,
  tapSlice,
} from './plan5-fixtures';

const SECTIONS = ['strip', 'imp', 'people', 'ops', 'apps', 'signins'];
const openLive = async (page: Page) => {
  await openPage(page, 'live/', '#live-root', 'Live');
  await expect(page.locator('[data-live-strip]')).toBeVisible();
};

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    test('live page', async ({ page, pageErrors }) => {
      await page.clock.install();
      const routes = await routePlan5(page, 'idle');
      await openLive(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

      // The strip and the sections, as live.html draws them.
      await expect(page.locator('[data-live-head]')).toContainText('refreshed every 10 s while this page is shown');
      await expect(page.locator('[data-live-strip] > div')).toHaveCount(6);
      await expect(page.locator('[data-live-strip]')).toContainText('Failed sign-ins (1 h)');
      for (const k of SECTIONS) await expect(page.locator(`[data-live-sec="${k}"]`)).toBeVisible();
      await expect(page.locator(`[data-live-imp-row="${IMP_ID}"]`)).toContainText('checking her calendar sync');
      await expect(page.locator('[data-live-op-row=nextcloud-family]')).toContainText('step 3 of 7: Pulling images');
      await expect(page.locator('[data-live-op=nextcloud-family]')).toHaveText('Show progress');
      await expect(page.locator('[data-live-op-row=_usage]').getByRole('link', { name: 'Open' })).toHaveAttribute(
        'href',
        '/usage/?view=storage'
      );
      await expect(page.locator('[data-live-apps] [data-live-app]')).toHaveCount(4);
      await expect(page.locator('[data-live-partial]')).toBeVisible();
      await expect(page.locator('[data-live-signins] [data-live-removed]')).toHaveCount(1);
      await expect(page.locator('[data-live-signins] [data-live-unresolved]')).toHaveCount(1);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // The quiet apps: opened from the keyboard, still open (and focused) after a poll.
      const quiet = page.locator('[data-live-details=quiet]');
      const summary = quiet.locator('summary');
      await expect(summary).toContainText('Show quiet apps (9)');
      await summary.focus();
      await page.keyboard.press('Enter');
      await expect(quiet).toHaveAttribute('open', '');
      await expect(quiet.locator('[data-live-quiet] [data-live-app]')).toHaveCount(9);
      const reads = routes.reads('/api/live');
      await page.clock.fastForward(11_000);
      await expect.poll(() => routes.reads('/api/live')).toBeGreaterThan(reads);
      await settle(page);
      await expect(quiet).toHaveAttribute('open', '');
      await expect(summary).toBeFocused();
      await expect(quiet.locator('[data-live-quiet] [data-live-app]')).toHaveCount(9);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // The doctor's scan running (scanning): listed, Open goes to the Doctor.
      const next = async (scenario: Parameters<typeof routePlan5>[1]) => {
        await settle(page);
        await page.unrouteAll({ behavior: 'ignoreErrors' });
        return routePlan5(page, scenario);
      };
      await next('scanning');
      await openLive(page);
      const scan = page.locator('[data-live-op-row=_doctor]');
      await expect(scan).toContainText('step 5 of 12');
      await expect(scan.getByRole('link', { name: 'Open' })).toHaveAttribute('href', '/doctor/');

      // A refresh that fails (a proxy's 502): the sections stay, with the note.
      const bad = await next('live-502');
      await openLive(page);
      await expect(page.locator('[data-live-error]')).toBeEmpty();
      await page.clock.fastForward(11_000);
      await expect.poll(() => bad.reads('/api/live')).toBeGreaterThan(1);
      // The failed read's one retry (a second later) fails too: then the note.
      const note = page.locator('[data-live-error]');
      await expect
        .poll(async () => {
          await page.clock.fastForward(1_000);
          return (await note.textContent()) ?? '';
        })
        .toContain('502 Bad Gateway');
      await expect(note).toContainText('The page couldn’t be refreshed: 502 Bad Gateway (showing the last answer, from');
      for (const k of SECTIONS) await expect(page.locator(`[data-live-sec="${k}"]`)).toBeVisible();
      await expect(page.locator('[data-live-apps] [data-live-app]')).toHaveCount(4);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      allowFailedLoad(pageErrors, 502);

      // The old #live lands on /live/.
      await next('idle');
      await page.goto(HUB_URL);
      await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
      await settle(page);
      await page.goto(`${HUB_URL}#live`);
      await page.waitForURL(`${HUB_URL}live/`);
      await expect(page.locator('#live-root h1')).toHaveText('Live');
    });

    test('impersonating', async ({ page }) => {
      const routes = await routePlan5(page, 'impersonating');

      // The Doctor: every fix, Dismiss, Mute…, Unmute and Run disk checks are read-only; the chips and Explain work.
      await openPage(page, 'doctor/', '#doctor-root', 'Doctor');
      await expect(page.locator('#pc-imp-banner')).toBeVisible();
      await expectReadOnly(page.locator('[data-dr-scan]'));
      await expectReadOnly(page.locator(`[data-dr-fp="${FP_HOSTNET}"] [data-dr-fix=rebind_port]`));
      await expectReadOnly(page.locator(`[data-dr-fp="${FP_ROOTS}"] [data-dr-fix=manage_as_folder]`));
      await expectReadOnly(page.locator(`[data-dr-fp="${FP_LEAVER}"] [data-dr-dismiss]`));
      for (const fp of [FP_DISK, FP_HOSTNET, FP_ROOTS, FP_LEAVER]) {
        await expectReadOnly(page.locator(`[data-dr-fp="${fp}"] [data-dr-mute]`));
      }
      await page.locator('#doctor-root [data-dr-sev=muted] summary').click();
      await expectReadOnly(page.locator(`[data-dr-fp="${FP_HA}"] [data-dr-unmute]`));
      await expect(page.locator('[data-dr-panel][data-dr-open]')).toHaveCount(0);
      await page.locator('[data-dr-chip=problem]').click();
      await expect(page.locator('#doctor-root [data-dr-fp]')).toHaveCount(1);
      await page.locator(`[data-dr-fp="${FP_DISK}"] [data-dr-explain]`).click();
      await expect(page.locator(`[data-dr-fp="${FP_DISK}"] [data-dr-steps]`)).toBeVisible();
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // Usage: Measure now and each app's Measure are read-only; Share still drills.
      await settle(page);
      await openPage(page, 'usage/', '#usage-root', 'Usage');
      const memory = page.locator('[data-share-card]').filter({ has: page.locator('figcaption', { hasText: 'Memory' }) });
      const slice = memory.locator('path[data-share-app=immich]');
      await tapSlice(slice);
      await tapSlice(slice);
      await expect(page.locator('[data-share]')).toContainText('Immich by container');
      await page.locator('[data-share-back]').click();
      await page.locator('[data-usage-view=storage]').click();
      await expectReadOnly(page.locator('[data-usage-measure=""]'));
      for (const id of ['immich', 'nextcloud-family', 'jellyfin']) {
        await expectReadOnly(page.locator(`[data-usage-measure="${id}"]`));
      }
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // Live: the sections read; the update's sheet opens, its Stop read-only.
      await settle(page);
      await openLive(page);
      await expect(page.locator('[data-live-op-row=nextcloud-family]')).toContainText('Pulling images');
      await page.locator('[data-live-op=nextcloud-family]').click();
      const sheet = page.locator('#op-panel');
      await expect(sheet).toBeVisible();
      await expectReadOnly(sheet.locator('[data-opp-stop]'));
      await sheet.locator('[data-opp-close]').click();
      await expect(sheet).toHaveCount(0);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // Nothing was written.
      expect(routes.sent).toEqual([]);
    });
  });
}
