/**
 * The suite's shared checks (Plans 2–9 import them):
 * - `test`: Playwright's test with an automatic guard that fails the test
 *   on any console error, uncaught page error or CSP violation (a
 *   `securitypolicyviolation` listener added before any page script);
 * - expectNoA11yViolations(page): axe (WCAG 2.x A/AA) finds nothing;
 * - expectNoHorizontalScroll(page): the page never scrolls sideways;
 * - settle(page): no request in flight for a while (Next's link
 *   prefetches done), before a reload or a navigation: WebKit reports a
 *   prefetch the navigation cancels as an uncaught "Fetch API cannot
 *   load … due to access control checks" (and networkidle, reached once
 *   per load, doesn't wait for prefetches started later).
 */
import { test as base, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

declare global {
  interface Window {
    __pcCspViolations?: string[];
  }
}

/** Runs before any page script: every CSP violation is recorded and logged as a console error. */
function cspListener() {
  window.__pcCspViolations = [];
  document.addEventListener('securitypolicyviolation', (e) => {
    const line = `CSP violation: ${e.violatedDirective} blocked ${e.blockedURI || '(inline)'} at ${e.sourceFile}:${e.lineNumber}`;
    window.__pcCspViolations?.push(line);
    console.error(line);
  });
}

/** Each page's requests in flight (the guard tracks them for settle). */
const inFlight = new WeakMap<Page, Set<unknown>>();

export const test = base.extend<{ pageErrors: string[] }>({
  pageErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      const pending = new Set<unknown>();
      inFlight.set(page, pending);
      page.on('request', (r) => pending.add(r));
      page.on('requestfinished', (r) => pending.delete(r));
      page.on('requestfailed', (r) => pending.delete(r));
      await page.addInitScript(cspListener);
      page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(`console error: ${msg.text()}`);
      });
      page.on('pageerror', (err) => errors.push(`page error: ${err.message}`));
      await use(errors);
      // The in-page record too (a violation a console listener could miss).
      if (!page.isClosed()) {
        const csp = await page.evaluate(() => window.__pcCspViolations ?? []).catch(() => [] as string[]);
        for (const line of csp) if (!errors.includes(`console error: ${line}`)) errors.push(line);
      }
      // Filter out file:// CORS warnings and load failures for CSS files (they don't prevent loading with file://)
      const filtered = errors.filter((e) => {
        if (page.url().startsWith('file:///')) {
          // Chromium-style CORS errors
          if (e.includes('file:///') && e.includes('.css') && e.includes('CORS policy')) return false;
          if (e.includes('Failed to load resource: net::ERR_FAILED')) return false;
          // WebKit-style CORS errors
          if (e.includes('Cross origin requests are only supported for HTTP')) return false;
          if (e.includes('XMLHttpRequest cannot load file:///') && e.includes('.css')) return false;
        }
        return true;
      });
      expect(filtered, 'console errors, page errors and CSP violations').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

/** axe (WCAG 2.0/2.1/2.2 A and AA) finds no violation on the page as it is now. */
export async function expectNoA11yViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const summary = results.violations.map(
    (v) => `${v.id} (${v.impact}): ${v.help} — ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`
  );
  expect(summary, 'axe violations').toEqual([]);
}

/** The document never scrolls sideways (scrollWidth <= clientWidth). */
export async function expectNoHorizontalScroll(page: Page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth, `scrollWidth ${scrollWidth} > clientWidth ${clientWidth}`).toBeLessThanOrEqual(clientWidth);
}

/** Waits until the page has had no request in flight for quietMs (at most timeoutMs). */
export async function settle(page: Page, quietMs = 500, timeoutMs = 10_000) {
  const pending = inFlight.get(page);
  if (!pending) throw new Error('settle(page) needs the helpers\' test (import { test } from ./helpers)');
  const deadline = Date.now() + timeoutMs;
  let quietSince = Date.now();
  while (Date.now() < deadline) {
    if (pending.size > 0) quietSince = Date.now();
    else if (Date.now() - quietSince >= quietMs) return;
    await page.waitForTimeout(50);
  }
  throw new Error(`settle: requests still in flight after ${timeoutMs} ms`);
}
