/**
 * My apps' test fixtures: apps, entries, credentials and AI parts as GET
 * /api/me/apps and GET /api/me/ai answer them (the mockup's data), a fake
 * API that records every request, and a render wrapper with the people
 * session (bob, or alice signed in as bob).
 */
import * as React from 'react';
import { vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import type {
  AccessLine,
  MyAIView,
  MyApp,
  MyAppCredential,
  MyAppEntry,
  MyAppValue,
  MyAppsView,
  MyAICompanion,
  MyAITop,
} from '@portcullis/api';
import { ConfirmProvider } from '@portcullis/ui';
import {
  IMPERSONATING,
  json,
  makeSession,
  mockApi,
  newQueryClient,
  renderWithSession,
  type Route,
} from '../../../../packages/ui/test/session-fixture';

export { json };

export const AXE_RULES = { rules: { 'color-contrast': { enabled: false } } };

export const FRESH = {
  authorize_url: 'https://auth.example.org/realms/portcullis/protocol/openid-connect/auth',
  client_id: 'portcullis-fresh-auth',
  redirect_uri: 'https://people.example.org/signin',
};

export function app(over: Partial<MyApp> = {}): MyApp {
  return { id: 'app', name: 'App', icon: '', url: '', values: [], entries: [], credentials: [], ...over };
}

export function entry(over: Partial<MyAppEntry> = {}): MyAppEntry {
  return {
    key: 'matrix_id',
    label: 'Your Matrix id',
    description: 'So people can find you in Talk.',
    applies: 'live',
    input: { type: 'text', pattern: '^@[a-z]+:example\\.org$', max_len: 64 },
    unique: true,
    value: null,
    ...over,
  };
}

export function value(over: Partial<MyAppValue> = {}): MyAppValue {
  return {
    key: 'quota',
    label: 'Quota',
    value: '50 GB',
    applies: 'live',
    reason: { source: 'group', group: 'family' },
    ...over,
  };
}

export function cred(over: Partial<MyAppCredential> = {}): MyAppCredential {
  return {
    key: 'smb_password',
    label: 'File-share password',
    status: 'active',
    since: '2026-12-03T10:00:00Z',
    info: [
      { label: 'Server', value: 'smb://files.example.org' },
      { label: 'Username', value: 'bob' },
    ],
    ...over,
  };
}

export function companion(over: Partial<MyAICompanion> = {}): MyAICompanion {
  return {
    name: 'files',
    label: 'Nextcloud files',
    url: 'https://mcp.example.org/nextcloud-family/mcp',
    identity_mode: 'app_token',
    mode: 'read_write',
    official: true,
    aggregate: true,
    ...over,
  };
}

export const TOP: MyAITop = {
  aggregate_url: 'https://mcp.example.org/mcp',
  clients: {
    claude: { client_id: 'mcp-claude', admin: false },
    claude_code: { client_id: 'mcp-claude-code', callback_port: 33418, admin: false },
    generic: { client_id: 'mcp-generic', redirect_uris: ['http://127.0.0.1/callback'], admin: false },
  },
};

export function view(over: Partial<MyAppsView> = {}): MyAppsView {
  return { apps: [], ...over };
}

export function aline(over: Partial<AccessLine> = {}): AccessLine {
  return {
    time: '2026-12-22T10:40:00Z',
    user: 'bob',
    client: 'mcp-claude',
    resource: 'https://mcp.example.org/mcp',
    instance: 'nextcloud-family',
    companion: 'files',
    via: 'aggregate',
    method: 'tools/call',
    tool: 'list_files',
    args_sha256: '',
    decision: 'allow',
    upstream_status: 200,
    duration_ms: 12,
    decision_kind: 'allow',
    ...over,
  };
}

export function aiView(over: Partial<MyAIView> = {}): MyAIView {
  return {
    connections: [
      {
        client: 'mcp-claude',
        label: 'Claude',
        consented_at: '2026-12-02T09:00:00Z',
        last_used_at: '2026-12-22T11:46:00Z',
        expires_at: '2027-01-02T09:00:00Z',
      },
    ],
    activity: [],
    activity_incomplete: false,
    activity_older_not_loaded: false,
    ...over,
  };
}

export interface Sent {
  method: string;
  path: string;
  body: string;
}

/** Serve routes (plus bob's or the impersonated session); every request is recorded. */
export function serve(routes: Record<string, Route>, opts: { imp?: boolean } = {}) {
  const sent: Sent[] = [];
  const all: Record<string, Route> = {
    'GET /api/session': () =>
      json(
        makeSession({
          listener: 'people',
          user: 'bob',
          is_admin: false,
          fresh_auth: opts.imp ? null : FRESH,
          impersonation: opts.imp ? { ...IMPERSONATING, admin: 'alice', target: 'bob' } : null,
        })
      ),
    ...routes,
  };
  const wrapped: Record<string, Route> = {};
  for (const [k, r] of Object.entries(all)) {
    wrapped[k] = async (req) => {
      const body = req.method === 'GET' ? '' : await req.clone().text();
      sent.push({ method: req.method, path: new URL(req.url).pathname, body });
      return r(req);
    };
  }
  mockApi(wrapped);
  return {
    sent,
    writes: () => sent.filter((s) => s.method !== 'GET'),
  };
}

export function renderPeople(ui: React.ReactElement, client = newQueryClient()) {
  return renderWithSession(<ConfirmProvider>{ui}</ConfirmProvider>, client);
}

/** The element sel inside root, once drawn (the session is read first). */
export function shown(root: ParentNode, sel: string): Promise<HTMLElement> {
  return waitFor(() => {
    const el = root.querySelector<HTMLElement>(sel);
    if (!el) throw new Error('not drawn: ' + sel);
    return el;
  });
}

export type FakePopup = { closed: boolean; close: () => void; location: { href: string } };

/**
 * A fake fresh sign-in window: window.open is spied (every call recorded,
 * with whether the click handler was still running), and prove(code)
 * answers the flow as the callback page does, once it was sent to Keycloak.
 */
export function popupHarness() {
  const popup: FakePopup = {
    closed: false,
    close: () => {
      popup.closed = true;
    },
    location: { href: '' },
  };
  // Each open is a fresh window (its address set once the flow sends it to Keycloak).
  const open = vi.spyOn(window, 'open').mockImplementation(() => {
    popup.closed = false;
    popup.location.href = '';
    return popup as unknown as Window;
  });
  const prove = async (code = 'the-code') => {
    const href = await waitFor(() => {
      if (!popup.location.href) throw new Error('not sent to Keycloak yet');
      return popup.location.href;
    });
    const u = new URL(href);
    const ev = new MessageEvent('message', {
      data: { type: 'portcullis-fresh-auth', code, state: u.searchParams.get('state') },
      origin: location.origin,
    });
    Object.defineProperty(ev, 'source', { value: popup });
    window.dispatchEvent(ev);
    return u;
  };
  return { popup, open, prove };
}

/** matchMedia stub (desktop unless wide is false). */
export function stubWide(wide = true) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('min-width: 768px') ? wide : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}
