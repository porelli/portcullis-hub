/**
 * The delegated SSH page's suite fixtures (Plan 9g), extending
 * people-fixtures.ts (its scenarios' data unchanged): the session is
 * routePeople's; the grants (GET /api/ssh/delegated/grants) and Who can
 * reach lab (GET /api/ssh/delegated/hostgroups/lab/access) are the
 * recordings under internal/httpapi/testdata/uismoke/next/people/ that
 * the fixture Hub serves (each checked by TestUIFixtureHubShapes); the
 * writes are answered here: Preview with the lab recording's rows, Save
 * with the grant, Delete with 204. GET /api/directory answers dana's
 * directory (_api_directory_ssh_dana.json: the grants' groups), which
 * the grant sheet's group check reads.
 *
 * Scenarios:
 * - dana: a delegated admin with ssh_access (the mockup's grants);
 * - bob-403: bob, no ssh_access: the grants read answers 403;
 * - empty: dana, no delegable host group;
 * - impersonating: alice signed in as dana (read-only), ending 12 minutes
 *   from now.
 */
import type { Page } from '@playwright/test';
import {
  answer,
  onPeople,
  peopleFixture,
  peopleSession,
  routePeople,
  IMP_REASON,
  type PeopleRoutes,
} from './people-fixtures';

export type SSHScenario = 'dana' | 'bob-403' | 'empty' | 'impersonating';

export const SSH_403 = 'you need the ssh_access permission';

/** Routes the delegated SSH page for scenario (see the file comment); call it before page.goto. */
export async function routeSSH(page: Page, scenario: SSHScenario): Promise<PeopleRoutes> {
  const routes = await routePeople(page, scenario === 'bob-403' ? 'bob' : 'dana');
  const access = peopleFixture<{ rows: unknown[] }>('_api_ssh_delegated_hostgroups_lab_access.json');
  const grants = peopleFixture<{ grants: { id: string }[] }>('_api_ssh_delegated_grants.json');

  // The grant sheet checks its group against the directory: dana's, with the grants' groups.
  if (scenario !== 'bob-403')
    await page.route(onPeople('/api/directory'), (r) =>
      r.request().method() === 'GET' ? answer(r, peopleFixture('_api_directory_ssh_dana.json')) : r.fallback()
    );

  if (scenario === 'impersonating') {
    // Registered after routePeople's: wins.
    await page.route(onPeople('/api/session'), (r) => {
      if (r.request().method() !== 'GET') return r.fallback();
      const s = peopleSession('dana') as Record<string, unknown>;
      s.impersonation = {
        admin: 'alice',
        target: 'dana',
        expires_at: new Date(Date.now() + 12 * 60_000 + 30_000).toISOString(),
        reason: IMP_REASON,
      };
      return answer(r, s);
    });
  }
  if (scenario === 'bob-403')
    await page.route(onPeople('/api/ssh/delegated/grants'), (r) =>
      r.request().method() === 'GET' ? answer(r, { error: SSH_403 }, 403) : r.fallback()
    );
  if (scenario === 'empty')
    await page.route(onPeople('/api/ssh/delegated/grants'), (r) =>
      r.request().method() === 'GET' ? answer(r, { grants: [], host_groups: [] }) : r.fallback()
    );

  await page.route(onPeople('/api/ssh/delegated/grants/preview'), (r) =>
    r.request().method() === 'POST' ? answer(r, access) : r.fallback()
  );
  await page.route(onPeople(/^\/api\/ssh\/delegated\/grants\/(?!preview$)[^/]+$/), (r) => {
    const method = r.request().method();
    const id = new URL(r.request().url()).pathname.split('/').pop();
    if (method === 'PUT') return answer(r, grants.grants.find((g) => g.id === id) ?? {});
    if (method === 'DELETE') return r.fulfill({ status: 204 });
    return r.fallback();
  });
  return routes;
}
