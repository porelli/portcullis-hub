/**
 * people.<domain>'s shell (Plan 9.0) in every project ({chromium, webkit,
 * firefox} × {phone 390×844, desktop 1440×900}) and both themes, against
 * the fixture Hub with people-fixtures.ts' scenarios:
 * - nav by role: bob, dana and alice see the mockup's items; Sites has
 *   the Portal, People (current) and Sign-in for everyone (from the
 *   session, never the browser's host) and the Hub for alice only;
 * - the user menu at desktop size (#who: Your page, Your sign-in methods,
 *   Sign out) and the drawer at phone size (ending with "Signed in as bob"
 *   and Sign out); choosing an item closes either;
 * - impersonating: the banner on every page with its line and reason, Sign
 *   out reads "Stop and sign out", Stop (and Stop and sign out) POSTs the
 *   stop, then the sign-out form (answered here: nothing leaves the
 *   machine);
 * - the bare Stop page: no sidebar; a failed session read and Try again;
 *   the Hub banner's Stop link (<people_url>impersonation/stop) reaches it;
 * - old tabs land: the old hash links of both pages land on their routes.
 * Every test asserts axe, no horizontal scroll and (the helpers' guard) no
 * console or CSP error.
 */
import type { Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { allowFailedLoad, routeApps } from './apps-fixtures';
import { HUB_URL, PEOPLE_HEADER, PEOPLE_URL } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, settle, test } from './helpers';
import { IMP_REASON, SESSION_500, SIGN_OUT, answer, routePeople } from './people-fixtures';

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

const EVERYONE = ['People', 'Groups', 'Org chart', 'My apps', 'Sign-in', 'VPN devices'];
const NAV: Record<'bob' | 'dana' | 'alice', { items: string[]; sites: string[] }> = {
  bob: { items: EVERYONE, sites: ['Portal', 'People', 'Sign-in'] },
  dana: { items: [...EVERYONE, 'SSH access'], sites: ['Portal', 'People', 'Sign-in'] },
  alice: { items: [...EVERYONE, 'SSH access', 'Setup'], sites: ['Portal', 'Hub', 'People', 'Sign-in'] },
};

const STOP_PATH = '/api/me/impersonation/stop';

/** <people>/<path>: the shell is up with its "People · <domain>" header. */
async function openPeople(page: Page, path = '') {
  await page.goto(PEOPLE_URL + path);
  await expect(page.getByTestId('pc-session-loading')).toHaveCount(0);
  await expect(page.locator('header').getByText(PEOPLE_HEADER, { exact: true })).toBeVisible();
}

/** The nav as drawn: the sidebar at desktop size, the open drawer at phone size. */
async function openNav(page: Page) {
  if (!isPhone(page)) return page.locator('#pc-sidebar');
  await page.getByRole('button', { name: 'Open navigation' }).click();
  const drawer = page.getByRole('dialog', { name: 'Navigation' });
  await expect(drawer).toBeVisible();
  return drawer;
}

async function checks(page: Page) {
  await expectNoHorizontalScroll(page);
  await expectNoA11yViolations(page);
}

/**
 * The open user menu: axe on the menu itself. (Radix's modal menu sets
 * aria-hidden on the rest of the page while it is open, and traps focus in
 * the menu; axe's aria-hidden-focus reads the page behind as focusable, so
 * the whole page is checked before the menu opens and after it closes.)
 */
async function menuChecks(page: Page) {
  await expectNoHorizontalScroll(page);
  const results = await new AxeBuilder({ page })
    .include('[role="menu"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    for (const who of ['bob', 'dana', 'alice'] as const) {
      test(`nav by role: ${who}`, async ({ page }) => {
        const routes = await routePeople(page, who);
        await openPeople(page);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await expect(page.locator('#who-name')).toHaveText(who);
        const nav = await openNav(page);
        await expect(nav.locator('a:not([data-site])')).toHaveText(NAV[who].items);
        await expect(nav.locator('a:not([data-site])', { hasText: 'People' })).toHaveAttribute('aria-current', 'page');
        await expect(nav.getByText('Sites', { exact: true })).toBeVisible();
        await expect(nav.locator('a[data-site]')).toHaveText(NAV[who].sites);
        // From the session (its domain, hub_url and people_url), never the browser's host.
        await expect(nav.locator('a[data-site="portal"]')).toHaveAttribute('href', 'https://example.org/');
        if (who === 'alice') await expect(nav.locator('a[data-site="hub"]')).toHaveAttribute('href', HUB_URL);
        await expect(nav.locator('a[data-site="people"]')).toHaveAttribute('href', PEOPLE_URL);
        await expect(nav.locator('a[data-site="people"]')).toHaveAttribute('aria-current', 'page');
        await expect(nav.locator('a[data-site="signin"]')).toHaveAttribute('href', `${PEOPLE_URL}signin/`);
        for (const a of await nav.locator('a[data-site]:not([aria-current])').all())
          await expect(a).toHaveAttribute('rel', 'noopener noreferrer');
        await checks(page);
        expect(routes.sent).toEqual([]);
      });
    }

    test('user menu and drawer', async ({ page }) => {
      const routes = await routePeople(page, 'bob');
      await openPeople(page);
      await settle(page);
      await checks(page);
      if (!isPhone(page)) {
        await expect(page.getByRole('button', { name: 'Open navigation' })).toHaveCount(0);
        await page.locator('#who').click();
        const menu = page.getByRole('menu');
        await expect(menu).toBeVisible();
        await expect(menu.getByText('Signed in as')).toContainText('bob');
        await expect(menu.getByRole('menuitem')).toHaveText(['Your page', 'Your sign-in methods', 'Sign out']);
        await expect(menu.locator('form[data-pn-signout]')).toHaveAttribute('action', SIGN_OUT);
        await expect(menu.getByRole('menuitem', { name: 'Your page' })).toHaveAttribute('href', '/people/?name=bob');
        await menuChecks(page);
        await menu.getByRole('menuitem', { name: 'Your sign-in methods' }).click();
        await expect(menu).toBeHidden();
        await expect(page).toHaveURL(`${PEOPLE_URL}signin/`);
      } else {
        const drawer = await openNav(page);
        // It ends with who is signed in and Sign out.
        const end = drawer.locator('> div').last();
        await expect(end).toContainText('Signed in as bob');
        await expect(end.getByRole('button', { name: 'Sign out' })).toBeVisible();
        await expect(end.locator('form[data-pn-signout]')).toHaveAttribute('action', SIGN_OUT);
        await checks(page);
        await drawer.getByRole('link', { name: 'Groups' }).click();
        await expect(drawer).toBeHidden();
        await expect(page).toHaveURL(`${PEOPLE_URL}groups/`);
      }
      // The chosen page is drawn (Sign-in at desktop size, Groups on a phone).
      await expect(page.locator('main#people h1')).toHaveText(isPhone(page) ? 'Groups' : 'Sign-in');
      await checks(page);
      expect(routes.sent).toEqual([]);
      expect(routes.signOuts).toEqual([]);
    });

    test('impersonating: the banner on every page, Stop posts and then signs out', async ({ page }) => {
      const routes = await routePeople(page, 'imp');
      const line = new RegExp(`^You are signed in as bob \\(by alice\\) · reason “${IMP_REASON}” · 1[23] min left$`);
      for (const path of ['', 'groups/', 'org/', 'my-apps/', 'signin/', 'ssh/', 'setup/', 'people/?name=bob']) {
        await openPeople(page, path);
        const banner = page.locator('#pc-imp-banner');
        await expect(banner, path).toBeVisible();
        await expect(banner.locator('[data-imp-msg]')).toHaveText(line);
        await expect(page.locator('#pc-imp-stop')).toBeVisible();
        // First, at the top, before the header.
        const top = await banner.evaluate((b) => ({
          top: Math.round(b.getBoundingClientRect().top),
          before: !!(b.compareDocumentPosition(document.querySelector('header')!) & Node.DOCUMENT_POSITION_FOLLOWING),
        }));
        expect(top).toEqual({ top: 0, before: true });
        await checks(page);
      }
      await settle(page);

      // Sign out reads "Stop and sign out" (the menu also says what it ends first).
      if (!isPhone(page)) {
        await page.locator('#who').click();
        const item = page.getByRole('menuitem', { name: /Stop and sign out/ });
        await expect(item).toContainText('ends signing in as bob first');
        await menuChecks(page);
        await page.keyboard.press('Escape');
        await expect(page.getByRole('menu')).toBeHidden();
        await checks(page);
      } else {
        const drawer = await openNav(page);
        await expect(drawer.getByRole('button', { name: 'Stop and sign out' })).toBeVisible();
        await checks(page);
        await page.keyboard.press('Escape');
        await expect(drawer).toBeHidden();
      }
      expect(routes.sent).toEqual([]);

      await page.locator('#pc-imp-stop').click();
      await page.waitForURL(SIGN_OUT);
      await expect(page.getByRole('heading', { name: 'Signed out' })).toBeVisible();
      expect(routes.sent.map((s) => `${s.method} ${s.path}`)).toEqual([`POST ${STOP_PATH}`]);
      expect(routes.signOuts).toEqual([`POST ${SIGN_OUT}`]);
    });

    test('impersonating: Stop and sign out stops first, then signs out', async ({ page }) => {
      const routes = await routePeople(page, 'imp');
      await openPeople(page);
      await settle(page);
      if (!isPhone(page)) {
        await page.locator('#who').click();
        await page.getByRole('menuitem', { name: /Stop and sign out/ }).click();
      } else {
        const drawer = await openNav(page);
        await drawer.getByRole('button', { name: 'Stop and sign out' }).click();
      }
      await page.waitForURL(SIGN_OUT);
      await expect(page.getByRole('heading', { name: 'Signed out' })).toBeVisible();
      expect(routes.sent.map((s) => `${s.method} ${s.path}`)).toEqual([`POST ${STOP_PATH}`]);
      expect(routes.signOuts).toEqual([`POST ${SIGN_OUT}`]);
    });

    test('Stop page: no sidebar; a failed read and Try again', async ({ page, pageErrors }) => {
      await routePeople(page, 'imp');
      await page.goto(`${PEOPLE_URL}impersonation/stop/`);
      await expect(page.locator('#imp-stop')).toBeVisible();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Stop signing in as someone else');
      await expect(page.getByRole('button', { name: 'Stop signing in as bob' })).toBeVisible();
      await expect(page.locator('#imp-stop')).toContainText(`reason “${IMP_REASON}”`);
      await expect(page.locator('#pc-sidebar')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Open navigation' })).toHaveCount(0);
      await expect(page.locator('#pc-imp-banner')).toHaveCount(0);
      await expect(page.locator('header')).toHaveCount(0);
      await expect(page.locator('[data-imp-stop-body]')).toHaveAttribute('data-domain', 'example.org');
      await checks(page);

      // session-500: the failed state, and Try again reads again.
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      const routes = await routePeople(page, 'session-500');
      await page.reload();
      const alert = page.locator('#imp-stop [role="alert"]');
      await expect(alert).toHaveText(
        `Couldn’t check whether this browser is signed in as someone else: ${SESSION_500}.`
      );
      await expect(page.locator('#pc-sidebar')).toHaveCount(0);
      await checks(page);
      const before = routes.sessionReads();
      expect(before).toBeGreaterThan(0);
      await page.getByRole('button', { name: 'Try again' }).click();
      await expect.poll(() => routes.sessionReads()).toBe(before + 1);
      await expect(alert).toBeVisible();
      // The read works again: bob isn't signed in as anyone else.
      routes.heal();
      await page.getByRole('button', { name: 'Try again' }).click();
      await expect(page.locator('[data-imp-nothing]')).toHaveText(
        'Nothing to stop: this browser isn’t signed in as someone else.'
      );
      await checks(page);
      expect(routes.sent).toEqual([]);
      allowFailedLoad(pageErrors, 500);
    });

    test('the Hub banner’s Stop link reaches the people Stop page', async ({ page }) => {
      await routePeople(page, 'imp');
      // The Hub's session, signed in as someone else.
      await page.route(
        (url) => url.href === `${HUB_URL}api/session`,
        async (r) => {
          const res = await r.fetch();
          const json = await res.json();
          json.impersonation = {
            admin: 'alice',
            target: 'bob',
            expires_at: new Date(Date.now() + 12 * 60_000 + 30_000).toISOString(),
            reason: IMP_REASON,
          };
          json.fresh_auth = null;
          return answer(r, json);
        }
      );
      const target = `${PEOPLE_URL}impersonation/stop`;
      // The Go server redirects the slashless form to the page (the banner now links with its slash).
      const raw = await page.request.get(target, { maxRedirects: 0 });
      // Next's export serves the slash form: the Go server answers 308 to it.
      expect(raw.status()).toBe(308);
      expect(new URL(raw.headers()['location'] ?? '', target).href).toBe(`${target}/`);

      // The Hub's / opens Apps: its API routed (apps-fixtures' idle).
      await routeApps(page, 'idle');
      await page.goto(HUB_URL);
      await page.waitForURL(`${HUB_URL}apps/`);
      await expect(page.locator('#pc-imp-banner')).toBeVisible();
      const stop = page.locator('#pc-imp-stop');
      await expect(stop).toHaveAttribute('href', `${target}/`);
      await checks(page);
      await settle(page);
      await stop.click();
      await page.waitForURL(`${target}/`);
      await expect(page.getByRole('button', { name: 'Stop signing in as bob' })).toBeVisible();
      await checks(page);
    });

    test('old tabs land', async ({ page }) => {
      const routes = await routePeople(page, 'alice');
      // people.html's own hash links (the four route lines and the old tabs).
      const people: [string, string, string][] = [
        ['#people', '', 'people'],
        ['#groups/family', 'groups/?name=family', 'groups'],
        ['#people/bob', 'people/?name=bob', 'people'],
        ['#users/bob?password', 'people/?name=bob&action=password', 'people'],
        ['#invite?username=bob', 'people/?action=new&username=bob', 'people'],
        ['#org', 'org/', 'org'],
      ];
      for (const [hash, to, panel] of people) {
        await page.goto(PEOPLE_URL + hash);
        await expect(page, hash).toHaveURL(PEOPLE_URL + to);
        await expect(page.locator(`main#people [data-panel="${panel}"]`), hash).toBeVisible();
        await expect(page.locator('header').getByText(PEOPLE_HEADER, { exact: true })).toBeVisible();
        await settle(page);
      }
      await checks(page);
      // The Hub's old directory links land on people.<domain> (TestHubPeopleRedirects).
      const hub: [string, string][] = [
        ['#users', ''],
        ['#users/carol', 'people/?name=carol'],
        ['#users/carol?invite', 'people/?name=carol&action=invite'],
        ['#users?create&username=erin', 'people/?action=new&username=erin'],
        ['#groups/office_milan', 'groups/?name=office_milan'],
      ];
      for (const [hash, to] of hub) {
        await page.goto(HUB_URL + hash);
        await expect(page, hash).toHaveURL(PEOPLE_URL + to);
        await expect(page.locator('main#people [data-panel]'), hash).toBeVisible();
        await settle(page);
      }
      await checks(page);
      expect(routes.sent).toEqual([]);
    });
  });
}
