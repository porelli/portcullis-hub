/**
 * people.<domain>'s Groups and group pages (Plan 9c) in every project
 * ({chromium, webkit, firefox} × {phone 390×844, desktop 1440×900}) and
 * both themes, against the fixture Hub with people-groups-fixtures.ts:
 * - the list: bob reads the eight groups with the note; alice gets New
 *   group, and a new group lands on its page; the search; cards on a phone;
 * - a rule group as alice: every row state in words, the legend, Keep out
 *   on gina with an end in the Hub's zone, History and Used by; saved but
 *   not applied; a suspended rule;
 * - pending picks (Review Focus 1): the leave dialog on a sidebar link and
 *   on Back, Stay keeps the chip, Leave without adding goes;
 * - the rule editor: blocks, text, a broken rule underlined with its
 *   column, Save off until it parses, the live preview, Save;
 * - Make rule-based on family: the review, untick dana, apply; a stale
 *   review (409) shows the note and reviews again;
 * - the mail list: Stop asks; mail off draws no card;
 * - Delete group needs the typed name;
 * - bob, and alice signed in as bob: names only, no admin read, no write.
 * Every test asserts axe, no horizontal scroll and (the helpers' guard) no
 * console or CSP error.
 */
import type { Locator, Page } from '@playwright/test';
import { allowFailedLoad } from './apps-fixtures';
import { PEOPLE_HEADER, PEOPLE_URL } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, settle, test } from './helpers';
import { IMP_REASON, type PeopleRoutes } from './people-fixtures';
import { ADDS_BLOCKED, BROKEN, NEXTCLOUD, NEXTCLOUD_RULE, routeGroups } from './people-groups-fixtures';

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;
const groupPath = (g: string) => `groups/?name=${encodeURIComponent(g)}`;

async function open(page: Page, path: string) {
  await page.goto(PEOPLE_URL + path);
  await expect(page.getByTestId('pc-session-loading')).toHaveCount(0);
  await expect(page.locator('header').getByText(PEOPLE_HEADER, { exact: true })).toBeVisible();
}

/** A group's page, drawn once its h1 names it. */
async function openGroup(page: Page, g: string) {
  await open(page, groupPath(g));
  await expect(page.getByRole('heading', { level: 1 })).toContainText(g);
}

async function checks(page: Page) {
  await expectNoHorizontalScroll(page);
  await expectNoA11yViolations(page);
}

/** The writes the page sent, but the rule previews (reads by POST). */
const writes = (routes: PeopleRoutes) => routes.sent.filter((s) => s.path !== '/api/directory/rules/preview');

/** Every request the page made to the admin-only reads of a group page. */
function adminReads(page: Page): string[] {
  const seen: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (
      u.href.startsWith(PEOPLE_URL) &&
      /^\/api\/(directory\/audit|directory\/groups\/[^/]+\/uses|mail\/settings)/.test(u.pathname)
    )
      seen.push(`${r.method()} ${u.pathname}`);
  });
  return seen;
}

/** The sidebar's Groups link (the drawer's on a phone). */
async function groupsNavLink(page: Page): Promise<Locator> {
  if (isPhone(page)) {
    await page.getByRole('button', { name: 'Open navigation' }).click();
    const drawer = page.getByRole('dialog', { name: 'Navigation' });
    await expect(drawer).toBeVisible();
    return drawer.getByRole('link', { name: 'Groups' });
  }
  return page.locator('#pc-sidebar').getByRole('link', { name: 'Groups' });
}

/** A person's row on the group page (a table row, or a card on a phone). */
const row = (page: Page, u: string) =>
  page.locator(`section[aria-labelledby="pd-gp-people"] :is(tr, li)[data-user="${u}"]`);

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    test('list as bob: read-only, the note, the search', async ({ page }) => {
      const routes = await routeGroups(page, 'base', 'bob');
      await open(page, 'groups/');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(page.getByRole('heading', { level: 1, name: 'Groups' })).toBeVisible();
      await expect(page.getByText('8 groups · 3 rule-based · 1 gives extra rights')).toBeVisible();
      await expect(page.getByText('Admins manage groups. A group’s page shows who is in it.')).toBeVisible();
      await expect(page.locator('form[data-form="new-group"]')).toHaveCount(0);
      const rows = page.locator('.pd-glist [data-group]');
      await expect(rows).toHaveCount(8);
      // At 390 every row is one card (a link), not a table row.
      if (isPhone(page)) {
        await expect(page.locator('.pd-glist table')).toHaveCount(0);
        await expect(rows.first().locator('> a')).toHaveCount(1);
      } else {
        await expect(page.locator('.pd-glist table')).toHaveCount(1);
      }
      await checks(page);

      await page.getByRole('searchbox', { name: 'Search groups' }).fill('nextcloud');
      await expect(page.locator('.pd-gcount')).toHaveText('1 of 8');
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toHaveAttribute('data-group', NEXTCLOUD);
      await checks(page);
      expect(routes.sent).toEqual([]);
    });

    test('list as alice: New group lands on its page', async ({ page }) => {
      const routes = await routeGroups(page, 'base');
      await open(page, 'groups/');
      await expect(page.getByText('8 groups · 3 rule-based · 2 give extra rights')).toBeVisible();
      await expect(page.getByText('Admins manage groups.', { exact: false })).toHaveCount(0);
      await checks(page);
      await page.locator('#pd-ng-name').fill('users_x');
      await page.locator('form[data-form="new-group"]').getByRole('button', { name: 'New group' }).click();
      await expect(page).toHaveURL(`${PEOPLE_URL}${groupPath('users_x')}`);
      await expect(page.getByRole('heading', { level: 1 })).toContainText('users_x');
      await expect(page.getByText('Group users_x created')).toBeVisible();
      await expect(page.getByText('No members.')).toBeVisible();
      expect(writes(routes)).toEqual([
        { method: 'POST', path: '/api/directory/groups', body: JSON.stringify({ name: 'users_x' }) },
      ]);
      await settle(page);
      await checks(page);
    });

    test('rule group as alice: the states in words, Keep out, History and Used by', async ({ page }) => {
      const routes = await routeGroups(page, 'base');
      await openGroup(page, NEXTCLOUD);
      await expect(page.locator('.pd-gp-rule code')).toHaveText(NEXTCLOUD_RULE);
      await expect(page.locator('.pd-gp-legend dd')).toHaveText([
        'in while they match',
        'in until the entry ends or is removed',
        'out while the entry lasts',
        'has an end date',
        'picked below, not added yet',
      ]);
      const words: Record<string, string[]> = {
        alice: ['matches the rule'],
        bob: ['matches the rule'],
        carol: ['added by hand', 'ending', '“helps with the family photos”'],
        erin: ['added by hand', 'also matches the rule', 'keeps access if they stop matching'],
        frank: ['kept out', 'ending', 'still in until the next sync'],
        gina: ['matches the rule', 'joins at the next sync'],
        oldsam: ['not explained by the rule', 'leaves at the next sync'],
        'portcullis-hub': ['protected account', 'the rules leave it as it is'],
      };
      for (const [u, ws] of Object.entries(words)) for (const w of ws) await expect(row(page, u)).toContainText(w);
      await expect(row(page, 'portcullis-hub').getByRole('button')).toHaveCount(0);

      // History and Used by.
      const hist = page.locator('#pd-gp-hist-h').locator('xpath=ancestor::section[1]');
      await expect(hist).toContainText('gina joined — matches the rule');
      await expect(hist).toContainText('oldsam joined again — undoing a change made outside the Hub');
      await expect(hist).toContainText('via AI (claude-desktop)');
      const uses = page.locator('#pd-gp-uses-h').locator('xpath=ancestor::section[1]');
      await expect(uses).toContainText('Nextcloud · Family');
      await expect(uses).toContainText('Default quota');
      await expect(uses).toContainText('lab (own account)');
      await checks(page);

      // Keep out gina, until a time in the Hub's zone (UTC here).
      await row(page, 'gina').locator('[data-act="gp-keepout"]').click();
      const dlg = page.getByRole('dialog', { name: `Keep gina out of ${NEXTCLOUD}` });
      await expect(dlg).toBeVisible();
      await expect(dlg.getByText('(optional, your time: UTC)')).toBeVisible();
      await dlg.locator('#pk-reason').fill('on holiday');
      await dlg.locator('#pk-until').fill('2027-02-01T09:30');
      await expectNoA11yViolations(page);
      await dlg.locator('[data-act="keepout-save"]').click();
      await expect(dlg).toBeHidden();
      await expect(page.getByText(`gina is kept out of ${NEXTCLOUD}`)).toBeVisible();
      expect(writes(routes)).toEqual([
        {
          method: 'POST',
          path: `/api/directory/groups/${NEXTCLOUD}/exceptions`,
          body: JSON.stringify({ user: 'gina', include: false, reason: 'on holiday', until: '2027-02-01T09:30:00Z' }),
        },
      ]);
      await checks(page);
    });

    test('saved, not applied: the note stays on the page', async ({ page }) => {
      await routeGroups(page, 'not-applied');
      await openGroup(page, NEXTCLOUD);
      await row(page, 'gina').locator('[data-act="gp-keepout"]').click();
      const dlg = page.getByRole('dialog', { name: `Keep gina out of ${NEXTCLOUD}` });
      await dlg.locator('#pk-reason').fill('on holiday');
      await dlg.locator('[data-act="keepout-save"]').click();
      await expect(dlg).toBeHidden();
      await expect(page.locator('[data-gp-applied]')).toHaveText(
        'Saved, not applied yet: LLDAP can’t be reached right now.'
      );
      await checks(page);
    });

    test('a suspended rule: the badge, the line and the Hub’s words', async ({ page }) => {
      const routes = await routeGroups(page, 'suspended');
      await openGroup(page, 'admin_immich');
      await expect(page.locator('.pd-gp-rule')).toContainText('suspended');
      await expect(
        page.getByText('Its rule uses a field that isn’t admin-only: only people added by hand are in.')
      ).toBeVisible();
      await expect(page.getByRole('note')).toHaveText(ADDS_BLOCKED);
      await expect(page.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
      await checks(page);
      expect(routes.sent).toEqual([]);
    });

    test('pending picks: leaving asks, Stay keeps the chip, Leave without adding goes', async ({ page }) => {
      const routes = await routeGroups(page, 'base');
      await open(page, 'groups/');
      // In the app, so Back stays in it.
      await page.locator(`.pd-glist [data-group="${NEXTCLOUD}"] a`).first().click();
      await expect(page.getByRole('heading', { level: 1 })).toContainText(NEXTCLOUD);
      const here = page.url();
      // Enter stages the pick (a click on + person can land on Firefox's open datalist).
      await page.locator('#pd-gp-pick').fill('frank');
      await page.locator('#pd-gp-pick').press('Enter');
      const chips = page.getByRole('list', { name: 'Picked, not added yet' });
      await expect(chips).toContainText('frank');
      await checks(page);

      const leave = page.getByRole('dialog', { name: 'Leave without adding frank?' });
      const stay = leave.getByRole('button', { name: 'Stay' });
      await (await groupsNavLink(page)).click();
      await expect(leave).toBeVisible();
      await expect(leave).toContainText(`frank is picked but not added to ${NEXTCLOUD} yet.`);
      await expect(stay).toBeFocused();
      await expectNoA11yViolations(page);
      await stay.click();
      await expect(leave).toBeHidden();
      if (isPhone(page)) await page.keyboard.press('Escape');
      expect(page.url()).toBe(here);
      await expect(chips).toContainText('frank');

      // The browser's Back: the dialog again.
      await page.goBack({ waitUntil: 'commit' }).catch(() => null);
      await expect(leave).toBeVisible();
      await expect(stay).toBeFocused();
      await stay.click();
      await expect(leave).toBeHidden();
      await expect.poll(() => page.url()).toBe(here);
      await expect(chips).toContainText('frank');

      // Leave without adding goes, and nothing was sent.
      await (await groupsNavLink(page)).click();
      await expect(leave).toBeVisible();
      await leave.getByRole('button', { name: 'Leave without adding' }).click();
      await expect(page).toHaveURL(`${PEOPLE_URL}groups/`);
      await expect(page.getByRole('heading', { level: 1, name: 'Groups' })).toBeVisible();
      expect(routes.sent).toEqual([]);
      await checks(page);
    });

    test('rule editor: blocks, text, a broken rule, the preview, Save', async ({ page, pageErrors }) => {
      const routes = await routeGroups(page, 'base');
      await openGroup(page, NEXTCLOUD);
      await page.locator('[data-act="rule-open"]').click();
      const sheet = page.getByRole('dialog', { name: `Rule of ${NEXTCLOUD}` });
      await expect(sheet).toBeVisible();
      await expect(sheet.locator('select[data-re="field"]')).toHaveCount(2);
      await expect(sheet.locator('.pd-re-preview')).toContainText('Matches 5 people');
      await checks(page);

      await sheet.locator('[data-re="toggle"]').click();
      const text = sheet.locator('textarea[data-re="text"]');
      await expect(text).toHaveValue(NEXTCLOUD_RULE);
      await text.fill(BROKEN.rule);
      const err = sheet.locator('.pd-re-error');
      await expect(err.locator('mark')).toHaveText('ni');
      await expect(err).toContainText(`^ col ${BROKEN.answer.column}: ${BROKEN.answer.error}`);
      const save = sheet.locator('[data-act="rule-save"]');
      await expect(save).toBeDisabled();
      await checks(page);

      await text.fill(NEXTCLOUD_RULE);
      await expect(sheet.locator('.pd-re-preview')).toContainText('Matches 5 people');
      await expect(err.locator('mark')).toHaveCount(0);
      await expect(save).toBeEnabled();
      await save.click();
      await expect(sheet).toBeHidden();
      await expect(page.getByText(`Rule of ${NEXTCLOUD} saved`)).toBeVisible();
      expect(writes(routes)).toEqual([
        {
          method: 'PUT',
          path: `/api/directory/groups/${NEXTCLOUD}/rule`,
          body: JSON.stringify({ rule: NEXTCLOUD_RULE }),
        },
      ]);
      await checks(page);
      // The broken rule's preview: the Hub's 400, drawn above.
      allowFailedLoad(pageErrors, 400);
    });

    for (const scenario of ['base', 'convert-409'] as const) {
      test(`make family rule-based (${scenario})`, async ({ page, pageErrors }) => {
        const routes = await routeGroups(page, scenario);
        await openGroup(page, 'family');
        await page.locator('[data-act="convert-open"]').click();
        const sheet = page.getByRole('dialog', { name: 'Make family rule-based' });
        await expect(sheet).toBeVisible();
        await sheet.locator('select[data-re="field"]').selectOption('team');
        await sheet.locator('select[data-re="op"]').selectOption('in');
        await sheet.locator('input[data-re="inval"][value="family"]').check();
        await expect(sheet.locator('.pd-re-preview')).toContainText('Matches 3 people');
        await sheet.locator('[data-act="convert-review"]').click();
        const review = sheet.locator('.pd-convert-review');
        await expect(review).toContainText('Matching the rule (3)');
        await expect(review).toContainText('Current members who don’t match (1)');
        await expect(review).toContainText('Joining (0)');
        await expect(review).toContainText('Membership end dates dropped (1)');
        const dana = review.getByRole('checkbox', { name: 'dana' });
        await expect(dana).toBeChecked();
        await dana.uncheck();
        await checks(page);
        await sheet.locator('[data-act="convert-apply"]').click();

        if (scenario === 'convert-409') {
          await expect(review.getByRole('alert')).toHaveText(
            'The group or the people changed since you reviewed it: review again.'
          );
          await expect(review).toContainText('Joining (1)');
          await expect(review).toContainText('carol');
          await expect(dana).not.toBeChecked();
          await checks(page);
          await sheet.locator('[data-act="convert-apply"]').click();
        }
        await expect(sheet).toBeHidden();
        await expect(page.getByText('family is now rule-based')).toBeVisible();
        const applies = writes(routes).filter((s) => s.path === '/api/directory/groups/family/convert');
        expect(applies).toHaveLength(scenario === 'convert-409' ? 2 : 1);
        const last = JSON.parse(applies.at(-1)!.body!);
        expect(last.expr).toEqual({ op: 'in', field: 'team', values: ['family'] });
        expect(last.keep).toEqual([]);
        expect(last.preview.joining).toEqual(scenario === 'convert-409' ? ['carol'] : []);
        await checks(page);
        // The stale review's 409, drawn above.
        if (scenario === 'convert-409') allowFailedLoad(pageErrors, 409);
      });
    }

    test('mail list: the card, Stop asks', async ({ page }) => {
      const routes = await routeGroups(page, 'base');
      await openGroup(page, 'family');
      const card = page.locator('[data-gp-mail]');
      await expect(card).toContainText('A list at family@example.org · members only');
      await checks(page);
      await card.locator('[data-act="mail-list-off"]').click();
      const dlg = page.getByRole('dialog', { name: 'Stop the list of family?' });
      await expect(dlg).toBeVisible();
      await dlg.getByRole('button', { name: 'Stop the list' }).click();
      await expect(page.getByText('The list of family is stopped.')).toBeVisible();
      expect(writes(routes)).toEqual([
        {
          method: 'PUT',
          path: '/api/directory/groups/family/mail-list',
          body: JSON.stringify({ enabled: false, domain: '', posting: '' }),
        },
      ]);
      await checks(page);
    });

    test('mail off: no Mail list card', async ({ page }) => {
      await routeGroups(page, 'mail-off');
      await openGroup(page, 'family');
      await expect(page.locator('#pd-gp-uses-h')).toBeVisible();
      await expect(page.locator('#pd-gp-hist-h')).toBeVisible();
      await settle(page);
      await expect(page.locator('[data-gp-mail]')).toHaveCount(0);
      await checks(page);
    });

    test('Delete group needs the typed name', async ({ page }) => {
      const routes = await routeGroups(page, 'base');
      await openGroup(page, 'kids');
      await page.locator('[data-act="gp-delete"]').click();
      const dlg = page.getByRole('dialog', { name: 'Delete kids?' });
      await expect(dlg).toBeVisible();
      const del = dlg.getByRole('button', { name: 'Delete group' });
      await expect(del).toBeDisabled();
      await dlg.getByLabel('Type kids to confirm').fill('kid');
      await expect(del).toBeDisabled();
      await dlg.getByLabel('Type kids to confirm').fill('kids');
      await expectNoA11yViolations(page);
      await del.click();
      await expect(page).toHaveURL(`${PEOPLE_URL}groups/`);
      await expect(page.getByText('Deleted kids')).toBeVisible();
      expect(writes(routes)).toEqual([
        { method: 'DELETE', path: '/api/directory/groups/kids', body: JSON.stringify({ confirm: 'kids' }) },
      ]);
      await checks(page);
    });

    test('bob on a group: names only, no admin read', async ({ page }) => {
      const seen = adminReads(page);
      const routes = await routeGroups(page, 'base', 'bob');
      await openGroup(page, NEXTCLOUD);
      await expect(row(page, 'alice')).toBeVisible();
      await expect(row(page, 'portcullis-hub')).toBeVisible();
      await expect(page.locator('section[aria-labelledby="pd-gp-people"]')).not.toContainText('matches the rule');
      await expect(page.locator('.pd-gp-legend')).toHaveCount(0);
      await expect(page.locator('main button[data-act]')).toHaveCount(0);
      await expect(page.locator('#pd-gp-hist-h, #pd-gp-uses-h, [data-gp-mail]')).toHaveCount(0);
      await settle(page);
      await checks(page);
      expect(seen).toEqual([]);
      expect(routes.sent).toEqual([]);
    });

    test('impersonating: alice as bob reads what bob reads, writes nothing', async ({ page }) => {
      const seen = adminReads(page);
      const routes = await routeGroups(page, 'impersonating');
      await open(page, 'groups/');
      await expect(page.getByText(IMP_REASON, { exact: false }).first()).toBeVisible();
      await expect(page.locator('form[data-form="new-group"]')).toHaveCount(0);
      await expect(page.locator('.pd-glist [data-group]')).toHaveCount(8);
      await checks(page);
      await page.locator(`.pd-glist [data-group="family"] a`).first().click();
      await expect(page.getByRole('heading', { level: 1 })).toContainText('family');
      await expect(row(page, 'erin')).toBeVisible();
      await expect(page.locator('main button[data-act]')).toHaveCount(0);
      await expect(page.locator('#pd-gp-pick, [data-gp-mail], #pd-gp-hist-h')).toHaveCount(0);
      await settle(page);
      await checks(page);
      expect(seen).toEqual([]);
      expect(routes.sent).toEqual([]);
    });
  });
}
