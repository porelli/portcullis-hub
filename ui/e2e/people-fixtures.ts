/**
 * The people.<domain> suites' fixtures (Plan 9.0, shared by 9a–9g):
 * routePeople(page, scenario) answers the people listener's GET
 * /api/session with the recorded session of the scenario (the mockups'
 * people, under internal/httpapi/testdata/uismoke/next/people/, each
 * checked by TestUIFixtureHubSessionScenarios), Stop with a sign_out, the
 * sign-out POST with a local page, and aborts every other request that
 * would leave the machine. It records every write the page sends.
 *
 * Scenarios:
 * - bob: no admin rights (_api_session_bob.json): the everyone items;
 * - dana: a delegated directory admin, every perm with ssh_access
 *   (_api_session_dana.json): SSH access too, no Setup, no Hub link;
 * - alice: a Hub admin (_api_session_alice.json): everything and the Hub;
 * - imp: alice signed in as bob, reason "checking his calendar sync"
 *   (_api_session_imp.json), ending 12 minutes from now as drawn;
 * - session-500: the session read fails (500), for every read until
 *   `routes.heal()` (then bob's).
 *
 * A sub-plan (9a–9g) extends it in its own file:
 *
 *   import { routePeople, type PeopleScenario } from './people-fixtures';
 *   export type ListScenario = PeopleScenario | 'empty' | …;
 *   export async function routeList(page: Page, scenario: ListScenario, who: PeopleScenario = 'alice') {
 *     const routes = await routePeople(page, PEOPLE_SCENARIOS.includes(scenario) ? scenario : who);
 *     await page.route(onPeople('/api/directory/users'), (r) => answer(r, …)); // registered later: wins
 *     return routes;
 *   }
 *
 * Its recordings go under …/next/people/ with an entry in
 * TestUIFixtureHubShapes. Don't change these scenarios' data in a
 * sub-plan: route your own answers after routePeople.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page, Route } from '@playwright/test';
import { DOMAIN, HUB_URL, PEOPLE_URL, REPO_ROOT } from './fixtures-hub';

export const PEOPLE_SCENARIOS = ['bob', 'dana', 'alice', 'imp', 'session-500'] as const;
export type PeopleScenario = (typeof PEOPLE_SCENARIOS)[number];

/** Who is signed in per scenario (imp: the target, as the session's user). */
export const SCENARIO_USER: Record<Exclude<PeopleScenario, 'session-500'>, string> = {
  bob: 'bob',
  dana: 'dana',
  alice: 'alice',
  imp: 'bob',
};

export const IMP_REASON = 'checking his calendar sync';
export const SIGN_OUT = `https://auth.${DOMAIN}/oauth2/sign_out`;
export const SESSION_500 = 'the session store is unavailable';

export const NO_STORE = { 'Cache-Control': 'no-store' };

/** A write the page sent: its method, path (with the query) and body. */
export interface PeopleSent {
  method: string;
  path: string;
  body: string | null;
}

export interface PeopleRoutes {
  /** Every non-GET request to either loopback listener. */
  readonly sent: PeopleSent[];
  /** Every sign-out POST that reached auth.<domain> (method and URL). */
  readonly signOuts: string[];
  /** How many times the people session was read. */
  sessionReads(): number;
  /** session-500: the next reads answer bob's session. */
  heal(): void;
}

const FIXTURES = join(REPO_ROOT, 'internal', 'httpapi', 'testdata', 'uismoke', 'next');

/** A recorded people fixture as the fixture Hub serves it ({{HUB_URL}} and {{PEOPLE_URL}} replaced), parsed. */
export function peopleFixture<T = Record<string, unknown>>(file: string): T {
  const raw = readFileSync(join(FIXTURES, 'people', file), 'utf8')
    .replaceAll('{{HUB_URL}}', HUB_URL)
    .replaceAll('{{PEOPLE_URL}}', PEOPLE_URL);
  return JSON.parse(raw) as T;
}

/** The scenario's session (imp: its end 12 minutes and a bit from now). */
export function peopleSession(scenario: Exclude<PeopleScenario, 'session-500'>) {
  const json = peopleFixture<{ impersonation: { expires_at: string } | null }>(`_api_session_${scenario}.json`);
  if (json.impersonation) json.impersonation.expires_at = new Date(Date.now() + 12 * 60_000 + 30_000).toISOString();
  return json;
}

/** A matcher for the people listener's path p. */
export const onPeople =
  (p: string | RegExp) =>
  (url: URL): boolean =>
    url.href.startsWith(PEOPLE_URL) && (typeof p === 'string' ? url.pathname === p : p.test(url.pathname));

export const answer = (route: Route, json: unknown, status = 200) => route.fulfill({ status, json, headers: NO_STORE });

/** Routes the page for scenario (see the file comment); call it before page.goto. */
export async function routePeople(page: Page, scenario: PeopleScenario): Promise<PeopleRoutes> {
  const sent: PeopleSent[] = [];
  const signOuts: string[] = [];
  let reads = 0;
  let healed = false;

  // Nothing leaves the machine (routes registered later are matched first).
  await page.route(
    (url) => url.hostname !== '127.0.0.1',
    (route) => route.abort()
  );
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.hostname === '127.0.0.1' && r.method() !== 'GET' && r.method() !== 'HEAD')
      sent.push({ method: r.method(), path: url.pathname + url.search, body: r.postData() });
  });

  await page.route(onPeople('/api/session'), (r) => {
    if (r.request().method() !== 'GET') return r.fallback();
    reads++;
    if (scenario === 'session-500' && !healed) return answer(r, { error: SESSION_500 }, 500);
    return answer(r, peopleSession(scenario === 'session-500' ? 'bob' : scenario));
  });

  // Stop: the Hub's answer carries the sign-out to post (contract §5 "Sign out").
  await page.route(onPeople('/api/me/impersonation/stop'), (r) =>
    r.request().method() === 'POST' ? answer(r, { sign_out: SIGN_OUT }) : r.fallback()
  );

  // The sign-out POST: answered here, never sent.
  await page.route(`https://auth.${DOMAIN}/**`, (r) => {
    signOuts.push(`${r.request().method()} ${r.request().url()}`);
    return r.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><html lang="en"><title>Signed out</title><h1>Signed out</h1></html>',
    });
  });

  return {
    sent,
    signOuts,
    sessionReads: () => reads,
    heal: () => {
      healed = true;
    },
  };
}
