/**
 * Plan 9a: a render helper for the People list's components: the real
 * providers (query client, session, confirm and typed confirm, toasts)
 * over a fake API, with the three viewers of the mockups (bob: nobody,
 * dana: the five perms, alice: an administrator) and alice impersonating
 * bob. Every request is recorded with its body.
 */
import * as React from 'react';
import { vi } from 'vitest';
import { render, type RenderResult } from '@testing-library/react';
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import type { Session } from '@portcullis/api';
import { ConfirmProvider, SessionProvider, Toaster, TypedConfirmProvider } from '@portcullis/ui';
import {
  IMPERSONATING,
  json,
  makeSession,
  newQueryClient,
  type Route,
} from '../../../packages/ui/test/session-fixture';
import { directory } from './people-data';

export type Viewer = 'bob' | 'dana' | 'alice' | 'imp';

const FIVE = ['edit_details', 'invite', 'remove', 'sign_in_help', 'ssh_access'];

export function sessionOf(v: Viewer): Session {
  const base = { listener: 'people', domain: 'example.org', time_zone: 'UTC' } as const;
  switch (v) {
    case 'bob':
      return makeSession({ ...base, user: 'bob', is_admin: false, roles: { admin: false, perms: [] } });
    case 'dana':
      return makeSession({ ...base, user: 'dana', is_admin: false, roles: { admin: false, perms: FIVE } });
    case 'alice':
      return makeSession({ ...base, user: 'alice', is_admin: true, roles: { admin: true, perms: FIVE } });
    case 'imp':
      return makeSession({
        ...base,
        user: 'bob',
        is_admin: false,
        roles: { admin: true, perms: FIVE },
        impersonation: { ...IMPERSONATING, admin: 'alice', target: 'bob' },
      });
  }
}

export type Sent = { method: string; path: string; body: unknown; contentType: string };

/** Stub fetch: GET /api/session as v, GET /api/directory as dir (default: the mockups'), and routes. */
export function serve(v: Viewer, routes: Record<string, Route> = {}, dir: unknown = directory()) {
  const sent: Sent[] = [];
  const all: Record<string, Route> = {
    'GET /api/session': () => json(sessionOf(v)),
    'GET /api/directory': () => json(dir),
    ...routes,
  };
  const fetchMock = vi.fn(async (input: Request) => {
    const url = new URL(input.url);
    const key = `${input.method} ${url.pathname}`;
    const contentType = input.headers.get('content-type') || '';
    let body: unknown = undefined;
    if (input.method !== 'GET') {
      const c = input.clone();
      body = contentType.startsWith('application/json')
        ? await c.json().catch(() => undefined)
        : await c.formData().catch(() => undefined);
    }
    sent.push({ method: input.method, path: url.pathname, body, contentType });
    const route = all[key];
    if (!route) throw new Error(`unexpected request ${key}`);
    return route(input);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { sent, fetchMock, writes: () => sent.filter((s) => s.method !== 'GET') };
}

export function renderPeople(
  ui: React.ReactElement,
  client: QueryClient = newQueryClient()
): RenderResult & { client: QueryClient } {
  const result = render(
    <QueryClientProvider client={client}>
      <SessionProvider>
        <ConfirmProvider>
          <TypedConfirmProvider>{ui}</TypedConfirmProvider>
        </ConfirmProvider>
      </SessionProvider>
      <Toaster />
    </QueryClientProvider>
  );
  return { ...result, client };
}

/** md and up (true) or a phone (false), for useMediaQuery. */
export function stubWide(wide: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('min-width: 768px') ? wide : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
}

export const AXE_RULES = { rules: { 'color-contrast': { enabled: false } } };
