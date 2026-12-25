/**
 * Shared harness of the Settings → AI component tests (Plan 7e): the
 * mockup's settings (gen/ai.py CLIENTS, LIMITS, 14 / 60 days,
 * https://claude.ai), its two providers, a logged fake API and a render
 * with the confirm provider and the toaster.
 */
import * as React from 'react';
import type { AISettingsView, ProviderKindView, ProviderView } from '@portcullis/api';
import { ConfirmProvider, Toaster } from '@portcullis/ui';
import { AISupportCard } from './ai-support-card';
import { ProviderSheet } from './provider-sheet';
import { useAIProviders, useAISettings } from '../../../lib/hub-settings/ai/queries';
import { NAV_COUNTS_KEY } from '../../../lib/nav/queries';
import { IMPERSONATING, json, makeSession, mockApi, renderWithSession, type Route } from '../../../../../packages/ui/test/session-fixture';
import type { QueryClient } from '@tanstack/react-query';

export const BOUNDS: AISettingsView['bounds'] = {
  offline_idle_days: { min: 1, max: 30 },
  offline_max_days: { min: 1, max: 90 },
  limits: {
    resource_rpm: { min: 1, max: 1000000 },
    resource_burst: { min: 1, max: 1000000 },
    person_rpm: { min: 1, max: 1000000 },
    tool_calls_rpm: { min: 1, max: 1000000 },
    confirmations_per_hour: { min: 1, max: 1000000 },
    mints_per_minute: { min: 1, max: 1000000 },
    fanout: { min: 1, max: 4 },
  },
};

/** The mockup's settings: Claude offered with the admin MCP, Claude Code offered, other clients not. */
export function aiSettings(over: Partial<AISettingsView> = {}): AISettingsView {
  return {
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
    bounds: BOUNDS,
    ...over,
  };
}

/** A provider: no models, shared secrets, none set, no AI page selects it; over replaces. */
export function provider(name: string, label: string, kind: string, over: Partial<ProviderView> = {}): ProviderView {
  return { name, label, kind, models: { fetch: false }, credentials: 'shared', secrets: {}, used_by: [], ...over };
}

/** The key's set date (12:00 UTC: "3 Dec 2026" in the session's UTC). */
export const KEY_SET_AT = '2026-12-03T12:00:00Z';

/** The mockup's two providers (gen/ai.py PROVS): ollama's key not set, anthropic's set. */
export const PROVIDERS: ProviderView[] = [
  provider('ollama', 'Ollama on the NAS', 'openai_compatible', {
    base_url: 'http://nas.lan:11434/v1',
    models: { fetch: true, list: ['llama3.3', 'qwen2.5-coder'] },
    secrets: { key: { set: false } },
    used_by: [{ instance: 'librechat', group: 'users_librechat', people: 6, restarts: true }],
  }),
  provider('anthropic', 'Anthropic', 'anthropic', {
    models: { fetch: false, list: ['claude-sonnet-4-5'] },
    credentials: 'per_person',
    secrets: { key: { set: true, updated_at: KEY_SET_AT } },
    used_by: [
      { instance: 'librechat', group: 'users_librechat', people: 6, restarts: true },
      { instance: 'openwebui-kids', group: '', people: null, restarts: false },
    ],
  }),
];

/** The two kinds the mockup's providers use, as GET /api/ai/providers' kinds. */
export const KINDS: ProviderKindView[] = [
  {
    kind: 'openai_compatible',
    label: 'OpenAI-compatible (Ollama, vLLM, LocalAI, OpenRouter, Mistral, …)',
    egress: 'configured',
    fetch: true,
    offered: true,
    fields: [
      { name: 'base_url', label: 'Base URL', secret: false, required: true, input: 'url' },
      { name: 'key', label: 'API key', secret: true, required: false, input: 'password', note: 'Ollama needs none' },
    ],
  },
  {
    kind: 'anthropic',
    label: 'Anthropic',
    egress: 'external',
    fetch: false,
    offered: true,
    fields: [
      { name: 'base_url', label: 'Base URL', secret: false, required: false, input: 'url' },
      { name: 'key', label: 'API key', secret: true, required: true, input: 'password' },
    ],
  },
];

/** The API's azure_openai kind (its fields as internal/hub/ai_providers.go draws them). */
export const AZURE_KIND: ProviderKindView = {
  kind: 'azure_openai',
  label: 'Azure OpenAI',
  egress: 'external',
  fetch: false,
  offered: true,
  fields: [
    { name: 'instance_name', label: 'Azure resource name (or a base URL)', secret: false, required: true, input: 'text' },
    { name: 'api_version', label: 'API version', secret: false, required: true, input: 'text' },
    {
      name: 'deployments',
      label: 'Deployments (one per line: deployment = model)',
      secret: false,
      required: true,
      input: 'deployments',
    },
    { name: 'key', label: 'API key', secret: true, required: true, input: 'password' },
  ],
};

/** The API's litellm kind: the instance picker, the Hub's base URL, a virtual key. */
export const LITELLM_KIND: ProviderKindView = {
  kind: 'litellm',
  label: 'LiteLLM (installed here)',
  egress: 'self_hosted',
  fetch: true,
  offered: true,
  fields: [
    { name: 'instance', label: 'LiteLLM instance', secret: false, required: true, input: 'instance', options: ['litellm'] },
    { name: 'key', label: 'Virtual key', secret: true, required: true, input: 'password' },
  ],
};

/** The API's bedrock kind: two secrets. */
export const BEDROCK_KIND: ProviderKindView = {
  kind: 'bedrock',
  label: 'Amazon Bedrock',
  egress: 'external',
  fetch: false,
  offered: true,
  fields: [
    { name: 'region', label: 'AWS region', secret: false, required: true, input: 'region' },
    { name: 'access_key_id', label: 'Access key ID', secret: true, required: true, input: 'password' },
    { name: 'secret_access_key', label: 'Secret access key', secret: true, required: true, input: 'password' },
  ],
};

export interface Sent {
  method: string;
  path: string;
  body: unknown;
}

/** The AI reads (settings: one per read, the last again) plus routes; every request is logged. */
export function serveAI(
  routes: Record<string, Route> = {},
  opts: { impersonating?: boolean; settings?: AISettingsView[] } = {}
) {
  const sent: Sent[] = [];
  const views = opts.settings ?? [aiSettings()];
  let reads = 0;
  const session = makeSession(opts.impersonating ? { impersonation: IMPERSONATING } : {});
  const all: Record<string, Route> = {
    'GET /api/session': () => json(session),
    'GET /api/ai/settings': () => json(views[Math.min(reads++, views.length - 1)]),
    'GET /api/ai/providers': () => json({ providers: PROVIDERS, kinds: KINDS }),
    'GET /api/nav-counts': () => json({}),
    ...routes,
  };
  const wrapped: Record<string, Route> = {};
  for (const [k, r] of Object.entries(all)) {
    wrapped[k] = async (req) => {
      const text = req.method === 'GET' ? '' : await req.clone().text();
      sent.push({ method: req.method, path: new URL(req.url).pathname, body: text ? JSON.parse(text) : undefined });
      return r(req);
    };
  }
  mockApi(wrapped);
  return { sent, reads: () => reads };
}

/** The writes, as "METHOD path" (the reads left out). */
export const writes = (sent: Sent[]) => sent.filter((s) => s.method !== 'GET').map((s) => `${s.method} ${s.path}`);

export function renderAI(ui: React.ReactElement, client?: QueryClient) {
  return renderWithSession(
    <ConfirmProvider>
      {ui}
      <Toaster />
    </ConfirmProvider>,
    client
  );
}

/** The card from the ['ai','settings'] read, as the section draws it. */
function CardHarness() {
  const q = useAISettings();
  return q.data ? <AISupportCard s={q.data} /> : null;
}

export function renderCard() {
  return renderAI(<CardHarness />);
}

/**
 * The provider sheet from the ['ai','providers'] read, as the section
 * draws it: an opener button (data-test-opener) opens it again; open: shown
 * at first.
 */
export function SheetHarness({
  name,
  focusField,
  open: initiallyOpen = true,
  onClose,
}: {
  name?: string;
  focusField?: string;
  open?: boolean;
  onClose?: () => void;
}) {
  const q = useAIProviders();
  const [open, setOpen] = React.useState(initiallyOpen);
  if (!q.data) return null;
  const p = name ? q.data.providers.find((x) => x.name === name) : undefined;
  return (
    <>
      <button type="button" data-test-opener="" onClick={() => setOpen(true)}>
        Open the sheet
      </button>
      {open ? (
        <ProviderSheet
          provider={p}
          kinds={q.data.kinds}
          focusField={focusField}
          onClose={() => {
            setOpen(false);
            onClose?.();
          }}
        />
      ) : null}
    </>
  );
}

/** The sheet's form, once it is drawn. */
export const sheetForm = () => document.getElementById('ai-prov-form') as HTMLFormElement | null;

/** Marks the Settings counts as read and fresh: countsInvalidated tells whether a write read them again. */
export function seedCounts(client: QueryClient): void {
  client.setQueryData(NAV_COUNTS_KEY, {});
}

export function countsInvalidated(client: QueryClient): boolean {
  return !!client.getQueryState(NAV_COUNTS_KEY)?.isInvalidated;
}

/** The words of the first element el's aria-describedby names. */
export function hintOf(el: Element): string | null | undefined {
  const first = (el.getAttribute('aria-describedby') || '').split(' ')[0] || '';
  return document.getElementById(first)?.textContent;
}

/** A refusal answer with the Hub's error headers. */
export function refusal(status: number, error: string, kind?: string): Response {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (kind) headers['X-Portcullis-Error-Kind'] = kind;
  return new Response(JSON.stringify({ error }), { status, headers });
}
