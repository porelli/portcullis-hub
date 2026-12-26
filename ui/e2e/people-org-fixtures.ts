/**
 * Plan 9d's Org chart and Setup fixtures, on 9.0's routePeople:
 * GET /api/directory answers the mockup's directory (pdata's people and
 * fields plus a Mentor field, the hugo ↔ ines loop, setup.PERMS) as the
 * signed-in person sees it (an admin's Overview for alice, the people view
 * for bob and the impersonation), and the field and permission writes
 * answer as the Hub does. Recordings: …/next/people/_api_directory_org*.json
 * and _api_directory_nofields*.json (TestUIFixtureHubShapes).
 *
 * Scenarios:
 * - org: everyone's directory (who: bob or alice);
 * - no-fields: no person field (who: bob or alice);
 * - field-in-use: as alice, DELETE /api/directory/fields/city is refused
 *   409 in_use with X-Portcullis-Error-By: group:users_nextcloud-family
 *   (the Hub's text and headers, TestFieldDeleteInUseHeaders);
 * - impersonating: 9.0's imp (alice as bob).
 */
import type { Page } from '@playwright/test';
import { NO_STORE, answer, onPeople, peopleFixture, routePeople, type PeopleRoutes } from './people-fixtures';

export type OrgScenario = 'org' | 'no-fields' | 'field-in-use' | 'impersonating';

export const IN_USE_TEXT = 'field is used in rules of users_nextcloud-family';

export async function routeOrg(
  page: Page,
  scenario: OrgScenario,
  who: 'bob' | 'alice' = 'alice'
): Promise<PeopleRoutes> {
  const signedIn = scenario === 'impersonating' ? 'imp' : scenario === 'field-in-use' ? 'alice' : who;
  const routes = await routePeople(page, signedIn);
  const admin = signedIn === 'alice';
  const base = scenario === 'no-fields' ? '_api_directory_nofields' : '_api_directory_org';
  const view = peopleFixture(`${base}${admin ? '' : '_bob'}.json`);
  await page.route(onPeople('/api/directory'), (r) =>
    r.request().method() === 'GET' ? answer(r, view) : r.fallback()
  );

  // The writes, as the Hub answers them (admins only; the people view never draws them).
  await page.route(onPeople('/api/directory/fields'), (r) =>
    r.request().method() === 'POST' ? answer(r, { status: 'created' }) : r.fallback()
  );
  await page.route(onPeople(/^\/api\/directory\/fields\/[^/]+$/), (r) => {
    const m = r.request().method();
    if (m === 'PUT') return answer(r, { status: 'saved' });
    if (m !== 'DELETE') return r.fallback();
    if (scenario === 'field-in-use' && new URL(r.request().url()).pathname.endsWith('/city'))
      return r.fulfill({
        status: 409,
        contentType: 'text/plain; charset=utf-8',
        body: IN_USE_TEXT + '\n',
        headers: {
          ...NO_STORE,
          'X-Portcullis-Error-Kind': 'in_use',
          'X-Portcullis-Error-By': 'group:users_nextcloud-family',
        },
      });
    return answer(r, { status: 'deleted' });
  });
  await page.route(onPeople(/^\/api\/directory\/permissions\/[^/]+$/), (r) =>
    r.request().method() === 'PUT' ? answer(r, { status: 'saved' }) : r.fallback()
  );
  return routes;
}
