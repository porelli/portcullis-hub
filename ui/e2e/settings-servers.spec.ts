/**
 * Settings → Servers (Plan 7f) in every project ({chromium, webkit,
 * firefox} × {phone 390×844, desktop 1440×900}) and both themes, against
 * the fixture Hub with hub-settings-servers-fixtures.ts' scenarios. The
 * browser runs in Pacific/Auckland while the Hub's zone is Europe/Rome
 * (Review Focus 4): every time and hour on the page is Rome's.
 *
 * - the servers table (cards at 390 px): the rows, the problem lines in
 *   words, the schedule column, hostile worker text as literal text that
 *   never scrolls sideways (Review Focus 3, R16);
 * - a server's Settings sheet: the schedule in the Hub's zone, a real
 *   edit, Save;
 * - Add a server…, the sign-in window, the join code shown once (Review
 *   Focus 1: an outside click keeps it; after Done it is nowhere: the
 *   page, the URL, storage, the console, a toast, a request);
 * - Revoke… (typed id, the sign-in window), and a cancelled one leaves
 *   the page clickable with the focus back (Task 7's carry);
 * - a revoke whose answer was lost (Review Focus 2): the watch note, then
 *   "Revoked.", one POST only;
 * - Remove… of a worker with instances: Close only;
 * - Kubernetes: the sub-nav, Add a cluster node…'s placement fields, the
 *   HA page (?sub=ha) and Maintenance on… n1 (the confirm, the sign-in
 *   window); HA off; HA unreadable (Review Focus 5);
 * - impersonating (Review Focus 6): every write off with the reason, the
 *   reads (the sheet, the sub-nav, the HA page) still open.
 *
 * The instance page's Server card (Move… is a plain confirm, and its
 * impersonation) is instance.spec.ts' "server move" and "impersonating"
 * cases. The helpers' guard fails any test on a console error or CSP
 * violation.
 */
import type { Locator, Page } from '@playwright/test';
import { allowFailedLoad, readRecorded } from './apps-fixtures';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, test } from './helpers';
import { isPhone, openSettings } from './hub-settings-fixtures';
import {
  ERROR_300,
  FRESH_CODE,
  HA_ERROR,
  HOSTILE_AGENT,
  HOSTILE_ID,
  HOSTILE_NAME,
  HOSTILE_ROOT,
  HOSTILE_WARNING,
  JOIN_CODE,
  NOW,
  RECORDED_SERVERS,
  routeServers,
  type ServersRoutes,
} from './hub-settings-servers-fixtures';
import { expectReadOnly } from './plan5-fixtures';

const READ_ONLY = 'Read-only while impersonating';
const REMOVE_REFUSED = 'Only a server without instances can be removed. Move or delete its instances first.';
const DOCKER_STATUS = 'The primary and 4 workers · 1 offline · scheduled backups on 2 of 5';
const DOCKER_ROWS = ['primary', 'attic-pi', 'lab', 'nas-garage', HOSTILE_ID];
const KUBE_ROWS = ['primary', 'n1', 'n2', 'n3', 'n4'];

test.use({ timezoneId: 'Pacific/Auckland' });

const status = (page: Page) => page.locator('[data-settings-status]');
const row = (page: Page, id: string) => page.locator(`[data-servers] [data-server="${id}"]`);
const toast = (page: Page, text: string) => page.locator('[data-sonner-toast]').filter({ hasText: text });
const writes = (routes: ServersRoutes) => routes.sent.filter((s) => s.path.startsWith('/api/servers') || s.path.startsWith('/api/ha'));

/** /settings/?section=servers<extra> with the list read. */
async function openServers(page: Page, extra = '', first = 'primary') {
  await openSettings(page, '?section=servers' + extra);
  if (extra.includes('sub=ha')) return;
  await expect(page.locator('#servers-root [data-servers]')).toBeVisible();
  await expect(row(page, first)).toBeVisible();
}

/** A click that opens the fresh sign-in popup from the click itself; the popup posts the code back and closes. */
async function clickFresh(page: Page, control: Locator) {
  const [popup] = await Promise.all([page.waitForEvent('popup'), control.click()]);
  await expect.poll(() => popup.isClosed()).toBe(true);
}

/** A server's ⋯ item (the dropdown at md and up, the bottom sheet below). */
async function menuItem(page: Page, id: string, name: string, item: RegExp): Promise<Locator> {
  await row(page, id)
    .getByRole('button', { name: `More actions for ${id}` })
    .click();
  const it = isPhone(page)
    ? page.getByRole('dialog', { name }).getByRole('button', { name: item })
    : page.getByRole('menuitem', { name: item });
  await expect(it).toBeVisible();
  return it;
}

/** The element never scrolls sideways. */
async function expectFits(el: Locator) {
  const { sw, cw } = await el.evaluate((e) => ({
    sw: e.scrollWidth,
    cw: e.clientWidth,
  }));
  expect(sw, `scrollWidth ${sw} > clientWidth ${cw}`).toBeLessThanOrEqual(cw);
}

test('the Servers recorded fixtures match their data', () => {
  for (const [name, want] of Object.entries(RECORDED_SERVERS)) expect(readRecorded(name), name).toEqual(want);
  expect(HOSTILE_ID).toHaveLength(64);
  expect(ERROR_300).toHaveLength(300);
});

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
      await page.clock.setFixedTime(new Date(NOW));
    });

    test('servers table', async ({ page }) => {
      const routes = await routeServers(page, 'docker');
      await openServers(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(status(page)).toHaveText(DOCKER_STATUS);
      const card = page.locator('#servers-root #servers[data-servers]');
      await expect(card).toContainText('Servers');
      await expect(card.locator('[data-srv-act="add"]')).toContainText('Add a server…');

      // The mockup's four and the hostile worker, in the Hub's order: rows at md and up, cards below.
      expect(await card.locator('[data-server]').evaluateAll((r) => r.map((e) => e.getAttribute('data-server')))).toEqual(DOCKER_ROWS);
      await expect(card.locator('table')).toHaveCount(isPhone(page) ? 0 : 1);

      // The problem lines, in words (never the error's text as a reason).
      await expect(row(page, 'attic-pi').locator('[data-srv-problem]')).toHaveText(
        'No contact for 17 hours: the agent may be stopped (systemctl status portcullis-agent).'
      );
      await expect(row(page, HOSTILE_ID).locator('[data-srv-problem]')).toHaveText('The agent reports a problem: ' + ERROR_300);
      await expect(row(page, 'nas-garage').locator('[data-srv-problem]')).toHaveCount(0);
      for (const [id, badge] of [
        ['primary', 'ready'],
        ['attic-pi', 'offline'],
        ['lab', 'enrolling'],
        ['nas-garage', 'ready'],
      ] as const) {
        await expect(row(page, id)).toContainText(badge);
      }

      // The schedules (the Hub's hours) and the contacts (Rome's time, not Auckland's).
      if (isPhone(page)) {
        await expect(row(page, 'primary')).toContainText('31 instances · backups daily at 03:00');
        await expect(row(page, 'nas-garage')).toContainText('5 instances · backups weekly on Sunday at 04:00 · last contact 22 Dec, 12:03');
        await expect(row(page, 'attic-pi')).toContainText('2 instances · backups off · last contact 21 Dec, 18:40');
        await expect(row(page, 'nas-garage')).toContainText('podman (rootless) · amd64');
      } else {
        const heads = await card.locator('thead th').allTextContents();
        expect(heads).toEqual([
          'Server',
          'State',
          'CPUs · memory · free space',
          '#Instances',
          'Last contact',
          'Scheduled backups',
          'Actions',
        ]);
        await expect(row(page, 'primary')).toContainText('daily at 03:00');
        await expect(row(page, 'primary')).toContainText('this server');
        await expect(row(page, 'nas-garage')).toContainText('weekly on Sunday at 04:00');
        await expect(row(page, 'nas-garage')).toContainText('22 Dec, 12:03');
        await expect(row(page, 'nas-garage')).toContainText('agent 0.9.4 · cert until 30 Jan 2027');
        await expect(row(page, 'nas-garage')).toContainText('disk 410.0 GB of 500.0 GB free');
        await expect(row(page, 'lab')).toContainText('waiting for the join');
        await expect(row(page, HOSTILE_ID)).toContainText('agent ' + HOSTILE_AGENT);
      }
      // Settings… on every row, Stop enrolment on the enrolling one, ⋯ on every server but the primary.
      for (const id of DOCKER_ROWS) await expect(row(page, id).locator('[data-srv-act="details"]')).toBeVisible();
      await expect(card.locator('[data-srv-act="stop-enrol"]')).toHaveCount(1);
      await expect(row(page, 'lab').locator('[data-srv-act="stop-enrol"]')).toBeVisible();
      await expect(row(page, 'primary').getByRole('button', { name: /More actions/ })).toHaveCount(0);

      // Review Focus 3: the hostile text is literal (no element made of it) and wraps.
      const hostile = row(page, HOSTILE_ID);
      await expect(hostile).toContainText(HOSTILE_NAME);
      await expect(hostile).toContainText(HOSTILE_ID);
      expect(await hostile.locator('b').allTextContents()).toEqual([HOSTILE_NAME]);
      await expect(hostile.locator('script, img, i')).toHaveCount(0);
      await expectFits(card);
      await expectFits(hostile);

      expect(writes(routes)).toEqual([]);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('hostile worker on a phone: no sideways scroll, its sheet literal', async ({ page }) => {
      await routeServers(page, 'docker');
      await openServers(page);
      // R16: at 390 px the document never scrolls sideways with the hostile row drawn.
      await expect(row(page, HOSTILE_ID).locator('[data-srv-problem]')).toBeVisible();
      const { sw, cw } = await page.evaluate(() => ({
        sw: document.documentElement.scrollWidth,
        cw: document.documentElement.clientWidth,
      }));
      expect(sw, `scrollWidth ${sw} > clientWidth ${cw}`).toBeLessThanOrEqual(cw);

      // Its Settings sheet: the name and the bind root as typed by the worker.
      await row(page, HOSTILE_ID).locator('[data-srv-act="details"]').click();
      const sheet = page.getByRole('dialog', { name: HOSTILE_NAME });
      await expect(sheet).toBeVisible();
      await expect(sheet.locator(`[data-srv-settings="${HOSTILE_ID}"]`)).toBeVisible();
      await expect(sheet.locator('[data-srv-name]')).toHaveValue(HOSTILE_NAME);
      await expect(sheet.locator('[data-srv-roots]')).toContainText(HOSTILE_ROOT);
      await expect(sheet.locator('script, img')).toHaveCount(0);
      await expectFits(sheet);
      await expectNoHorizontalScroll(page);
    });

    test('settings sheet', async ({ page }) => {
      const routes = await routeServers(page, 'docker');
      await openServers(page);
      await row(page, 'nas-garage').locator('[data-srv-act="details"]').click();
      const sheet = page.getByRole('dialog', { name: 'Garage NAS' });
      await expect(sheet).toBeVisible();
      const form = sheet.locator('[data-srv-settings="nas-garage"]');
      await expect(form).toBeVisible();
      await expect(sheet).toContainText('nas-garage · worker · settings');
      await expect(form.locator('[data-srv-name]')).toHaveValue('Garage NAS');
      await expect(form.locator('[data-srv-nets-default]')).not.toBeChecked();
      await expect(form.locator('[data-srv-nets]')).toHaveValue('192.168.1.0/24\nfd00:1::/64');
      await expect(form.locator('[data-srv-roots]')).toContainText('/srv, /tank');
      await expect(form.locator('[data-srv-instances]')).toContainText('jellyfin, qbittorrent, immich-ml, paperless, syncthing');

      // Weekly, Sunday, 04:00 in the Hub's zone (the browser is in Auckland).
      await expect(form.locator('[data-srv-mode] input[value="weekly"]')).toBeChecked();
      await expect(form.locator('[data-srv-weekday]')).toHaveValue('0');
      await expect(form.locator('[data-srv-weekday] option:checked')).toHaveText('Sunday');
      await expect(form.locator('[data-srv-hour] option:checked')).toHaveText('04:00');
      await expect(form.locator('[data-srv-zone]')).toContainText('The Hub’s time zone (Europe/Rome).');
      await expect(form.locator('[data-card-changes]')).toHaveText('No changes');
      await expectNoA11yViolations(page);

      // Daily (a real edit): 1 change, the weekday goes; then 03:00: 2 changes.
      await form.locator('[data-srv-mode] label').filter({ hasText: 'Daily' }).click();
      await expect(form.locator('[data-srv-mode] input[value="daily"]')).toBeChecked();
      await expect(form.locator('[data-card-changes]')).toHaveText('1 change');
      await expect(form.locator('[data-srv-weekday]')).toHaveCount(0);
      await form.locator('[data-srv-hour]').selectOption('3');
      await expect(form.locator('[data-card-changes]')).toHaveText('2 changes');

      await form.locator('[data-srv-act="save"]').click();
      await expect(toast(page, 'Saved.')).toBeVisible();
      await expect(sheet).toBeHidden();
      expect(writes(routes)).toEqual([
        {
          method: 'PUT',
          path: '/api/servers/nas-garage/settings',
          body: {
            backup_schedule: { mode: 'daily', hour: 3, weekday: 0 },
            name: 'Garage NAS',
            local_networks: ['192.168.1.0/24', 'fd00:1::/64'],
          },
        },
      ]);

      // The primary's sheet: the schedule only.
      await row(page, 'primary').locator('[data-srv-act="details"]').click();
      const prim = page.getByRole('dialog', { name: 'This server' });
      await expect(prim.locator('[data-srv-settings="primary"]')).toBeVisible();
      await expect(prim).toContainText('primary · scheduled backups');
      await expect(prim.locator('[data-srv-name]')).toHaveCount(0);
      await expect(prim.locator('[data-srv-mode] input[value="daily"]')).toBeChecked();
      await expect(prim.locator('[data-srv-hour] option:checked')).toHaveText('03:00');
      await expectNoHorizontalScroll(page);
    });

    test('add and join code', async ({ page }) => {
      const routes = await routeServers(page, 'docker');
      const consoleLines: string[] = [];
      page.on('console', (m) => consoleLines.push(m.text()));
      const urls: string[] = [];
      page.on('request', (r) => urls.push(r.url()));
      await openServers(page);

      await page.locator('#servers [data-srv-act="add"]').click();
      const sheet = page.getByRole('dialog', { name: 'Add a server' });
      await expect(sheet).toBeVisible();
      await expect(sheet).toContainText('Adding a server needs a fresh sign-in. The sign-in window opens when you click Add.');
      await sheet.locator('#srv-add-id').fill('lab');
      await sheet.locator('[data-srv-add-name]').fill('Lab box');
      await expectNoA11yViolations(page);

      // Add server: the popup opens from the click, then the POST carries the proof.
      await clickFresh(page, sheet.locator('[data-srv-act="add"]'));
      const dlg = page.locator('[data-srv-code-dialog]');
      await expect(dlg).toBeVisible();
      await expect(sheet).toBeHidden();
      expect(routes.authorizes).toHaveLength(1);
      expect(writes(routes)).toHaveLength(1);
      expect(writes(routes)[0]).toMatchObject({
        method: 'POST',
        path: '/api/servers',
        body: { id: 'lab', name: 'Lab box', code: FRESH_CODE },
      });
      await expect(page.locator('#srv-code-title')).toHaveText('Join code for lab');
      await expect(dlg.locator('[data-srv-cmd]')).toHaveText('./portcullis worker join');
      await expect(dlg.locator('[data-srv-code]')).toHaveText(JOIN_CODE);
      await expect(dlg).toContainText('It works once, until 22 Dec, 12:20.');
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // A click outside keeps it.
      await page.mouse.click(4, 4);
      await expect(dlg).toBeVisible();
      await expect(dlg.locator('[data-srv-code]')).toHaveText(JOIN_CODE);

      // Done: the code is gone, everywhere.
      await dlg.locator('[data-srv-code-act="close"]').click();
      await expect(dlg).toHaveCount(0);
      expect(await page.content()).not.toContain(JOIN_CODE);
      const kept = await page.evaluate(() => ({
        href: location.href,
        local: JSON.stringify(Object.entries(localStorage)),
        session: JSON.stringify(Object.entries(sessionStorage)),
        history: JSON.stringify(history.state ?? null),
      }));
      for (const [where, v] of Object.entries(kept)) expect(v, where).not.toContain(JOIN_CODE);
      expect(consoleLines.filter((l) => l.includes(JOIN_CODE))).toEqual([]);
      for (const t of await page.locator('[data-sonner-toast]').allTextContents()) expect(t).not.toContain(JOIN_CODE);
      expect(urls.filter((u) => u.includes(JOIN_CODE))).toEqual([]);
      expect(routes.sent.filter((s) => JSON.stringify(s.body ?? '').includes(JOIN_CODE))).toEqual([]);
    });

    test('revoke', async ({ page }) => {
      const routes = await routeServers(page, 'docker');
      await openServers(page);
      const trigger = row(page, 'attic-pi').getByRole('button', {
        name: 'More actions for attic-pi',
      });

      // Task 7's carry: opened from the ⋯ menu, then cancelled, the page is clickable again and the focus is back.
      await (await menuItem(page, 'attic-pi', 'Attic Pi', /^Revoke…/)).click();
      let dlg = page.locator('[data-srv-confirm="revoke"]');
      await expect(dlg).toBeVisible();
      await dlg.locator('[data-srv-cancel]').click();
      await expect(dlg).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).pointerEvents)).not.toBe('none');
      await expect(trigger).toBeFocused();
      // Clickable: a real click on the ⋯ button opens the menu again.
      await trigger.click();
      await expect(
        isPhone(page) ? page.getByRole('dialog', { name: 'Attic Pi' }) : page.getByRole('menuitem', { name: /^Revoke…/ })
      ).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(trigger).toBeFocused();
      expect(writes(routes)).toEqual([]);

      // Revoke…: the typed id turns Revoke on, then the popup from its click.
      await (await menuItem(page, 'attic-pi', 'Attic Pi', /^Revoke…/)).click();
      dlg = page.locator('[data-srv-confirm="revoke"]');
      await expect(dlg).toBeVisible();
      await expect(dlg).toContainText('Revoke Attic Pi (attic-pi)?');
      await expect(dlg.locator('[data-srv-expect="attic-pi"]')).toContainText('Revoke server Attic Pi?');
      await expect(dlg).toContainText('A fresh sign-in follows.');
      const go = dlg.locator('[data-srv-go]');
      await expect(go).toBeDisabled();
      await dlg.locator('[data-srv-typed]').fill('attic-p');
      await expect(go).toBeDisabled();
      await dlg.locator('[data-srv-typed]').fill('attic-pi');
      await expect(go).toBeEnabled();
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      await clickFresh(page, go);
      await expect(toast(page, 'Revoked.')).toBeVisible();
      await expect(dlg).toHaveCount(0);
      expect(routes.authorizes).toHaveLength(1);
      expect(writes(routes)).toHaveLength(1);
      expect(writes(routes)[0]).toMatchObject({
        method: 'POST',
        path: '/api/servers/attic-pi/revoke',
        body: { confirm: 'attic-pi', code: FRESH_CODE },
      });
    });

    test('revoke-lost', async ({ page, pageErrors }) => {
      const routes = await routeServers(page, 'revoke-lost');
      await openServers(page, '', 'n3');
      await (await menuItem(page, 'n3', 'Hetzner', /^Revoke…/)).click();
      const dlg = page.locator('[data-srv-confirm="revoke"]');
      await expect(dlg.locator('[data-srv-expect="n3"]')).toContainText('Revoke node Hetzner now (lost or stolen)?');
      await dlg.locator('[data-srv-typed]').fill('n3');
      await clickFresh(page, dlg.locator('[data-srv-go]'));

      // The 502: the dialog closes, the watch note, then the outcome from the list (GETs only).
      await expect(dlg).toHaveCount(0);
      const note = page.locator('#servers-root [data-srv-lost="n3"]');
      await expect(note).toContainText(
        'The answer to the revoke of Hetzner was lost (the Hub restarted?): checking its outcome every 3 s… up to 30 min'
      );
      await expect(note).toHaveAttribute('role', 'status');
      await expect(note).toHaveText('Revoked.', { timeout: 15_000 });
      await expect(row(page, 'n3')).toContainText('revoked');
      await page.waitForTimeout(3500);
      const revokes = writes(routes).filter((s) => s.path === '/api/servers/n3/revoke');
      expect(revokes).toHaveLength(1);
      expect(writes(routes)).toHaveLength(1);
      expect(routes.reads('/api/servers')).toBeGreaterThan(2);
      await expectNoHorizontalScroll(page);
      allowFailedLoad(pageErrors, 502);
    });

    test('remove-refused', async ({ page }) => {
      const routes = await routeServers(page, 'remove-refused');
      await openServers(page);
      await (await menuItem(page, 'nas-garage', 'Garage NAS', /^Remove…/)).click();
      const dlg = page.locator('[data-srv-confirm="remove"]');
      await expect(dlg).toBeVisible();
      await expect(dlg).toContainText('Remove Garage NAS (nas-garage)?');
      await expect(dlg.locator('[data-srv-expect="nas-garage"]')).toHaveText(REMOVE_REFUSED);
      await expect(dlg.locator('[data-srv-go], [data-srv-typed]')).toHaveCount(0);
      const close = dlg.locator('[data-srv-cancel]');
      await expect(close).toHaveText('Close');
      await expectNoA11yViolations(page);
      await close.click();
      await expect(dlg).toHaveCount(0);
      expect(writes(routes)).toEqual([]);
      expect(routes.authorizes).toEqual([]);
    });

    test('kubernetes', async ({ page }) => {
      const routes = await routeServers(page, 'kubernetes');
      await openServers(page, '', 'n1');
      const nav = page.getByRole('tablist', { name: 'Servers' });
      await expect(nav.getByRole('tab')).toHaveText(['Cluster nodes 4', 'High availability']);
      await expect(nav.locator('[data-srv-sub="servers"]')).toHaveAttribute('aria-selected', 'true');
      await expect(status(page)).toHaveText('4 cluster nodes on 2 sites · HA is on');
      const card = page.locator('#servers-root #servers');
      await expect(card).toContainText('Cluster nodes');
      expect(await card.locator('[data-server]').evaluateAll((r) => r.map((e) => e.getAttribute('data-server')))).toEqual(KUBE_ROWS);
      await expect(row(page, 'n1')).toContainText('server · home · main · ingress · storage');
      await expect(row(page, 'n3')).toContainText('server · cloud · fsn · ingress');
      await expect(row(page, 'n4')).toContainText('enrolling');
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // Add a cluster node…: the placement fields, the sites, the notice.
      await card.locator('[data-srv-act="add"]').click();
      const sheet = page.getByRole('dialog', { name: 'Add a cluster node' });
      const form = sheet.locator('[data-srv-add][data-srv-kind="cluster-node"]');
      await expect(form).toBeVisible();
      for (const h of ['role', 'class', 'site', 'ingress', 'storage', 'public'])
        await expect(form.locator(`[data-srv-add-${h}]`)).toBeVisible();
      expect(await form.locator('#srv-add-sites option').evaluateAll((o) => o.map((e) => (e as HTMLOptionElement).value))).toEqual([
        'main',
        'fsn',
      ]);
      await expect(form.locator('[data-srv-server-notice]')).toContainText(
        'Joining as a server gives this machine full control of the cluster (cluster-admin).'
      );
      await expectNoA11yViolations(page);
      await sheet.getByRole('button', { name: 'Cancel' }).click();
      await expect(sheet).toBeHidden();

      // The High availability pill: ?sub=ha (replaced), the nodes, the checklist.
      await nav.locator('[data-srv-sub="ha"]').click();
      await expect.poll(() => new URL(page.url()).searchParams.get('sub')).toBe('ha');
      const ha = page.locator('#ha-section #ha-root');
      await expect(ha).toBeVisible();
      await expect(page.locator('#servers-root')).toHaveCount(0);
      await expect(status(page)).toHaveText('4 cluster nodes on 2 sites · HA is on, 2 checklist items missing');
      await expect(ha.locator('[data-ha-banner]')).toContainText('High availability is experimental.');
      await expect(ha.locator('[data-ha-enabled]')).toContainText('HA is on');
      await expect(ha.locator('[data-ha-enabled]')).toContainText('One failure may lose the last seconds of writes');
      await expect(ha.locator('[data-ha-item]')).toHaveCount(9);
      expect(await ha.locator('[data-ha-item][data-ok="false"]').evaluateAll((r) => r.map((e) => e.getAttribute('data-ha-item')))).toEqual([
        'n_minus_1',
        'watchdog',
      ]);
      await expect(ha.locator('[data-ha-command]')).toHaveCount(0);
      expect(await ha.locator('[data-ha-node]').evaluateAll((r) => r.map((e) => e.getAttribute('data-ha-node')))).toEqual([
        'n1',
        'n2',
        'n3',
        'n4',
      ]);
      await expect(ha.locator('[data-ha-node="n2"]')).toContainText('until 22 Dec, 14:40');
      await expect(ha.locator('[data-ha-node="n2"] [data-ha-maint="off"]')).toBeVisible();
      await expect(ha.locator('[data-ha-quorum]')).toContainText('Vault 2/3');
      // Review Focus 3: the warning is text.
      await expect(ha.locator('[data-ha-warnings]')).toContainText(HOSTILE_WARNING);
      await expect(ha.locator('[data-ha-warnings] img')).toHaveCount(0);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // Maintenance on… n1 leaves fewer than 3 servers: the confirm, then the popup from its approve.
      await ha.locator('[data-ha-node="n1"] [data-ha-maint="on"]').click();
      const ask = page.locator('[data-ha-maint-confirm]');
      await expect(ask).toBeVisible();
      await expect(ask).toContainText('Maintenance on n1?');
      await expect(ask).toContainText('It leaves fewer than 3 servers working');
      await expect(ask.getByRole('button', { name: 'Cancel' })).toBeFocused();
      expect(writes(routes)).toEqual([]);
      await clickFresh(page, ask.locator('[data-ha-maint-go]'));
      await expect(toast(page, 'n1: maintenance on until 22 Dec, 14:05 (storage: replicas stay on 2 nodes)')).toBeVisible();
      expect(routes.authorizes).toHaveLength(1);
      expect(writes(routes)).toHaveLength(1);
      expect(writes(routes)[0]).toMatchObject({
        method: 'POST',
        path: '/api/ha/maintenance',
        body: { node: 'n1', on: true, confirm: true, code: FRESH_CODE },
      });

      // Back to the nodes: the URL drops sub.
      await nav.locator('[data-srv-sub="servers"]').click();
      await expect(page.locator('#servers-root [data-servers]')).toBeVisible();
      await expect.poll(() => new URL(page.url()).searchParams.get('sub')).toBe(null);
    });

    test('ha-off', async ({ page }) => {
      const routes = await routeServers(page, 'ha-off');
      await openServers(page, '&sub=ha');
      const ha = page.locator('#ha-section #ha-root');
      await expect(ha.locator('[data-ha-enabled]')).toContainText('HA is off');
      await expect(status(page)).toHaveText('4 cluster nodes on 2 sites · HA is off, 2 checklist items missing');
      expect(await ha.locator('[data-ha-item][data-ok="false"]').evaluateAll((r) => r.map((e) => e.getAttribute('data-ha-item')))).toEqual([
        'backup_destination',
        'watchdog',
      ]);
      await expect(ha.locator('[data-ha-command]')).toContainText('./portcullis ha enable');
      await expect(ha.locator('[data-ha-command]')).toContainText('Once every item is OK, turn HA on from the server’s command line');
      await expect(ha.locator('[data-ha-maint]')).toHaveCount(0);
      await expect(ha.locator('[data-ha-node]')).toHaveCount(4);
      expect(writes(routes)).toEqual([]);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('ha-error', async ({ page, pageErrors }) => {
      const routes = await routeServers(page, 'ha-error');
      await openServers(page, '&sub=ha');
      const ha = page.locator('#ha-section #ha-root');
      await expect(ha.locator('[data-ha-banner]')).toBeVisible();
      await expect(ha.locator('[data-ha-error]')).toHaveText(`The HA view couldn’t be read: 503 ${HA_ERROR}.`);
      await expect(ha).toContainText('HA is turned on from the server’s command line: ./portcullis ha enable.');
      // Nothing else draws.
      await expect(ha.locator('[data-ha-checklist], [data-ha-nodes], [data-ha-enabled]')).toHaveCount(0);
      const before = routes.reads('/api/ha');
      await ha.getByRole('button', { name: 'Try again' }).click();
      await expect.poll(() => routes.reads('/api/ha')).toBeGreaterThan(before);
      await expect(ha.locator('[data-ha-error]')).toBeVisible();
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      allowFailedLoad(pageErrors, 503);
    });

    test('impersonating', async ({ page }) => {
      const routes = await routeServers(page, 'impersonating');
      await openServers(page);
      const card = page.locator('#servers-root #servers');
      // Every write is off with the reason.
      await expectReadOnly(card.locator('[data-srv-act="add"]').first());
      await expectReadOnly(row(page, 'lab').locator('[data-srv-act="stop-enrol"]'));

      // ⋯: Revoke… and Remove… off with the reason.
      await row(page, 'attic-pi').getByRole('button', { name: 'More actions for attic-pi' }).click();
      if (isPhone(page)) {
        const menu = page.getByRole('dialog', { name: 'Attic Pi' });
        await expectReadOnly(menu.locator('[data-srv-act="revoke"]'));
        await expectReadOnly(menu.locator('[data-srv-act="remove"]'));
      } else {
        for (const act of ['revoke', 'remove']) {
          const it = page.locator(`[role="menuitem"][data-srv-act="${act}"]`);
          await expect(it).toHaveAttribute('aria-disabled', 'true');
          await expect(it).toContainText(READ_ONLY);
        }
      }
      await page.keyboard.press('Escape');
      await expect(page.locator('[data-srv-act="revoke"]')).toHaveCount(0);

      // The Settings sheet still opens, read only; Save is off with the reason.
      await row(page, 'nas-garage').locator('[data-srv-act="details"]').click();
      const sheet = page.getByRole('dialog', { name: 'Garage NAS' });
      await expect(sheet.locator('[data-srv-settings="nas-garage"]')).toBeVisible();
      await expect(sheet.locator('[data-srv-name]')).toHaveAttribute('readonly', '');
      await expect(sheet.locator('[data-srv-hour]')).toBeDisabled();
      await expectReadOnly(sheet.locator('[data-srv-act="save"]'));
      await page.keyboard.press('Escape');
      await expect(sheet).toBeHidden();
      await expectNoA11yViolations(page);
      expect(writes(routes)).toEqual([]);
      expect(routes.authorizes).toEqual([]);
    });

    test('impersonating on Kubernetes: the sub-nav and the HA page open, maintenance is off', async ({ page }) => {
      const routes = await routeServers(page, 'impersonating', { kube: true });
      await openServers(page, '', 'n1');
      await expectReadOnly(page.locator('#servers-root #servers [data-srv-act="add"]'));
      await page.getByRole('tablist', { name: 'Servers' }).locator('[data-srv-sub="ha"]').click();
      const ha = page.locator('#ha-section #ha-root');
      await expect(ha.locator('[data-ha-node]')).toHaveCount(4);
      await expectReadOnly(ha.locator('[data-ha-node="n1"] [data-ha-maint="on"]'));
      await expectReadOnly(ha.locator('[data-ha-node="n2"] [data-ha-maint="off"]'));
      await expect(page.locator('[data-ha-maint-confirm]')).toHaveCount(0);
      await expectNoHorizontalScroll(page);
      expect(writes(routes)).toEqual([]);
      expect(routes.authorizes).toEqual([]);
    });
  });
}
