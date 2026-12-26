/**
 * Plan 9d's Setup component tests: a logged fake API (method, path, JSON
 * body) over the directory view, and a render with the confirm providers,
 * the leave guard and the toaster.
 */
import * as React from 'react';
import { vi } from 'vitest';
import type { DirectoryView, Session } from '@portcullis/api';
import { ConfirmProvider, LeaveGuardProvider, Toaster, TypedConfirmProvider } from '@portcullis/ui';
import {
  IMPERSONATING,
  json,
  makeSession,
  mockApi,
  renderWithSession,
  type Route,
} from '../../../packages/ui/test/session-fixture';
import { dirView, ROLES } from './dir-fixture';

export const AXE = { rules: { 'color-contrast': { enabled: false } } };

export type Sent = { method: string; path: string; body: unknown };

export function adminSession(over: Partial<Session> = {}): Session {
  return makeSession({ listener: 'people', domain: 'example.org', user: 'alice', roles: ROLES.alice, ...over });
}

export const IMPERSONATING_SESSION = () =>
  adminSession({ user: 'bob', impersonation: IMPERSONATING, roles: ROLES.alice });

/** Serve the session and the directory (view() read on every GET), plus routes; every request is logged. */
export function serveSetup(
  routes: Record<string, Route> = {},
  { session = adminSession(), view = () => dirView() }: { session?: Session; view?: () => DirectoryView } = {}
) {
  const sent: Sent[] = [];
  const all: Record<string, Route> = {
    'GET /api/session': () => json(session),
    'GET /api/directory': () => json(view()),
    ...routes,
  };
  const wrapped: Record<string, Route> = {};
  for (const [k, r] of Object.entries(all)) {
    wrapped[k] = async (req) => {
      const text = req.method === 'GET' ? '' : await req.clone().text();
      sent.push({
        method: req.method,
        path: decodeURIComponent(new URL(req.url).pathname),
        body: text ? JSON.parse(text) : undefined,
      });
      return r(req);
    };
  }
  mockApi(wrapped);
  return { sent, writes: () => sent.filter((s) => s.method !== 'GET') };
}

export function renderSetup(ui: React.ReactElement) {
  return renderWithSession(
    <ConfirmProvider>
      <TypedConfirmProvider>
        <LeaveGuardProvider>
          {ui}
          <Toaster />
        </LeaveGuardProvider>
      </TypedConfirmProvider>
    </ConfirmProvider>
  );
}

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
