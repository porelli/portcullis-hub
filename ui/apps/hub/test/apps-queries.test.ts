import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import {
  useInstances,
  useCatalog,
  useDrift,
  useMissingGroups,
  useUserSweep,
  useInstanceOps,
  useDirectory,
  useRuntime,
  useResolveDrift,
  useRecheckDrift,
  useCreateMissingGroups,
  useResumeUserSweep,
  useEnable,
  useDisable,
} from '../lib/apps/queries';
import {
  appsInstances,
  appsCatalogList,
  appsDrift,
  appsMissingGroups,
  appsUserSweep,
  appsOps,
  appsDirectory,
} from './fixtures/apps';

vi.mock('@portcullis/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@portcullis/api')>();
  return { ...actual, api: { GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() } };
});

const ANSWERS: Record<string, unknown> = {
  '/api/instances': appsInstances,
  '/api/templates': appsCatalogList,
  '/api/drift': appsDrift,
  '/api/instances/missing-groups': appsMissingGroups,
  '/api/keycloak/user-sweep': appsUserSweep,
  '/api/instances/ops': appsOps,
  '/api/directory': appsDirectory,
  '/api/runtime': { runtime: 'docker' },
};

describe('apps queries', () => {
  let GET: Mock;
  let POST: Mock;
  let calls: Record<string, number>;
  let client: QueryClient;

  beforeEach(async () => {
    vi.useFakeTimers();
    const { api } = await import('@portcullis/api');
    GET = api.GET as unknown as Mock;
    POST = api.POST as unknown as Mock;
    calls = {};
    GET.mockImplementation(async (path: string) => {
      calls[path] = (calls[path] ?? 0) + 1;
      return { data: ANSWERS[path], response: new Response(null, { status: 200 }) };
    });
    client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
  });

  afterEach(() => {
    client.clear();
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client }, children);

  async function pollsEvery(path: string, hook: () => unknown, ms: number) {
    renderHook(hook, { wrapper });
    await vi.advanceTimersByTimeAsync(0);
    expect(calls[path]).toBe(1);
    await vi.advanceTimersByTimeAsync(ms - 100);
    expect(calls[path]).toBe(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(calls[path]).toBe(2);
    await vi.advanceTimersByTimeAsync(ms);
    expect(calls[path]).toBe(3);
  }

  it('useInstances polls at 15 s', async () => {
    await pollsEvery('/api/instances', () => useInstances(), 15000);
  });

  it('useDrift polls at 15 s', async () => {
    await pollsEvery('/api/drift', () => useDrift(), 15000);
  });

  it('useMissingGroups polls at 60 s', async () => {
    await pollsEvery('/api/instances/missing-groups', () => useMissingGroups(), 60000);
  });

  it('useUserSweep polls at 60 s', async () => {
    await pollsEvery('/api/keycloak/user-sweep', () => useUserSweep(), 60000);
  });

  it('useInstanceOps polls with the instances, at 15 s', async () => {
    await pollsEvery('/api/instances/ops', () => useInstanceOps(), 15000);
  });

  it('useCatalog keys the list by id and never polls', async () => {
    const { result } = renderHook(() => useCatalog(), { wrapper });
    await vi.advanceTimersByTimeAsync(0);
    expect(Object.keys(result.current.data!)).toHaveLength(9);
    expect(result.current.data?.nextcloud?.manifest.name).toBe('Nextcloud');
    await vi.advanceTimersByTimeAsync(120000);
    expect(calls['/api/templates']).toBe(1);
  });

  it('useRuntime is read once', async () => {
    renderHook(() => useRuntime(), { wrapper });
    await vi.advanceTimersByTimeAsync(120000);
    expect(calls['/api/runtime']).toBe(1);
  });

  it('useDirectory gives the admin view, and null for the people view', async () => {
    const { result } = renderHook(() => useDirectory(), { wrapper });
    await vi.advanceTimersByTimeAsync(0);
    expect(result.current.data?.groups).toHaveLength(8);

    ANSWERS['/api/directory'] = { available: true, me: 'x', service_user: 's', admin: false, perms: [], invites_available: false, users: [], groups: [], fields: [], permissions: {}, cycles: [] };
    client.clear();
    const people = renderHook(() => useDirectory(), { wrapper });
    await vi.advanceTimersByTimeAsync(0);
    expect(people.result.current.data).toBeNull();
    ANSWERS['/api/directory'] = appsDirectory;
  });

  describe('mutations', () => {
    const ok = (data: unknown) => ({ data, response: new Response(null, { status: 200 }) });

    async function run<T>(hook: () => { mutateAsync: (v: T) => Promise<unknown> }, v: T) {
      const spy = vi.spyOn(client, 'invalidateQueries');
      const { result } = renderHook(hook, { wrapper });
      await act(async () => {
        await result.current.mutateAsync(v);
      });
      return spy.mock.calls.map((c) => (c[0] as { queryKey: string[] }).queryKey[0]).sort();
    }

    it('useResolveDrift posts id and action', async () => {
      POST.mockResolvedValue(ok({ action: 'start', id: 'homeassistant', status: 'started' }));
      const keys = await run(() => useResolveDrift(), { id: 'homeassistant', action: 'start' as const });
      expect(POST).toHaveBeenCalledWith('/api/drift/resolve', { body: { id: 'homeassistant', action: 'start' } });
      expect(keys).toEqual(['drift', 'instance-ops', 'instances']);
    });

    it('useResolveDrift refreshes instances and ops after a refusal too (the caller re-checks drift)', async () => {
      POST.mockResolvedValue({ error: { error: 'no drift for gitea' }, response: new Response(null, { status: 404 }) });
      const spy = vi.spyOn(client, 'invalidateQueries');
      const { result } = renderHook(() => useResolveDrift(), { wrapper });
      await act(async () => {
        await expect(result.current.mutateAsync({ id: 'gitea', action: 'stop' })).rejects.toThrow();
      });
      expect(spy.mock.calls.map((c) => (c[0] as { queryKey: string[] }).queryKey[0]).sort()).toEqual([
        'instance-ops',
        'instances',
      ]);
    });

    it('useRecheckDrift posts no body and stores the new report', async () => {
      const fresh = { ...appsDrift, items: [] };
      POST.mockResolvedValue(ok(fresh));
      const keys = await run(() => useRecheckDrift(), undefined);
      expect(POST).toHaveBeenCalledWith('/api/drift', {});
      expect(client.getQueryData(['drift'])).toEqual(fresh);
      // The op summaries refresh with the instances, never lagging them.
      expect(keys).toEqual(['instance-ops', 'instances']);
    });

    it('useCreateMissingGroups posts one id, or none for all', async () => {
      POST.mockResolvedValue(ok({ results: [] }));
      const keys = await run(() => useCreateMissingGroups(), 'homeassistant');
      expect(POST).toHaveBeenLastCalledWith('/api/instances/missing-groups', { body: { ids: ['homeassistant'] } });
      expect(keys).toEqual(['directory', 'missing-groups']);
      await run(() => useCreateMissingGroups(), undefined);
      expect(POST).toHaveBeenLastCalledWith('/api/instances/missing-groups', { body: {} });
    });

    it('useResumeUserSweep posts the typed word and stores the state', async () => {
      POST.mockResolvedValue(ok(appsUserSweep));
      await run(() => useResumeUserSweep(), 'resume' as const);
      expect(POST).toHaveBeenCalledWith('/api/keycloak/user-sweep/resume', { body: { confirm: 'resume' } });
      expect(client.getQueryData(['user-sweep'])).toEqual(appsUserSweep);
    });

    it('useEnable and useDisable post the id', async () => {
      const op = { op_id: 'o1', op: 'enable', instance: 'gitea', poll: '/api/instances/gitea/op?op_id=o1' };
      POST.mockResolvedValue(ok(op));
      const keys = await run(() => useEnable(), 'gitea');
      expect(POST).toHaveBeenLastCalledWith('/api/templates/enable', { body: { id: 'gitea' } });
      expect(keys).toEqual(['drift', 'instance-ops', 'instances', 'missing-groups']);
      await run(() => useDisable(), 'gitea');
      expect(POST).toHaveBeenLastCalledWith('/api/templates/disable', { body: { id: 'gitea' } });
    });
  });
});
