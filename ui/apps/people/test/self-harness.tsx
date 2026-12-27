/**
 * Plan 9e: a harness for one's own Sign-in page: the real providers
 * (query client, session, confirm, typed confirm, leave guard, toasts)
 * over a fake API that records every request with its query and body.
 * bob is the caller; 'imp' is alice signed in as bob.
 */
import * as React from 'react';
import { vi } from 'vitest';
import { render, type RenderResult } from '@testing-library/react';
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { ConfirmProvider, SessionProvider, Toaster, TypedConfirmProvider } from '@portcullis/ui';
import { json, newQueryClient, type Route } from '../../../packages/ui/test/session-fixture';
import { sessionOf } from './render-people';
import { mySignIn, myMail } from './self-fixtures';

export type SelfSent = { method: string; path: string; search: string; body: unknown };

export const SSH_VIEW = {
  enabled: true,
  user: 'bob',
  host_groups: [],
  certificates: [],
  commands: [],
  download: '',
};

export const HISTORY = {
  entries: [
    {
      time: '2026-12-22T10:14:00Z',
      kind: 'sign_in',
      methods: ['passkey_synced'],
      score: null,
      app: '',
      ip: '198.51.100.7',
      browser: 'Safari on iPhone',
      by: '',
      reason: '',
      detail: '',
    },
  ],
  next: 'c1',
  unknown: [],
};

/** The routes the page reads, as bob (override any). */
export function selfRoutes(over: Record<string, Route> = {}): Record<string, Route> {
  return {
    'GET /api/me/signin': () => json(mySignIn()),
    'GET /api/me/mail': () => json(myMail()),
    'GET /api/me/ssh': () => json(SSH_VIEW),
    'GET /vpn/api/devices': () => json([]),
    'GET /api/me/signin/history': () => json(HISTORY),
    ...over,
  };
}

export function serveSelf(viewer: 'bob' | 'imp' = 'bob', routes: Record<string, Route> = selfRoutes()) {
  const sent: SelfSent[] = [];
  const all: Record<string, Route> = { 'GET /api/session': () => json(sessionOf(viewer)), ...routes };
  const fetchMock = vi.fn(async (input: Request) => {
    const url = new URL(input.url);
    const key = `${input.method} ${url.pathname}`;
    let body: unknown = undefined;
    if (input.method !== 'GET')
      body = await input
        .clone()
        .json()
        .catch(() => undefined);
    sent.push({ method: input.method, path: url.pathname, search: url.search, body });
    const route = all[key];
    if (!route) throw new Error(`unexpected request ${key}`);
    return route(input);
  });
  vi.stubGlobal('fetch', fetchMock);
  return {
    sent,
    fetchMock,
    writes: () => sent.filter((s) => s.method !== 'GET'),
    reads: (path: string) => sent.filter((s) => s.method === 'GET' && s.path === path),
  };
}

export function renderSelf(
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
