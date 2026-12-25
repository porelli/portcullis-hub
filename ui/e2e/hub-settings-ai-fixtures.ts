/**
 * Settings → AI's e2e scenarios (Plan 7e; hub-settings-ai.spec.ts), after
 * the approved settings-ai.html mockup (gen/ai.py). Built on routeSettings
 * (the shared base, hub-settings-fixtures.ts' extension contract).
 *
 * The recorded files (internal/httpapi/testdata/uismoke/next/hub/, each
 * decoded into its handler's Go type by TestUIFixtureHubShapes;
 * TestUIFixtureAIKinds checks the kinds and the bounds are the Hub's own;
 * the spec checks they equal the data here, RECORDED_AI):
 *
 * - _api_ai_settings.json (GET /api/ai/settings, served by the fixture
 *   Hub): the mockup's three clients (Claude offered with the admin MCP,
 *   Claude Code offered, other clients not), 14 / 60 days, the drawn
 *   limits, https://claude.ai, and the Hub's bounds;
 * - _api_ai_settings_nogate.json (routed here, nogate): the same without
 *   an mcp-gate;
 * - _api_ai_providers.json (GET /api/ai/providers, served by the fixture
 *   Hub): the mockup's ollama (key not set, librechat selects it) and
 *   anthropic (key set, librechat and openwebui-kids select it), and the
 *   seven kinds (google not offered: no installed AI page supports it).
 *
 * Every write is answered here in the real handler's shape (internal/
 * httpapi/ai.go), from a small in-test Hub; once a write changed it, the
 * reads answer that state instead of the files:
 * - PUT /api/ai/settings: the view with the update applied;
 * - POST /api/ai/providers: 201 {provider};
 * - PUT /api/ai/providers/{name}: {provider, restarts};
 * - PUT /api/ai/providers/{name}/secrets/{field}: {set, updated_at?, restarts};
 * - DELETE /api/ai/providers/{name}: 204, or the Hub's 409 in_use (its
 *   text, X-Portcullis-Error-Kind in_use, X-Portcullis-Error-By).
 * routes.sent records every write (routeSettings' listener); routes.urls
 * every /api/ URL the page asked for (the secret checks).
 *
 * Scenarios:
 * - base: every write accepted;
 * - nogate: GET /api/ai/settings answers _api_ai_settings_nogate.json;
 * - empty: no model provider;
 * - secret-fails: a secret's PUT answers the Hub's 400 (SECRET_REFUSAL);
 *   the definition saves (Review Focus 1);
 * - delete-in-use: a third provider, spare (no AI page selects it), whose
 *   DELETE the Hub refuses: librechat selected it meanwhile (Review Focus 4);
 * - impersonating: routeSettings' impersonating session; every non-GET
 *   /api/ai call answers what RefuseWhileImpersonated answers (403, the
 *   kind header).
 */
import type { Page, Route } from '@playwright/test';
import type {
  AISettingsUpdate,
  AISettingsView,
  ProviderKindView,
  ProviderView,
} from '@portcullis/api';
import { readRecorded } from './apps-fixtures';
import { answer, on, routeSettings, NO_STORE, type SettingsRoutes } from './hub-settings-fixtures';

export type AIScenario = 'base' | 'nogate' | 'empty' | 'secret-fails' | 'delete-in-use' | 'impersonating';

/** The time a secret saved here is stamped with. */
export const NOW = '2026-12-24T11:00:00Z';
export const KEY_SET_AT = '2026-12-03T12:00:00Z';
/** The Hub's 400 for a value an env file can't carry (internal/hub/ai_providers.go checkSecretValue). */
export const SECRET_REFUSAL = "the value contains a single quote or a backslash, which an env value can't carry";
/** The Hub's in_use words for a provider an AI page selects (internal/hub/ai_providers.go). */
export const SPARE_IN_USE = 'model provider spare is selected by librechat: deselect it on their AI tab first';
/** The Hub's refusal of a write while impersonating (internal/httpapi/middleware.go errWhileImpersonated). */
export const IMP_REFUSAL = 'not while you are signed in as someone else: Stop first';

// ── The data (the mockup's) ────────────────────────────────────────

const bound = (min: number, max: number) => ({ min, max });
const LIMIT = bound(1, 1_000_000);

export const AI_SETTINGS: AISettingsView = {
  enabled: true,
  gate_present: true,
  clients: {
    claude: { offered: true, admin: true },
    claude_code: { offered: true, admin: false },
    generic: { offered: false, admin: false },
  },
  portcullis_admin: true,
  portcullis_people: true,
  offline_idle_days: 14,
  offline_max_days: 60,
  limits: {
    resource_rpm: 60,
    resource_burst: 20,
    person_rpm: 240,
    tool_calls_rpm: 30,
    confirmations_per_hour: 20,
    mints_per_minute: 5,
    fanout: 4,
  },
  allowed_origins: ['https://claude.ai'],
  bounds: {
    offline_idle_days: bound(1, 30),
    offline_max_days: bound(1, 90),
    limits: {
      resource_rpm: LIMIT,
      resource_burst: LIMIT,
      person_rpm: LIMIT,
      tool_calls_rpm: LIMIT,
      confirmations_per_hour: LIMIT,
      mints_per_minute: LIMIT,
      fanout: bound(1, 4),
    },
  },
};

export const AI_SETTINGS_NOGATE: AISettingsView = { ...AI_SETTINGS, gate_present: false };

export const OLLAMA: ProviderView = {
  name: 'ollama',
  label: 'Ollama on the NAS',
  kind: 'openai_compatible',
  base_url: 'http://nas.lan:11434/v1',
  models: { fetch: true, list: ['llama3.3', 'qwen2.5-coder'] },
  credentials: 'admin',
  secrets: { key: { set: false } },
  used_by: [{ instance: 'librechat', group: 'users_librechat', people: 6, restarts: true }],
};

export const ANTHROPIC: ProviderView = {
  name: 'anthropic',
  label: 'Anthropic',
  kind: 'anthropic',
  models: { fetch: false, list: ['claude-sonnet-4-5'] },
  credentials: 'per_person',
  secrets: { key: { set: true, updated_at: KEY_SET_AT } },
  used_by: [
    { instance: 'librechat', group: 'users_librechat', people: 6, restarts: true },
    { instance: 'openwebui-kids', group: '', people: null, restarts: false },
  ],
};

/** delete-in-use's third provider: no AI page selects it (as read). */
export const SPARE: ProviderView = {
  name: 'spare',
  label: 'Spare OpenAI',
  kind: 'openai',
  models: { fetch: true },
  credentials: 'admin',
  secrets: { key: { set: false } },
  used_by: [],
};

type Field = ProviderKindView['fields'][number];
const text = (name: string, label: string, required: boolean, input: Field['input'] = 'text'): Field => ({ name, label, secret: false, required, input });
const secret = (name: string, label: string, required: boolean, note?: string): Field =>
  note ? { name, label, secret: true, required, input: 'password', note } : { name, label, secret: true, required, input: 'password' };
const BASE_URL = (required: boolean) => text('base_url', 'Base URL', required, 'url');
const API_KEY = secret('key', 'API key', true);

/** The seven kinds in the Hub's order (TestUIFixtureAIKinds: its own fields); google isn't offered. */
export const KINDS: ProviderKindView[] = [
  {
    kind: 'litellm',
    label: 'LiteLLM (installed here)',
    egress: 'self_hosted',
    fetch: true,
    offered: true,
    fields: [{ ...text('instance', 'LiteLLM instance', true, 'instance'), options: ['litellm'] }, secret('key', 'Virtual key', true)],
  },
  {
    kind: 'openai_compatible',
    label: 'OpenAI-compatible (Ollama, vLLM, LocalAI, OpenRouter, Mistral, …)',
    egress: 'configured',
    fetch: true,
    offered: true,
    fields: [BASE_URL(true), secret('key', 'API key', false, 'Ollama needs none')],
  },
  { kind: 'anthropic', label: 'Anthropic', egress: 'external', fetch: false, offered: true, fields: [BASE_URL(false), API_KEY] },
  { kind: 'openai', label: 'OpenAI', egress: 'external', fetch: true, offered: true, fields: [BASE_URL(false), API_KEY] },
  { kind: 'google', label: 'Google', egress: 'external', fetch: false, offered: false, fields: [BASE_URL(false), API_KEY] },
  {
    kind: 'bedrock',
    label: 'Amazon Bedrock',
    egress: 'external',
    fetch: false,
    offered: true,
    fields: [
      text('region', 'AWS region', true, 'region'),
      secret('access_key_id', 'Access key ID', true),
      secret('secret_access_key', 'Secret access key', true),
    ],
  },
  {
    kind: 'azure_openai',
    label: 'Azure OpenAI',
    egress: 'external',
    fetch: false,
    offered: true,
    fields: [
      text('instance_name', 'Azure resource name (or a base URL)', false),
      BASE_URL(false),
      text('api_version', 'API version', true),
      text('deployments', 'Deployments (one per line: deployment = model)', true, 'deployments'),
      API_KEY,
    ],
  },
];

export const AI_PROVIDERS = { providers: [OLLAMA, ANTHROPIC], kinds: KINDS };

/** Each recorded file and the data it must equal. */
export const RECORDED_AI: Record<string, unknown> = {
  '_api_ai_settings.json': AI_SETTINGS,
  '_api_ai_settings_nogate.json': AI_SETTINGS_NOGATE,
  '_api_ai_providers.json': AI_PROVIDERS,
};

// ── routeAI ─────────────────────────────────────────────────────────

export interface AIRoutes extends SettingsRoutes {
  /** Every /api/ URL the page asked for (any method), as sent. */
  readonly urls: string[];
  /** The in-test Hub's providers now. */
  providers(): ProviderView[];
}

type Body = Record<string, unknown>;
const bodyOf = (route: Route): Body => (route.request().postDataJSON() ?? {}) as Body;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** The view's settings with update applied (only what it carries). */
function applied(s: AISettingsView, u: AISettingsUpdate): AISettingsView {
  const out = clone(s);
  if (u.enabled != null) out.enabled = u.enabled;
  if (u.portcullis_admin != null) out.portcullis_admin = u.portcullis_admin;
  if (u.portcullis_people != null) out.portcullis_people = u.portcullis_people;
  if (u.offline_idle_days != null) out.offline_idle_days = u.offline_idle_days;
  if (u.offline_max_days != null) out.offline_max_days = u.offline_max_days;
  if (u.allowed_origins != null) out.allowed_origins = [...u.allowed_origins];
  for (const [k, c] of Object.entries(u.clients ?? {})) {
    const key = k as keyof AISettingsView['clients'];
    if (c) out.clients[key] = { ...out.clients[key], ...Object.fromEntries(Object.entries(c).filter(([, v]) => v != null)) };
  }
  for (const [k, v] of Object.entries(u.limits ?? {})) {
    if (v != null) (out.limits as Record<string, number>)[k] = v;
  }
  return out;
}

/** The AI pages a change to p restarts (its used_by with restarts). */
const restartsOf = (p?: ProviderView) => [...new Set((p?.used_by ?? []).filter((u) => u.restarts).map((u) => u.instance))];

/** A provider's view from a definition body: its kind's secrets not set, no AI page selects it. */
function viewOf(b: Body, was?: ProviderView): ProviderView {
  const kind = KINDS.find((k) => k.kind === b.kind);
  const secrets: ProviderView['secrets'] = { ...(was?.secrets ?? {}) };
  for (const f of kind?.fields ?? []) if (f.secret && !secrets[f.name]) secrets[f.name] = { set: false };
  return {
    ...(b as unknown as ProviderView),
    ...(was ? { name: was.name, kind: was.kind } : {}),
    secrets,
    used_by: was?.used_by ?? [],
  };
}

export async function routeAI(page: Page, scenario: AIScenario): Promise<AIRoutes> {
  const routes = await routeSettings(page, scenario === 'impersonating' ? 'impersonating' : 'base');
  const urls: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith('/api/')) urls.push(r.url());
  });

  // The in-test Hub: the recorded state until a write changes it.
  let settings: AISettingsView | null = scenario === 'nogate' ? (readRecorded('_api_ai_settings_nogate.json') as AISettingsView) : null;
  let providers: ProviderView[] | null =
    scenario === 'empty' ? [] : scenario === 'delete-in-use' ? [clone(OLLAMA), clone(ANTHROPIC), clone(SPARE)] : null;
  const recordedProviders = () => (readRecorded('_api_ai_providers.json') as typeof AI_PROVIDERS).providers;
  const list = () => (providers ??= recordedProviders());

  await page.route(on('/api/ai/settings'), (route) => {
    const r = route.request();
    if (r.method() === 'GET') return settings ? answer(route, settings) : route.fallback();
    if (r.method() !== 'PUT') return route.fallback();
    settings = applied(settings ?? (readRecorded('_api_ai_settings.json') as AISettingsView), bodyOf(route) as AISettingsUpdate);
    return answer(route, settings);
  });

  await page.route(on('/api/ai/providers'), (route) => {
    const r = route.request();
    if (r.method() === 'GET') return providers ? answer(route, { providers, kinds: KINDS }) : route.fallback();
    if (r.method() !== 'POST') return route.fallback();
    const v = viewOf(bodyOf(route));
    list().push(v);
    return answer(route, { provider: v }, 201);
  });

  await page.route(on(/^\/api\/ai\/providers\/[^/]+$/), (route) => {
    const r = route.request();
    const name = decodeURIComponent(new URL(r.url()).pathname.split('/')[4] ?? '');
    const was = list().find((p) => p.name === name);
    if (!was) return answer(route, { error: `no model provider ${name}` }, 404);
    if (r.method() === 'PUT') {
      const v = viewOf(bodyOf(route), was);
      providers = list().map((p) => (p.name === name ? v : p));
      return answer(route, { provider: v, restarts: restartsOf(v) });
    }
    if (r.method() !== 'DELETE') return route.fallback();
    if (scenario === 'delete-in-use' && name === SPARE.name) {
      return route.fulfill({
        status: 409,
        json: { error: SPARE_IN_USE },
        headers: { ...NO_STORE, 'X-Portcullis-Error-Kind': 'in_use', 'X-Portcullis-Error-By': 'instance:librechat' },
      });
    }
    providers = list().filter((p) => p.name !== name);
    return route.fulfill({ status: 204, headers: NO_STORE });
  });

  await page.route(on(/^\/api\/ai\/providers\/[^/]+\/secrets\/[^/]+$/), (route) => {
    const r = route.request();
    if (r.method() !== 'PUT') return route.fallback();
    const parts = new URL(r.url()).pathname.split('/');
    const name = decodeURIComponent(parts[4] ?? '');
    const field = decodeURIComponent(parts[6] ?? '');
    const was = list().find((p) => p.name === name);
    if (!was || !(field in was.secrets)) return answer(route, { error: `model provider ${name} has no secret field ${field}` }, 400);
    const b = bodyOf(route);
    if (scenario === 'secret-fails' && b.clear !== true) return answer(route, { error: SECRET_REFUSAL }, 400);
    const sv = b.clear === true ? { set: false } : { set: true, updated_at: NOW };
    providers = list().map((p) => (p.name === name ? { ...p, secrets: { ...p.secrets, [field]: sv } } : p));
    return answer(route, { ...sv, restarts: restartsOf(was) });
  });

  // Impersonating: the Hub refuses every request but GET and HEAD (R36;
  // RefuseWhileImpersonated: http.Error's text, 403, the kind header).
  // Added last, so it wins over the routes above.
  if (scenario === 'impersonating') {
    await page.route(on(/^\/api\/ai(\/|$)/), (route) => {
      const m = route.request().method();
      if (m === 'GET' || m === 'HEAD') return route.fallback();
      return route.fulfill({
        status: 403,
        contentType: 'text/plain; charset=utf-8',
        body: IMP_REFUSAL + '\n',
        headers: { ...NO_STORE, 'X-Content-Type-Options': 'nosniff', 'X-Portcullis-Error-Kind': 'impersonating' },
      });
    });
  }

  return { ...routes, urls, providers: () => clone(list()) };
}
