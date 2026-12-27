/**
 * people.<domain>'s My apps (Plan 9f) in every project ({chromium, webkit,
 * firefox} × {phone 390×844, desktop 1440×900}) and both themes, against
 * the fixture Hub with people-my-apps-fixtures.ts' scenarios:
 * - the page: Connect your AI first, then the cards in the answer's order
 *   with their tags in words; at 390 px Copy is 44 px and nothing scrolls
 *   sideways;
 * - the AI tabs (ArrowRight) and Copy (the exact command);
 * - entries: an int refused in the page (no request), a Matrix id saved;
 * - a file-share password: the fresh sign-in popup from the click, the
 *   password shown once and gone from the page after "I've saved it"
 *   (Review Focus 1); Regenerate and Revoke behind their dialogs (Cancel
 *   focused); a fresh_refusal opens nothing;
 * - Disconnect in place, then the DELETE; the administrators' URL for
 *   alice; the empty and unreadable states;
 * - impersonating (Review Focus 4): the banner, the note, every write off
 *   with its reason, and no write sent;
 * - "Review on the confirm page" reaches Plan 8's page.
 * Every test asserts axe, no horizontal scroll and (the helpers' guard) no
 * console or CSP error.
 */
import type { Locator, Page } from '@playwright/test';
import { allowFailedLoad } from './apps-fixtures';
import { PEOPLE_URL } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, test } from './helpers';
import { ADMIN_URL, PASSWORD, PENDING, REFUSAL, UNAVAILABLE, routeMyApps } from './people-my-apps-fixtures';

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

const ORDER = ['nextcloud-family', 'timemachine', 'mealie', 'samba', 'paperless', 'familyshare', 'immich', 'gitea'];
const READ_ONLY = 'Read-only while impersonating';
const AGG = 'https://mcp.example.org/mcp';
const CODE_CMD = `claude mcp add --transport http --scope user --client-id mcp-claude-code --callback-port 33418 portcullis-apps ${AGG}`;

async function openMyApps(page: Page) {
  await page.goto(PEOPLE_URL + 'my-apps/');
  await expect(page.getByTestId('pc-session-loading')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'My apps' })).toBeVisible();
}

async function checks(page: Page) {
  await expectNoHorizontalScroll(page);
  await expectNoA11yViolations(page);
}

/** The cards (an entry's and a credential's rows carry data-ma-app too). */
const CARDS = '[data-ma-list] > article[data-ma-app]';
const card = (page: Page, id: string) => page.locator(`[data-ma-list] > article[data-ma-app="${id}"]`);
const aiCard = (page: Page) => page.locator('[data-mai-box] section[aria-labelledby="mai-title"]');

/** A click that opens the fresh sign-in popup from the click itself; the popup posts the code back and closes. */
async function clickFresh(page: Page, control: Locator) {
  const [popup] = await Promise.all([page.waitForEvent('popup'), control.click()]);
  await expect.poll(() => popup.isClosed()).toBe(true);
}

/** The clipboard: Chromium's real one (granted); a recording stub in WebKit and Firefox. */
async function clipboard(page: Page, browserName: string) {
  if (browserName === 'chromium') {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: PEOPLE_URL });
    return () => page.evaluate(() => navigator.clipboard.readText());
  }
  await page.addInitScript(() => {
    const w = window as unknown as { __copied: string[] };
    w.__copied = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (t: string) => void w.__copied.push(t) },
    });
  });
  return () => page.evaluate(() => (window as unknown as { __copied: string[] }).__copied.at(-1) ?? '');
}

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    test('page', async ({ page }) => {
      const routes = await routeMyApps(page, 'bob');
      await openMyApps(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(page.locator(CARDS)).toHaveCount(ORDER.length);
      // Connect your AI first, then the cards in order.
      const order = await page.evaluate(() => {
        const box = document.querySelector('[data-mai-box]');
        const list = document.querySelector('[data-ma-list]');
        return !!box && !!list && !!(box.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING);
      });
      expect(order).toBe(true);
      await expect(page.locator('#mai-title')).toHaveText('Connect your AI');
      expect(await page.locator(CARDS).evaluateAll((els) => els.map((e) => e.getAttribute('data-ma-app')))).toEqual(
        ORDER
      );
      // Tags in words.
      await expect(card(page, 'timemachine')).toContainText('No web page');
      await expect(card(page, 'timemachine')).toContainText('VPN only');
      await expect(card(page, 'timemachine')).toContainText('Reachable only while you are connected to the VPN.');
      await expect(card(page, 'mealie')).toContainText('No access');
      await expect(card(page, 'nextcloud-family')).toContainText('AI');
      await expect(card(page, 'nextcloud-family').getByRole('link', { name: /Nextcloud · Family/ })).toHaveAttribute(
        'target',
        '_blank'
      );
      await expect(card(page, 'mealie').getByRole('link')).toHaveCount(0);
      await expect(card(page, 'mealie')).toContainText('fail-closed');
      await expect(card(page, 'samba')).toContainText('Your password was reset by a restore on 18 Dec');
      await expect(card(page, 'familyshare')).toContainText(
        "File sharing isn't available for the username bob; ask an administrator."
      );
      await expect(card(page, 'paperless')).toContainText('No personal settings.');
      await expect(aiCard(page)).toContainText(
        'Covers Nextcloud · Family, Mealie and Paperless (and anything added later). Immich and Gitea are connected separately (below).'
      );
      // The activity: the confirm line links Plan 8's page.
      await expect(aiCard(page).locator('[data-mai-mine] .mai-lines code').first()).toHaveText(
        'nextcloud-family__list_files'
      );
      if (isPhone(page)) {
        for (const b of await page.locator('[data-mai-copy]:visible').all()) {
          const box = await b.boundingBox();
          expect(box!.height).toBeGreaterThanOrEqual(44);
        }
        // Each card stacks inside the page.
        for (const id of ORDER) {
          const box = await card(page, id).boundingBox();
          expect(box!.x + box!.width).toBeLessThanOrEqual(390);
        }
      }
      await checks(page);
      expect(routes.sent).toEqual([]);
    });

    test('tabs and copy', async ({ page, browserName }) => {
      const read = await clipboard(page, browserName);
      const routes = await routeMyApps(page, 'bob');
      await openMyApps(page);
      const tabs = aiCard(page).locator('[data-mai-tabs]').first();
      const claude = tabs.locator('[data-mai-tab="claude"]');
      const code = tabs.locator('[data-mai-tab="claude_code"]');
      await expect(claude).toHaveAttribute('aria-selected', 'true');
      await claude.focus();
      await page.keyboard.press('ArrowRight');
      await expect(code).toHaveAttribute('aria-selected', 'true');
      await expect(code).toBeFocused();
      const panel = tabs.locator('[data-mai-panel="claude_code"]');
      await expect(panel).toBeVisible();
      await expect(panel).toContainText(CODE_CMD);
      const copy = panel.getByRole('button', { name: 'Copy the command' });
      await copy.click();
      await expect(panel.locator('[data-mai-copied]').filter({ hasText: 'Copied' })).toHaveCount(1);
      await expect.poll(read).toBe(CODE_CMD);
      await checks(page);
      expect(routes.sent).toEqual([]);
    });

    test('entry', async ({ page }) => {
      const routes = await routeMyApps(page, 'bob');
      await openMyApps(page);
      const household = card(page, 'mealie').locator('[data-ma-entry][data-ma-key="household"]');
      // A number input takes no letters: a fraction is what can be typed and isn't whole.
      await household.locator('[data-ma-input]').fill('2.5');
      await household.getByRole('button', { name: 'Save' }).click();
      await expect(household.getByRole('alert')).toHaveText('Enter a whole number, or Clear to remove your value.');
      expect(routes.sent).toEqual([]);

      const mx = card(page, 'nextcloud-family').locator('[data-ma-entry][data-ma-key="matrix_id"]');
      await mx.locator('[data-ma-input]').fill('@bob:example.org');
      await mx.getByRole('button', { name: 'Save' }).click();
      await expect(mx.locator('[data-ma-status]')).toContainText('Saved');
      await expect(mx.locator('[data-ma-input]')).toHaveValue('@bob:example.org');
      expect(routes.sent).toEqual([
        { method: 'PUT', path: '/api/me/apps/nextcloud-family/values/matrix_id', body: '{"value":"@bob:example.org"}' },
      ]);
      await checks(page);
    });

    test('password', async ({ page }) => {
      const routes = await routeMyApps(page, 'bob');
      await openMyApps(page);
      const row = card(page, 'samba').locator('[data-ma-cred]');
      await clickFresh(page, row.getByRole('button', { name: 'Create password…' }));
      const dlg = page.getByRole('dialog', { name: 'Your file-share password for Shared folders' });
      await expect(dlg).toBeVisible();
      await expect(dlg.locator('[data-ma-pw]')).toHaveText(PASSWORD);
      await expect(dlg).toContainText('This is the only time it is shown.');
      await checks(page);
      expect(routes.authorizes.length).toBe(1);
      expect(routes.sent.map((s) => `${s.method} ${s.path}`)).toEqual([
        'POST /api/me/apps/samba/credentials/smb_password',
      ]);
      expect(Object.keys(JSON.parse(routes.sent[0]!.body!)).sort()).toEqual(['code', 'code_verifier', 'nonce']);
      await dlg.getByRole('button', { name: "I've saved it" }).click();
      await expect(dlg).toBeHidden();
      await expect(row).toHaveAttribute('data-ma-status-kind', 'active');
      expect(await page.content()).not.toContain(PASSWORD);
      expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain(PASSWORD);
    });

    test('regenerate and revoke', async ({ page }) => {
      const routes = await routeMyApps(page, 'bob');
      await openMyApps(page);
      const row = card(page, 'timemachine').locator('[data-ma-cred]');
      await expect(row).toContainText('Password active since 3 Dec');
      await row.getByRole('button', { name: 'Regenerate…' }).click();
      let dlg = page.getByRole('alertdialog').or(page.getByRole('dialog'));
      await expect(dlg).toContainText('Regenerate your file-share password for Time Machine?');
      await expect(page.locator('[data-ma-act="cred-cancel"]')).toBeFocused();
      await checks(page);
      await page.locator('[data-ma-act="cred-cancel"]').click();
      await expect(dlg).toBeHidden();

      await row.getByRole('button', { name: 'Revoke…' }).click();
      dlg = page.getByRole('alertdialog').or(page.getByRole('dialog'));
      await expect(dlg).toContainText('Revoke your file-share password for Time Machine?');
      await expect(page.locator('[data-ma-act="cred-cancel"]')).toBeFocused();
      await page.locator('[data-ma-act="cred-revoke-go"]').click();
      await expect(row.locator('[data-ma-cred-status]')).toHaveText('Revoking… this can take up to 30 seconds.');
      await expect(card(page, 'timemachine').locator('[data-ma-cred]')).toHaveAttribute('data-ma-status-kind', 'none');
      await expect(card(page, 'timemachine').locator('[data-ma-cred]')).toContainText('No password yet');
      expect(routes.sent.map((s) => `${s.method} ${s.path}`)).toEqual([
        'DELETE /api/me/apps/timemachine/credentials/smb_password',
      ]);
      await checks(page);
    });

    test('refused', async ({ page }) => {
      const routes = await routeMyApps(page, 'refused');
      await openMyApps(page);
      let popups = 0;
      page.on('popup', () => popups++);
      const row = card(page, 'samba').locator('[data-ma-cred]');
      await row.getByRole('button', { name: 'Create password…' }).click();
      await expect(row.getByRole('alert')).toHaveText(REFUSAL);
      await page.waitForTimeout(300);
      expect(popups).toBe(0);
      expect(routes.authorizes).toEqual([]);
      expect(routes.sent).toEqual([]);
      await checks(page);
    });

    test('disconnect', async ({ page }) => {
      const routes = await routeMyApps(page, 'bob');
      await openMyApps(page);
      const li = page.locator('[data-mai-conn][data-mai-client="mcp-claude"]');
      await li.getByRole('button', { name: 'Disconnect…' }).click();
      const panel = li.locator('[data-mai-conn-panel]');
      await expect(panel).toContainText(
        'Disconnect Claude? It must ask for your passkey and your consent again to reconnect.'
      );
      await expect(panel.locator('[data-mai-act="cancel"]')).toBeFocused();
      await checks(page);
      await panel.locator('[data-mai-act="disconnect-go"]').click();
      await expect(page.locator('[data-mai-mine]')).toContainText('No AI connections yet.');
      expect(routes.sent.map((s) => `${s.method} ${s.path}`)).toEqual(['DELETE /api/me/ai/connections/mcp-claude']);
    });

    test('alice', async ({ page }) => {
      const routes = await routeMyApps(page, 'alice');
      await openMyApps(page);
      await expect(aiCard(page)).toContainText('Portcullis (administrators)');
      await expect(aiCard(page).locator(`[data-mai-copy="${ADMIN_URL}"]`)).toBeVisible();
      await checks(page);
      expect(routes.sent).toEqual([]);
    });

    test('empty, ai-503 and apps-503', async ({ page, pageErrors }) => {
      await routeMyApps(page, 'empty');
      await openMyApps(page);
      await expect(page.getByRole('heading', { name: 'No apps yet' })).toBeVisible();
      await expect(page.locator('[data-mai-box]')).toHaveCount(0);
      await checks(page);
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await page.context().unrouteAll({ behavior: 'ignoreErrors' });

      await routeMyApps(page, 'ai-503');
      await openMyApps(page);
      await expect(page.locator('[data-mai-mine]')).toHaveText(
        'Your AI connections can’t be read right now. Try again later.'
      );
      await expect(aiCard(page)).toContainText('All my apps');
      await expect(page.locator(CARDS)).toHaveCount(ORDER.length);
      await checks(page);
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await page.context().unrouteAll({ behavior: 'ignoreErrors' });

      await routeMyApps(page, 'apps-503');
      await openMyApps(page);
      await expect(page.locator('[data-ma-list]').getByRole('alert')).toHaveText(
        `Could not load your apps: ${UNAVAILABLE}. Try Refresh.`
      );
      await checks(page);
      allowFailedLoad(pageErrors, 503);
    });

    test('imp', async ({ page }) => {
      const routes = await routeMyApps(page, 'imp');
      await openMyApps(page);
      await expect(page.locator('#pc-imp-banner')).toBeVisible();
      const note = page.getByRole('note').filter({ hasText: 'Read-only while you are signed in as someone else' });
      await expect(note).toContainText('alice can’t approve AI actions as bob');
      // A confirmation is waiting: "confirm page" links Plan 8's page.
      await expect(note.getByRole('link', { name: 'confirm page' })).toHaveAttribute('href', '/confirm/');
      await expect(page.locator(CARDS)).toHaveCount(ORDER.length);
      await expect(page.locator('[data-mai-conn]')).toHaveCount(1);
      const writes = page.locator(
        '[data-ma-act="save"], [data-ma-act="clear"], [data-ma-act="cred-create"], [data-ma-act="cred-regen"], [data-ma-act="cred-revoke"], [data-mai-act="disconnect"]'
      );
      expect(await writes.count()).toBeGreaterThan(0);
      for (const b of await writes.all()) await expect(b).toBeDisabled();
      await expect(page.getByText(READ_ONLY).first()).toBeAttached();
      // Copy and the tabs still work.
      await aiCard(page).locator('[data-mai-tabs]').first().locator('[data-mai-tab="generic"]').click();
      await expect(aiCard(page).locator('[data-mai-tabs]').first().locator('[data-mai-tab="generic"]')).toHaveAttribute(
        'aria-selected',
        'true'
      );
      await checks(page);
      expect(routes.sent).toEqual([]);
    });

    test('review link reaches the confirm page', async ({ page }) => {
      await routeMyApps(page, 'bob');
      await openMyApps(page);
      await page.getByRole('link', { name: 'Review on the confirm page' }).click();
      await page.waitForURL(`${PEOPLE_URL}confirm/?id=${PENDING}`);
      await expect(page.locator('#confirm')).toHaveAttribute('data-id', PENDING);
      await checks(page);
    });
  });
}
