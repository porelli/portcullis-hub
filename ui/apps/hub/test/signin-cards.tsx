/**
 * Plan 7a: the Sign-in cards' test harness: the fake API serving GET
 * /api/signin from a list of views (one per read, the last one again), a
 * request log, and the providers a card needs (confirm, toasts). The card
 * is rendered from the ['signin'] read, as the section does.
 */
import * as React from 'react';
import type { QueryClient } from '@tanstack/react-query';
import type { SignInView } from '@portcullis/api';
import { ConfirmProvider, Toaster } from '@portcullis/ui';
import { useSignIn } from '../lib/hub-settings/signin/queries';
import { NAV_COUNTS_KEY } from '../lib/nav/queries';
import { json, makeSession, mockApi, renderWithSession, type Route } from '../../../packages/ui/test/session-fixture';

export type Call = { method: string; path: string; body?: unknown };

function Harness({ card }: { card: (view: SignInView) => React.ReactNode }) {
  const q = useSignIn();
  return q.data ? <>{card(q.data)}</> : null;
}

export function mountCard(card: (view: SignInView) => React.ReactNode, views: SignInView[], routes: Record<string, Route> = {}) {
  const calls: Call[] = [];
  let reads = 0;
  const all: Record<string, Route> = {
    'GET /api/session': () => json(makeSession()),
    'GET /api/signin': () => json(views[Math.min(reads++, views.length - 1)]),
    'GET /api/nav-counts': () => json({}),
    ...routes,
  };
  const logged: Record<string, Route> = {};
  for (const [k, r] of Object.entries(all)) {
    logged[k] = async (req) => {
      const text = req.method === 'GET' ? '' : await req.clone().text();
      calls.push({ method: req.method, path: new URL(req.url).pathname, body: text ? JSON.parse(text) : undefined });
      return r(req);
    };
  }
  mockApi(logged);
  const view = renderWithSession(
    <ConfirmProvider>
      <Harness card={card} />
      <Toaster />
    </ConfirmProvider>
  );
  return { ...view, calls, reads: () => reads };
}

/** The writes and impact asks under /api/signin, as "METHOD path" (the view's reads left out). */
export const signinWrites = (calls: Call[]) =>
  calls.filter((c) => c.path.startsWith('/api/signin') && c.method !== 'GET').map((c) => `${c.method} ${c.path}`);

/** Marks the Settings counts as read and fresh: countsInvalidated tells whether a write read them again. */
export function seedCounts(client: QueryClient): void {
  client.setQueryData(NAV_COUNTS_KEY, {});
}

/** Did a write since seedCounts invalidate the Settings counts (invalidateSettingsCounts)? */
export function countsInvalidated(client: QueryClient): boolean {
  return !!client.getQueryState(NAV_COUNTS_KEY)?.isInvalidated;
}

/** A refusal answer with the Hub's error headers. */
export function refusal(status: number, error: string, kind?: string, by?: string): Response {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (kind) headers['X-Portcullis-Error-Kind'] = kind;
  if (by) headers['X-Portcullis-Error-By'] = by;
  return new Response(JSON.stringify({ error }), { status, headers });
}
