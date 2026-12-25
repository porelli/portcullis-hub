/**
 * Settings → Sign-in's e2e scenarios (Plan 7a; hub-settings-signin.spec.ts),
 * after the approved settings-signin.html mockup and the unit fixtures
 * (apps/hub/test/fixtures/signin.ts). Built on routeSettings (the shared
 * base, hub-settings-fixtures.ts' extension contract).
 *
 * The fixture Hub answers the two reads from its recorded files
 * (internal/httpapi/testdata/uismoke/next/hub/, each decoded into its
 * handler's Go type by TestUIFixtureHubShapes; RECORDED_SIGNIN below, a
 * test checks they equal the unit fixtures' data):
 *
 * - _api_signin.json (GET /api/signin): the mockup's 7 methods (YubiKey
 *   touch locked: last_admin_method), 6 templates, the 6 core pages, the
 *   Metrics, FIDO and limits warnings;
 * - _api_impersonations.json (GET /api/impersonations): root as alice,
 *   14:02–14:32 in the Hub's zone, "checking her quota".
 *
 * The POSTs answer from the other recorded files, routed here:
 * _api_signin_templates_preview.json (a new template's rule),
 * _api_signin_impact.json (Password off: Jellyfin's and Mealie's people)
 * and _api_signin_impact_40.json (40 people on one app).
 *
 * Every write is answered here in the real handler's shape, from a small
 * in-test Hub (the view and the impersonations as written so far): once a
 * write changed them, the reads answer that state instead of the files.
 * The preview of any other rule is worked out by previewOf (the Hub's D4
 * scores over the switched-on methods; an empty group is the Hub's 400).
 *
 * Scenarios:
 * - base: nobody is blocked by any change;
 * - blocked: every impact check answers _api_signin_impact.json;
 * - unknown: who a change blocks isn't known (the mockup's words);
 * - long-list: every impact check answers _api_signin_impact_40.json;
 * - refused: switching a method off is refused (409), nobody blocked;
 * - load-error: GET /api/signin answers 500;
 * - hostile: markup in every Hub string (Review Focus 4);
 * - impersonating: routeSettings' impersonating session (Review Focus 6);
 *   the template preview answers what the Hub's RefuseWhileImpersonated
 *   answers every non-GET (403, IMPERSONATING_REFUSAL, kind impersonating).
 */
import type { Page, Route } from '@playwright/test';
import type {
  ImpersonationsView,
  LimitsView,
  RuleNode,
  SignInChange,
  SignInImpact,
  SignInView,
  TemplatePreview,
} from '@portcullis/api';
import {
  HOSTILE,
  HOSTILE_IMPACT,
  HOSTILE_IMPERSONATIONS,
  RECORDED_IMPACT,
  RECORDED_IMPACT_40,
  RECORDED_IMPERSONATIONS,
  RECORDED_PREVIEW,
  RECORDED_SIGNIN_VIEW,
  UNKNOWN_IMPACT,
  hostileView,
} from '../apps/hub/test/fixtures/signin';
import { readRecorded } from './apps-fixtures';
import { answer, on, routeSettings, type SettingsRoutes } from './hub-settings-fixtures';

export type SigninScenario =
  | 'base'
  | 'blocked'
  | 'unknown'
  | 'long-list'
  | 'refused'
  | 'load-error'
  | 'hostile'
  | 'impersonating';

export { HOSTILE, RECORDED_IMPERSONATIONS, RECORDED_SIGNIN_VIEW, UNKNOWN_IMPACT };

/** Each recorded file and the data it must equal. */
export const RECORDED_SIGNIN: Record<string, unknown> = {
  '_api_signin.json': RECORDED_SIGNIN_VIEW,
  '_api_impersonations.json': RECORDED_IMPERSONATIONS,
  '_api_signin_templates_preview.json': RECORDED_PREVIEW,
  '_api_signin_impact.json': RECORDED_IMPACT,
  '_api_signin_impact_40.json': RECORDED_IMPACT_40,
};

/** A new template's rule (the editor's NEW_RULE): its preview is the recorded one. */
export const NEW_RULE: RuleNode = { op: 'any', items: ['family:passkey'] };

export const REFUSED_OFF = 'switching Password off: the template Family easy needs it (it is in use)';
export const LOAD_ERROR = 'the sign-in settings are unreadable';
/** The empty-group refusal (signin.Validate's words behind PreviewTemplate's "rule: "). */
export const EMPTY_GROUP = 'rule: a group holds 1–8 items';
/** RefuseWhileImpersonated's answer (internal/httpapi/middleware.go errWhileImpersonated). */
export const IMPERSONATING_REFUSAL = 'not while you are signed in as someone else: Stop first';

const FAMILIES: Record<string, string[]> = {
  'family:passkey': ['passkey_synced', 'passkey_device', 'security_key'],
  'family:yubikey': ['security_key', 'yubikey_cert'],
  'family:certificate': ['yubikey_cert', 'browser_cert'],
};

type Path = number[];

/**
 * The preview of rule against the view's switches, as the Hub works it out
 * (D4): a method scores its strength, a family its weakest switched-on
 * member, "any of" its weakest usable part, "all of" its strongest + 0.4 per
 * extra part (at most 5); an off part is unusable and doesn't count. An
 * empty group is refused (null).
 */
export function previewOf(view: SignInView, rule: RuleNode): TemplatePreview | null {
  const methods = new Map(view.methods.map((m) => [m.id as string, m] as const));
  const unusable: Path[] = [];
  const groups: { path: Path; tenths: number }[] = [];
  const words: string[] = [];
  let empty = false;
  const score = (n: RuleNode, path: Path): number | null => {
    if (typeof n === 'string') {
      const ids = FAMILIES[n] ?? [n];
      const on = ids.map((id) => methods.get(id)).filter((m) => m && m.on);
      if (!on.length) {
        unusable.push(path);
        return null;
      }
      words.push(FAMILIES[n] ? n.replace('family:', 'a ') : on[0]!.label);
      return Math.min(...on.map((m) => m!.tenths));
    }
    if (!n.items.length) empty = true;
    const at = groups.length;
    groups.push({ path, tenths: 0 });
    const parts = n.items.map((it, i) => score(it, [...path, i])).filter((t): t is number => t !== null);
    let t: number | null = null;
    if (parts.length) t = n.op === 'any' ? Math.min(...parts) : Math.min(50, Math.max(...parts) + 4 * (parts.length - 1));
    groups[at]!.tenths = t ?? 0;
    if (t === null && path.length) unusable.push(path);
    return t;
  };
  const top = score(rule, []);
  if (empty) return null;
  const tenths = top ?? 0;
  const op = typeof rule === 'string' ? 'any' : rule.op;
  return {
    sentence: (op === 'any' ? 'Any of: ' : 'All of: ') + words.join(', ') + '.',
    score: { tenths, reason: (op === 'any' ? 'any of = the weakest way in' : 'all of = the strongest part + 0.4 per extra part') + ', ' + (tenths / 10).toFixed(1) + '.' },
    affected: [],
    unusable,
    groups,
    code_only: [],
    ...(top === null ? { problem: 'Can’t be met with the methods that are on.' } : {}),
  };
}

const NOBODY: SignInImpact = { affected: [], unknown: '' };
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const bodyOf = (route: Route): Record<string, unknown> => (route.request().postDataJSON() ?? {}) as Record<string, unknown>;

export interface SigninRoutes extends SettingsRoutes {
  /** The in-test Hub's view and impersonations as written so far. */
  readonly state: { view: SignInView; imps: ImpersonationsView };
}

export async function routeSignin(page: Page, scenario: SigninScenario): Promise<SigninRoutes> {
  const routes = await routeSettings(page, scenario === 'impersonating' ? 'impersonating' : 'base');
  const hostile = scenario === 'hostile';
  const state = {
    view: hostile ? hostileView() : clone(RECORDED_SIGNIN_VIEW),
    imps: clone(hostile ? HOSTILE_IMPERSONATIONS : RECORDED_IMPERSONATIONS),
  };
  // Until a write changes them (or hostile), the fixture Hub's files answer the reads.
  const own = { view: hostile, imps: hostile };
  const changed = (): SignInChange => {
    own.view = true;
    return { view: state.view, restarts: [], warnings: [] };
  };

  await page.route(on('/api/signin'), (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    if (scenario === 'load-error') return answer(route, { error: LOAD_ERROR }, 500);
    return own.view ? answer(route, state.view) : route.fallback();
  });
  await page.route(on('/api/impersonations'), (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return own.imps ? answer(route, state.imps) : route.fallback();
  });

  await page.route(on('/api/signin/templates/preview'), (route) => {
    if (scenario === 'impersonating') {
      return route.fulfill({
        status: 403,
        contentType: 'text/plain; charset=utf-8',
        headers: { 'X-Portcullis-Error-Kind': 'impersonating' },
        body: IMPERSONATING_REFUSAL + '\n',
      });
    }
    const b = bodyOf(route) as { rule: RuleNode };
    if (JSON.stringify(b.rule) === JSON.stringify(NEW_RULE)) return answer(route, readRecorded('_api_signin_templates_preview.json'));
    const p = previewOf(state.view, b.rule);
    return p ? answer(route, p) : answer(route, { error: EMPTY_GROUP }, 400);
  });

  await page.route(on('/api/signin/impact'), (route) => {
    switch (scenario) {
      case 'blocked':
        return answer(route, readRecorded('_api_signin_impact.json'));
      case 'long-list':
        return answer(route, readRecorded('_api_signin_impact_40.json'));
      case 'unknown':
        return answer(route, UNKNOWN_IMPACT);
      case 'hostile':
        return answer(route, HOSTILE_IMPACT);
      default:
        return answer(route, NOBODY);
    }
  });

  await page.route(on(/^\/api\/signin\/methods\/[a-z_]+$/), (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop()!;
    const next = !!bodyOf(route).on;
    if (scenario === 'refused' && !next) return answer(route, { error: REFUSED_OFF }, 409);
    state.view.methods = state.view.methods.map((m) => (m.id === id ? { ...m, on: next } : m));
    return answer(route, changed());
  });

  await page.route(on('/api/signin/templates'), (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const b = bodyOf(route) as { id: string; name: string; rule: RuleNode };
    const p = previewOf(state.view, b.rule);
    state.view.templates = [
      ...state.view.templates,
      {
        id: b.id,
        name: b.name,
        rule: b.rule,
        sentence: p?.sentence ?? '',
        score: p?.score ?? { tenths: 0, reason: '' },
        enabled: true,
        built_in: false,
        used_by: [],
      },
    ];
    return answer(route, changed());
  });

  await page.route(on(/^\/api\/signin\/templates\/[a-z][a-z0-9-]*(\/enabled)?$/), (route) => {
    const parts = new URL(route.request().url()).pathname.split('/');
    const enabled = parts[parts.length - 1] === 'enabled';
    const id = enabled ? parts[parts.length - 2]! : parts[parts.length - 1]!;
    const method = route.request().method();
    if (method === 'DELETE') {
      state.view.templates = state.view.templates.filter((t) => t.id !== id);
    } else if (enabled) {
      const next = !!bodyOf(route).on;
      state.view.templates = state.view.templates.map((t) => (t.id === id ? { ...t, enabled: next } : t));
    } else if (method === 'PUT') {
      const b = bodyOf(route) as { name: string; rule: RuleNode };
      state.view.templates = state.view.templates.map((t) => (t.id === id ? { ...t, name: b.name, rule: b.rule } : t));
    } else return route.fallback();
    return answer(route, changed());
  });

  await page.route(on('/api/signin/default'), (route) => {
    state.view.default = String(bodyOf(route).template ?? '');
    return answer(route, changed());
  });

  await page.route(on(/^\/api\/signin\/core\/[a-z]+$/), (route) => {
    const key = new URL(route.request().url()).pathname.split('/').pop()!;
    state.view.core = { ...state.view.core, [key]: String(bodyOf(route).template ?? '') };
    return answer(route, changed());
  });

  await page.route(on('/api/signin/limits'), (route) => {
    const b = bodyOf(route) as unknown as SignInView['limits'];
    state.view.limits = { ...b };
    state.view.effective = { ...b };
    own.view = true;
    const lv: LimitsView = { limits: state.view.limits, ceiling_days: state.view.ceiling_days, effective: state.view.effective };
    return answer(route, lv);
  });

  await page.route(on('/api/signin/add-stronger'), (route) => {
    state.view.add_stronger = !!bodyOf(route).on;
    own.view = true;
    return route.fulfill({ status: 204 });
  });

  await page.route(on('/api/signin/impersonation'), (route) => {
    state.imps.allowed = !!bodyOf(route).allowed;
    if (!state.imps.allowed) state.imps.running = [];
    own.imps = true;
    return answer(route, state.imps);
  });

  await page.route(on(/^\/api\/directory\/users\/[^/]+\/impersonation\/stop$/), (route) => {
    const user = decodeURIComponent(new URL(route.request().url()).pathname.split('/')[4]!);
    const was = state.imps.running.length;
    state.imps.running = state.imps.running.filter((r) => r.person !== user);
    own.imps = true;
    return was === state.imps.running.length ? answer(route, { error: 'no running impersonation' }, 404) : route.fulfill({ status: 204 });
  });

  return { ...routes, state };
}
