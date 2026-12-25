/**
 * Plan 7g Task 2: the Template sources data hooks. The list and the last
 * sync are read on open and never on an interval; sourcesChanged reads
 * the list, the sync status, the catalog and the Settings counts again.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { json, mockApi } from '../../../packages/ui/test/session-fixture';
import { SOURCES_KEY, SOURCE_SYNC_KEY, sourcesChanged, useSourceSync, useSources } from '../lib/hub-settings/sources/queries';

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

const SOURCES = [
  {
    name: 'portcullis',
    url: 'https://github.com/porelli/portcullis-templates.git',
    credentials: false,
    default: true,
    apps: ['wiki'],
  },
];

describe('sources queries', () => {
  it('nothing polls', async () => {
    let lists = 0;
    let syncs = 0;
    mockApi({
      'GET /api/sources': () => {
        lists++;
        return json(SOURCES);
      },
      'GET /api/sources/sync': () => {
        syncs++;
        return json({ last: null });
      },
    });
    const { result } = renderHook(() => ({ s: useSources(), y: useSourceSync() }), { wrapper });
    await tick(0);
    await tick(0);
    expect(result.current.s.data).toEqual(SOURCES);
    expect(result.current.y.data).toBeNull();
    expect(lists).toBe(1);
    expect(syncs).toBe(1);
    await tick(60_000);
    expect(lists).toBe(1);
    expect(syncs).toBe(1);
    expect(SOURCES_KEY).toEqual(['sources']);
    expect(SOURCE_SYNC_KEY).toEqual(['sources', 'sync']);
  });

  it('sourcesChanged invalidates the four keys', async () => {
    const spy = vi.spyOn(client, 'invalidateQueries');
    await act(async () => {
      await sourcesChanged(client);
    });
    const keys = spy.mock.calls.map(([f]) => JSON.stringify(f?.queryKey));
    expect(keys).toEqual(expect.arrayContaining(['["sources"]', '["sources","sync"]', '["templates"]', '["nav-counts"]']));
    expect(keys).toHaveLength(4);
  });
});
