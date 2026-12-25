/**
 * Plan 7c Task 2: the Storage data hooks. useFolderOp follows an accepted
 * folder op (the old runOp): every 1000 ms, a 404 and another op's record
 * ignored, done at the first record of its op_id with running false.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { json, mockApi } from '../../../packages/ui/test/session-fixture';
import { invalidateFolders, useFolderOp, useFolders, useServersForFolders } from '../lib/hub-settings/storage/queries';
import { useFolders as pickUseFolders } from '../components/settings/editors/folder';

let client: QueryClient;
const wrapper = ({ children }: { children: React.ReactNode }) => React.createElement(QueryClientProvider, { client }, children);

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true, writable: true });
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

const ACC = { op_id: 'op-1', poll: '/api/folders/family-photos/op' };
const record = (over: Record<string, unknown> = {}) => ({ op: 'folder_assign', op_id: 'op-1', at: '2026-12-22T12:04:00Z', ok: false, running: true, ...over });

describe('storage queries', () => {
  it('op polling ignores 404 and other ops, stops when done', async () => {
    const answers: (() => Response)[] = [
      () => json({ error: 'no operation' }, 404),
      () => json(record({ op_id: 'op-0', running: false, ok: true })),
      () => json(record()),
      () => json(record({ running: false, ok: true, result: { entries: '1284' } })),
    ];
    let calls = 0;
    mockApi({
      'GET /api/folders/family-photos/op': () => {
        const a = answers[Math.min(calls, answers.length - 1)]!;
        calls++;
        return a();
      },
    });
    const { result } = renderHook(() => useFolderOp('family-photos', ACC), { wrapper });
    await tick(0);
    expect(calls).toBe(1); // the 404
    expect(result.current).toEqual({ done: false, elapsed: 0 });
    await tick(1000);
    expect(calls).toBe(2); // another op's ended record: ignored
    expect(result.current.done).toBe(false);
    expect(result.current.record).toBeUndefined();
    await tick(1000);
    expect(calls).toBe(3);
    expect(result.current.running).toMatchObject({ op_id: 'op-1', running: true });
    expect(result.current.done).toBe(false);
    await tick(1000);
    expect(calls).toBe(4);
    expect(result.current.done).toBe(true);
    expect(result.current.record).toMatchObject({ op_id: 'op-1', running: false, ok: true });
    expect(result.current.elapsed).toBe(3);
    await tick(10_000);
    expect(calls).toBe(4); // stopped at the first ended record
    expect(result.current.elapsed).toBe(3); // the count stops with it
  });

  it('nothing polls without an op', async () => {
    const fetchMock = mockApi({});
    const { result } = renderHook(() => useFolderOp('family-photos', undefined), { wrapper });
    await tick(5000);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current).toEqual({ done: false, elapsed: 0 });
  });

  it('an unsafe poll URL is never fetched', async () => {
    const fetchMock = mockApi({});
    renderHook(() => useFolderOp('x', { op_id: 'o', poll: 'https://evil.example/api/x' }), { wrapper });
    await tick(3000);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('folders read once on one key, servers give ready workers and bind roots, invalidate covers the lists', async () => {
    let folderReads = 0;
    mockApi({
      'GET /api/folders': () => {
        folderReads++;
        return json({ folders: [{ id: 'family-photos', name: 'Family photos' }] });
      },
      'GET /api/servers': () =>
        json({
          servers: [
            { id: 'primary', name: 'hub', state: 'ready', bind_roots: ['/srv', '/tank'] },
            { id: 'w1', name: 'nas-garage', state: 'ready', bind_roots: ['/tank'] },
            { id: 'w2', name: 'old', state: 'offline' },
          ],
          fresh_auth: null,
          add_kind: 'worker',
        }),
    });
    const { result } = renderHook(() => ({ a: useFolders(), b: pickUseFolders(), s: useServersForFolders() }), { wrapper });
    await tick(0);
    await tick(0);
    expect(result.current.a.data).toEqual([{ id: 'family-photos', name: 'Family photos' }]);
    expect(result.current.b.data).toBe(result.current.a.data);
    expect(folderReads).toBe(1);
    await tick(60_000);
    expect(folderReads).toBe(1); // no interval
    expect(result.current.s.data?.workers.map((w) => w.id)).toEqual(['w1']);
    expect(result.current.s.data?.bindRoots).toEqual({ primary: ['/srv', '/tank'], w1: ['/tank'], w2: [] });
    expect(result.current.s.data?.servers).toHaveLength(3);

    const spy = vi.spyOn(client, 'invalidateQueries');
    await act(async () => {
      await invalidateFolders(client);
    });
    const keys = spy.mock.calls.map(([f]) => JSON.stringify(f?.queryKey));
    expect(keys).toEqual(expect.arrayContaining(['["folders"]', '["instances"]', '["doctor"]', '["nav-counts"]']));
  });
});
