import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { UpdatesList, OpRecord } from '@portcullis/api';
import { useUpdatesList, useOpRecord } from '../lib/updates/queries';
import { createElement } from 'react';

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return createElement(QueryClientProvider, { client: queryClient }, children);
  };
}

describe('useUpdatesList polling', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('running fixture is fetched again after 3000ms', async () => {
    let callCount = 0;
    const mockFetch = vi.fn(async () => {
      callCount++;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          instances: [],
          databases: [],
          batch: { running: true, steps: [] },
          window: { start: '03:00', end: '05:00' },
          security_days: 7,
          last_sync: null,
          counts: {},
        }),
      } as Response;
    });

    global.fetch = mockFetch;

    const { result } = renderHook(() => useUpdatesList(), {
      wrapper: createWrapper(),
    });

    // Wait for initial fetch
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(callCount).toBe(1);

    // Advance timer by 3000ms
    await vi.advanceTimersByTimeAsync(3000);

    // Should have fetched again
    await waitFor(() => expect(callCount).toBe(2));
  });

  it('idle fixture is not fetched again within 10000ms', async () => {
    let callCount = 0;
    const mockFetch = vi.fn(async () => {
      callCount++;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          instances: [],
          databases: [],
          batch: { running: false, steps: [] },
          window: { start: '03:00', end: '05:00' },
          security_days: 7,
          last_sync: null,
          counts: {},
        }),
      } as Response;
    });

    global.fetch = mockFetch;

    const { result } = renderHook(() => useUpdatesList(), {
      wrapper: createWrapper(),
    });

    // Wait for initial fetch
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(callCount).toBe(1);

    // Advance timer by 10000ms
    await vi.advanceTimersByTimeAsync(10000);

    // Should still be just 1 call
    expect(callCount).toBe(1);
  });

  it('shell variant with poll:false does not refetch on running fixture', async () => {
    let callCount = 0;
    const mockFetch = vi.fn(async () => {
      callCount++;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          instances: [],
          databases: [],
          batch: { running: true, steps: [] },
          window: { start: '03:00', end: '05:00' },
          security_days: 7,
          last_sync: null,
          counts: {},
        }),
      } as Response;
    });

    global.fetch = mockFetch;

    const { result } = renderHook(() => useUpdatesList({ poll: false }), {
      wrapper: createWrapper(),
    });

    // Wait for initial fetch
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(callCount).toBe(1);

    // Advance timer by 10000ms
    await vi.advanceTimersByTimeAsync(10000);

    // Should still be just 1 call (no polling)
    expect(callCount).toBe(1);
  });
});

describe('useOpRecord polling', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('sheet mode polls at 1000ms while running', async () => {
    let callCount = 0;
    const mockFetch = vi.fn(async () => {
      callCount++;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          op: 'update',
          at: '2026-12-22T00:00:00Z',
          ok: true,
          running: true,
          steps: [],
        }),
      } as Response;
    });

    global.fetch = mockFetch;

    const { result } = renderHook(() => useOpRecord('test-instance', 'op123', 'sheet'), {
      wrapper: createWrapper(),
    });

    // Wait for initial fetch
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(callCount).toBe(1);

    // Advance timer by 1000ms
    await vi.advanceTimersByTimeAsync(1000);

    // Should have fetched again
    await waitFor(() => expect(callCount).toBe(2));
  });

  it('detail mode polls at 2000ms while running', async () => {
    let callCount = 0;
    const mockFetch = vi.fn(async () => {
      callCount++;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          op: 'update',
          at: '2026-12-22T00:00:00Z',
          ok: true,
          running: true,
          steps: [],
        }),
      } as Response;
    });

    global.fetch = mockFetch;

    const { result } = renderHook(() => useOpRecord('test-instance', 'op123', 'detail'), {
      wrapper: createWrapper(),
    });

    // Wait for initial fetch
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(callCount).toBe(1);

    // Advance timer by 1000ms (should not fetch yet)
    await vi.advanceTimersByTimeAsync(1000);
    expect(callCount).toBe(1);

    // Advance timer by another 1000ms (total 2000ms)
    await vi.advanceTimersByTimeAsync(1000);

    // Should have fetched again
    await waitFor(() => expect(callCount).toBe(2));
  });

  it('ended record is not polled', async () => {
    let callCount = 0;
    const mockFetch = vi.fn(async () => {
      callCount++;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          op: 'update',
          at: '2026-12-22T00:00:00Z',
          ok: true,
          running: false,
          steps: [],
        }),
      } as Response;
    });

    global.fetch = mockFetch;

    const { result } = renderHook(() => useOpRecord('test-instance', 'op123', 'sheet'), {
      wrapper: createWrapper(),
    });

    // Wait for initial fetch
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(callCount).toBe(1);

    // Advance timer by 10000ms
    await vi.advanceTimersByTimeAsync(10000);

    // Should still be just 1 call (ended, not running)
    expect(callCount).toBe(1);
  });

  it('once mode never polls', async () => {
    let callCount = 0;
    const mockFetch = vi.fn(async () => {
      callCount++;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          op: 'update',
          at: '2026-12-22T00:00:00Z',
          ok: true,
          running: true,
          steps: [],
        }),
      } as Response;
    });

    global.fetch = mockFetch;

    const { result } = renderHook(() => useOpRecord('test-instance', 'op123', 'once'), {
      wrapper: createWrapper(),
    });

    // Wait for initial fetch
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(callCount).toBe(1);

    // Advance timer by 10000ms
    await vi.advanceTimersByTimeAsync(10000);

    // Should still be just 1 call (once = no polling)
    expect(callCount).toBe(1);
  });

  it('reopening (remount) an ended record fetches it again', async () => {
    let callCount = 0;
    const mockFetch = vi.fn(async () => {
      callCount++;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          op: 'update',
          at: '2026-12-22T00:00:00Z',
          ok: true,
          running: false,
          steps: [],
        }),
      } as Response;
    });

    global.fetch = mockFetch;

    const { result, unmount, rerender } = renderHook(
      () => useOpRecord('test-instance', 'op123', 'once'),
      {
        wrapper: createWrapper(),
      }
    );

    // Wait for initial fetch
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(callCount).toBe(1);

    // Unmount (simulating closing the detail view)
    unmount();

    // Remount with new wrapper (simulating reopening)
    const { result: result2 } = renderHook(() => useOpRecord('test-instance', 'op123', 'once'), {
      wrapper: createWrapper(),
    });

    // Should fetch again
    await waitFor(() => expect(result2.current.isSuccess).toBe(true));
    expect(callCount).toBe(2);
  });
});

describe('exports', () => {
  it('exports all required query hooks', () => {
    expect(useUpdatesList).toBeDefined();
    expect(useOpRecord).toBeDefined();
  });
});
