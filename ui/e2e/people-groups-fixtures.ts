/**
 * Plan 9c's Groups and group pages fixtures, on 9.0's routePeople:
 * GET /api/directory answers the mockup's eight groups (every row state on
 * users_nextcloud-family, family manual with an end on erin, admin_immich
 * guarding with "Allow any profile field" off, lldap_admin built in) as
 * the signed-in person sees it: alice an admin's Overview, bob and the
 * impersonation the people view. The group page's reads (uses, History,
 * the people listener's mail view) and the writes answer as the Hub does.
 * Recordings: …/next/people/_api_directory_groups{,_bob}.json,
 * _api_directory_groups_users_nextcloud-family_uses.json,
 * _api_directory_audit_group.json, _api_mail_settings.json,
 * _api_directory_rules_preview.json,
 * _api_directory_groups_family_convert-preview.json and
 * rules_preview_error.json (TestUIFixtureHubShapes and
 * TestUIFixtureGroupsAgree check them against the Hub's own code).
 *
 * Scenarios:
 * - base: alice (or bob, with who);
 * - suspended: admin_immich's rule uses team (not admin-only) with "Allow
 *   any profile field" off: suspended, with the Hub's adds_blocked words;
 * - not-applied: every write answers saved, not applied (LLDAP down);
 * - mail-off: the mail view says mail is off;
 * - convert-409: family's first Make rule-based is refused 409 (the group
 *   changed since the review); the review after it lists carol joining;
 * - impersonating: 9.0's imp (alice signed in as bob, bob's rights: the
 *   Hub never lets an administrator be signed in as).
 */
import { isDeepStrictEqual } from 'node:util';
import type { Page, Route } from '@playwright/test';
import { NO_STORE, answer, onPeople, peopleFixture, routePeople, type PeopleRoutes } from './people-fixtures';

export type GroupsScenario = 'base' | 'suspended' | 'not-applied' | 'mail-off' | 'convert-409' | 'impersonating';

export const NEXTCLOUD = 'users_nextcloud-family';
export const NEXTCLOUD_RULE = 'city = "Milan" or team in ("family")';
export const FAMILY_RULE = 'team in ("family")';
export const STALE_TEXT = 'family changed since the review: review the conversion again';
export const LLDAP_DOWN =
  'stored, but not applied: Users & Groups (LLDAP) is unavailable; it applies at the next evaluation';
export const ADDS_BLOCKED =
  'admin_immich is the admin group of app immich but its rule uses fields that aren\'t admin-only (team): the rule is suspended — the people it added are removed and only people added by hand stay. To use it again, make team admin-only (Fields), or turn "Allow any profile field in this group\'s rule" back on';

type Json = Record<string, unknown>;
type Group = Json & { name: string; members: string[] };
type View = Json & { groups: Group[] };

export const BROKEN = peopleFixture<{ rule: string; answer: { error: string; column: number; end: number } }>(
  'rules_preview_error.json'
);

/** The rules the preview knows: the nextcloud rule (recorded) and family's convert rule. */
const PREVIEWS: { text: string; expr: unknown; users: string[] }[] = [
  peopleFixture('_api_directory_rules_preview.json') as { text: string; expr: unknown; users: string[] },
  { text: FAMILY_RULE, expr: { op: 'in', field: 'team', values: ['family'] }, users: ['bob', 'erin', 'gina'] },
];

export interface GroupsRoutes extends PeopleRoutes {
  /** How many times GET /api/directory was read. */
  directoryReads(): number;
}

const json = (r: Route) => {
  try {
    return (r.request().postDataJSON() ?? {}) as Json;
  } catch {
    return {} as Json;
  }
};

export async function routeGroups(
  page: Page,
  scenario: GroupsScenario,
  who: 'alice' | 'bob' = 'alice'
): Promise<GroupsRoutes> {
  const signedIn = scenario === 'impersonating' ? 'imp' : who;
  const routes = await routePeople(page, signedIn);
  const admin = signedIn === 'alice';

  const view = peopleFixture<View>(admin ? '_api_directory_groups.json' : '_api_directory_groups_bob.json');
  if (scenario === 'suspended') {
    const g = view.groups.find((x) => x.name === 'admin_immich')!;
    Object.assign(g, {
      rule: { text: 'team in ("work")', expr: { op: 'in', field: 'team', values: ['work'] } },
      rule_suspended: true,
      adds_blocked: ADDS_BLOCKED,
      exceptions: [{ user: 'alice', reason: 'runs the photo library', by: 'alice', include: true, until: null }],
    });
    delete g.matches;
  }
  let reads = 0;
  await page.route(onPeople('/api/directory'), (r) => {
    if (r.request().method() !== 'GET') return r.fallback();
    reads++;
    return answer(r, view);
  });

  // A write's settle answer (contract §9.7).
  const settled = (more: Json = {}) =>
    scenario === 'not-applied'
      ? { status: 'saved', ...more, applied: false, why: LLDAP_DOWN, why_code: 'ldap_down' }
      : { status: 'saved', ...more, applied: true };

  // The group page's reads.
  await page.route(onPeople(/^\/api\/directory\/groups\/[^/]+\/uses$/), (r) => {
    if (r.request().method() !== 'GET') return r.fallback();
    const g = decodeURIComponent(new URL(r.request().url()).pathname.split('/')[4] ?? '');
    return answer(
      r,
      g === NEXTCLOUD
        ? peopleFixture('_api_directory_groups_users_nextcloud-family_uses.json')
        : { apps: [], settings: [], permissions: [], ssh: [] }
    );
  });
  await page.route(onPeople('/api/directory/audit'), (r) => {
    if (r.request().method() !== 'GET') return r.fallback();
    const g = new URL(r.request().url()).searchParams.get('group');
    return answer(r, g === NEXTCLOUD ? peopleFixture('_api_directory_audit_group.json') : []);
  });
  await page.route(onPeople('/api/mail/settings'), (r) => {
    if (r.request().method() !== 'GET') return r.fallback();
    return answer(
      r,
      scenario === 'mail-off'
        ? { mail: 'off', kubernetes: false, domains: [], lists: [] }
        : peopleFixture('_api_mail_settings.json')
    );
  });

  // The rule preview (also the text ⇄ blocks converter).
  await page.route(onPeople('/api/directory/rules/preview'), (r) => {
    if (r.request().method() !== 'POST') return r.fallback();
    const body = json(r);
    if (body.rule === BROKEN.rule) return answer(r, BROKEN.answer, 400);
    const hit = PREVIEWS.find((p) =>
      body.rule !== undefined ? body.rule === p.text : isDeepStrictEqual(body.expr, p.expr)
    );
    // Any other rule goes to the fixture Hub's own handler (its parse errors are the Hub's).
    return hit ? answer(r, hit) : r.fallback();
  });

  // The writes.
  await page.route(onPeople('/api/directory/groups'), (r) => {
    if (r.request().method() !== 'POST') return r.fallback();
    const name = String(json(r).name ?? '');
    view.groups.push({
      name,
      created: '2026-12-22T10:00:00Z',
      members: [],
      used_by: [],
      rule_allowed: true,
      rule: null,
      exceptions: [],
      expiry: {},
      ...(admin ? { guarding: false } : {}),
    });
    return answer(r, { status: 'created', warnings: [] });
  });
  await page.route(onPeople(/^\/api\/directory\/groups\/[^/]+$/), (r) => {
    if (r.request().method() !== 'DELETE') return r.fallback();
    return answer(r, { status: 'deleted', warnings: [] });
  });
  await page.route(onPeople(/^\/api\/directory\/groups\/[^/]+\/(exceptions|members)(\/[^/]+)*$/), (r) =>
    r.request().method() === 'GET' ? r.fallback() : answer(r, settled())
  );
  await page.route(onPeople(/^\/api\/directory\/groups\/[^/]+\/rule$/), (r) => {
    if (r.request().method() !== 'PUT') return r.fallback();
    const body = json(r);
    if (body.manual) return answer(r, settled({ text: '', expr: null }));
    const hit = PREVIEWS.find((p) => body.rule === p.text || isDeepStrictEqual(body.expr, p.expr));
    return hit ? answer(r, settled({ text: hit.text, expr: hit.expr })) : r.fallback();
  });
  await page.route(onPeople(/^\/api\/directory\/groups\/[^/]+\/allow-any-field$/), (r) =>
    r.request().method() === 'PUT' ? answer(r, settled({ allow_any_field: json(r).allow })) : r.fallback()
  );
  await page.route(onPeople(/^\/api\/directory\/groups\/[^/]+\/mail-list$/), (r) =>
    r.request().method() === 'PUT' ? r.fulfill({ status: 204, headers: NO_STORE }) : r.fallback()
  );

  // family's conversion: the recorded review, then (convert-409) a refusal
  // and a review that has changed (carol joins).
  let refused = false;
  await page.route(onPeople('/api/directory/groups/family/convert-preview'), (r) => {
    if (r.request().method() !== 'POST') return r.fallback();
    const p = peopleFixture<Json>('_api_directory_groups_family_convert-preview.json');
    return answer(r, refused ? { ...p, matching: ['bob', 'carol', 'erin', 'gina'], joining: ['carol'] } : p);
  });
  await page.route(onPeople('/api/directory/groups/family/convert'), (r) => {
    if (r.request().method() !== 'POST') return r.fallback();
    if (scenario === 'convert-409' && !refused) {
      refused = true;
      return r.fulfill({
        status: 409,
        contentType: 'text/plain; charset=utf-8',
        body: STALE_TEXT + '\n',
        headers: NO_STORE,
      });
    }
    return answer(r, settled({ text: FAMILY_RULE, expr: PREVIEWS[1]!.expr }));
  });

  return Object.assign(routes, { directoryReads: () => reads });
}
