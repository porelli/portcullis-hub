import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import {
  useUpdatesList,
  useUpdateSettings,
  useUpdatePreview,
  useOpRecord,
  useStartUpdate,
  useSetUpdateMode,
  useResumeUpdates,
  useApplyBatch,
  useStopBatch,
  useSaveUpdateSettings,
  useSyncSources,
  useStartDBBatch,
} from '../lib/updates/queries';
import type { UpdatesList, OpRecord } from '@portcullis/api';

// Mock the API client
vi.mock('@portcullis/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@portcullis/api')>();
  return {
    ...actual,
    api: {
      GET: vi.fn(),
      POST: vi.fn(),
      PUT: vi.fn(),
      DELETE: vi.fn(),
    },
  };
});

/**
 * Hook-level polling tests for Updates queries.
 * Tests the actual polling behavior of useUpdatesList and useOpRecord with mocked API client.
 */

describe('updates queries', () => {
  let mockApi: any;

  beforeEach(async () => {
    vi.useFakeTimers();
    const { api } = await import('@portcullis/api');
    mockApi = api;
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  const wrapper = ({ children }: { children: React.ReactNode }) => {
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: 0 },
        mutations: { retry: false },
      },
    });
    return React.createElement(QueryClientProvider, { client }, children);
  };

  async function advance(ms: number) {
    await vi.advanceTimersByTimeAsync(ms);
  }

  describe('useUpdatesList', () => {
    it('polls at 3000ms while updates are running', async () => {
      const runningList: UpdatesList = {
        instances: [
          {
            instance: 'app1',
            status: 'updating',
            updating: true,
          } as any,
        ],
        last_sync: null,
      } as any;

      let callCount = 0;
      mockApi.GET.mockImplementation(async () => {
        callCount++;
        return { data: runningList, error: undefined };
      });

      const { result } = renderHook(() => useUpdatesList(), { wrapper });

      // Initial fetch
      await advance(0);
      expect(callCount).toBe(1);
      expect(result.current.isSuccess).toBe(true);

      // After 3000ms, should refetch
      await advance(3000);
      expect(callCount).toBe(2);

      // After another 3000ms, should refetch again
      await advance(3000);
      expect(callCount).toBe(3);
    });

    it('does not poll when all updates are idle', async () => {
      const idleList: UpdatesList = {
        instances: [
          {
            instance: 'app1',
            status: 'current',
            updating: false,
          } as any,
        ],
        last_sync: { finished_at: '2024-01-15T14:30:00Z' } as any,
      } as any;

      let callCount = 0;
      mockApi.GET.mockImplementation(async () => {
        callCount++;
        return { data: idleList, error: undefined };
      });

      const { result } = renderHook(() => useUpdatesList(), { wrapper });

      // Initial fetch
      await advance(0);
      expect(callCount).toBe(1);
      expect(result.current.isSuccess).toBe(true);

      // After 10000ms, should not refetch (no running updates)
      await advance(10000);
      expect(callCount).toBe(1);
    });

    it('respects poll:false parameter and does not refetch running fixture', async () => {
      const runningList: UpdatesList = {
        instances: [
          {
            instance: 'app1',
            status: 'updating',
            updating: true,
          } as any,
        ],
        last_sync: null,
      } as any;

      let callCount = 0;
      mockApi.GET.mockImplementation(async () => {
        callCount++;
        return { data: runningList, error: undefined };
      });

      const { result } = renderHook(() => useUpdatesList({ poll: false }), { wrapper });

      // Initial fetch
      await advance(0);
      expect(callCount).toBe(1);
      expect(result.current.isSuccess).toBe(true);

      // After 10000ms, should not refetch even though updates are running
      await advance(10000);
      expect(callCount).toBe(1);
    });
  });

  describe('useOpRecord', () => {
    it('sheet mode polls at 1000ms while running', async () => {
      const runningOp: OpRecord = {
        op: 'update',
        instance: 'app1',
        running: true,
        started_at: '2024-01-15T14:00:00Z',
      } as any;

      let callCount = 0;
      const fetchMock = vi.fn(async () => {
        callCount++;
        return {
          ok: true,
          json: async () => runningOp,
        } as Response;
      });
      vi.stubGlobal('fetch', fetchMock);

      const { result } = renderHook(() => useOpRecord('app1', 'op123', 'sheet'), { wrapper });

      // Initial fetch
      await advance(0);
      expect(callCount).toBe(1);
      expect(result.current.isSuccess).toBe(true);

      // After 1000ms, should refetch
      await advance(1000);
      expect(callCount).toBe(2);

      // After another 1000ms, should refetch again
      await advance(1000);
      expect(callCount).toBe(3);

      vi.unstubAllGlobals();
    });

    it('detail mode polls at 2000ms while running', async () => {
      const runningOp: OpRecord = {
        op: 'update',
        instance: 'app1',
        running: true,
        started_at: '2024-01-15T14:00:00Z',
      } as any;

      let callCount = 0;
      const fetchMock = vi.fn(async () => {
        callCount++;
        return {
          ok: true,
          json: async () => runningOp,
        } as Response;
      });
      vi.stubGlobal('fetch', fetchMock);

      const { result } = renderHook(() => useOpRecord('app1', 'op123', 'detail'), { wrapper });

      // Initial fetch
      await advance(0);
      expect(callCount).toBe(1);
      expect(result.current.isSuccess).toBe(true);

      // After 2000ms, should refetch
      await advance(2000);
      expect(callCount).toBe(2);

      // After another 2000ms, should refetch again
      await advance(2000);
      expect(callCount).toBe(3);

      vi.unstubAllGlobals();
    });

    it('once mode never polls', async () => {
      const runningOp: OpRecord = {
        op: 'update',
        instance: 'app1',
        running: true,
        started_at: '2024-01-15T14:00:00Z',
      } as any;

      let callCount = 0;
      const fetchMock = vi.fn(async () => {
        callCount++;
        return {
          ok: true,
          json: async () => runningOp,
        } as Response;
      });
      vi.stubGlobal('fetch', fetchMock);

      const { result } = renderHook(() => useOpRecord('app1', 'op123', 'once'), { wrapper });

      // Initial fetch
      await advance(0);
      expect(callCount).toBe(1);
      expect(result.current.isSuccess).toBe(true);

      // After 10000ms, should not refetch even though running
      await advance(10000);
      expect(callCount).toBe(1);

      vi.unstubAllGlobals();
    });

    it('does not poll when operation is ended', async () => {
      let callCount = 0;
      const fetchMock = vi.fn(async () => {
        callCount++;
        const endedOp: OpRecord = {
          op: 'update',
          instance: 'app1',
          running: false,
          started_at: '2024-01-15T14:00:00Z',
          finished_at: '2024-01-15T14:05:00Z',
        } as any;
        return {
          ok: true,
          json: async () => endedOp,
        } as Response;
      });
      vi.stubGlobal('fetch', fetchMock);

      const { result } = renderHook(() => useOpRecord('app1', 'op123', 'detail'), { wrapper });

      // Initial fetch
      await advance(0);
      expect(callCount).toBe(1);
      expect(result.current.isSuccess).toBe(true);

      // After 10000ms, should not refetch (operation ended)
      await advance(10000);
      expect(callCount).toBe(1);

      vi.unstubAllGlobals();
    });

    it('refetches ended record when reopened (remount)', async () => {
      const endedOp: OpRecord = {
        op: 'update',
        instance: 'app1',
        running: false,
        started_at: '2024-01-15T14:00:00Z',
        finished_at: '2024-01-15T14:05:00Z',
      } as any;

      let callCount = 0;
      const fetchMock = vi.fn(async () => {
        callCount++;
        return {
          ok: true,
          json: async () => endedOp,
        } as Response;
      });
      vi.stubGlobal('fetch', fetchMock);

      const { result, unmount } = renderHook(
        () => useOpRecord('app1', 'op123', 'detail'),
        { wrapper }
      );

      // Initial fetch
      await advance(0);
      expect(callCount).toBe(1);
      expect(result.current.isSuccess).toBe(true);

      // Unmount the hook
      unmount();

      // Create new wrapper and remount
      const { result: result2 } = renderHook(() => useOpRecord('app1', 'op123', 'detail'), {
        wrapper,
      });

      // Should fetch again on remount
      await advance(0);
      expect(callCount).toBe(2);

      vi.unstubAllGlobals();
      expect(result2.current.isSuccess).toBe(true);
    });
  });

  it('exports all required query hooks', () => {
    expect(useUpdatesList).toBeDefined();
    expect(useUpdateSettings).toBeDefined();
    expect(useUpdatePreview).toBeDefined();
    expect(useOpRecord).toBeDefined();
  });

  it('exports all required mutation hooks', () => {
    expect(useStartUpdate).toBeDefined();
    expect(useSetUpdateMode).toBeDefined();
    expect(useResumeUpdates).toBeDefined();
    expect(useApplyBatch).toBeDefined();
    expect(useStopBatch).toBeDefined();
    expect(useSaveUpdateSettings).toBeDefined();
    expect(useSyncSources).toBeDefined();
    expect(useStartDBBatch).toBeDefined();
  });
});
