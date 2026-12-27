/**
 * people.<domain>'s My apps suite fixtures (Plan 9f), extending
 * people-fixtures.ts' routePeople (registered after it: these win):
 *
 * - GET /api/me/apps: the recorded _api_me_apps.json (the mockup's data:
 *   Nextcloud · Family, Time Machine, Mealie, Shared folders, Paperless,
 *   Family share, Immich and Gitea; the aggregate, Claude, Claude Code and
 *   other MCP clients), read again after every write as the Hub would
 *   answer it (an entry saved, a password created, regenerated or revoked);
 * - GET /api/me/ai: the recorded _api_me_ai.json (Claude connected, four
 *   lines, the second waiting for 7Q2M-KDWX), without Claude once
 *   disconnected;
 * - PUT / DELETE /api/me/apps/{app}/values/{key}, POST / DELETE
 *   /api/me/apps/{app}/credentials/{key} (the proof is required: no code,
 *   403 fresh_auth_required) and DELETE /api/me/ai/connections/{client};
 * - the fresh sign-in popup: a fake authorize page (context-wide) that
 *   sends the code back to the people listener's callback page, as Plan 2's
 *   routeFreshAuth does for the Hub;
 * - GET /api/me/confirmations/7Q2M-KDWX on people: Plan 8's recording.
 *
 * Scenarios:
 * - bob, imp: as recorded (imp: alice signed in as bob, no fresh_auth);
 * - alice: the administrators' URL (ai.admin_url);
 * - empty: no apps (and no AI card);
 * - ai-503: GET /api/me/ai answers the Hub's generic 503;
 * - apps-503: GET /api/me/apps answers the Hub's generic 503;
 * - refused: Shared folders carries a fresh_refusal (no popup opens).
 */
import type { Page, Route } from '@playwright/test';
import type { CredentialCreated, MyAIView, MyApp, MyAppsView } from '@portcullis/api';
import { PEOPLE_URL } from './fixtures-hub';
import { fixture } from './audit-confirm-fixtures';
import { NO_STORE, answer, onPeople, peopleFixture, routePeople, type PeopleRoutes } from './people-fixtures';

export type MyAppsScenario = 'bob' | 'alice' | 'empty' | 'ai-503' | 'apps-503' | 'refused' | 'imp';

export const AUTHORIZE = 'https://auth.example.org/realms/portcullis/protocol/openid-connect/auth';
export const FRESH_CODE = 'fresh-code-9f';
/** The password the Hub answers a create with (never kept by the page). */
export const PASSWORD = 'kX4m-9pQr-Tz2w-Hv8n';
export const ADMIN_URL = 'https://mcp.example.org/admin/mcp';
export const UNAVAILABLE = 'directory temporarily unavailable';
export const REFUSAL =
  "This needs a stronger sign-in: you don't have a method it accepts yet. Add a security key on your Sign-in page, then reload this page.";
export const PENDING = '7Q2M-KDWX';

export interface MyAppsRoutes extends PeopleRoutes {
  /** The authorize URLs the popup opened. */
  readonly authorizes: URL[];
}

const text = (route: Route, body: string, status: number, kind?: string) =>
  route.fulfill({
    status,
    contentType: 'text/plain; charset=utf-8',
    body: body + '\n',
    headers: { ...NO_STORE, ...(kind ? { 'X-Portcullis-Error-Kind': kind } : {}) },
  });

/** Routes scenario on the page (and the popup on its context); call it before page.goto. */
export async function routeMyApps(page: Page, scenario: MyAppsScenario): Promise<MyAppsRoutes> {
  const routes = await routePeople(page, scenario === 'imp' ? 'imp' : scenario === 'alice' ? 'alice' : 'bob');
  const authorizes: URL[] = [];
  const apps = peopleFixture<MyAppsView>('_api_me_apps.json');
  if (scenario === 'alice') apps.ai = { ...apps.ai!, admin_url: ADMIN_URL };
  if (scenario === 'empty') {
    apps.apps = [];
    delete apps.ai;
  }
  if (scenario === 'refused') {
    const samba = apps.apps.find((a) => a.id === 'samba')!;
    samba.fresh_refusal = REFUSAL;
  }
  if (scenario === 'imp') delete apps.fresh_auth;
  const ai = peopleFixture<MyAIView>('_api_me_ai.json');
  const app = (id: string): MyApp | undefined => apps.apps.find((a) => a.id === id);

  // The popup: nothing leaves the machine; the authorize page sends the code back.
  const context = page.context();
  await context.route(
    (url) => url.hostname !== '127.0.0.1',
    (route) => route.abort()
  );
  await context.route(
    (url) => url.href.startsWith(AUTHORIZE),
    async (route) => {
      const u = new URL(route.request().url());
      authorizes.push(u);
      const back = new URL(PEOPLE_URL);
      back.searchParams.set('code', FRESH_CODE);
      back.searchParams.set('state', u.searchParams.get('state') || '');
      // A page, not a 302: WebKit can't fulfill a redirect.
      await route.fulfill({
        contentType: 'text/html',
        headers: NO_STORE,
        body: `<!doctype html><meta http-equiv="refresh" content="0;url=${back.href.replace(/&/g, '&amp;')}"><title>Sign in</title>`,
      });
    }
  );

  await page.route(onPeople('/api/me/apps'), (r) => {
    if (r.request().method() !== 'GET') return r.fallback();
    if (scenario === 'apps-503') return text(r, UNAVAILABLE, 503);
    return answer(r, apps);
  });
  await page.route(onPeople('/api/me/ai'), (r) => {
    if (r.request().method() !== 'GET') return r.fallback();
    if (scenario === 'ai-503') return text(r, UNAVAILABLE, 503);
    return answer(r, ai);
  });

  // An entry: PUT {value} saves it, DELETE clears it (the Hub's checks are the UI's too).
  await page.route(onPeople(/^\/api\/me\/apps\/[^/]+\/values\/[^/]+$/), (r) => {
    const [, , , , id, , key] = new URL(r.request().url()).pathname.split('/');
    const e = app(id || '')?.entries.find((x) => x.key === key);
    if (!e) return text(r, 'unknown value', 404);
    if (r.request().method() === 'PUT') {
      const b = r.request().postDataJSON() as { value: unknown };
      e.value = b.value;
      e.updated_at = new Date().toISOString();
      return answer(r, e);
    }
    if (r.request().method() === 'DELETE') {
      e.value = null;
      delete e.updated_at;
      return r.fulfill({ status: 204, headers: NO_STORE });
    }
    return r.fallback();
  });

  // A file-share password: POST {code, code_verifier, nonce} creates it; DELETE revokes it.
  await page.route(onPeople(/^\/api\/me\/apps\/[^/]+\/credentials\/[^/]+$/), async (r) => {
    const [, , , , id, , key] = new URL(r.request().url()).pathname.split('/');
    const c = app(id || '')?.credentials.find((x) => x.key === key);
    if (!c) return text(r, 'unknown credential', 404);
    if (r.request().method() === 'POST') {
      const b = (r.request().postDataJSON() || {}) as Record<string, unknown>;
      if (b.code !== FRESH_CODE || typeof b.code_verifier !== 'string' || typeof b.nonce !== 'string')
        return text(r, 'a fresh sign-in is required', 403, 'fresh_auth_required');
      c.status = 'active';
      c.since = new Date().toISOString();
      delete c.reason;
      const created: CredentialCreated = { password: PASSWORD, credential: { status: 'active', since: c.since } };
      return answer(r, created);
    }
    if (r.request().method() === 'DELETE') {
      // The Hub waits for Samba: the page says it can take up to 30 seconds.
      await new Promise((res) => setTimeout(res, 600));
      c.status = 'none';
      delete c.since;
      return r.fulfill({ status: 204, headers: NO_STORE });
    }
    return r.fallback();
  });

  await page.route(onPeople(/^\/api\/me\/ai\/connections\/[^/]+$/), (r) => {
    if (r.request().method() !== 'DELETE') return r.fallback();
    const client = decodeURIComponent(new URL(r.request().url()).pathname.split('/').pop() || '');
    ai.connections = ai.connections.filter((c) => c.client !== client);
    return r.fulfill({ status: 204, headers: NO_STORE });
  });

  // Plan 8's page behind "Review on the confirm page".
  await page.route(onPeople(`/api/me/confirmations/${PENDING}`), (r) =>
    r.request().method() === 'GET' ? answer(r, fixture('hub', `_api_me_confirmations_${PENDING}.json`)) : r.fallback()
  );

  return Object.assign(routes, { authorizes });
}
