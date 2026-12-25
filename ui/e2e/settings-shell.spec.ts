/**
 * The Hub's Settings shell (Plan 7.0) in every project ({chromium, webkit,
 * firefox} × {phone 390×844, desktop 1440×900}) and both themes, against
 * the fixture Hub with hub-settings-fixtures.ts' scenarios: the 8 tabs in
 * order on Sign-in, the network and mail counts with their words, the
 * sidebar's amber 2, every tab's frame and old roots, the controls styled
 * (TestSettingsControlsStyled), the old #settings hashes (the two route
 * lines; Review Focus 6), the arrow keys (and the focus after a Stay on a
 * guarded arrow pick), the browser's Back with unsaved work (Stay keeps
 * the tab and the URL; Review Focus 1), an offline server's red and no counts at all
 * (Review Focus 2), the phone's tab strip (Review Focus 5) and an
 * impersonating admin's switches (no write). The helpers' guard fails any
 * test on a console error or CSP violation.
 *
 * Nothing here asserts what a section draws (its placeholder, its status
 * line): each sub-plan's own spec does, so 7a–7g never edit this file.
 */
import type { Page } from '@playwright/test';
import { readRecorded } from './apps-fixtures';
import { HUB_URL, LONG_PORTAL_NAME } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, settle, test } from './helpers';
import {
  MAIL_REASON,
  NETWORK_REASON,
  RECORDED_SETTINGS,
  SERVERS_REASON,
  isPhone,
  markDirty,
  openSettings,
  routeSettings,
} from './hub-settings-fixtures';

const IDS = ['signin', 'network', 'storage', 'mail', 'ai', 'servers', 'ssh', 'sources'];
const LABELS = ['Sign-in', 'Network', 'Storage', 'Mail', 'AI', 'Servers', 'SSH', 'Template sources'];
/** Each section's old mount roots (a CSS selector list). */
const ROOTS: Record<string, string> = {
  signin: '#signin-root',
  network: '#domains-root, #localnets-root, #vpn-settings-root',
  storage: '#folders-root',
  mail: '#mail-settings-root',
  ai: '#ai-root',
  servers: '#servers-root',
  ssh: '#ssh-settings-root',
  sources: '[data-sources-root]',
};

const tab = (page: Page, id: string) => page.locator(`#settings-tab-${id}`);
const frame = (page: Page, id: string) => page.locator(`#settings-${id}[data-settings-section="${id}"]`);
const tabCount = (page: Page, id: string) => page.locator(`[data-settings-count="${id}"]`);

/**
 * The tab is the shown one: selected, its frame (and only it) drawn with
 * its old roots. Never what the section draws inside them (placeholder or
 * status line): that is the section's own spec, so 7a–7g don't edit this one.
 */
async function expectShown(page: Page, id: string) {
  await expect(tab(page, id)).toHaveAttribute('aria-selected', 'true');
  await expect(frame(page, id)).toBeVisible();
  await expect(page.locator('[data-settings-section]')).toHaveCount(1);
  await expect(frame(page, id).locator(ROOTS[id]!)).toHaveCount(ROOTS[id]!.split(',').length);
}

/** The sidebar's Settings item (the drawer's below md): run check with it, then close the drawer. */
async function withSidebarSettings(page: Page, check: (item: ReturnType<Page['locator']>) => Promise<void>) {
  if (isPhone(page)) await page.getByRole('button', { name: 'Open navigation' }).click();
  const item = page.locator(isPhone(page) ? '#pc-nav-drawer #settings-tab' : '#pc-sidebar #settings-tab');
  await expect(item).toBeVisible();
  await check(item);
  if (isPhone(page)) {
    await page.keyboard.press('Escape');
    await expect(page.locator('#pc-nav-drawer')).toHaveCount(0);
  }
}

/**
 * TestSettingsControlsStyled's check, in every engine: the tabs are styled
 * buttons (no UA grey, the page's font, 44 px tall, the shown one
 * underlined, the others not), the counts are pills, and (as the old
 * check.js) no visible control in the page reads as an unstyled light box
 * in the dark theme or a link in a dark colour.
 */
async function expectStyled(page: Page, theme: 'dark' | 'light') {
  const bad = await page.evaluate((theme) => {
    const out: string[] = [];
    const rgb = (c: string) => (c.match(/[\d.]+/g) || []).map(Number);
    const transparent = (c: string) => c === 'transparent' || (rgb(c).length === 4 && rgb(c)[3] === 0);
    const light = (c: string) => !transparent(c) && rgb(c).slice(0, 3).reduce((a, b) => a + b, 0) / 3 > 180;
    const dark = (c: string) => rgb(c).slice(0, 3).reduce((a, b) => a + b, 0) / 3 < 110;
    const bodyFont = getComputedStyle(document.body).fontFamily;
    for (const t of document.querySelectorAll<HTMLElement>('[data-settings-tab]')) {
      const cs = getComputedStyle(t);
      const id = t.dataset.settingsTab;
      if (!transparent(cs.backgroundColor)) out.push(`tab ${id}: background ${cs.backgroundColor}`);
      if (cs.fontFamily !== bodyFont) out.push(`tab ${id}: font ${cs.fontFamily}`);
      if (t.getBoundingClientRect().height < 44) out.push(`tab ${id}: ${t.getBoundingClientRect().height} px tall`);
      if (cs.borderTopStyle !== 'none' && parseFloat(cs.borderTopWidth) > 0) out.push(`tab ${id}: a UA border`);
      const on = t.getAttribute('aria-selected') === 'true';
      const underline = parseFloat(cs.borderBottomWidth) >= 2 && !transparent(cs.borderBottomColor);
      if (on !== underline) out.push(`tab ${id}: selected ${on}, underlined ${underline}`);
    }
    for (const c of document.querySelectorAll<HTMLElement>('[data-settings-count]')) {
      const cs = getComputedStyle(c);
      if (transparent(cs.backgroundColor) || parseFloat(cs.borderTopLeftRadius) < 4) {
        out.push(`count ${c.dataset.settingsCount}: not a pill (${cs.backgroundColor}, ${cs.borderTopLeftRadius})`);
      }
    }
    for (const e of document.querySelectorAll<HTMLElement>('#tab-settings :is(input, textarea, select, button, a)')) {
      if (e.offsetParent === null) continue;
      const cs = getComputedStyle(e);
      const off = e.tagName === 'A' ? dark(cs.color) && theme === 'dark' : theme === 'dark' && light(cs.backgroundColor);
      if (off) out.push(`${e.tagName.toLowerCase()} "${(e.textContent || '').trim().slice(0, 30)}": bg ${cs.backgroundColor} color ${cs.color}`);
    }
    return out;
  }, theme);
  expect(bad, 'unstyled Settings controls').toEqual([]);
}

test('the Settings recorded fixtures match their data', () => {
  for (const [name, want] of Object.entries(RECORDED_SETTINGS)) expect(readRecorded(name), name).toEqual(want);
});

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    test('settings page', async ({ page }) => {
      const routes = await routeSettings(page, 'base');
      await openSettings(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe('/settings/');

      // The 8 tabs in order, on Sign-in.
      const tabs = page.getByRole('tablist', { name: 'Settings sections' }).getByRole('tab');
      await expect(tabs).toHaveCount(8);
      expect(await tabs.evaluateAll((ts) => ts.map((t) => (t as HTMLElement).dataset.settingsTab))).toEqual(IDS);
      for (const [i, label] of LABELS.entries()) await expect(tabs.nth(i)).toContainText(label);
      await expectShown(page, 'signin');

      // Network and mail show 1 each, amber, with their words; no other tab counts.
      await expect(page.locator('[data-settings-count]')).toHaveCount(2);
      for (const [id, reason] of [
        ['network', NETWORK_REASON],
        ['mail', MAIL_REASON],
      ] as const) {
        await expect(tabCount(page, id)).toHaveAttribute('data-tone', 'warn');
        await expect(tabCount(page, id).locator('[aria-hidden=true]')).toHaveText('1');
        await expect(tabCount(page, id).locator('.sr-only')).toHaveText(reason);
        await expect(tab(page, id)).toHaveAccessibleName(new RegExp(`${reason}`));
      }

      // The sidebar's Settings: 2, amber, with the reasons.
      await withSidebarSettings(page, async (item) => {
        const badge = item.locator('[data-badge=settings]');
        await expect(badge.locator('[aria-hidden=true]')).toHaveText('2');
        await expect(badge).toHaveClass(/\bbg-warn\b/);
        await expect(badge.locator('.sr-only')).toHaveText(`2 settings need attention: ${NETWORK_REASON}, ${MAIL_REASON}`);
      });

      await expectStyled(page, theme);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // Every tab: its frame, styled, accessible.
      for (const id of IDS.slice(1)) {
        await tab(page, id).click();
        await expectShown(page, id);
        await expect(page).toHaveURL(`${HUB_URL}settings/?section=${id}`);
        await expectStyled(page, theme);
        await expectNoHorizontalScroll(page);
      }
      await expectNoA11yViolations(page);
      expect(routes.sent).toEqual([]);
    });

    test('old hashes land', async ({ page }) => {
      await routeSettings(page, 'base');
      const land = async (hash: string, url: string, id: string) => {
        // The Hub's root first, its link prefetches done, then the old link's hash.
        await page.goto(HUB_URL);
        await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
        await settle(page);
        await page.goto(`${HUB_URL}#${hash}`);
        await page.waitForURL(`${HUB_URL}${url}`);
        expect(new URL(page.url()).hash).toBe('');
        await expect(page.locator('#tab-settings h1')).toHaveText('Settings');
        await expectShown(page, id);
        await settle(page);
      };

      await land('settings', 'settings/', 'signin');
      await land('settings/network', 'settings/?section=network', 'network');
      await land(
        'settings/network?add=example.org&provider=porkbun',
        'settings/?section=network&add=example.org&provider=porkbun',
        'network'
      );
      await land('settings/network?token=example.org', 'settings/?section=network&token=example.org', 'network');
      await land('settings/ai?provider=openai&field=api_key', 'settings/?section=ai&provider=openai&field=api_key', 'ai');
      // Not a section (Updates has its own page since Plan 2; garbage): Sign-in, replaced.
      for (const bad of ['updates', 'bogus']) {
        await land(`settings/${bad}`, 'settings/?section=signin', 'signin');
      }
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('keyboard', async ({ page }) => {
      await routeSettings(page, 'base');
      await openSettings(page, '?section=signin');
      await expectShown(page, 'signin');

      // ArrowLeft from Sign-in wraps to Template sources: focused and shown.
      await tab(page, 'signin').focus();
      await page.keyboard.press('ArrowLeft');
      await expect(tab(page, 'sources')).toBeFocused();
      await expectShown(page, 'sources');
      await expect(page).toHaveURL(`${HUB_URL}settings/?section=sources`);
      await page.keyboard.press('ArrowRight');
      await expect(tab(page, 'signin')).toBeFocused();
      await expectShown(page, 'signin');

      // Unsaved work on Sign-in: ArrowRight asks, Stay focused; Stay keeps
      // the tab and the URL, and the focus is back on Sign-in's tab.
      await markDirty(page, 'Sign-in');
      await page.keyboard.press('ArrowRight');
      const dlg = page.getByRole('alertdialog').or(page.getByRole('dialog'));
      await expect(dlg.getByRole('heading', { name: 'Leave Sign-in?' })).toBeVisible();
      await expect(dlg.getByText('Its unsaved changes are lost.')).toBeVisible();
      await expect(dlg.getByRole('button', { name: 'Stay' })).toBeFocused();
      await expectNoA11yViolations(page);
      await dlg.getByRole('button', { name: 'Stay' }).click();
      await expect(dlg).toHaveCount(0);
      await expectShown(page, 'signin');
      await expect(page).toHaveURL(`${HUB_URL}settings/?section=signin`);
      await expect(tab(page, 'signin')).toBeFocused();
      // And it stays there (no late focus move by the dialog's close).
      await page.waitForTimeout(300);
      expect(await page.evaluate(() => document.activeElement?.id)).toBe('settings-tab-signin');

      // Leave switches.
      await page.keyboard.press('ArrowRight');
      await dlg.getByRole('button', { name: 'Leave' }).click();
      await expectShown(page, 'network');
      await expect(page).toHaveURL(`${HUB_URL}settings/?section=network`);
      await markDirty(page, null);
      await expectNoHorizontalScroll(page);
    });

    test('Back with unsaved work asks', async ({ page }) => {
      await routeSettings(page, 'base');
      const here = () => new URL(page.url()).pathname + new URL(page.url()).search;
      // The Hub's root, then the sidebar's Settings (a client-side push, so
      // Back is a popstate in the same document), then the Network tab.
      await page.goto(HUB_URL);
      await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
      await settle(page);
      const rootUrl = here();
      if (isPhone(page)) await page.getByRole('button', { name: 'Open navigation' }).click();
      await page.locator(isPhone(page) ? '#pc-nav-drawer #settings-tab' : '#pc-sidebar #settings-tab').click();
      await page.waitForURL(`${HUB_URL}settings/`);
      if (isPhone(page) && (await page.locator('#pc-nav-drawer').count()) > 0) await page.keyboard.press('Escape');
      await expect(page.getByRole('tablist', { name: 'Settings sections' })).toBeVisible();
      expect(await page.evaluate(() => performance.getEntriesByType('navigation').length)).toBe(1);
      await tab(page, 'network').click();
      await expectShown(page, 'network');
      await expect(page).toHaveURL(`${HUB_URL}settings/?section=network`);

      // Unsaved work on Network, then Back: the dialog, Stay focused; Stay
      // keeps the tab and the URL.
      await markDirty(page, 'Network');
      const dlg = page.getByRole('alertdialog').or(page.getByRole('dialog'));
      await page.goBack({ waitUntil: 'commit' }).catch(() => null);
      await expect(dlg.getByRole('heading', { name: 'Leave Network?' })).toBeVisible();
      await expect(dlg.getByText('Its unsaved changes are lost.')).toBeVisible();
      await expect(dlg.getByRole('button', { name: 'Stay' })).toBeFocused();
      await expectNoA11yViolations(page);
      await dlg.getByRole('button', { name: 'Stay' }).click();
      await expect(dlg).toHaveCount(0);
      await expect.poll(here).toBe('/settings/?section=network');
      await expectShown(page, 'network');
      await expectNoHorizontalScroll(page);

      // Back again, and Leave goes to the root.
      await page.goBack({ waitUntil: 'commit' }).catch(() => null);
      await expect(dlg.getByRole('heading', { name: 'Leave Network?' })).toBeVisible();
      await dlg.getByRole('button', { name: 'Leave' }).click();
      await expect.poll(here).toBe(rootUrl);
      await expect(page.locator('[data-settings-section]')).toHaveCount(0);
    });

    test('danger and none: an offline server is red', async ({ page }) => {
      // One offline server: the servers tab and the sidebar are red.
      await routeSettings(page, 'danger');
      await openSettings(page);
      await expect(tabCount(page, 'servers')).toHaveAttribute('data-tone', 'danger');
      await expect(tabCount(page, 'servers').locator('.sr-only')).toHaveText(SERVERS_REASON);
      await expect(tabCount(page, 'network')).toHaveAttribute('data-tone', 'warn');
      await withSidebarSettings(page, async (item) => {
        const badge = item.locator('[data-badge=settings]');
        await expect(badge.locator('[aria-hidden=true]')).toHaveText('3');
        await expect(badge).toHaveClass(/\bbg-danger\b/);
      });
      await expectStyled(page, theme);
      await expectNoA11yViolations(page);
    });

    test('danger and none: settings null shows no badge', async ({ page }) => {
      await routeSettings(page, 'none');
      await openSettings(page);
      await expectShown(page, 'signin');
      // The doctor's counts arrived (the read is done), and no Settings badge anywhere.
      await withSidebarSettings(page, async (item) => {
        await expect(page.locator(isPhone(page) ? '#pc-nav-drawer [data-badge=problem]' : '#pc-sidebar [data-badge=problem]')).toBeVisible();
        await expect(item.locator('[data-badge]')).toHaveCount(0);
      });
      await expect(page.locator('[data-settings-count]')).toHaveCount(0);
      // Nothing reads "0".
      expect(await page.getByRole('tablist').innerText()).not.toMatch(/\d/);
      // The page works.
      await tab(page, 'mail').click();
      await expectShown(page, 'mail');
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('phone strips', async ({ page }) => {
      test.skip(!isPhone(page), 'the 390 px strip');
      await routeSettings(page, 'base');
      await openSettings(page);
      const strip = page.getByRole('tablist', { name: 'Settings sections' });
      const sizes = () =>
        strip.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth, left: el.scrollLeft }));
      // The tabs scroll sideways inside their own strip; the page doesn't.
      const s = await sizes();
      expect(s.scroll).toBeGreaterThan(s.client);
      await expect(tab(page, 'sources')).not.toBeInViewport();
      const page_ = () =>
        page.evaluate(() => ({ scroll: document.scrollingElement!.scrollWidth, client: document.scrollingElement!.clientWidth }));
      let d = await page_();
      expect(d.scroll).toBeLessThanOrEqual(d.client);

      // Template sources is reached by scrolling the strip.
      await strip.evaluate((el) => el.scrollTo({ left: el.scrollWidth }));
      await expect(tab(page, 'sources')).toBeInViewport();
      expect((await sizes()).left).toBeGreaterThan(0);
      await tab(page, 'sources').click();
      await expectShown(page, 'sources');
      d = await page_();
      expect(d.scroll).toBeLessThanOrEqual(d.client);
      await expectNoHorizontalScroll(page);
      await settle(page);

      // Opened on a far tab: the current tab is scrolled into view on load.
      await openSettings(page, '?section=ssh');
      await expectShown(page, 'ssh');
      await expect(tab(page, 'ssh')).toBeInViewport();
      d = await page_();
      expect(d.scroll).toBeLessThanOrEqual(d.client);
      await expectNoA11yViolations(page);
    });

    test('impersonating', async ({ page }) => {
      const routes = await routeSettings(page, 'impersonating');
      await openSettings(page);
      await expect(page.locator('#pc-imp-banner')).toBeVisible();
      // The tabs still switch (reads), by click and by key.
      await tab(page, 'network').click();
      await expectShown(page, 'network');
      await page.keyboard.press('End');
      await expectShown(page, 'sources');
      await expect(tab(page, 'sources')).toBeFocused();
      // Nothing in Settings can write while impersonating: every control but the tabs is disabled, and no write sent. The tabs still switch.
      const controls = page.locator('#tab-settings :is(button, input, select, textarea):not([role=tab])');
      await expect(page.locator('#tab-settings [data-src-remove]')).not.toHaveCount(0);
      expect(await controls.count()).toBeGreaterThan(0);
      for (const c of await controls.all()) {
        const off = await c.evaluate((el) => el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true');
        expect(off, await c.evaluate((el) => el.outerHTML.slice(0, 200))).toBe(true);
      }
      expect(routes.sent).toEqual([]);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });
  });
}
