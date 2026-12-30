/**
 * The Access page (Plan 6) in every project ({chromium, webkit, firefox} ×
 * {phone 390×844, desktop 1440×900}) and both themes, against the fixture
 * Hub with the scenarios of access-fixtures.ts: SSH access → Hosts (the
 * six hosts, the pills' counts, the problems note, a failed read with Try
 * again), the old #access hashes, Add a host (the fresh sign-in popup from
 * the click, the shown-once code), a privileged grant (the typed name,
 * then the popup), a host-group save that needs a fresh sign-in on demand,
 * the certificates' selection bar and Un-revoke's full fingerprint, VPN
 * devices (Remove, Manage in NetBird) and the sign-in history (a refused
 * name sends nothing, Older appends), SSH off, the long ids on a phone
 * (Review Focus 5), impersonation (Review Focus 6) and the people card on
 * /signin/. The helpers' guard fails any test on a console error or CSP
 * violation.
 */
import type { Locator, Page } from '@playwright/test';
import { allowFailedLoad } from './apps-fixtures';
import { HUB_URL, HUB_HEADER, PEOPLE_URL, headerTitle } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, settle, test } from './helpers';
import {
  ENROL_CODE,
  FP_KE,
  FP_LD,
  FP_M3,
  FP_ZZ,
  FRESH_CODE,
  HISTORY,
  HISTORY_NEXT,
  HOSTILE_FINDING,
  HOSTS,
  LAPTOP,
  LONG_HOST,
  NAS,
  PROBLEM,
  routeAccess,
  writesTo,
} from './access-fixtures';
import { READ_ONLY, expectReadOnly, isPhone } from './plan5-fixtures';

const BAD_USERNAME = 'A username is 1 to 64 characters: a-z, 0-9, ".", "_" or "-".';

/** /access/<query>: the shell up, the heading drawn. */
async function openAccess(page: Page, query = '') {
  await page.goto(`${HUB_URL}access/${query}`);
  await expect(page.locator('header').getByText(HUB_HEADER)).toBeVisible();
  await expect(page.locator('#access-root h1')).toHaveText('Access');
}

const pill = (page: Page, sub: string) => page.locator(`[data-ssh-section="${sub}"]`);
const body = (page: Page, sub: string) => page.locator(`[data-ssh-body="${sub}"]`);
const dialog = (page: Page) => page.getByRole('alertdialog').or(page.getByRole('dialog'));

/** A click that opens the fresh sign-in popup from the click itself; the popup posts the code back and closes. */
async function clickFresh(page: Page, control: Locator) {
  const [popup] = await Promise.all([page.waitForEvent('popup'), control.click()]);
  await expect.poll(() => popup.isClosed()).toBe(true);
}

/** The element never scrolls sideways (Review Focus 5). */
async function expectFits(el: Locator) {
  const { scrollWidth, clientWidth } = await el.evaluate((n) => ({ scrollWidth: n.scrollWidth, clientWidth: n.clientWidth }));
  expect(scrollWidth, `scrollWidth ${scrollWidth} > clientWidth ${clientWidth}`).toBeLessThanOrEqual(clientWidth);
}

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    test('access page', async ({ page, pageErrors }) => {
      const routes = await routeAccess(page, 'on');
      await openAccess(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

      // SSH access → Hosts: the section tab, the pills with their counts, the problem.
      await expect(page.locator('[data-access-section="ssh"]')).toHaveAttribute('aria-selected', 'true');
      await expect(pill(page, 'hosts')).toHaveAttribute('aria-selected', 'true');
      await expect(pill(page, 'hosts')).toHaveText('Hosts 6');
      await expect(pill(page, 'hostgroups')).toHaveText('Host groups 4');
      await expect(pill(page, 'grants')).toHaveText('Grants 5');
      await expect(page.locator('[data-ssh-problems]')).toHaveText(`${PROBLEM} SSH settings`);
      await expect(page.locator('[data-access-actions]').getByRole('button', { name: 'Add a host…' })).toBeEnabled();

      // Six hosts (rows, or cards on a phone), server text as text.
      const hosts = body(page, 'hosts').locator('[data-ssh-host]');
      await expect(hosts).toHaveCount(6);
      for (const id of HOSTS) await expect(body(page, 'hosts').locator(`[data-ssh-host="${id}"]`)).toHaveCount(1);
      await expect(body(page, 'hosts')).toContainText(`sshd_config: ${HOSTILE_FINDING}`);
      await expect(body(page, 'hosts').locator('img')).toHaveCount(0);
      await expect(body(page, 'hosts').locator('[data-ssh-trust="lab"]')).toHaveText(
        'curl -fsS https://hub.example.org/ssh/trust/lab | sudo sh -s -- --host-group lab"; rm -rf /'
      );
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // Who can reach web-1…: the sheet with the table.
      await page.getByRole('button', { name: 'Who can reach web-1…' }).click();
      const reach = page.locator('[data-ssh-access]');
      await expect(reach.getByRole('heading', { name: 'Who can reach web-1' })).toBeVisible();
      await expect(reach).toContainText('grant web-admins');
      await expectNoA11yViolations(page);
      await reach.getByRole('button', { name: 'Close', exact: true }).first().click();
      await expect(reach).toBeHidden();
      expect(routes.sent).toEqual([]);

      // A failed hosts read (503): the error with Try again, the rest of the page stays.
      await settle(page);
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await routeAccess(page, 'hosts-503');
      await openAccess(page);
      const failed = body(page, 'hosts').locator('[data-access-error]');
      await expect(failed).toContainText("The hosts couldn't be loaded: 503 SSH access is starting.");
      await expect(failed.getByRole('button', { name: 'Try again' })).toBeVisible();
      await expect(pill(page, 'grants')).toHaveText('Grants 5');
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      allowFailedLoad(pageErrors, 503);
    });

    test('old hashes land', async ({ page }) => {
      await routeAccess(page, 'on');
      const hash = async (h: string, to: string) => {
        // The old link loaded at the Hub's root (/ itself opens Apps).
        await settle(page);
        await page.goto(`${HUB_URL}#${h}`);
        await page.waitForURL(`${HUB_URL}${to}`);
        expect(new URL(page.url()).hash).toBe('');
        await expect(page.locator('#access-root h1')).toHaveText('Access');
      };

      await hash('access', 'access/?section=ssh');
      await expect(pill(page, 'hosts')).toHaveAttribute('aria-selected', 'true');
      await expect(body(page, 'hosts').locator('[data-ssh-host]')).toHaveCount(6);

      await hash('access/ssh/grants', 'access/?section=ssh&sub=grants');
      await expect(pill(page, 'grants')).toHaveAttribute('aria-selected', 'true');
      await expect(body(page, 'grants').locator('[data-ssh-grant]')).toHaveCount(5);

      await hash('access/vpn', 'access/?section=vpn');
      await expect(page.locator('[data-access-section="vpn"]')).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('[data-access-body="vpn"] [data-vpn-device]')).toHaveCount(3);

      await hash('access/signins?user=anna', 'access/?section=signins&user=anna');
      await expect(page.locator('[data-access-section="signins"]')).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('[data-hist-out] [data-hist-kind]')).toHaveCount(5);
      await expectNoHorizontalScroll(page);
    });

    test('add a host', async ({ page }) => {
      const routes = await routeAccess(page, 'on');
      await openAccess(page);
      await expect(body(page, 'hosts').locator('[data-ssh-host]')).toHaveCount(6);
      await page.locator('[data-access-actions]').getByRole('button', { name: 'Add a host…' }).click();
      const sheet = page.getByRole('dialog', { name: 'Add a host' });
      await expect(sheet).toBeVisible();
      await expect(sheet).toContainText('Adding a host needs a fresh sign-in. The sign-in window opens when you click Add host.');
      const add = sheet.getByRole('button', { name: 'Add host' });
      await expect(add).toBeDisabled();
      await sheet.locator('[data-ssh-new-host]').fill('web-3');
      await sheet.getByLabel('Names').fill('web-3.example.org');
      await sheet.getByRole('checkbox', { name: 'web — Web servers' }).check();
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // Add host: the popup opens from the click, then the POST carries the proof.
      await clickFresh(page, add);
      await expect.poll(() => routes.authorizes.length).toBe(1);
      await expect.poll(() => writesTo(routes.sent, '/api/ssh/hosts').length).toBe(1);
      expect(writesTo(routes.sent, '/api/ssh/hosts')[0]!.body).toMatchObject({
        id: 'web-3',
        names: ['web-3.example.org'],
        addrs: [],
        host_groups: ['web'],
        managed: true,
        code: FRESH_CODE,
      });

      // The code dialog: shown once; a click outside keeps it open.
      const box = page.locator('[data-ssh-code-box]');
      await expect(box).toBeVisible();
      await expect(box.locator('[data-ssh-code]')).toHaveValue(ENROL_CODE);
      await expect(box.locator('[data-ssh-code]')).toBeFocused();
      await expect(box).toContainText('sudo portcullis host enroll < code.txt');
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      await page.mouse.click(5, 5);
      await expect(box).toBeVisible();
      expect(new URL(page.url()).search).not.toContain(ENROL_CODE);

      // Done closes it, and the code is gone from the page and from storage.
      await box.getByRole('button', { name: 'Done' }).click();
      await expect(box).toHaveCount(0);
      const kept = await page.evaluate((code) => {
        const inputs = [...document.querySelectorAll('input, textarea')].map((e) => (e as HTMLInputElement).value);
        const stored = [...Object.values(localStorage), ...Object.values(sessionStorage)];
        return [document.documentElement.outerHTML, location.href, ...inputs, ...stored].some((s) => s.includes(code));
      }, ENROL_CODE);
      expect(kept, 'the enrolment code anywhere on the page').toBe(false);
    });

    test('privileged grant', async ({ page }) => {
      const routes = await routeAccess(page, 'on');
      await openAccess(page, '?section=ssh&sub=grants');
      await expect(body(page, 'grants').locator('[data-ssh-grant]')).toHaveCount(5);
      await body(page, 'grants').getByRole('button', { name: 'Edit web-admins…' }).click();
      const sheet = page.locator('[data-ssh-grant-form]');
      await expect(sheet.getByRole('heading', { name: 'Edit grant web-admins' })).toBeVisible();
      const save = sheet.getByRole('button', { name: 'Save', exact: true });
      const typed = sheet.locator('[data-ssh-confirm]');

      // no sudo: not privileged, no typed field; full sudo: the Hub's check asks for the name.
      const sudo = sheet.getByLabel('sudo', { exact: true });
      await sudo.selectOption('none');
      await expect(sheet.locator('[data-ssh-privileged]')).toHaveCount(0);
      await expect(save).toBeEnabled();
      await sudo.selectOption('full');
      await expect(sheet.locator('[data-ssh-privileged]')).toContainText(
        "Privileged grant: full sudo. Type the group's name again to confirm; a fresh sign-in follows."
      );
      await expect(typed).toBeVisible();
      await expect(save).toBeDisabled();

      // A wrong name keeps Save off; the right one turns it on.
      await typed.fill('web-admin');
      await expect(sheet).toContainText("It doesn't match the group's name.");
      await expect(save).toBeDisabled();
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      await typed.fill('web-admins');
      await expect(save).toBeEnabled();
      expect(writesTo(routes.sent, '/api/ssh/grants/web-admins')).toEqual([]);

      // Save: the popup from the click, then the PUT with the name and the proof.
      await clickFresh(page, save);
      await expect(page.getByText('Saved the grant web-admins → web.')).toBeVisible();
      await expect(sheet).toHaveCount(0);
      const puts = writesTo(routes.sent, '/api/ssh/grants/web-admins');
      expect(puts).toHaveLength(1);
      expect(puts[0]).toMatchObject({
        method: 'PUT',
        body: { id: 'web-admins', group: 'web-admins', host_group: 'web', sudo: 'full', confirm: 'web-admins', code: FRESH_CODE },
      });
      expect(routes.authorizes).toHaveLength(1);
    });

    test('fresh on demand', async ({ page, pageErrors }) => {
      const routes = await routeAccess(page, 'fresh-needed');
      await openAccess(page, '?section=ssh&sub=hostgroups');
      await expect(body(page, 'hostgroups').locator('[data-ssh-hg]')).toHaveCount(4);
      await body(page, 'hostgroups').getByRole('button', { name: 'Edit web…' }).click();
      const sheet = page.locator('[data-ssh-hg-form]');
      await expect(sheet.getByRole('heading', { name: 'Edit host group web' })).toBeVisible();
      await sheet.getByLabel('Label').fill('Web servers (all)');

      // Save goes out without a proof; the refusal's kind offers the fresh sign-in.
      await sheet.getByRole('button', { name: 'Save', exact: true }).click();
      const note = sheet.locator('[data-ssh-fresh]');
      await expect(note).toContainText('This change needs a fresh sign-in.');
      expect(routes.authorizes).toEqual([]);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // Confirm with a fresh sign-in: the popup from the click, then the same PUT with the proof.
      await clickFresh(page, note.getByRole('button', { name: 'Confirm with a fresh sign-in' }));
      await expect(page.getByText('Saved host group web.')).toBeVisible();
      await expect(sheet).toHaveCount(0);
      const puts = writesTo(routes.sent, '/api/ssh/hostgroups/web');
      expect(puts).toHaveLength(2);
      expect(puts[0]!.body).toEqual({ label: 'Web servers (all)', description: '', patterns: [], source_cidrs: [], vpn_only: false, host_certs: true, delegable: true, create_shared: false });
      expect(puts[1]!.body).toMatchObject({ label: 'Web servers (all)', code: FRESH_CODE });
      allowFailedLoad(pageErrors, 403);
    });

    test('certificates', async ({ page }) => {
      const routes = await routeAccess(page, 'on');
      await openAccess(page, '?section=ssh&sub=certs');
      const certs = body(page, 'certs');
      await expect(certs.locator('[data-ssh-cert]')).toHaveCount(5);
      await expect(certs.locator('[data-ssh-incomplete]')).toContainText('Revocation incomplete (key unknown):');

      // Two rows ticked: the selection bar, sticky on a phone.
      await certs.getByRole('checkbox', { name: `Select ${FP_LD}` }).check();
      await certs.getByRole('checkbox', { name: `Select ${FP_M3}` }).check();
      const bar = certs.locator('[data-ssh-selection]');
      await expect(bar).toContainText('2 selected');
      expect(await bar.evaluate((e) => getComputedStyle(e).position)).toBe(isPhone(page) ? 'sticky' : 'static');
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // Revoke 2 keys…: both fingerprints in full, Cancel focused; approved, done.
      await bar.getByRole('button', { name: 'Revoke 2 keys…' }).click();
      const d = dialog(page);
      await expect(d).toContainText('Revoke 2 keys?');
      await expect(d).toContainText(FP_LD);
      await expect(d).toContainText(FP_M3);
      await expect(d.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await expectNoA11yViolations(page);
      await d.getByRole('button', { name: 'Revoke 2 keys', exact: true }).click();
      await expect(page.getByText('Revoked 2.')).toBeVisible();
      await expect(bar).toHaveCount(0);
      expect(writesTo(routes.sent, '/api/ssh/certificates/revoke')).toEqual([
        { method: 'POST', path: '/api/ssh/certificates/revoke', body: { fingerprints: [FP_LD, FP_M3] } },
      ]);

      // Un-revoke…: the full fingerprint typed, then the popup from the click.
      await certs.getByRole('button', { name: `Un-revoke ${FP_ZZ}…` }).click();
      const un = page.locator('[data-ssh-unrevoke]');
      await expect(un).toContainText('Take SHA256:Zz91…a0Pq off the revoked list?');
      await expect(un).toContainText(FP_ZZ);
      const input = un.locator('#cf-typed');
      await expect(input).toBeFocused();
      const go = un.getByRole('button', { name: 'Un-revoke', exact: true });
      await expect(go).toBeDisabled();
      await input.fill('SHA256:Zz91…a0Pq');
      await expect(un).toContainText("It doesn't match yet.");
      await expect(go).toBeDisabled();
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      await input.fill(FP_ZZ);
      await expect(go).toBeEnabled();
      await clickFresh(page, go);
      await expect(page.getByText('Taken off the revoked list.')).toBeVisible();
      const sent = writesTo(routes.sent, '/api/ssh/certificates/unrevoke');
      expect(sent).toHaveLength(1);
      expect(sent[0]!.body).toMatchObject({ fingerprint: FP_ZZ, confirm: FP_ZZ, code: FRESH_CODE });
    });

    test('vpn and history', async ({ page, pageErrors }) => {
      const routes = await routeAccess(page, 'on');
      await openAccess(page, '?section=vpn');
      const vpn = page.locator('[data-access-body="vpn"]');
      await expect(vpn.locator('[data-vpn-device]')).toHaveCount(3);
      await expect(vpn.locator(`[data-vpn-device="${LAPTOP.id}"]`)).toContainText(LAPTOP.name);
      // The name is a text node: no <b> made of it (the phone card's own <b> holds it as text).
      await expect(vpn.locator('b:empty, b b')).toHaveCount(0);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // Remove a built-in device: the dialog, Cancel focused; approved, it's gone.
      await vpn.locator(`[data-vpn-remove="${LAPTOP.id}"]`).click();
      const d = dialog(page);
      await expect(d).toContainText(`Remove ${LAPTOP.user}'s VPN device "${LAPTOP.name}"?`);
      await expect(d.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await d.getByRole('button', { name: 'Remove the device' }).click();
      await expect(vpn.locator(`[data-vpn-device="${LAPTOP.id}"]`)).toHaveCount(0);
      await expect(vpn.locator('[data-vpn-device]')).toHaveCount(2);
      expect(routes.sent).toEqual([{ method: 'DELETE', path: `/api/vpn/devices/${LAPTOP.id}`, body: null }]);

      // A provider device: no Remove, its manage link to the instance's VPN tab.
      await expect(vpn.locator(`[data-vpn-remove="${NAS.id}"]`)).toHaveCount(0);
      const manage = vpn.locator(`[data-vpn-manage="${NAS.id}"]`);
      await expect(manage).toHaveText('Manage in NetBird');
      await settle(page);
      await manage.click();
      await page.waitForURL(`${HUB_URL}apps/instance/?id=netbird&tab=vpn`);

      // Sign-in history: a name outside the rule sends nothing.
      await settle(page);
      await openAccess(page, '?section=signins');
      const out = page.locator('[data-hist-out]');
      await expect(out.locator('[data-hist-pick]')).toBeVisible();
      const person = page.getByLabel('Person');
      await person.fill('Alice!');
      await page.getByRole('button', { name: 'Show', exact: true }).click();
      await expect(out.locator('[data-hist-bad]')).toHaveText(BAD_USERNAME);
      expect(routes.reads('/api/directory/users/alice!/signin/history')).toEqual([]);
      expect(routes.reads('/api/directory/users/alice%21/signin/history')).toEqual([]);

      // anna's: the page, as text; Older appends the next page, passing the cursor back.
      await person.fill('anna');
      await page.getByRole('button', { name: 'Show', exact: true }).click();
      await page.waitForURL(`${HUB_URL}access/?section=signins&user=anna`);
      await expect(out.locator('[data-hist-kind]')).toHaveCount(5);
      await expect(out).toContainText('Firefox <i>');
      await expect(out.locator('i')).toHaveCount(0);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      await out.locator('[data-hist-older]').click();
      await expect(out.locator('[data-hist-kind]')).toHaveCount(7);
      await expect(out.locator('[data-hist-older]')).toHaveCount(0);
      const asked = routes.reads(HISTORY).map((s) => new URLSearchParams(s).get('before'));
      expect(asked).toEqual([null, HISTORY_NEXT]);
      await expectNoHorizontalScroll(page);
      allowFailedLoad(pageErrors, 404);
    });

    test('ssh off', async ({ page }) => {
      await routeAccess(page, 'off');
      await openAccess(page);
      const off = page.locator('[data-ssh-off]');
      await expect(off.getByRole('heading', { name: 'SSH access is off' })).toBeVisible();
      for (const sub of ['hosts', 'hostgroups', 'grants', 'access', 'certs']) await expect(pill(page, sub)).toBeDisabled();
      await expect(page.locator('[data-access-actions] button')).toHaveCount(0);
      await expect(page.locator('[data-ssh-problems]')).toHaveCount(0);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      await settle(page);
      await off.getByRole('link', { name: 'Open Settings → SSH' }).click();
      await page.waitForURL(`${HUB_URL}settings/?section=ssh`);
      const settings = page.locator('#ssh-settings-root');
      await expect(settings.getByText('SSH access is off')).toBeVisible();
      // The card shows the read cached on the Access page, and a read of
      // GET /api/ssh/settings starts right after (CI traces: 12 ms after
      // this check). The test must not end while the 'off' route handler
      // awaits its fetch: closing the context disposes the response
      // ("apiResponse.json: Response has been disposed").
      await settle(page);
    });

    test('long ids on the phone', async ({ page }) => {
      await routeAccess(page, 'on');
      await openAccess(page);
      const long = body(page, 'hosts').locator(`[data-ssh-host="${LONG_HOST}"]`);
      await expect(long).toBeVisible();
      await expect(long.getByText(LONG_HOST, { exact: true }).first()).toHaveAttribute('title', LONG_HOST);
      await expectFits(long);
      await expectFits(body(page, 'hosts'));
      await expectNoHorizontalScroll(page);

      // The selection bar with a long fingerprint ticked.
      await settle(page);
      await openAccess(page, '?section=ssh&sub=certs');
      const certs = body(page, 'certs');
      await certs.getByRole('checkbox', { name: `Select ${FP_LD}` }).check();
      const bar = certs.locator('[data-ssh-selection]');
      await expect(bar).toContainText('1 selected');
      await expectFits(bar);
      await expectNoHorizontalScroll(page);

      // The Un-revoke dialog: the full fingerprint wraps.
      await certs.getByRole('button', { name: `Un-revoke ${FP_KE}…` }).click();
      const un = page.locator('[data-ssh-unrevoke]');
      await expect(un).toContainText(FP_KE);
      await expectFits(un);
      const box = await un.boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('impersonating', async ({ page }) => {
      const routes = await routeAccess(page, 'impersonating');
      await openAccess(page);
      await expect(body(page, 'hosts').locator('[data-ssh-host]')).toHaveCount(6);
      await expectReadOnly(page.locator('[data-access-actions]').getByRole('button', { name: 'Add a host…' }));

      // The host menu's writes are read-only; Who can reach… still reads.
      await page.getByRole('button', { name: 'More actions for web-1' }).click();
      if (isPhone(page)) {
        const sheet = page.getByRole('dialog', { name: 'web-1' });
        for (const name of ['New enrolment code…', 'Remove an account…', 'Remove host…']) {
          await expectReadOnly(sheet.getByRole('button', { name, exact: true }));
        }
        await page.keyboard.press('Escape');
      } else {
        for (const name of ['New enrolment code…', 'Remove an account…', 'Remove host…']) {
          const item = page.getByRole('menuitem', { name: new RegExp('^' + name) });
          await expect(item).toHaveAttribute('aria-disabled', 'true');
          await expect(item).toContainText(READ_ONLY);
        }
        await page.keyboard.press('Escape');
      }
      await page.getByRole('button', { name: 'Who can reach web-1…' }).click();
      const reach = page.locator('[data-ssh-access]');
      await expect(reach).toContainText('grant web-admins');
      await reach.getByRole('button', { name: 'Close', exact: true }).first().click();
      await expect(reach).toBeHidden();

      // Host groups: New host group… read-only.
      await pill(page, 'hostgroups').click();
      await expectReadOnly(page.locator('[data-access-actions]').getByRole('button', { name: 'New host group…' }));

      // Grants: New grant… and Save read-only; Edit… opens and Preview works.
      await pill(page, 'grants').click();
      await expectReadOnly(page.locator('[data-access-actions]').getByRole('button', { name: 'New grant…' }));
      await body(page, 'grants').getByRole('button', { name: 'Edit web-admins…' }).click();
      const sheet = page.locator('[data-ssh-grant-form]');
      // The Hub's check (web-admins has full sudo) answers first: its note
      // and the typed field go in above the buttons and move Preview down,
      // so a click sent before it can land where Preview no longer is.
      await expect(sheet.locator('[data-ssh-privileged]')).toBeVisible();
      await expect(sheet.locator('[data-ssh-confirm]')).toBeVisible();
      await sheet.getByRole('button', { name: 'Preview' }).click();
      await expect(sheet.locator('[data-ssh-preview]')).toContainText('Who could reach what with this grant');
      await expectReadOnly(sheet.getByRole('button', { name: 'Save', exact: true }));
      await expectNoA11yViolations(page);
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);

      // Certificates: Show works; revokes and Un-revoke… are read-only.
      await pill(page, 'certs').click();
      const certs = body(page, 'certs');
      await expectReadOnly(page.locator('[data-access-actions]').getByRole('button', { name: 'Sign a host key…' }));
      await certs.getByLabel('Person').fill('anna');
      await certs.getByRole('button', { name: 'Show', exact: true }).click();
      await page.waitForURL(`${HUB_URL}access/?section=ssh&sub=certs&user=anna`);
      await expectReadOnly(certs.getByRole('button', { name: "Revoke all of anna's certificates…" }));
      await certs.getByRole('checkbox', { name: `Select ${FP_LD}` }).check();
      await expectReadOnly(certs.locator('[data-ssh-selection]').getByRole('button', { name: 'Revoke 1 key…' }));
      await expectReadOnly(certs.getByRole('button', { name: `Un-revoke ${FP_ZZ}…` }));
      await expectNoHorizontalScroll(page);

      // VPN devices: Remove… read-only.
      await page.locator('[data-access-section="vpn"]').click();
      await expectReadOnly(page.locator(`[data-vpn-remove="${LAPTOP.id}"]`));

      // Sign-in history: Show and Older still read.
      await page.locator('[data-access-section="signins"]').click();
      await page.getByLabel('Person').fill('anna');
      await page.getByRole('button', { name: 'Show', exact: true }).click();
      const out = page.locator('[data-hist-out]');
      await expect(out.locator('[data-hist-kind]')).toHaveCount(5);
      await out.locator('[data-hist-older]').click();
      await expect(out.locator('[data-hist-kind]')).toHaveCount(7);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // Only the reads went out (the grant's check and Preview are reads).
      expect(routes.sent.map((s) => s.path).filter((p) => p !== '/api/ssh/grants/check' && p !== '/api/ssh/grants/preview')).toEqual([]);
    });

    test('people card', async ({ page }) => {
      await page.route(
        (url) => url.hostname !== '127.0.0.1',
        (route) => route.abort()
      );
      await page.goto(`${PEOPLE_URL}signin/`);
      await expect(page.locator('header').getByText(headerTitle(PEOPLE_URL))).toBeVisible();
      const card = page.locator('[data-ssh-card="anna"]');
      await expect(card.getByRole('heading', { name: 'SSH access', exact: true })).toBeVisible();
      await expect(card).toContainText('Web servers');
      await expect(card).toContainText('SHA256:q8Xb…7fK2');
      await expect(card.getByRole('link', { name: 'download' })).toHaveAttribute(
        'href',
        'https://github.com/porelli/portcullis-hub/releases'
      );
      for (const c of ['portcullis login example.org', 'portcullis ssh-config --install']) {
        await expect(card.getByText(c, { exact: true })).toBeVisible();
        await expect(card.getByRole('button', { name: `Copy ${c}` })).toBeVisible();
      }
      await card.getByRole('button', { name: 'Copy portcullis login example.org' }).click();
      await expect(card.getByText(/^(Copied\.|Select the command and copy it\.)$/)).toBeVisible();
      await expect(card.getByRole('button', { name: 'Revoke all my SSH certificates…' })).toBeEnabled();
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });
  });
}
