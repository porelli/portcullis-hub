/**
 * The instance page's Settings tab (Plan 3c) in every project ({chromium,
 * webkit, firefox} × {phone 390×844, desktop 1440×900}) and both themes,
 * against the fixture Hub with the scenarios of settings-fixtures.ts:
 * samba's records group (add a share, remove one, Undo puts it back in
 * place; at 390 px ↑ / ↓ / Remove on a row of their own), the sticky save
 * bar, the old #apps/samba/settings/shares link (scrolls to Shares and
 * flashes it: the outline is checked against the page behind it), a typed
 * secret never staying anywhere (Review Focus 3), a save refused because
 * the shares changed elsewhere (Review Focus 1), nextcloud-family's
 * sign-in blocks and impersonation (Review Focus 6). The helpers' guard
 * fails any test on a console error or CSP violation.
 */
import type { Locator, Page } from '@playwright/test';
import { allowFailedLoad, readRecorded } from './apps-fixtures';
import { HUB_URL, LONG_PORTAL_NAME } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, settle, test } from './helpers';
import {
  ELSEWHERE_SHARE,
  FAMILY,
  NEW_SHARE,
  RECORDED_SETTINGS,
  SAMBA,
  SAMBA_NAME,
  STALE_REFUSAL,
  routeSettings,
} from './settings-fixtures';

const READ_ONLY = 'Read-only while impersonating';
/** What the admin types as a new secret (Review Focus 3): never anywhere once the field goes. */
const TYPED_SECRET = 'e2e-Typed-Secret-7Qx9';
const SHARES = ['aaaaaaaa', 'bbbbbbbb', 'oooooooo'];

const settingsOf = (id: string) => `apps/instance/?id=${id}&tab=settings`;
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

/** The shell is up, the instance's header shows and the Settings form is drawn. */
async function openSettings(page: Page, id = SAMBA) {
  await page.goto(new URL(settingsOf(id), HUB_URL).href);
  await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
  await expect(page.locator('[data-page-head] h1')).toBeVisible();
  await expect(page.locator('form[data-ps-form]')).toBeVisible();
}

/** The sidebar's Apps link (the drawer's at phone size: opened first). */
async function appsNavLink(page: Page): Promise<Locator> {
  if (isPhone(page)) {
    await page.getByRole('button', { name: 'Open navigation' }).click();
    return page.locator('#pc-nav-drawer #apps-tab');
  }
  return page.locator('#pc-sidebar #apps-tab');
}

const form = (page: Page) => page.locator('form[data-ps-form]');
const bar = (page: Page) => page.locator('[data-ps-bar]');
const recordIds = (page: Page) =>
  page.locator('[data-records="shares"] [data-record]').evaluateAll((els) => els.map((e) => e.getAttribute('data-record')));

/** A write control: disabled, and described by a "Read-only while impersonating" line. */
async function expectReadOnly(control: Locator) {
  await expect(control).toBeDisabled();
  const ids = ((await control.getAttribute('aria-describedby')) || '').split(/\s+/).filter(Boolean);
  const reasons = await control.page().evaluate(
    (list) => list.map((id) => document.getElementById(id)?.textContent || ''),
    ids
  );
  expect(reasons, 'the read-only reason it points at').toContain(READ_ONLY);
}

/**
 * The fixture's Quota has a stale saved row (guests, no longer a group):
 * Save is refused ("Fix the marked values first.") until it goes, as for
 * a real admin. Removes it.
 */
async function dropStaleRow(page: Page) {
  const row = page.locator('[data-rows="quota"] [data-row]').filter({ has: page.locator('[data-row-err]') });
  await expect(row).toHaveCount(1);
  await page.getByRole('button', { name: 'Remove the row for guests' }).click();
  await expect(row).toHaveCount(0);
}

/** The inputs, selects, textareas and buttons under scope that are neither disabled nor read-only, named by their attributes. */
const liveControls = (scope: Locator) =>
  scope.locator('input, select, textarea, button').evaluateAll((els) =>
    els
      .filter((e) => !(e as HTMLInputElement).disabled && !(e as HTMLInputElement).readOnly)
      .map(
        (e) =>
          e.tagName.toLowerCase() +
          Array.from(e.attributes)
            .filter((a) => a.name !== 'class' && a.name !== 'style')
            .map((a) => ` ${a.name}="${a.value}"`)
            .join('') +
          ` "${(e.textContent || '').trim().slice(0, 40)}"`
      )
  );

/** Every page-level trace of s: the DOM, the URL, localStorage and sessionStorage. */
async function expectNowhere(page: Page, s: string) {
  expect(await page.content(), 'the DOM').not.toContain(s);
  expect(page.url(), 'the URL').not.toContain(s);
  const stores = await page.evaluate(() => {
    const dump = (st: Storage) => {
      const out: string[] = [];
      for (let i = 0; i < st.length; i++) {
        const k = st.key(i)!;
        out.push(k + '=' + (st.getItem(k) ?? ''));
      }
      return out.join('\n');
    };
    return { local: dump(window.localStorage), session: dump(window.sessionStorage) };
  });
  expect(stores.local, 'localStorage').not.toContain(s);
  expect(stores.session, 'sessionStorage').not.toContain(s);
  // Every input's live value too (a password field's value is no attribute).
  const values = await page.locator('input, textarea').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
  expect(values.join('\n'), 'the inputs').not.toContain(s);
}

/**
 * The WCAG contrast ratio of a colour against the first opaque background
 * behind el (any CSS colour syntax, read through a canvas).
 */
const contrastOf = (el: Locator, prop: 'color' | 'outlineColor') =>
  el.evaluate((e, p) => {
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
    let bg: number[] | null = null;
    for (let n: Element | null = p === 'outlineColor' ? e.parentElement : e; n; n = n.parentElement) {
      const v = getComputedStyle(n).backgroundColor;
      if (v && v !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(v)) {
        bg = rgba(v);
        break;
      }
    }
    bg = bg || rgba(getComputedStyle(document.body).backgroundColor) || [255, 255, 255, 255];
    const fg = rgba(getComputedStyle(e)[p]);
    const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
    return (a! + 0.05) / (b! + 0.05);
  }, prop);

test('the recorded answers are the shared fixtures', () => {
  for (const [name, want] of Object.entries(RECORDED_SETTINGS)) expect(readRecorded(name), name).toEqual(want);
});

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    test('samba settings: add a share, remove one, Undo; the save bar stays in view', async ({ page }) => {
      const routes = await routeSettings(page, 'samba');
      await openSettings(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(page.locator('[data-ptab=settings]')).toHaveAttribute('aria-current', 'page');
      await expect(page.locator('[data-records="shares"] [data-record]')).toHaveCount(3);
      expect(await recordIds(page)).toEqual(SHARES);
      await expect(bar(page)).toContainText('No unsaved changes.');

      // ↑ / ↓ / Remove: on a row of their own at 390 px (under the title, one line), beside the title on desktop.
      const card = page.locator('[data-record="aaaaaaaa"]');
      const title = await card.locator('[data-record-title]').boundingBox();
      const boxes = await Promise.all(
        ['record-up', 'record-down', 'record-remove'].map((a) => card.locator(`[data-action="${a}"]`).boundingBox())
      );
      const field = await card.locator('[data-opt="shares/aaaaaaaa/name"]').boundingBox();
      for (const b of boxes) {
        expect(b!.height).toBeGreaterThanOrEqual(44);
        expect(Math.abs(b!.y - boxes[0]!.y), 'the three on one line').toBeLessThanOrEqual(1);
        expect(b!.y + b!.height).toBeLessThanOrEqual(field!.y + 1);
        if (isPhone(page)) expect(b!.y, 'below the title').toBeGreaterThanOrEqual(title!.y + title!.height - 1);
        else expect(b!.y, 'beside the title').toBeLessThan(title!.y + title!.height);
      }
      if (isPhone(page)) {
        // Nothing else on their line: the row starts at the card's left edge.
        const cardBox = await card.boundingBox();
        expect(boxes[0]!.x - cardBox!.x).toBeLessThanOrEqual(16);
      }

      // Add share: stored at once (the panel's rev), drawn last as a new (dashed) card.
      await page.locator('[data-action="record-add"][data-key="shares"]').click();
      await expect(page.locator(`[data-record="${NEW_SHARE}"]`)).toBeVisible();
      await expect(page.locator(`[data-record="${NEW_SHARE}"]`)).toHaveAttribute('data-new', '');
      expect(await recordIds(page)).toEqual([...SHARES, NEW_SHARE]);
      expect(routes.sent.filter((s) => s.path.includes('/settings/records/'))).toEqual([
        { method: 'POST', path: `/api/instances/${SAMBA}/settings/records/shares`, body: { rev: 'r1' } },
      ]);
      await expect(page.locator('[data-action="record-add"][data-key="shares"]')).toBeEnabled();

      // Remove Paperwork: the pending line (no confirm), then Undo puts it back in its old place.
      await page.locator('[data-action="record-remove"][data-id="bbbbbbbb"]').click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      const removed = page.locator('[data-record-removed="bbbbbbbb"]');
      await expect(removed).toContainText('Removed when you save: Share Paperwork (no file is deleted).');
      expect(await recordIds(page)).toEqual(['aaaaaaaa', 'oooooooo', NEW_SHARE]);
      await expect(bar(page).locator('[data-ps-effect]')).toBeVisible();
      await removed.locator('[data-action="record-undo"]').click();
      await expect(removed).toHaveCount(0);
      expect(await recordIds(page)).toEqual([...SHARES, NEW_SHARE]);
      await expect(page.locator('[data-action="record-remove"][data-id="bbbbbbbb"]')).toBeFocused();

      // The save bar stays at the bottom of the viewport while the page scrolls.
      const barBottom = () =>
        bar(page).evaluate((e) => ({ bottom: e.getBoundingClientRect().bottom, vh: window.innerHeight }));
      await page.locator('[data-records="shares"]').scrollIntoViewIfNeeded();
      for (const where of ['middle', 'top']) {
        await page.evaluate((w) => {
          const el = document.scrollingElement || document.documentElement;
          el.scrollTo({ top: w === 'top' ? 0 : el.scrollHeight / 3 });
        }, where);
        await expect.poll(async () => {
          const { bottom, vh } = await barBottom();
          return Math.abs(bottom - vh);
        }).toBeLessThanOrEqual(1);
      }
      await expect(bar(page)).toBeInViewport();
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('old hash #apps/samba/settings/shares scrolls to and flashes Shares', async ({ page }) => {
      await routeSettings(page, 'samba');
      await page.goto(HUB_URL);
      await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
      await settle(page);
      await page.goto(`${HUB_URL}#apps/${SAMBA}/settings/shares`);
      await page.waitForURL((u) => u.pathname === '/apps/instance/' && u.searchParams.get('tab') === 'settings');
      const u = new URL(page.url());
      expect(u.searchParams.get('id')).toBe(SAMBA);
      expect(u.searchParams.get('opt')).toBe('shares');
      const shares = page.locator('form[data-ps-form] [data-opt="shares"]');
      await expect(shares).toHaveAttribute('data-opt-flash', '');
      await expect(shares).toBeInViewport();
      await expect(page.locator('[data-opt-note]')).toHaveCount(0);

      // The flash is seen: a 2 px solid outline in the accent, at least 3:1 against the page behind it.
      const style = await shares.evaluate((e) => {
        const s = getComputedStyle(e);
        return { style: s.outlineStyle, width: s.outlineWidth };
      });
      expect(style).toEqual({ style: 'solid', width: '2px' });
      expect(await contrastOf(shares, 'outlineColor')).toBeGreaterThanOrEqual(3);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      // Once: it goes again.
      await expect(shares).not.toHaveAttribute('data-opt-flash', '', { timeout: 5_000 });
    });

    test('secret never stays: Discard, a save, and leaving the tab', async ({ page }) => {
      const routes = await routeSettings(page, 'samba');
      const consoleLines: string[] = [];
      page.on('console', (m) => consoleLines.push(m.text()));
      await openSettings(page);
      const replace = page.locator('[data-action="secret-replace"][data-key="admin_pw"]');
      const input = page.locator('[data-secret-input="admin_pw"]');
      const typeSecret = async () => {
        await replace.click();
        await expect(input).toBeFocused();
        await input.pressSequentially(TYPED_SECRET);
        await expect(input).toHaveValue(TYPED_SECRET);
        await expect(page.locator('[data-action="save"]')).toBeEnabled();
      };
      const expectClosedAndEmpty = async () => {
        await expect(input).toHaveCount(0);
        await replace.click();
        await expect(input).toHaveValue('');
        await page.locator('[data-secret="admin_pw"] [data-action="secret-undo"]').click();
        await expect(input).toHaveCount(0);
        await expectNowhere(page, TYPED_SECRET);
      };

      // Discard.
      await typeSecret();
      await page.locator('[data-action="discard"]').click();
      await expectClosedAndEmpty();
      expect(routes.sent.filter((s) => s.method === 'PUT')).toEqual([]);

      // A successful save: the value went in the PUT body only.
      await dropStaleRow(page);
      await typeSecret();
      await page.locator('[data-action="save"]').click();
      await expect.poll(() => routes.sent.filter((s) => s.method === 'PUT').length).toBe(1);
      expect(JSON.stringify(routes.sent.find((s) => s.method === 'PUT')!.body)).toContain(TYPED_SECRET);
      await expect(page.locator('[data-ps-flash]')).toContainText('Saved.');
      await expect(bar(page)).toContainText('No unsaved changes.');
      await expectClosedAndEmpty();

      // Leaving the tab (it asks: Leave) and coming back.
      await typeSecret();
      await page.locator('[data-ptab=overview]').click();
      const leave = page.getByRole('dialog', { name: `Leave ${SAMBA_NAME}?` });
      await expect(leave).toBeVisible();
      await leave.getByRole('button', { name: 'Leave' }).click();
      await expect(page.locator('[data-ipane=overview]')).toBeVisible();
      await expectNowhere(page, TYPED_SECRET);
      await page.locator('[data-ptab=settings]').click();
      await expect(form(page)).toBeVisible();
      await expectClosedAndEmpty();

      // Leaving the page by the sidebar's Apps link (it asks: Leave), then the browser's Back.
      await typeSecret();
      await (await appsNavLink(page)).click();
      await page.getByRole('dialog', { name: `Leave ${SAMBA_NAME}?` }).getByRole('button', { name: 'Leave' }).click();
      await page.waitForURL((u) => u.pathname === '/apps/');
      await expect(page.locator('#apps-root [data-inst-line]').first()).toBeVisible();
      await expectNowhere(page, TYPED_SECRET);
      await page.goBack();
      await page.waitForURL((u) => u.pathname === '/apps/instance/' && u.searchParams.get('tab') === 'settings');
      await expect(form(page)).toBeVisible();
      await expectClosedAndEmpty();

      expect(consoleLines.filter((l) => l.includes(TYPED_SECRET)), 'the console').toEqual([]);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('conflict: a save refused because the shares changed elsewhere keeps the draft; Reload asks', async ({
      page,
      pageErrors,
    }) => {
      const routes = await routeSettings(page, 'conflict');
      await openSettings(page);
      const name = page.locator('[data-opt="shares/bbbbbbbb/name"] input');
      await expect(name).toHaveValue('Paperwork');
      await name.fill('Papers');
      await dropStaleRow(page);
      await page.locator('[data-action="save"]').click();

      // The bar names the field; the refusal shows at Shares; no toast.
      await expect(bar(page).locator('[data-ps-bar-error]')).toHaveText('Refused (409): see Shares.');
      await expect(page.locator('[data-err-for="shares"]')).toHaveText(`Refused (409): ${STALE_REFUSAL}`);
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
      await expect(name).toHaveValue('Papers');
      await expect(page.locator('[data-action="save"]')).toBeEnabled();
      expect(routes.sent.filter((s) => s.method === 'PUT').map((s) => s.path)).toEqual([`/api/instances/${SAMBA}/settings`]);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // Reload asks first: Keep my changes (focused) keeps the draft.
      const reloads = routes.panelReads(SAMBA);
      await bar(page).getByRole('button', { name: 'Reload' }).click();
      const ask = page.getByRole('dialog', { name: 'Reload the settings?' });
      await expect(ask).toContainText('Your unsaved changes here are lost.');
      await expect(ask.getByRole('button', { name: 'Keep my changes' })).toBeFocused();
      await expectNoA11yViolations(page);
      await ask.getByRole('button', { name: 'Keep my changes' }).click();
      await expect(ask).toBeHidden();
      await expect(name).toHaveValue('Papers');
      expect(routes.panelReads(SAMBA)).toBe(reloads);

      // Reload: the panel as it is now (the share added elsewhere), the draft gone.
      await bar(page).getByRole('button', { name: 'Reload' }).click();
      await ask.getByRole('button', { name: 'Reload' }).click();
      await expect(page.locator(`[data-record="${ELSEWHERE_SHARE}"]`)).toBeVisible();
      expect(routes.panelReads(SAMBA)).toBeGreaterThan(reloads);
      expect(await recordIds(page)).toEqual([...SHARES, ELSEWHERE_SHARE]);
      await expect(name).toHaveValue('Paperwork');
      await expect(bar(page)).toContainText('No unsaved changes.');
      await expect(bar(page).locator('[data-ps-bar-error]')).toHaveCount(0);
      await expect(page.locator('[data-err-for="shares"]')).toBeHidden();
      await expectNoHorizontalScroll(page);
      allowFailedLoad(pageErrors, 409);
    });

    test('nextcloud-family settings: the sign-in blocks and the public exceptions', async ({ page }) => {
      await routeSettings(page, 'nextcloud');
      await openSettings(page, FAMILY);
      await expect(page.locator('[data-signin-mode]')).toBeVisible();
      await expect(page.locator('[data-signin-toggle]')).toHaveCount(2);
      await expect(page.locator('[data-signin-pick] option')).toContainText(['Strict']);
      await expect(page.locator('[data-public-id]')).toBeVisible();
      await expect(page.locator('[data-opt="max_upload"]')).toBeVisible();
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('impersonating: every write on the Settings tab is read-only, the tab still reads', async ({ page }) => {
      const routes = await routeSettings(page, 'impersonating');
      await openSettings(page);
      await expect(page.locator('#pc-imp-banner')).toBeVisible();
      await expect(page.locator('[data-records="shares"] [data-record]')).toHaveCount(3);

      // Review Focus 6: Save, Discard, Retry, Generate / Replace / Clear, Add share, ↑ / ↓ / Remove.
      for (const a of ['save', 'discard', 'retry']) await expectReadOnly(page.locator(`[data-action="${a}"]`));
      for (const a of ['secret-replace', 'secret-generate', 'secret-clear']) {
        await expectReadOnly(page.locator(`[data-action="${a}"][data-key="admin_pw"]`));
      }
      await expectReadOnly(page.locator('[data-action="record-add"][data-key="shares"]'));
      for (const id of SHARES) {
        await expectReadOnly(page.locator(`[data-action="record-remove"][data-id="${id}"]`));
      }

      // Every editor and every button: none takes a value or writes. Who
      // gets what's search only filters what is shown (a read): it stays.
      expect(await liveControls(form(page)), 'controls that still write').toEqual([
        'input data-who-search="" data-key="quota" aria-label="Search people" placeholder="search…" type="search" value="" ""',
      ]);

      // The reason, once per option.
      const opts = form(page).locator('[data-opt]:not([data-opt*="/"])');
      const keys = await opts.evaluateAll((els) => els.map((e) => e.getAttribute('data-opt')));
      expect(keys.length).toBeGreaterThan(5);
      for (const k of keys) {
        await expect(form(page).locator(`[data-opt="${k}"]`).getByText(READ_ONLY, { exact: true }), k!).toHaveCount(1);
      }
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // nextcloud-family: the sign-in mode, the template pick and the public exceptions too.
      await openSettings(page, FAMILY);
      await expect(page.locator('[data-signin-mode]')).toBeVisible();
      expect(await liveControls(form(page)), 'controls that still write').toEqual([]);
      await expectNoHorizontalScroll(page);

      // Nothing was written (every write to /api/ is recorded, answered or not).
      expect(routes.sent).toEqual([]);
    });
  });
}
