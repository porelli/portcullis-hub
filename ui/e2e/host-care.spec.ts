/**
 * The Doctor page's Host care section (host care plan 03 Task 6) in every
 * project ({chromium, webkit, firefox} × {phone 390×844, desktop
 * 1440×900}) against the fixture Hub with host-care-fixtures.ts'
 * scenarios. The browser runs in Pacific/Auckland while the server's zone
 * is Europe/Rome: every time on the cards is Rome's.
 *
 * - off: one line per server, nothing else (no button, no badge);
 * - workers: an older agent's line without writes, the reboot dialog (apps
 *   down, no core backup), ops_file_stale's words, an offline worker as offline (not stale);
 * - the reboot line: scheduled (time, zone, announcement), postponed (the
 *   reason), a hold (the clear-hold command);
 * - the settings sheet: the strict PUT body, a 400's reason in words; the
 *   Hub's pending settings shown as pending;
 * - the reboot dialog: what happens, the 24 h limit with the earliest run,
 *   the stale and unreadable warnings (the writes stay on), then the fresh
 *   sign-in (one POST with the proof);
 *   a cancelled sign-in shows nothing and sends nothing;
 * - read only while impersonating; the kernel groups (5, then Show all);
 *   no sideways scroll; no axe violations in either theme;
 * - Kubernetes (plan 05): one card per cluster node, "Turn host care off"
 *   with a confirm and no "turn on" anywhere, the off text with the
 *   on-node commands and "Turned off by", the node's own windows, the
 *   pinned zone and the maintenance state, "Settings apply to every node".
 */
import type { Locator, Page } from '@playwright/test';
import { allowFailedLoad, readRecorded } from './apps-fixtures';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, test } from './helpers';
import { AUTHORIZE_URL, FRESH_CODE } from './updates-fixtures';
import { ATTIC_PI, NAS, PRIMARY } from './hub-settings-servers-fixtures';
import {
  HOLD_WHY,
  ON_OK,
  POSTPONED_TEXT,
  REFUSED_GRACE,
  routeHostCare,
  routeKubeHostCare,
  type HostCareRoutes,
  type HostCareScenario,
  type KubeHostCareRoutes,
  type KubeHostCareScenario,
} from './host-care-fixtures';
import { expectReadOnly, openPage } from './plan5-fixtures';

test.use({ timezoneId: 'Pacific/Auckland' });

const NOW_TEXT =
  'The server reboots now, after a core backup, if no Portcullis operation is running. Sign-in is down until it is back.';
const LIMIT_TEXT =
  'Host care reboots a server at most once in 24 hours. If it rebooted in the last 24 hours, this request waits until then (a reboot now stays valid for 6 hours, one for the window until that window ends).';
const OFF_LINE = (name: string) =>
  `Host care is off on ${name}. To turn it on, run ./portcullis host enable on that server.`;

const section = (page: Page) => page.locator('#doctor-root [data-hc-section]');
const card = (page: Page, id = 'primary') => page.locator(`[data-hc-card="${id}"]`);

async function open(page: Page, scenario: HostCareScenario, opts: { impersonating?: boolean } = {}): Promise<HostCareRoutes> {
  const routes = await routeHostCare(page, scenario, opts);
  await openPage(page, 'doctor/', '#doctor-root', 'Doctor');
  await expect(section(page).getByRole('heading', { name: 'Host care' })).toBeVisible();
  await expect(card(page)).toBeVisible();
  return routes;
}

/** A click that opens the fresh sign-in popup from the click itself; the popup posts the code back and closes. */
async function clickFresh(page: Page, control: Locator) {
  const [popup] = await Promise.all([page.waitForEvent('popup'), control.click()]);
  await expect.poll(() => popup.isClosed()).toBe(true);
}

async function rebootDialog(page: Page, name: 'Reboot now' | 'Reboot in the next window'): Promise<Locator> {
  await card(page).getByRole('button', { name }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg).toBeVisible();
  return dlg;
}

test('the host care recorded fixture matches its data', () => {
  expect(readRecorded('_api_servers_primary_hostcare.json')).toEqual(ON_OK);
});

test('host care off shows one line per server and no buttons', async ({ page }) => {
  const routes = await open(page, 'off');
  await expect(card(page, 'primary')).toHaveText(OFF_LINE(PRIMARY.name));
  // The command shows as code.
  await expect(card(page, 'primary').locator('code')).toHaveText('./portcullis host enable');
  // The list is the primary alone here: no other server is read or shown.
  await expect(section(page).locator('[data-hc-card]')).toHaveCount(1);
  for (const id of ['attic-pi', 'lab', 'nas-garage']) expect(routes.reads(`/api/servers/${id}/hostcare`), id).toBe(0);
  await expect(section(page).getByRole('button')).toHaveCount(0);
  await expect(section(page).locator('[data-hc-badge]')).toHaveCount(0);
  // Under the heading, only the line: no intro.
  await expect(section(page).locator('[data-hc-intro]')).toBeHidden();
});

test('worker card shows older agent', async ({ page }) => {
  await open(page, 'worker_older_agent');
  const worker = card(page, NAS.id);
  await expect(worker.locator('[data-hc-state]')).toHaveText(
    "This server's agent is older than the Hub: ./portcullis worker upgrade on it"
  );
  await expect(worker.locator('code')).toHaveText('./portcullis worker upgrade');
  await expect(worker.getByRole('button')).toHaveCount(0);
  // The primary's card is as ever.
  await expect(card(page).getByRole('button', { name: 'Reboot now' })).toBeEnabled();
});

test('worker reboot dialog says apps down, no backup', async ({ page }) => {
  const routes = await open(page, 'worker_on');
  const worker = card(page, NAS.id);
  await expect(worker.locator('[data-hc-reboot]')).toHaveText(
    "Postponed: the primary's Hub hasn't reached this server for over 10 minutes; next try 27 Dec 2026, 03:00 CET"
  );
  await worker.getByRole('button', { name: 'Reboot now' }).click();
  const dlg = page.getByRole('dialog', { name: `Reboot ${NAS.name} now?` });
  await expect(dlg).toContainText(
    'The server reboots now, if no Portcullis operation is running. Its apps are down until it is back; no core backup is needed.'
  );
  await clickFresh(page, dlg.getByRole('button', { name: 'Sign in and reboot' }));
  await expect(dlg).toBeHidden();
  expect(routes.posts).toHaveLength(1);
});

const OFFLINE_LINE = "This server is offline: settings and reboot requests can't reach it until it's back.";

async function expectNoWrites(worker: Locator) {
  await expect(worker.locator('[data-hc-offline]')).toHaveText(OFFLINE_LINE);
  for (const name of ['Change settings', 'Reboot now', 'Reboot in the next window'])
    await expect(worker.getByRole('button', { name })).toBeDisabled();
}

test('an offline worker shows its last status as offline, with when it was read', async ({ page }) => {
  await open(page, 'worker_offline_stale');
  const worker = card(page, ATTIC_PI.id);
  await expect(worker.locator('[data-hc-badge]').first()).toHaveText('Offline');
  // How long ago is the page's clock (the fixture's read_at is fixed); the time is Rome's.
  await expect(worker.locator('[data-hc-stale]')).toHaveText(
    /^Attic Pi is offline: its status was last read .+ ago, at 22 Dec 2026, 12:05 CET$/
  );
  await expectNoWrites(worker);
  // The primary's writes stay on.
  await expect(card(page).getByRole('button', { name: 'Reboot now' })).toBeEnabled();
});

test('an offline worker with no last status offers no writes', async ({ page }) => {
  await open(page, 'worker_offline_unreadable');
  const worker = card(page, ATTIC_PI.id);
  await expect(worker.locator('[data-hc-state]')).toHaveText("Can't read host care's status.");
  await expectNoWrites(worker);
});

test('scheduled reboot shows time, zone and announcement', async ({ page }) => {
  await open(page, 'scheduled');
  const line = card(page).locator('[data-hc-reboot]');
  await expect(line).toContainText('Scheduled for 27 Dec 2026, 03:00 CET');
  await expect(line).toContainText('announced 24 hours ago');
  await expect(card(page).locator('[data-hc-zone]')).toHaveText('Times in Europe/Rome (the server’s zone).');
});

test('postponed shows reason', async ({ page }) => {
  await open(page, 'postponed');
  await expect(card(page).locator('[data-hc-reboot]')).toHaveText(
    `Postponed: ${POSTPONED_TEXT}; next try 27 Dec 2026, 03:00 CET`
  );
});

test('hold shows clear-hold command', async ({ page }) => {
  await open(page, 'hold');
  await expect(card(page).locator('[data-hc-reboot]')).toHaveText(
    `Hold: ${HOLD_WHY}. Run sudo ./portcullis host clear-hold on ${PRIMARY.name}`
  );
});

test('save settings sends the strict body', async ({ page, pageErrors }) => {
  const routes = await open(page, 'on_ok');
  await expect(card(page).locator('[data-hc-settings]')).toHaveText(
    'Mode C · window Sun 03:00 for 2 h · grace 14 days · security updates'
  );
  await card(page).getByRole('button', { name: 'Change settings' }).click();
  const sheet = page.getByRole('dialog', { name: `Host care on ${PRIMARY.name}` });
  await expect(sheet).toBeVisible();
  // It starts from the effective settings.
  await expect(sheet.getByRole('radio', { name: /^C\b/ })).toBeChecked();
  await expect(sheet.getByRole('checkbox', { name: 'Sun' })).toBeChecked();
  await expect(sheet.getByLabel('Length')).toHaveValue('120');

  await sheet.getByRole('radio', { name: /^A\b/ }).check();
  await sheet.getByRole('checkbox', { name: 'Mon' }).check();
  await sheet.getByLabel('Start').fill('04:15');
  await sheet.getByLabel('Length').selectOption('150');
  await sheet.getByRole('radio', { name: 'All updates' }).check();

  // A 400: the reason id in words, the sheet stays.
  await sheet.getByLabel('Grace period (days)').fill(String(REFUSED_GRACE));
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet.getByRole('alert')).toHaveText('The Hub refused the settings: the grace period must be 1 to 90 days.');
  allowFailedLoad(pageErrors, 400);

  await sheet.getByLabel('Grace period (days)').fill('7');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
  expect(routes.puts).toHaveLength(2);
  const body = routes.puts[1] as Record<string, unknown>;
  expect(body).toEqual({ mode: 'A', window: { days: ['mon', 'sun'], start: '04:15', minutes: 150 }, grace_days: 7, updates: 'all' });
  expect(Object.keys(body).sort()).toEqual(['grace_days', 'mode', 'updates', 'window']);
  expect(Object.keys(body.window as object).sort()).toEqual(['days', 'minutes', 'start']);
});

test('shows pending settings', async ({ page }) => {
  await open(page, 'pending_settings');
  const pending = card(page).locator('[data-hc-pending-settings]');
  await expect(pending).toContainText('Waiting for the host to apply (seq 8)');
  await expect(pending).toContainText('Mode A · window Mon, Thu 22:30 for 3 h · grace 7 days · all updates');
  // The host's own (seq 7) is said to be what runs now, not the new ones as saved.
  await expect(card(page).locator('[data-hc-settings]')).toHaveText(
    'In effect: Mode C · window Sun 03:00 for 2 h · grace 14 days · security updates'
  );
  await card(page).getByRole('button', { name: 'Change settings' }).click();
  const sheet = page.getByRole('dialog', { name: `Host care on ${PRIMARY.name}` });
  await expect(sheet.getByRole('radio', { name: /^A\b/ })).toBeChecked();
  await expect(sheet.getByLabel('Start')).toHaveValue('22:30');
});

test('unreadable still shows the pending settings and request', async ({ page }) => {
  await open(page, 'unreadable_pending');
  await expect(card(page).locator('[data-hc-state]')).toHaveText("Can't read host care's status.");
  await expect(card(page).locator('[data-hc-pending-settings]')).toHaveText(
    'Waiting for the host to apply (seq 8): Mode A · window Mon, Thu 22:30 for 3 h · grace 7 days · all updates'
  );
  await expect(card(page).locator('[data-hc-pending-request]')).toHaveText(
    'Reboot request sent (in the next window): waiting for the host to take it.'
  );
  await expect(section(page).locator('[data-hc-intro]')).toBeVisible();
});

test('reboot now goes through fresh sign-in', async ({ page }) => {
  const routes = await open(page, 'on_pending');
  const dlg = await rebootDialog(page, 'Reboot now');
  await expect(dlg).toContainText(NOW_TEXT);
  await expect(dlg).toContainText('A fresh sign-in follows.');
  expect(routes.posts).toHaveLength(0);
  await clickFresh(page, dlg.getByRole('button', { name: 'Sign in and reboot' }));
  await expect(dlg).toBeHidden();
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Reboot requested.' })).toBeVisible();
  expect(routes.authorizes).toHaveLength(1);
  expect(routes.posts).toHaveLength(1);
  const body = routes.posts[0] as Record<string, string>;
  expect(Object.keys(body).sort()).toEqual(['code', 'code_verifier', 'nonce', 'when']);
  expect(body.when).toBe('now');
  expect(body.code).toBe(FRESH_CODE);
  expect(body.code_verifier).not.toBe('');
  expect(body.nonce).not.toBe('');
});

test('a cancelled sign-in shows nothing and sends nothing', async ({ page }) => {
  const routes = await open(page, 'on_pending');
  // The sign-in window stays open (no answer) until the dialog is cancelled.
  await page.context().route(
    (url) => url.href.startsWith(AUTHORIZE_URL),
    (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Sign in</title><p>Waiting' })
  );
  const dlg = await rebootDialog(page, 'Reboot in the next window');
  const [popup] = await Promise.all([page.waitForEvent('popup'), dlg.getByRole('button', { name: 'Sign in and reboot' }).click()]);
  await dlg.getByRole('button', { name: 'Cancel' }).click();
  await expect(dlg).toBeHidden();
  await expect.poll(() => popup.isClosed()).toBe(true);
  // Nothing shows (the route announcer's empty alert aside): no refusal, no toast.
  await expect(section(page).getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
  expect(routes.posts).toHaveLength(0);
});

test('reboot warns when stale', async ({ page }) => {
  await open(page, 'stale');
  await expect(card(page).locator('[data-hc-stale]')).toHaveText("status is 5 hours old (by the Hub's clock)");
  for (const name of ['Change settings', 'Reboot now', 'Reboot in the next window'])
    await expect(card(page).getByRole('button', { name })).toBeEnabled();
  const dlg = await rebootDialog(page, 'Reboot now');
  await expect(dlg.locator('[data-hc-dialog-stale]')).toHaveText(
    "Host care hasn't reported for 5 hours; the request runs when it next does."
  );
});

test('reboot warns when unreadable', async ({ page }) => {
  const routes = await open(page, 'unreadable');
  await expect(card(page).locator('[data-hc-state]')).toHaveText("Can't read host care's status.");
  for (const name of ['Change settings', 'Reboot now', 'Reboot in the next window'])
    await expect(card(page).getByRole('button', { name })).toBeEnabled();
  const dlg = await rebootDialog(page, 'Reboot in the next window');
  await expect(dlg.locator('[data-hc-dialog-stale]')).toHaveText(
    "Host care's status can't be read; the request runs when host care next reads it."
  );
  await expect(dlg.locator('[data-hc-limit]')).toHaveText(LIMIT_TEXT);
  await clickFresh(page, dlg.getByRole('button', { name: 'Sign in and reboot' }));
  await expect(dlg).toBeHidden();
  expect(routes.posts).toHaveLength(1);
  expect((routes.posts[0] as Record<string, string>).when).toBe('window');
  // Change settings starts from the defaults (nothing known).
  await card(page).getByRole('button', { name: 'Change settings' }).click();
  const sheet = page.getByRole('dialog', { name: `Host care on ${PRIMARY.name}` });
  await expect(sheet.locator('[data-hc-sheet-stale]')).toHaveText(
    "Host care's status can't be read; the settings apply when host care next reads it. The form shows the defaults, not this server's settings."
  );
  await expect(sheet.getByRole('radio', { name: /^C\b/ })).toBeChecked();
  await expect(sheet.getByLabel('Length')).toHaveValue('120');
});

test('reboot dialog names the 24 h limit', async ({ page }) => {
  await open(page, 'on_pending');
  for (const name of ['Reboot now', 'Reboot in the next window'] as const) {
    const dlg = await rebootDialog(page, name);
    await expect(dlg.locator('[data-hc-limit]')).toHaveText(LIMIT_TEXT);
    await expect(dlg.locator('[data-hc-earliest]')).toHaveText(
      'Host care rebooted this server 3 hours ago: this request can run from 23 Dec 2026, 09:05 CET.'
    );
    if (name === 'Reboot now') {
      // A reboot now never waits for the window; held 21 h, past its 6 h, it says it won't run.
      // Only the expiry note may name the next window (as the alternative to ask for).
      const rest = await dlg.evaluate((el) => {
        const c = el.cloneNode(true) as HTMLElement;
        c.querySelectorAll('[data-hc-expires]').forEach((n) => n.remove());
        return c.textContent ?? '';
      });
      expect(rest).not.toMatch(/next window|waits for the window/);
      await expect(dlg.locator('[data-hc-expires]')).toHaveText(
        'This request expires before then and will not run. Ask for the next window instead, or run ./portcullis host reboot on the server.'
      );
    } else {
      // The next window (27 Dec) ends after the earliest run: no expiry.
      await expect(dlg.locator('[data-hc-expires]')).toHaveCount(0);
    }
    await dlg.getByRole('button', { name: 'Cancel' }).click();
    await expect(dlg).toBeHidden();
  }
});

test('read-only while impersonating', async ({ page }) => {
  const routes = await open(page, 'on_pending', { impersonating: true });
  for (const name of ['Change settings', 'Reboot now', 'Reboot in the next window'])
    await expectReadOnly(card(page).getByRole('button', { name }));
  expect(routes.puts).toHaveLength(0);
  expect(routes.posts).toHaveLength(0);
});

test('host_care_phone_no_horizontal_scroll', async ({ page }) => {
  await open(page, 'many_groups');
  const rows = card(page).locator('[data-hc-kernel] [data-hc-group]');
  await expect(rows).toHaveCount(5);
  await expect(card(page).locator('[data-hc-checks] li')).toHaveCount(2);
  await card(page).getByRole('button', { name: 'Show all (50)' }).click();
  await expect(rows).toHaveCount(50);
  await expect(card(page).locator('[data-hc-kernel]')).toContainText('3 older groups were dropped');
  await expectNoHorizontalScroll(page);
});

for (const theme of ['dark', 'light'] as const) {
  test(`no a11y violations (${theme})`, async ({ page }) => {
    await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    await open(page, 'many_groups');
    await expectNoA11yViolations(page);
    await card(page).getByRole('button', { name: 'Change settings' }).click();
    await expect(page.getByRole('dialog', { name: `Host care on ${PRIMARY.name}` })).toBeVisible();
    await expectNoA11yViolations(page);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
    const dlg = await rebootDialog(page, 'Reboot now');
    await expect(dlg).toContainText(NOW_TEXT);
    await expectNoA11yViolations(page);
  });
}

// ── Kubernetes (plan 05): every cluster node through nodeadm ──

const KUBE_OFF_LINE = (name: string) =>
  `Host care is off on ${name}. To turn it on, run sudo /usr/local/lib/portcullis/nodeagent hostcare enable on that node ` +
  '(or ./portcullis host enable on the install host, or join it with --hostcare).';

async function openKube(page: Page, scenario: KubeHostCareScenario): Promise<KubeHostCareRoutes> {
  const routes = await routeKubeHostCare(page, scenario);
  await openPage(page, 'doctor/', '#doctor-root', 'Doctor');
  await expect(section(page).getByRole('heading', { name: 'Host care' })).toBeVisible();
  await expect(card(page, 'n1')).toBeVisible();
  return routes;
}

test('kube node turn off (no turn on control)', async ({ page }) => {
  const routes = await openKube(page, 'kube_nodes');
  // One card per cluster node; the primary is no host here, the enrolling node has none.
  for (const id of ['n1', 'n2', 'n3']) await expect(card(page, id)).toBeVisible();
  await expect(section(page).locator('[data-hc-card]')).toHaveCount(3);
  expect(routes.reads('/api/servers/primary/hostcare')).toBe(0);
  expect(routes.reads('/api/servers/n4/hostcare')).toBe(0);
  await expect(section(page).getByRole('button', { name: /turn (host care )?on|enable/i })).toHaveCount(0);

  await card(page, 'n2').getByRole('button', { name: 'Turn host care off' }).click();
  const dlg = page.getByRole('dialog', { name: 'Turn host care off on NUC 2?' });
  await expect(dlg).toBeVisible();
  await expect(dlg).toContainText('It can only be turned on again on the node itself.');
  expect(routes.offs).toHaveLength(0);
  await dlg.getByRole('button', { name: 'Turn off' }).click();
  await expect(dlg).toBeHidden();
  expect(routes.offs).toEqual([{ id: 'n2', body: { enabled: false } }]);
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Host care is being turned off on NUC 2.' })).toBeVisible();
  // Read again: off, and still no way to turn it on from here.
  await expect(card(page, 'n2').locator('[data-hc-state="off"]')).toHaveText(KUBE_OFF_LINE('NUC 2'));
  await expect(card(page, 'n2').getByRole('button')).toHaveCount(0);
  await expectNoHorizontalScroll(page);
});

test('off node shows turned off by and the on-node command', async ({ page }) => {
  await openKube(page, 'kube_node_turned_off_by');
  const off = card(page, 'n2');
  await expect(off.locator('[data-hc-state="off"]')).toHaveText(KUBE_OFF_LINE('NUC 2'));
  await expect(off.locator('code')).toHaveText(['sudo /usr/local/lib/portcullis/nodeagent hostcare enable', './portcullis host enable']);
  await expect(off.locator('[data-hc-off-by]')).toHaveText('Turned off by alice at 21 Dec 2026, 09:30 UTC');
  await expect(off.getByRole('button')).toHaveCount(0);
  await expect(off.locator('[data-hc-badge]')).toHaveCount(0);
});

test('a node turned off on itself shows no turned off by', async ({ page }) => {
  await openKube(page, 'kube_node_off');
  await expect(card(page, 'n2').locator('[data-hc-state="off"]')).toHaveText(KUBE_OFF_LINE('NUC 2'));
  await expect(card(page, 'n2').locator('[data-hc-off-by]')).toHaveCount(0);
});

test('windows show self-entries', async ({ page }) => {
  await openKube(page, 'kube_windows');
  const rows = card(page, 'n1').locator('[data-hc-windows] li');
  await expect(rows).toHaveText([
    '20 Dec 2026, 03:00 CET – 20 Dec 2026, 03:25 CET, in its window',
    '22 Dec 2026, 11:50 CET – still open, for a reboot request',
  ]);
  await expect(card(page, 'n1').locator('[data-hc-window="open"]')).toHaveCount(1);
  await expect(card(page, 'n2').locator('[data-hc-windows] li')).toHaveText(['13 Dec 2026, 03:00 CET – 13 Dec 2026, 03:30 CET, in its window']);
  await expect(card(page, 'n3').locator('[data-hc-windows]')).toHaveCount(0);
});

test('zone shown next to the window', async ({ page }) => {
  await openKube(page, 'kube_maintenance_wanted');
  await expect(card(page, 'n1').locator('[data-hc-zone]')).toHaveText("Window times in Europe/Rome (from the node's first report)");
  await expect(card(page, 'n1').locator('[data-hc-maintenance]')).toHaveText("Maintenance: waiting for nodeadm's window");
  await expect(card(page, 'n2').locator('[data-hc-maintenance]')).toHaveCount(0);
});

test('settings sheet says every node', async ({ page }) => {
  const routes = await openKube(page, 'kube_nodes');
  await card(page, 'n3').getByRole('button', { name: 'Change settings' }).click();
  const sheet = page.getByRole('dialog', { name: 'Host care on Hetzner' });
  await expect(sheet.locator('[data-hc-sheet-cluster]')).toHaveText(
    "Settings apply to every node. Nodes reboot one at a time, in nodeadm's maintenance window."
  );
  await expect(sheet).toContainText('In the server’s time zone (Europe/Rome).');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
  expect(routes.puts).toHaveLength(1);
});

for (const theme of ['dark', 'light'] as const) {
  test(`kube cards have no a11y violations (${theme})`, async ({ page }) => {
    await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    await openKube(page, 'kube_windows');
    await expectNoA11yViolations(page);
    await card(page, 'n2').getByRole('button', { name: 'Turn host care off' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expectNoA11yViolations(page);
  });
}
