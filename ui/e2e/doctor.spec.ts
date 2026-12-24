/**
 * The Doctor page (Plan 5) in every project ({chromium, webkit, firefox} ×
 * {phone 390×844, desktop 1440×900}) and both themes, against the fixture
 * Hub with the scenarios of plan5-fixtures.ts: the page's groups, the
 * sidebar's grey 3 and red 1, the severity chips, Explain, the disk scan
 * with its progress and result, Rebind… (an address, Preview, the downtime
 * callout, Apply, the step progress, Run the doctor again), a refused
 * apply (409: Preview again), a link to one finding (?fp=&fix=: rung, its
 * panel open) and the old #doctor, Dismiss's styled confirm (Cancel
 * focused) and Mute's required reason. The helpers' guard fails any test
 * on a console error or CSP violation.
 */
import type { Locator, Page } from '@playwright/test';
import { allowFailedLoad, readRecorded } from './apps-fixtures';
import { HUB_URL, LONG_PORTAL_NAME } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, settle, test } from './helpers';
import {
  FP_BACKUP,
  FP_DISK,
  FP_HA,
  FP_HOSTNET,
  FP_LEAVER,
  FP_ROOTS,
  FP_SERVER_BACKUP,
  LEAVER,
  MUTE_REASON,
  PLAN_CONFLICT,
  REBIND_ADDRESS,
  RECORDED_PLAN5,
  isPhone,
  openPage,
  routePlan5,
} from './plan5-fixtures';

const openDoctor = async (page: Page, query = '') => {
  await openPage(page, `doctor/${query}`, '#doctor-root', 'Doctor');
  await expect(page.locator('[data-dr-chips]')).toBeVisible();
};
const card = (page: Page, fp: string) => page.locator(`[data-dr-fp="${fp}"]`);
const sev = (page: Page, s: string) => page.locator(`#doctor-root [data-dr-sev="${s}"]`);

/** Rebind… on Immich's card, an address typed, previewed: the panel. */
async function previewRebind(page: Page): Promise<Locator> {
  await card(page, FP_HOSTNET).locator('[data-dr-fix=rebind_port]').click();
  const fix = card(page, FP_HOSTNET).locator('[data-dr-fixkind=rebind_port]');
  await expect(fix).toBeVisible();
  const address = fix.locator('[data-dr-param=address]');
  await expect(address).toBeFocused();
  await expect(fix.locator('[data-dr-apply]')).toBeDisabled();
  await address.fill(REBIND_ADDRESS);
  await fix.locator('[data-dr-preview]').click();
  await expect(fix.locator('[data-dr-lines] li')).toHaveCount(3);
  await expect(fix.locator('[data-dr-downtime]')).toHaveText('Downtime: immich stopped for about 15 s, then started.');
  await expect(fix.locator('[data-dr-apply]')).toBeEnabled();
  return fix;
}

const PREVIEW = {
  method: 'POST',
  path: `/api/doctor/findings/${FP_HOSTNET}/preview`,
  body: { params: { fix: 'rebind_port', address: REBIND_ADDRESS } },
};
const APPLY = {
  method: 'POST',
  path: `/api/doctor/findings/${FP_HOSTNET}/apply`,
  body: { plan_hash: 'h-rebind', params: { fix: 'rebind_port', address: REBIND_ADDRESS } },
};

test('the Plan 5 recorded fixtures match their data', () => {
  for (const [name, want] of Object.entries(RECORDED_PLAN5)) expect(readRecorded(name), name).toEqual(want);
});

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    test('doctor page', async ({ page }) => {
      const routes = await routePlan5(page, 'idle');
      await openDoctor(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

      // The sidebar's counts: grey 3 warnings, red 1 problem.
      if (isPhone(page)) await page.getByRole('button', { name: 'Open navigation' }).click();
      const tab = page.locator(isPhone(page) ? '#pc-nav-drawer #doctor-tab' : '#pc-sidebar #doctor-tab');
      await expect(tab.locator('[data-badge=warning] [aria-hidden=true]')).toHaveText('3');
      await expect(tab.locator('[data-badge=warning]')).toHaveAttribute('title', '3 warnings');
      await expect(tab.locator('[data-badge=problem] [aria-hidden=true]')).toHaveText('1');
      await expect(tab.locator('[data-badge=problem]')).toHaveAttribute('title', '1 problem');
      if (isPhone(page)) await page.keyboard.press('Escape');

      // The groups: 1 problem, 3 warnings, 2 notes, the muted one folded.
      await expect(sev(page, 'problem').locator('[data-dr-fp]')).toHaveCount(1);
      await expect(sev(page, 'warning').locator('[data-dr-fp]')).toHaveCount(3);
      await expect(sev(page, 'info').locator('[data-dr-fp]')).toHaveCount(2);
      const fold = sev(page, 'muted');
      await expect(fold).not.toHaveAttribute('open', '');
      await expect(fold.locator('summary')).toHaveText('Muted (1)');
      await expect(card(page, FP_DISK).locator('[data-dr-facts]')).toContainText('Folders: Family photos');
      await expect(page.locator('[data-dr-last]')).toContainText('Last disk scan:');
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // The chips filter: problems only, then notes only, then all again.
      const chip = (k: string) => page.locator(`[data-dr-chip="${k}"]`);
      await chip('problem').click();
      await expect(chip('problem')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('#doctor-root [data-dr-fp]')).toHaveCount(1);
      await expect(card(page, FP_DISK)).toBeVisible();
      await chip('info').click();
      await expect(page.locator('#doctor-root [data-dr-fp]')).toHaveCount(2);
      await expect(card(page, FP_ROOTS)).toBeVisible();
      await expect(card(page, FP_LEAVER)).toBeVisible();
      await chip('all').click();
      await expect(page.locator('#doctor-root [data-dr-sev=warning] [data-dr-fp]')).toHaveCount(3);
      for (const fp of [FP_BACKUP, FP_SERVER_BACKUP, FP_HOSTNET]) await expect(card(page, fp)).toBeVisible();

      // Explain opens the disk's steps.
      const explain = card(page, FP_DISK).locator('[data-dr-explain]');
      const steps = card(page, FP_DISK).locator('[data-dr-steps]');
      await expect(steps).toBeHidden();
      await explain.click();
      await expect(explain).toHaveAttribute('aria-expanded', 'true');
      await expect(steps.locator('li')).toHaveCount(3);
      await expect(steps).toBeVisible();
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // Run disk checks: the progress in the status line, then the numeric result.
      await page.locator('[data-dr-scan]').click();
      await expect(page.locator('header [data-dr-progress]')).toContainText('5 of 12 done');
      await expect(page.locator('[data-dr-scan]')).toBeDisabled();
      routes.finish();
      const result = page.locator('[data-dr-scan-result]');
      await expect(result).toContainText("Disk checks done: 11 of 12 scanned, 1 skipped (/mnt/usb isn't mounted).");
      await expect(result).toContainText('/srv/family-photos was read in part (the time limit).');
      await expect(page.locator('[data-dr-scan]')).toBeEnabled();
      await expectNoHorizontalScroll(page);
      expect(routes.sent).toEqual([{ method: 'POST', path: '/api/doctor/scan', body: {} }]);
    });

    test('doctor fix', async ({ page, pageErrors }) => {
      const routes = await routePlan5(page, 'fix-rebind');
      await openDoctor(page);
      const fix = await previewRebind(page);
      await expect(fix.locator('[data-dr-lines]')).toContainText('Bind Immich');
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // Apply: the step progress, then Done and Run the doctor again.
      await fix.locator('[data-dr-apply]').click();
      await expect(fix.locator('[data-dr-progress]')).toContainText('step 2 of 3: restarting immich');
      await expect(fix.locator('[data-dr-cancel]')).toBeDisabled();
      routes.finish();
      await expect(fix.locator('[data-dr-op]')).toContainText('Done in');
      const again = fix.locator('[data-dr-reload]');
      await expect(again).toHaveText('Run the doctor again');
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      // The report no longer has it: Run the doctor again closes the kept card.
      await again.click();
      await expect(card(page, FP_HOSTNET)).toHaveCount(0);
      await expect(sev(page, 'warning').locator('[data-dr-fp]')).toHaveCount(2);
      expect(routes.sent).toEqual([PREVIEW, APPLY]);

      // A refused apply (409): the setup changed since the preview, Preview again.
      await settle(page);
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      const refused = await routePlan5(page, 'fix-409');
      await openDoctor(page);
      const fix2 = await previewRebind(page);
      await fix2.locator('[data-dr-apply]').click();
      const op = fix2.locator('[data-dr-op]');
      await expect(op.getByRole('alert')).toContainText(PLAN_CONFLICT);
      await expect(op).toContainText('The setup changed since the preview. Nothing was changed.');
      await expect(fix2.locator('[data-dr-apply]')).toBeDisabled();
      const previewAgain = fix2.getByRole('button', { name: 'Preview again' });
      await expect(previewAgain).toBeVisible();
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      await previewAgain.click();
      await expect(fix2.locator('[data-dr-lines] li')).toHaveCount(3);
      await expect(fix2.locator('[data-dr-apply]')).toBeEnabled();
      expect(refused.sent).toEqual([PREVIEW, APPLY, PREVIEW]);
      allowFailedLoad(pageErrors, 409);
    });

    test('doctor link', async ({ page }) => {
      await routePlan5(page, 'idle');
      // A link to one finding: rung, its fix's panel open, the address focused.
      await openDoctor(page, `?fp=${FP_HOSTNET}&fix=rebind_port`);
      const c = card(page, FP_HOSTNET);
      await expect(c).toHaveAttribute('data-flash', '');
      await expect(c.locator('[data-dr-panel]')).toHaveAttribute('data-dr-open', 'rebind_port');
      await expect(c.locator('[data-dr-fix=rebind_port]')).toHaveAttribute('aria-expanded', 'true');
      await expect(c.locator('[data-dr-param=address]')).toBeFocused();
      await expect(c).toBeInViewport();
      await expect(c).not.toHaveAttribute('data-flash', /.*/, { timeout: 5_000 });
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // The muted finding's link opens its fold (no fix offered).
      await settle(page);
      await openDoctor(page, `?fp=${FP_HA}&fix=1`);
      await expect(sev(page, 'muted')).toHaveAttribute('open', '');
      await expect(card(page, FP_HA).locator('[data-dr-panel]')).not.toHaveAttribute('data-dr-open', /.*/);

      // The old #doctor lands on /doctor/.
      await settle(page);
      await page.goto(HUB_URL);
      await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
      await settle(page);
      await page.goto(`${HUB_URL}#doctor`);
      await page.waitForURL(`${HUB_URL}doctor/`);
      expect(new URL(page.url()).hash).toBe('');
      await expect(page.locator('#doctor-root h1')).toHaveText('Doctor');
      await expect(sev(page, 'problem').locator('[data-dr-fp]')).toHaveCount(1);
    });

    test('dismiss and mute', async ({ page }) => {
      const routes = await routePlan5(page, 'idle');
      await openDoctor(page);

      // Dismiss mark…: the styled confirm, Cancel focused; Cancel sends nothing.
      const dismiss = card(page, FP_LEAVER).locator(`[data-dr-dismiss][data-dr-dis-user="${LEAVER}"]`);
      await expect(dismiss).toHaveText(`Dismiss ${LEAVER}…`);
      await dismiss.click();
      const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'));
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText(`Dismiss ${LEAVER}?`);
      await expect(dialog).toContainText(`Only do this once ${LEAVER}'s account was deactivated or deleted in`);
      await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await expectNoA11yViolations(page);
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect(dialog).toBeHidden();
      expect(routes.sent).toEqual([]);

      // Again, approved: the finding goes away.
      await dismiss.click();
      await expect(dialog).toBeVisible();
      await dialog.getByRole('button', { name: `Dismiss ${LEAVER}`, exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(card(page, FP_LEAVER)).toHaveCount(0);
      expect(routes.sent).toEqual([
        { method: 'POST', path: '/api/instances/gitea/ai/dismiss', body: { user: LEAVER, companion: 'gitea-ai' } },
      ]);

      // Mute…: a reason is required, then the card moves to the muted fold.
      const c = card(page, FP_ROOTS);
      await c.locator('[data-dr-mute]').click();
      await expect(c.locator('[data-dr-panel]')).toHaveAttribute('data-dr-open', 'mute');
      const reason = c.locator('[data-dr-reason]');
      await expect(reason).toBeFocused();
      await c.locator('[data-dr-mute-go]').click();
      await expect(c.locator('[data-dr-panel]').getByRole('alert')).toHaveText('Give a reason.');
      expect(routes.sent).toHaveLength(1);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      await reason.fill(MUTE_REASON);
      await c.locator('[data-dr-mute-go]').click();
      const fold = sev(page, 'muted');
      await expect(fold.locator('summary')).toHaveText('Muted (2)');
      await fold.locator('summary').click();
      await expect(fold.locator(`[data-dr-fp="${FP_ROOTS}"] [data-dr-muted-by]`)).toContainText(MUTE_REASON);
      await expect(fold.locator(`[data-dr-fp="${FP_ROOTS}"] [data-dr-unmute]`)).toBeVisible();
      await expect(sev(page, 'info').locator('[data-dr-fp]')).toHaveCount(0);
      expect(routes.sent[1]).toEqual({
        method: 'POST',
        path: `/api/doctor/findings/${FP_ROOTS}/mute`,
        body: { reason: MUTE_REASON, token: 't-roots-1' },
      });
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });
  });
}
