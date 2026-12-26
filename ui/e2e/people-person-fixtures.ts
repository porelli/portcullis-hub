/**
 * The person page's fixtures (Plan 9b): routePerson(page, scenario) calls
 * 9.0's routePeople for the viewer's session, then answers every read the
 * person page sends from the recordings under
 * internal/httpapi/testdata/uismoke/next/people/person_*.json (each checked
 * by TestUIFixtureHubShapes; no leading "_", so the fixture Hub never
 * serves them on its own), and the writes it sends with local answers.
 * The fresh sign-in popup goes to a fake authorize page that sends it back
 * to the people listener with a code (as Plan 2's routeFreshAuth does for
 * the Hub); the impersonation start link is answered here. Nothing leaves
 * the machine.
 *
 * Scenarios (the page each opens: /people/?name=<name>):
 * - alice-on-bob: an administrator on bob: every card;
 * - dana-on-carol: a delegate (edit, invite, remove, sign-in help) on the
 *   person she created: edit and delete, no apps or history;
 * - dana-on-alice: a delegate on an administrator: details, the reason, no write;
 * - bob-self: bob's own page: Verify email and the Sign-in link card;
 * - bob-on-alice: no rights: details and groups only;
 * - core-admin: alice on the built-in admin;
 * - imp-running: alice on bob while alice is signed in as bob in another tab;
 * - imp-refused: alice on gina (an administrator: target_admin);
 * - impersonating: alice signed in as bob, on bob's page: every write blocked.
 */
import type { Page, Route } from '@playwright/test';
import { DOMAIN, PEOPLE_URL } from './fixtures-hub';
import {
  IMP_REASON,
  NO_STORE,
  answer,
  onPeople,
  peopleFixture,
  routePeople,
  type PeopleRoutes,
  type PeopleScenario,
} from './people-fixtures';

export const PERSON_SCENARIOS = [
  'alice-on-bob',
  'dana-on-carol',
  'dana-on-alice',
  'bob-self',
  'bob-on-alice',
  'core-admin',
  'imp-running',
  'imp-refused',
  'impersonating',
] as const;
export type PersonScenario = (typeof PERSON_SCENARIOS)[number];

const VIEW: Record<PersonScenario, { who: Exclude<PeopleScenario, 'session-500'>; name: string }> = {
  'alice-on-bob': { who: 'alice', name: 'bob' },
  'dana-on-carol': { who: 'dana', name: 'carol' },
  'dana-on-alice': { who: 'dana', name: 'alice' },
  'bob-self': { who: 'bob', name: 'bob' },
  'bob-on-alice': { who: 'bob', name: 'alice' },
  'core-admin': { who: 'alice', name: 'admin' },
  'imp-running': { who: 'alice', name: 'bob' },
  'imp-refused': { who: 'alice', name: 'gina' },
  impersonating: { who: 'imp', name: 'bob' },
};

export const AUTHORIZE_URL = `https://auth.${DOMAIN}/realms/portcullis/protocol/openid-connect/auth`;
export const FRESH_CODE = 'e2e-people-fresh-code';
export const START_URL = `https://auth.${DOMAIN}/realms/portcullis/portcullis-impersonate/start?id=imp-9`;
export const SETUP_LINK = `${PEOPLE_URL}invite/e2e-S3CR3T-setup-link`;
export const NEW_PASSWORD = 'e2e-Gen3rated-Passw0rd';
export const PEM =
  '-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgIUe2eTestCertificateForTheYubiKey\n-----END CERTIFICATE-----\n';

const HELPER_CAN = {
  setup_link: true,
  remove_passkeys: true,
  remove_authenticators: true,
  revoke: true,
  issue: false,
  password: false,
  impersonate: false,
  require_passkey: false,
  clear_actions: false,
  mail_aliases: false,
  mail_revoke: true,
  vpn_remove: true,
  ssh_revoke: true,
};

export interface PersonRoutes extends PeopleRoutes {
  /** The page to open for the scenario. */
  readonly path: string;
  /** The person's name. */
  readonly name: string;
  /** The authorize URLs the fresh sign-in popup opened. */
  readonly authorizes: URL[];
  /** How many times the impersonation start link was opened. */
  starts(): number;
}

type J = Record<string, unknown>;

/** The person's Sign-in view for the scenario (bob's recording, adjusted). */
function signinView(scenario: PersonScenario, user: string): J {
  const v = peopleFixture<J>('person_signin_bob.json');
  v.user = user;
  if (scenario === 'dana-on-carol') v.can = HELPER_CAN;
  if (scenario === 'imp-refused') {
    v.can = { ...(v.can as J), setup_link: false, issue: false, revoke: false, impersonate: false };
    v.impersonate_refusal = 'administrators can’t be signed in as';
    v.impersonate_refusal_code = 'target_admin';
  }
  if (scenario === 'imp-running') {
    const now = Date.now();
    v.can = { ...(v.can as J), impersonate: false };
    v.impersonation = {
      id: 'imp-1',
      admin: 'alice',
      person: 'bob',
      reason: IMP_REASON,
      started: new Date(now - 10 * 60_000).toISOString(),
      until: new Date(now + 20 * 60_000).toISOString(),
      ended: null,
      how: '',
    };
  }
  return v;
}

const sendBack = (route: Route) => {
  const u = new URL(route.request().url());
  const back = new URL(PEOPLE_URL);
  back.searchParams.set('code', FRESH_CODE);
  back.searchParams.set('state', u.searchParams.get('state') || '');
  // A page, not a 302: WebKit can't fulfill a redirect.
  return route.fulfill({
    contentType: 'text/html',
    headers: NO_STORE,
    body: `<!doctype html><meta http-equiv="refresh" content="0;url=${back.href.replace(/&/g, '&amp;')}"><title>Sign in</title>`,
  });
};

/** Routes the page for scenario (call before page.goto). */
export async function routePerson(page: Page, scenario: PersonScenario): Promise<PersonRoutes> {
  const { who, name } = VIEW[scenario];
  const routes = await routePeople(page, who);
  const authorizes: URL[] = [];
  let starts = 0;
  const u = (p: string) => new RegExp(`^/api/directory/users/[^/]+${p}$`);
  const get = (r: Route) => r.request().method() === 'GET';

  // The fresh sign-in popup (another page of the context: only context routes reach it).
  const context = page.context();
  await context.route(
    (url) => url.hostname !== '127.0.0.1',
    (r) => r.abort()
  );
  await context.route(
    (url) => url.href.startsWith(AUTHORIZE_URL),
    (r) => {
      authorizes.push(new URL(r.request().url()));
      return sendBack(r);
    }
  );
  // The impersonation start link the top window is sent to.
  await page.route(
    (url) => url.href.startsWith(START_URL),
    (r) => {
      starts++;
      return r.fulfill({
        contentType: 'text/html',
        headers: NO_STORE,
        body: '<!doctype html><html lang="en"><title>Signing in as bob</title><h1>Signing in as bob</h1></html>',
      });
    }
  );

  const dirFile = who === 'imp' ? 'bob' : who;
  await page.route(onPeople('/api/directory'), (r) =>
    get(r) ? answer(r, peopleFixture(`person_directory_${dirFile}.json`)) : r.fallback()
  );
  await page.route(onPeople(u('/signin')), (r) => (get(r) ? answer(r, signinView(scenario, name)) : r.fallback()));
  await page.route(onPeople(u('/signin/history')), (r) =>
    get(r) ? answer(r, peopleFixture('person_signin_history_bob.json')) : r.fallback()
  );
  await page.route(onPeople(u('/apps')), (r) =>
    get(r) ? answer(r, peopleFixture('person_apps_bob.json')) : r.fallback()
  );
  await page.route(onPeople(u('/mail')), (r) =>
    get(r) ? answer(r, peopleFixture('person_mail_bob.json')) : r.fallback()
  );
  await page.route(onPeople(u('/ssh')), (r) =>
    get(r) ? answer(r, { ...peopleFixture<J>('person_ssh_bob.json'), user: name }) : r.fallback()
  );
  await page.route(onPeople(/^\/api\/people\/[^/]+\/vpn-devices$/), (r) =>
    get(r) ? answer(r, peopleFixture('person_vpn_bob.json')) : r.fallback()
  );
  await page.route(onPeople('/api/directory/audit'), (r) =>
    get(r) ? answer(r, peopleFixture('person_audit_bob.json')) : r.fallback()
  );

  // The writes the suite makes (recorded by routePeople).
  const post = (r: Route) => r.request().method() === 'POST';
  const inAnHour = () => new Date(Date.now() + 60 * 60_000).toISOString();
  await page.route(onPeople(u('/invite')), (r) =>
    post(r) ? answer(r, { invite: { url: SETUP_LINK, expires_at: inAnHour() } }) : r.fallback()
  );
  await page.route(onPeople(u('/password')), (r) => (post(r) ? answer(r, { password: NEW_PASSWORD }) : r.fallback()));
  await page.route(onPeople(u('/certificates')), (r) =>
    post(r) ? answer(r, { serial: '7E00B1C6', not_after: '2027-12-22T00:00:00Z', certificate: PEM }) : r.fallback()
  );
  await page.route(onPeople(u('/impersonation')), (r) =>
    post(r)
      ? answer(r, { id: 'imp-9', next: START_URL, until: new Date(Date.now() + 30 * 60_000).toISOString() })
      : r.fallback()
  );

  return Object.assign(routes, {
    path: `people/?name=${encodeURIComponent(name)}`,
    name,
    authorizes,
    starts: () => starts,
  });
}
