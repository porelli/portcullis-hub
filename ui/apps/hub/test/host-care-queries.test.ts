/**
 * The host care hooks: the status is read every 60 s; a save invalidates it;
 * a reboot request starts the fresh sign-in inside the call (the popup needs
 * the click), sends the proof and invalidates.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FreshAuthError } from '@portcullis/ui';
import { json, mockApi } from '../../../packages/ui/test/session-fixture';
import { view } from './fixtures/host-care';
import {
  HOSTCARE_POLL_MS,
  hostCareKey,
  useHostCare,
  useRequestReboot,
  useSaveHostSettings,
} from '../lib/host-care/queries';

const start = vi.hoisted(() => vi.fn());
vi.mock('@portcullis/ui', async (orig) => ({ ...(await orig<object>()), useFreshAuth: () => start }));

let client: QueryClient;
const wrapper = ({ children }: { children: React.ReactNode }) => React.createElement(QueryClientProvider, { client }, children);
const PATH = '/api/servers/primary/hostcare';
const tick = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  start.mockReset();
});

describe('host care queries', () => {
  it('reads the status, then again every 60 s', async () => {
    expect(HOSTCARE_POLL_MS).toBe(60_000);
    const fetch = mockApi({ [`GET ${PATH}`]: () => json(view()) });
    const { result } = renderHook(() => useHostCare('primary'), { wrapper });
    await tick(0);
    expect(result.current.data?.state).toBe('on');
    await tick(59_000);
    expect(fetch).toHaveBeenCalledTimes(1);
    await tick(1_000);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('a save sends the body and invalidates the status', async () => {
    let body: unknown;
    mockApi({
      [`PUT ${PATH}/settings`]: async (req) => {
        body = await req.json();
        return json({ seq: 8 });
      },
    });
    const spy = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useSaveHostSettings('primary'), { wrapper });
    const input = { mode: 'A' as const, window: { days: ['sun' as const], start: '03:00', minutes: 60 }, grace_days: 7, updates: 'all' as const };
    await act(async () => {
      expect(await result.current.mutateAsync(input)).toEqual({ seq: 8 });
    });
    expect(body).toEqual(input);
    expect(spy).toHaveBeenCalledWith({ queryKey: hostCareKey('primary') });
  });

  it('a cluster-wide save refreshes every server card (Kubernetes)', async () => {
    mockApi({ [`PUT /api/servers/n2/hostcare/settings`]: () => json({ seq: 9 }) });
    client.setQueryData(hostCareKey('n1'), { server: 'n1' });
    client.setQueryData(hostCareKey('n2'), { server: 'n2' });
    client.setQueryData(['servers'], { servers: [] });
    const { result } = renderHook(() => useSaveHostSettings('n2', true), { wrapper });
    const input = { mode: 'A' as const, window: { days: ['sun' as const], start: '03:00', minutes: 60 }, grace_days: 7, updates: 'all' as const };
    await act(async () => {
      expect(await result.current.mutateAsync(input)).toEqual({ seq: 9 });
    });
    expect(client.getQueryState(hostCareKey('n1'))?.isInvalidated).toBe(true);
    expect(client.getQueryState(hostCareKey('n2'))?.isInvalidated).toBe(true);
    expect(client.getQueryState(['servers'])?.isInvalidated).toBe(false);
  });

  it('a reboot signs in afresh in the same tick, sends the proof and invalidates', async () => {
    let body: unknown;
    mockApi({
      [`POST ${PATH}/reboot`]: async (req) => {
        body = await req.json();
        return json({ request_id: '3f9a0c1d2e4b5a69' }, 202);
      },
    });
    const proof = { code: 'c', code_verifier: 'v', nonce: 'n' };
    start.mockResolvedValue({ kind: 'proof', proof });
    const spy = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useRequestReboot('primary'), { wrapper });
    await act(async () => {
      const done = result.current('window');
      expect(start).toHaveBeenCalledTimes(1);
      expect(await done).toEqual({ request_id: '3f9a0c1d2e4b5a69' });
    });
    expect(body).toEqual({ when: 'window', ...proof });
    expect(spy).toHaveBeenCalledWith({ queryKey: hostCareKey('primary') });
  });

  it('a cancelled sign-in rejects with words, and sends nothing', async () => {
    const fetch = mockApi({});
    start.mockRejectedValue(new FreshAuthError('cancelled', ''));
    const { result } = renderHook(() => useRequestReboot('primary'), { wrapper });
    await act(async () => {
      await expect(result.current('now')).rejects.toMatchObject({ reason: 'cancelled', message: 'Sign-in cancelled' });
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('another sign-in failure keeps its own text', async () => {
    mockApi({});
    start.mockRejectedValue(new FreshAuthError('closed', 'The sign-in window was closed: nothing changed.'));
    const { result } = renderHook(() => useRequestReboot('primary'), { wrapper });
    await act(async () => {
      await expect(result.current('now')).rejects.toThrow('The sign-in window was closed: nothing changed.');
    });
  });

  it('a refused reboot rejects and invalidates nothing', async () => {
    mockApi({ [`POST ${PATH}/reboot`]: () => json({ error: 'host care is off on primary' }, 409) });
    start.mockResolvedValue({ kind: 'proof', proof: { code: 'c', code_verifier: 'v', nonce: 'n' } });
    const spy = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useRequestReboot('primary'), { wrapper });
    await act(async () => {
      await expect(result.current('now')).rejects.toThrow('host care is off on primary');
    });
    expect(spy).not.toHaveBeenCalled();
  });
});
