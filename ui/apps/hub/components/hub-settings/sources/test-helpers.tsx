/**
 * Shared harness of the Settings → Template sources tests (Plan 7g Task 4):
 * the mockup's two sources (gen/ssh_sources.py SRCS) and their last sync, a
 * logged fake API and a render with the confirm provider and the toaster.
 */
import * as React from 'react';
import { expect, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { SourceSyncStatus, SourceView } from '@portcullis/api';
import { ConfirmProvider, Toaster } from '@portcullis/ui';
import { IMPERSONATING, json, makeSession, mockApi, renderWithSession, type Route } from '../../../../../packages/ui/test/session-fixture';
import { AXE_RULES } from '../../../test/test-render';

export const DEFAULT_URL = 'https://github.com/porelli/portcullis-templates.git';
export const MINE_URL = 'https://git.example.org/me/templates.git';
/** The Hub's fixed words for a failed pull (internal/hub/sources.go SyncSources), never git's output. */
export const MINE_ERROR =
  'git pull --ff-only failed (unreachable remote, or local edits from Expert mode block the fast-forward; see the Hub log) — the previous version is kept';

export function source(o: Partial<SourceView> = {}): SourceView {
  return { name: 'my-templates', url: MINE_URL, credentials: false, default: false, apps: [], ...o };
}

/** The mockup's portcullis (default, up to date) and my-templates (kept the previous version, two apps). */
export function mockSources(): SourceView[] {
  return [source({ name: 'portcullis', url: DEFAULT_URL, default: true, apps: ['jellyfin'] }), source({ apps: ['recipes', 'wiki-team'] })];
}

/** The mockup's last sync: start-up, incomplete, 22 Dec 06:00 (UTC), recipes missing. */
export function mockLast(o: Partial<SourceSyncStatus> = {}): SourceSyncStatus {
  return {
    trigger: 'startup',
    running: false,
    started_at: '2026-12-22T05:59:30Z',
    finished_at: '2026-12-22T06:00:00Z',
    started_unix: 1797919170,
    finished_unix: 1797919200,
    ok: false,
    sources: [
      { name: 'portcullis', ok: true, updated: true, before: 'aaaaaaaaaaaaaaaa', after: '3f4edb3e1a2c9d8e' },
      { name: 'my-templates', ok: false, updated: false, error: MINE_ERROR },
    ],
    missing_templates: ['recipes'],
    ...o,
  };
}

export interface Sent {
  method: string;
  path: string;
  body: Record<string, unknown> | undefined;
}

export interface Serve {
  sources?: SourceView[];
  last?: SourceSyncStatus | null;
  impersonating?: boolean;
  routes?: Record<string, Route>;
}

/** The sources reads (and the catalog's, which sourcesChanged reads again) plus routes; every request is logged. */
export function serveSources(o: Serve = {}) {
  const sent: Sent[] = [];
  const all: Record<string, Route> = {
    'GET /api/session': () => json(makeSession(o.impersonating ? { impersonation: IMPERSONATING } : {})),
    'GET /api/sources': () => json(o.sources ?? mockSources()),
    'GET /api/sources/sync': () => json({ last: o.last === undefined ? mockLast() : o.last }),
    'GET /api/templates': () => json([]),
    ...o.routes,
  };
  const wrapped: Record<string, Route> = {};
  for (const [k, r] of Object.entries(all)) {
    wrapped[k] = async (req) => {
      const u = new URL(req.url);
      const text = req.method === 'GET' ? '' : await req.clone().text();
      sent.push({ method: req.method, path: u.pathname, body: text ? JSON.parse(text) : undefined });
      return r(req);
    };
  }
  // sourcesChanged also reads the Settings counts: answer any other GET with {} (logged).
  const fetchMock = mockApi(wrapped);
  const inner = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (req: Request) => {
    const key = `${req.method} ${new URL(req.url).pathname}`;
    if (!wrapped[key] && req.method === 'GET') {
      sent.push({ method: 'GET', path: new URL(req.url).pathname, body: undefined });
      return json({});
    }
    return inner(req);
  });
  return sent;
}

export const writes = (sent: Sent[]) => sent.filter((s) => s.method !== 'GET');
export const reads = (sent: Sent[], path: string) => sent.filter((s) => s.method === 'GET' && s.path === path).length;

export function renderSources(ui: React.ReactElement) {
  return renderWithSession(
    <ConfirmProvider>
      {ui}
      <Toaster />
    </ConfirmProvider>
  );
}

/** The element once there (the SessionProvider renders its children only once the session is read). */
export function found<T extends HTMLElement = HTMLElement>(sel: string): Promise<T> {
  return waitFor(() => {
    const el = document.querySelector<T>(sel);
    if (!el) throw new Error(`no ${sel} yet`);
    return el;
  });
}

export async function axeClean(el: Element) {
  const results = await axe(el, AXE_RULES);
  expect(results.violations).toEqual([]);
}

/** Freeze Date at 24 Dec 2026 (times read "22 Dec, 06:00"); timers stay real. */
export function freezeDate() {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-24T12:00:00Z'));
}

/** A promise with its resolve outside (a request that takes minutes). */
export function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
