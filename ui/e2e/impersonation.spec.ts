/**
 * The impersonation Stop sign-out under the Next UI's CSP (final review
 * I2): on the people listener, Stop POSTs /api/me/impersonation/stop, then
 * submits its sign_out (https://auth.<d>/oauth2/sign_out) as a POST form.
 * The people pages' form-action allows it (and https://<d>, where
 * oauth2-proxy's answer redirects: the Go test TestNextUIStopSignOutCSP
 * checks that origin; a fulfilled redirect isn't routed again here, so it
 * would leave the machine), as the old Stop page's impStopCSPFor, so the
 * browser sends the form with no CSP violation (the helpers' guard fails
 * the test on one). The fixture Hub's domain is example.org; every
 * non-loopback request is answered or aborted here, never sent.
 */
import type { Page } from '@playwright/test';
import { PEOPLE_URL } from './fixtures-hub';
import { expect, test } from './helpers';

const SIGN_OUT = 'https://auth.example.org/oauth2/sign_out';

/** The people listener's real session answer, signed in as someone else. */
async function impersonated(page: Page) {
  // Nothing leaves the machine (later routes are matched first).
  await page.route(
    (url) => url.hostname !== '127.0.0.1',
    (route) => route.abort()
  );
  await page.route('**/api/session', async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    json.impersonation = {
      admin: 'alice',
      target: 'bob',
      expires_at: new Date(Date.now() + 20 * 60_000).toISOString(),
      reason: 'checking his calendar sync',
    };
    await route.fulfill({ response: res, json });
  });
  const stops: string[] = [];
  await page.route('**/api/me/impersonation/stop', async (route) => {
    stops.push(route.request().method());
    await route.fulfill({ status: 200, json: { sign_out: SIGN_OUT }, headers: { 'Cache-Control': 'no-store' } });
  });
  const signOuts: string[] = [];
  await page.route('https://auth.example.org/**', async (route) => {
    signOuts.push(`${route.request().method()} ${route.request().url()}`);
    await route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Signed out</title><h1>Signed out</h1>' });
  });
  return { stops, signOuts };
}

for (const where of [
  { name: 'the banner Stop on a people page', path: '', stop: '#pc-imp-stop', banner: true },
  // The bare Stop page draws no banner (the mockups' stop_page): its own Stop is the way.
  { name: 'the people Stop page', path: 'impersonation/stop/', stop: '#imp-stop button', banner: false },
] as const) {
  test(`${where.name}: the sign-out form is sent with no CSP violation`, async ({ page }) => {
    const { stops, signOuts } = await impersonated(page);
    await page.goto(PEOPLE_URL + where.path);
    if (where.banner) {
      await expect(page.locator('#pc-imp-banner')).toBeVisible();
    } else {
      await expect(page.getByRole('button', { name: 'Stop signing in as bob' })).toBeVisible();
      await expect(page.locator('#pc-imp-banner')).toHaveCount(0);
    }
    await page.locator(where.stop).click();
    await page.waitForURL(SIGN_OUT);
    await expect(page.getByRole('heading', { name: 'Signed out' })).toBeVisible();
    expect(stops).toEqual(['POST']);
    expect(signOuts).toEqual([`POST ${SIGN_OUT}`]);
  });
}
