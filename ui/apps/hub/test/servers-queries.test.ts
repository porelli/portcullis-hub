/**
 * Plan 7f Task 3: the Servers data hooks. The list is read on open and
 * every 5 s only while a row enrols or is removed; one server is read when
 * its sheet opens; the HA view only on Kubernetes; the join dialog's
 * enrolment op every 2 s while it runs (5 s after an error) and only while
 * the dialog is open. Every write ends with invalidateServers.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ServerView } from '@portcullis/api';
import { json, mockApi } from '../../../packages/ui/test/session-fixture';
import {
  ENROL_ERROR_MS,
  ENROL_POLL_MS,
  SERVERS_POLL_MS,
  invalidateServers,
  useEnrolmentOp,
  useHA,
  useServer,
  useServers,
} from '../lib/hub-settings/servers/queries';

let client: QueryClient;
const wrapper = ({ children }: { children: React.ReactNode }) => React.createElement(QueryClientProvider, { client }, children);

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
  Object.defineProperty(document, 'visibilityState', {
    value: 'visible',
    configurable: true,
    writable: true,
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const tick = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

const row = (id: string, state: ServerView['state']) => ({
  id,
  name: id,
  state,
  instances: [],
  problem: null,
  backup_schedule: null,
});
const page = (...servers: ReturnType<typeof row>[]) => ({
  servers,
  fresh_auth: null,
  add_kind: 'worker',
});

describe('servers queries', () => {
  it('the list polls only while a row enrols', async () => {
    expect(SERVERS_POLL_MS).toBe(5000);
    const answers = [
      page(row('primary', 'ready'), row('lab', 'enrolling')),
      page(row('primary', 'ready'), row('lab', 'enrolling')),
      page(row('primary', 'ready'), row('lab', 'removing')),
      page(row('primary', 'ready'), row('lab', 'ready')),
    ];
    let calls = 0;
    mockApi({
      'GET /api/servers': () => json(answers[Math.min(calls++, answers.length - 1)]),
    });
    const { result } = renderHook(() => useServers(), { wrapper });
    await tick(0);
    expect(calls).toBe(1);
    expect(result.current.data?.servers[1]?.state).toBe('enrolling');
    await tick(4999);
    expect(calls).toBe(1);
    await tick(1);
    expect(calls).toBe(2); // enrolling: every 5 s
    await tick(5000);
    expect(calls).toBe(3); // removing polls too
    await tick(5000);
    expect(calls).toBe(4);
    await vi.waitFor(() => expect(result.current.data?.servers[1]?.state).toBe('ready'));
    await tick(60_000);
    expect(calls).toBe(4); // nothing enrols: no interval

    // A list with nothing enrolling is read once.
    cleanup();
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let once = 0;
    mockApi({
      'GET /api/servers': () => (once++, json(page(row('primary', 'ready'), row('nas', 'offline')))),
    });
    renderHook(() => useServers(), { wrapper });
    await tick(0);
    await tick(60_000);
    expect(once).toBe(1);
  });

  it('one server on open, HA only when enabled', async () => {
    const seen: string[] = [];
    mockApi({
      'GET /api/servers/nas': (r) => (
        seen.push(new URL(r.url).pathname),
        json({
          ...row('nas', 'ready'),
          local_networks: [],
          local_networks_default: true,
        })
      ),
      'GET /api/ha': (r) => (seen.push(new URL(r.url).pathname), json({ enabled: true })),
    });
    const s = renderHook(() => useServer('nas'), { wrapper });
    const none = renderHook(() => useServer(undefined), { wrapper });
    const off = renderHook(() => useHA(false), { wrapper });
    await tick(0);
    expect(seen).toEqual(['/api/servers/nas']);
    expect(s.result.current.data?.id).toBe('nas');
    expect(none.result.current.fetchStatus).toBe('idle');
    expect(off.result.current.fetchStatus).toBe('idle');
    const on = renderHook(() => useHA(true), { wrapper });
    await tick(0);
    expect(seen).toEqual(['/api/servers/nas', '/api/ha']);
    expect(on.result.current.data?.enabled).toBe(true);
    await tick(60_000);
    expect(seen).toHaveLength(2); // neither polls
  });

  it('the op stops when the dialog closes', async () => {
    expect(ENROL_POLL_MS).toBe(2000);
    expect(ENROL_ERROR_MS).toBe(5000);
    const POLL = '/api/servers/n4/op?op_id=abc';
    let calls = 0;
    const answers: (() => Response)[] = [
      () =>
        json({
          op: 'server_enrol',
          op_id: 'abc',
          at: 'x',
          ok: false,
          running: true,
          steps: [{ key: 'code', label: 'Code issued', state: 'done' }],
        }),
      () => json({ error: 'the Hub is restarting' }, 502),
      () =>
        json({
          op: 'server_enrol',
          op_id: 'abc',
          at: 'x',
          ok: false,
          running: true,
        }),
      () =>
        json({
          op: 'server_enrol',
          op_id: 'abc',
          at: 'x',
          ok: false,
          running: true,
        }),
    ];
    mockApi({
      'GET /api/servers/n4/op': () => answers[Math.min(calls++, answers.length - 1)]!(),
    });
    const { result, rerender } = renderHook(({ open }) => useEnrolmentOp(POLL, open), { wrapper, initialProps: { open: true } });
    await tick(0);
    expect(calls).toBe(1);
    expect(result.current.data?.running).toBe(true);
    await tick(1999);
    expect(calls).toBe(1);
    await tick(1);
    expect(calls).toBe(2); // the 502
    await tick(4999);
    expect(calls).toBe(2); // 5 s after an error
    await tick(1);
    expect(calls).toBe(3);
    await tick(2000);
    expect(calls).toBe(4); // 2 s again once it answers
    rerender({ open: false });
    await tick(60_000);
    expect(calls).toBe(4); // closed: nothing more
  });

  it('the op ends when it stops running; an unsafe poll URL is never read', async () => {
    let calls = 0;
    const fetchMock = mockApi({
      'GET /api/servers/n4/op': () => (
        calls++,
        json({
          op: 'server_enrol',
          op_id: 'abc',
          at: 'x',
          ok: true,
          running: false,
        })
      ),
    });
    const { result } = renderHook(() => useEnrolmentOp('/api/servers/n4/op?op_id=abc', true), { wrapper });
    await tick(0);
    expect(result.current.data?.ok).toBe(true);
    await tick(30_000);
    expect(calls).toBe(1);
    fetchMock.mockClear();
    for (const bad of ['https://evil.example/api/x', '/api/../logout', undefined]) {
      renderHook(() => useEnrolmentOp(bad, true), { wrapper });
    }
    await tick(10_000);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('invalidateServers reads the list, one server, HA and the counts again', async () => {
    const spy = vi.spyOn(client, 'invalidateQueries');
    await invalidateServers(client);
    const keys = spy.mock.calls.map(([f]) => JSON.stringify((f as { queryKey: unknown }).queryKey));
    expect(keys).toContain(JSON.stringify(['servers']));
    expect(keys).toContain(JSON.stringify(['ha']));
    expect(keys).toContain(JSON.stringify(['nav-counts']));
  });
});
