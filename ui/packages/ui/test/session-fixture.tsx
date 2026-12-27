/**
 * Test helpers for the shell: a Session value, a fake API behind the real
 * openapi-fetch client, and a render wrapper with the real providers.
 */
import * as React from 'react';
import { vi } from 'vitest';
import { render, type RenderResult } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Session } from '@portcullis/api';
import { SessionProvider } from '../src/shell/session';
import { SessionContext } from '../src/shell/session-context';
import { ChromeContext, chromeOf } from '../src/shell/chrome-context';

export function makeSession(over: Partial<Session> = {}): Session {
  return {
    listener: 'hub',
    domain: 'example.test',
    hub_url: 'https://hub.example.test/',
    people_url: 'https://people.example.test/',
    portal_name: 'Portcullis',
    user: 'alice',
    email: 'alice@example.test',
    is_admin: true,
    bootstrap_admin: false,
    roles: null,
    impersonation: null,
    fresh_auth: null,
    time_zone: 'UTC',
    metrics_url: 'https://metrics.example.test/d/portcullis-usage',
    ...over,
  };
}

export const IMPERSONATING = {
  admin: 'root-admin',
  target: 'bob',
  started_at: '2030-01-01T12:00:00Z',
  expires_at: '2030-01-01T12:30:00Z',
  reason: 'checking quota',
};

export type Route = (req: Request) => Response | Promise<Response>;

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * Stub fetch with `METHOD /path` routes (vitest.setup.ts makes Request
 * resolve relative URLs). Returns the fetch mock. Undo with vi.unstubAllGlobals().
 */
export function mockApi(routes: Record<string, Route>) {
  const fetchMock = vi.fn(async (input: Request) => {
    const key = `${input.method} ${new URL(input.url).pathname}`;
    const route = routes[key];
    if (!route) throw new Error(`unexpected request ${key}`);
    return route(input);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

export function newQueryClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

/** Render ui inside QueryClientProvider + the real SessionProvider. */
export function renderWithSession(
  ui: React.ReactElement,
  client: QueryClient = newQueryClient()
): RenderResult & { client: QueryClient } {
  const result = render(
    <QueryClientProvider client={client}>
      <SessionProvider>{ui}</SessionProvider>
    </QueryClientProvider>
  );
  return { ...result, client };
}

/**
 * A loaded session without SessionProvider's fetch: the session and the
 * chrome's facts (ChromeContext) from it, as SessionProvider provides them.
 */
export function SessionValue({ session, children }: { session: Session; children?: React.ReactNode }) {
  return (
    <SessionContext.Provider value={session}>
      <ChromeContext.Provider value={chromeOf(session)}>{children}</ChromeContext.Provider>
    </SessionContext.Provider>
  );
}
