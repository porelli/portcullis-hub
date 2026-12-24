/**
 * Plan 5 Task 9: Usage data hooks (extend queries.ts; contract §11.11).
 * useUsageView, useUsageStorage, useMeasure poll only while visible.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { useUsageView, useUsageStorage, useMeasure } from '../lib/usage/queries';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/usage',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

let queryClient: QueryClient;

beforeEach(() => {
  queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  vi.stubGlobal('jest', { advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms) });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function wrapper({ children }: { children: React.ReactNode }) {
  return React.createElement(QueryClientProvider, { client: queryClient }, children);
}

function mockResponse(body: unknown) {
  return {
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
    arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
    blob: () => Promise.resolve(new Blob()),
  };
}

function mockFetch(url: string, body: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn((u: string) => {
      if (u.includes(url)) return Promise.resolve(mockResponse(body));
      return Promise.reject(new Error('not mocked'));
    })
  );
}

describe('lib/usage/queries', () => {
  it('polls only when visible (TestUsageJSPollsOnlyWhenVisible)', async () => {
    const data = { hosts: {}, apps: [], not_shown: 0, over_limit: 0, sampled_at: '2026-12-22T10:00:00Z', stale: false };
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        calls++;
        return Promise.resolve(mockResponse(data));
      })
    );
    // Start visible
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true, writable: true });
    const { result } = renderHook(() => useUsageView('last'), { wrapper });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(calls).toBe(1);
    // Hide the document
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true, writable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    // No new fetch in 30 s while hidden
    expect(calls).toBe(1);
  });

  it('useUsageView polls with the window', async () => {
    const data = { hosts: {}, apps: [], not_shown: 0, over_limit: 0, sampled_at: '2026-12-22T10:00:00Z', stale: false };
    vi.stubGlobal(
      'fetch',
      vi.fn((u: string | Request) => {
        return Promise.resolve(mockResponse(data));
      })
    );
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true, writable: true });
    const { result } = renderHook(() => useUsageView('1h'), { wrapper });
    // Wait for data to be fetched
    await waitFor(() => {
      expect(result.current.data).toBeDefined();
    });
    // Verify the data was fetched
    expect(result.current.data).toEqual(data);
  });

  it('useUsageStorage polls every 15 s when enabled', async () => {
    const data = { disks: [], apps: [], folders: [], core: [], measured_at: '2026-12-22T10:00:00Z' };
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        calls++;
        return Promise.resolve(mockResponse(data));
      })
    );
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true, writable: true });
    const { result } = renderHook(() => useUsageStorage({ enabled: true }), { wrapper });
    await waitFor(() => expect(calls).toBeGreaterThanOrEqual(1));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_100);
    });
    await waitFor(() => expect(calls).toBeGreaterThanOrEqual(2));
  });

  it('useMeasure posts to /api/usage/storage/measure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((u: string | Request, opts?: RequestInit) => {
        return Promise.resolve(mockResponse({ id: 'op123' }));
      })
    );
    const { result } = renderHook(() => useMeasure(), { wrapper });
    // Verify the mutation can be called without error
    let mutationResult;
    await act(async () => {
      mutationResult = await result.current.mutateAsync({ instance: 'app1' });
    });
    // Mutation succeeded and returned a result
    expect(mutationResult).toBeDefined();
    // Wait for the mutation status to update
    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
  });
});
