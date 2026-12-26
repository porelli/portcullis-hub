/**
 * Plan 9a's People list, Invite and Import CSV fixtures, on 9.0's
 * routePeople: GET /api/directory answers the mockup's directory as the
 * signed-in person sees it (an admin's Overview for alice, the people view
 * for bob and dana), and the writes answer as the Hub does. Recordings:
 * …/next/people/_api_directory*.json (TestUIFixtureHubShapes).
 *
 * Scenarios:
 * - base: the mockup's seven people (who: bob, dana or alice);
 * - warnings: alice, with Keycloak, invite links and custom fields failing;
 * - off: the directory is unavailable (who: any); Try again heals it;
 * - empty: nobody yet (who: alice or dana);
 * - import: alice; the review and apply answers (zoe new, bob changed,
 *   gina with two issues, frank not in the file; zoe's link, frank refused);
 * - impersonating: alice signed in as dana (9.0's imp session with dana's
 *   rights: Invite and Import CSV are drawn, and read-only).
 *
 * Nothing leaves the machine (routePeople aborts every non-loopback request).
 */
import type { Page } from '@playwright/test';
import { answer, onPeople, peopleFixture, peopleSession, routePeople, type PeopleRoutes } from './people-fixtures';

export type ListScenario = 'base' | 'warnings' | 'off' | 'empty' | 'import' | 'impersonating';
export type ListWho = 'bob' | 'dana' | 'alice';

export const INVITE_URL = 'https://setup.example.org/i/Zq8v3vM';
export const CREATED_URL = 'https://setup.example.org/i/NEWzoe';

/** The people view as who (bob's recording; dana: her name, rights and "you"). */
function peopleView(who: 'bob' | 'dana') {
  const v = peopleFixture<{ me: string; perms: string[]; users: { username: string; self?: boolean }[] }>(
    '_api_directory_people.json'
  );
  if (who === 'dana') {
    v.me = 'dana';
    v.perms = ['edit_details', 'invite', 'remove', 'sign_in_help', 'ssh_access'];
    for (const u of v.users) u.self = u.username === 'dana' ? true : undefined;
  }
  return v;
}

export interface ListRoutes extends PeopleRoutes {
  /** off: the next directory reads answer the base directory. */
  healDirectory(): void;
  /** How many times GET /api/directory was read. */
  directoryReads(): number;
}

export async function routeList(page: Page, scenario: ListScenario, who: ListWho = 'alice'): Promise<ListRoutes> {
  const imp = scenario === 'impersonating';
  const signedIn = imp ? 'imp' : scenario === 'warnings' || scenario === 'import' ? 'alice' : who;
  const routes = await routePeople(page, signedIn);
  const admin = signedIn === 'alice';

  if (imp) {
    // 9.0's imp session, as alice signed in as dana (registered later: wins).
    const s = peopleSession('imp') as unknown as Record<string, unknown> & {
      impersonation: Record<string, unknown>;
    };
    s.user = 'dana';
    s.roles = { admin: false, perms: ['edit_details', 'invite', 'remove', 'sign_in_help', 'ssh_access'] };
    s.impersonation = { ...s.impersonation, target: 'dana' };
    await page.route(onPeople('/api/session'), (r) => (r.request().method() === 'GET' ? answer(r, s) : r.fallback()));
  }

  let healed = false;
  let staleGone = false;
  let reads = 0;
  const base = () => {
    if (!admin) return peopleView(imp ? 'dana' : (who as 'bob' | 'dana'));
    const v = peopleFixture('_api_directory.json');
    return staleGone ? { ...v, stale_keycloak: undefined } : v;
  };
  await page.route(onPeople('/api/directory'), (r) => {
    if (r.request().method() !== 'GET') return r.fallback();
    reads++;
    if (scenario === 'off' && !healed) return answer(r, peopleFixture('_api_directory_off.json'));
    if (scenario === 'warnings') return answer(r, peopleFixture('_api_directory_warnings.json'));
    if (scenario === 'empty') return answer(r, { ...base(), users: [], stale_keycloak: undefined });
    return answer(r, base());
  });

  // Invite: the Hub's answer to a create (an invite link, shown once).
  await page.route(onPeople('/api/directory/users'), (r) =>
    r.request().method() === 'POST'
      ? answer(r, { invite: { url: CREATED_URL, expires_at: '2026-12-29T10:20:00Z' }, warnings: [] })
      : r.fallback()
  );
  // The stale Keycloak copy's removal.
  await page.route(onPeople(/^\/api\/directory\/keycloak-stale\/[^/]+$/), (r) => {
    if (r.request().method() !== 'DELETE') return r.fallback();
    staleGone = true;
    return answer(r, { status: 'removed' });
  });
  // Import: the review (the upload and every re-check) and the apply.
  await page.route(onPeople('/api/directory/import/review'), (r) =>
    r.request().method() === 'POST' ? answer(r, peopleFixture('_api_directory_import_review.json')) : r.fallback()
  );
  await page.route(onPeople('/api/directory/import/apply'), (r) =>
    r.request().method() === 'POST' ? answer(r, peopleFixture('_api_directory_import_apply.json')) : r.fallback()
  );

  return Object.assign(routes, {
    healDirectory: () => {
      healed = true;
    },
    directoryReads: () => reads,
  });
}
