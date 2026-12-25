/**
 * Shared harness of the Settings → AI component tests (Plan 7e): the
 * mockup's settings (gen/ai.py CLIENTS, LIMITS, 14 / 60 days,
 * https://claude.ai), its two providers, a logged fake API and a render
 * with the confirm provider and the toaster.
 */
import * as React from 'react';
import type { AISettingsView, ProviderView } from '@portcullis/api';
import { ConfirmProvider, Toaster } from '@portcullis/ui';
import { AISupportCard } from './ai-support-card';
import { useAISettings } from '../../../lib/hub-settings/ai/queries';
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

function provider(name: string, label: string, kind: string): ProviderView {
  return { name, label, kind, models: { fetch: false }, credentials: 'shared', secrets: {}, used_by: [] };
}

/** The mockup's two providers. */
export const PROVIDERS: ProviderView[] = [provider('ollama', 'Ollama on the NAS', 'openai_compatible'), provider('anthropic', 'Anthropic', 'anthropic')];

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
    'GET /api/ai/providers': () => json({ providers: PROVIDERS, kinds: [] }),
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
