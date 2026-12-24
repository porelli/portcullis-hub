import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  invalidateSSH,
  useCertificates,
  useDirectoryUsernames,
  useGrants,
  useHostGroups,
  useSSHHosts,
  useSSHSettings,
  useSignInHistory,
  useVPNDevices,
} from '../lib/access/queries';
import { json, mockApi } from '../../../packages/ui/test/session-fixture';

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client }, children);
  return { client, wrapper };
}

const urlOf = (r: unknown) => {
  const u = new URL((r as Request).url);
  return u.pathname + u.search;
};

const SETTINGS = {
  enabled: true,
  default_ttl_hours: 8,
  user_cas: [],
  host_cas: [],
  user_ca_fp: '',
  host_ca_fp: '',
  problems: [],
  cli_client_ready: true,
};

const reads = () => ({
  'GET /api/ssh/settings': () => json(SETTINGS),
  'GET /api/ssh/hosts': () => json({ hosts: [{ id: 'web-1' }] }),
  'GET /api/ssh/hostgroups': () => json({ host_groups: [{ id: 'web' }] }),
  'GET /api/ssh/grants': () => json({ grants: [{ id: 'g1' }] }),
  'GET /api/ssh/certificates': () => json({ issued: [], revoked: [], incomplete: [], host_keys: [] }),
  'GET /api/vpn/devices': () => json([{ id: 'd1' }]),
  'GET /api/directory': () =>
    json({ available: true, password_on: true, suggestions: [], users: [{ username: 'alice' }, { username: 'bob' }] }),
});

describe('access queries', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('the reads, their keys and their answers', async () => {
    const fetchMock = mockApi(reads());
    const { client, wrapper } = setup();
    const { result } = renderHook(
      () => ({
        settings: useSSHSettings(),
        hosts: useSSHHosts(),
        groups: useHostGroups(),
        grants: useGrants(),
        certs: useCertificates('alice'),
        vpn: useVPNDevices(),
        names: useDirectoryUsernames(),
      }),
      { wrapper }
    );
    await waitFor(() => expect(result.current.certs.isSuccess).toBe(true));
    await waitFor(() => expect(result.current.names).toEqual(['alice', 'bob']));
    await waitFor(() => expect(result.current.vpn.data).toEqual([{ id: 'd1' }]));
    expect(result.current.settings.data?.default_ttl_hours).toBe(8);
    expect(result.current.hosts.data).toEqual([{ id: 'web-1' }]);
    expect(result.current.groups.data).toEqual([{ id: 'web' }]);
    expect(result.current.grants.data).toEqual([{ id: 'g1' }]);
    const keys = client
      .getQueryCache()
      .getAll()
      .map((q) => JSON.stringify(q.queryKey))
      .sort();
    expect(keys).toEqual(
      [
        '["directory","usernames"]',
        '["ssh","certs","alice"]',
        '["ssh","grants"]',
        '["ssh","hostgroups"]',
        '["ssh","hosts"]',
        '["ssh","settings"]',
        '["vpn","devices"]',
      ].sort()
    );
    expect(client.getQueryCache().find({ queryKey: ['directory', 'usernames'] })?.options).toMatchObject({
      staleTime: 300000,
    });
    expect(fetchMock.mock.calls.map((c) => urlOf(c[0]))).toContain('/api/ssh/certificates?user=alice');
  });

  it('every certificate without a person asks no user', async () => {
    const fetchMock = mockApi(reads());
    const { wrapper } = setup();
    const { result } = renderHook(() => useCertificates(''), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(urlOf(fetchMock.mock.calls[0]?.[0])).toBe('/api/ssh/certificates');
  });

  it('a failed directory read leaves the fields free text', async () => {
    mockApi({ 'GET /api/directory': () => json({ error: 'nope' }, 500) });
    const { wrapper } = setup();
    const { result } = renderHook(() => useDirectoryUsernames(), { wrapper });
    await new Promise((r) => setTimeout(r, 20));
    expect(result.current).toEqual([]);
  });

  it('history refuses a bad username before any request', async () => {
    const fetchMock = mockApi({});
    const { wrapper } = setup();
    const { result } = renderHook(() => useSignInHistory('Alice!'), { wrapper });
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.fetchStatus).toBe('idle');
    const empty = renderHook(() => useSignInHistory(''), { wrapper });
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(empty.result.current.fetchStatus).toBe('idle');
  });

  it('Older passes the cursor back as it came', async () => {
    const fetchMock = mockApi({
      'GET /api/directory/users/alice/signin/history': (r: Request) =>
        new URL(r.url).searchParams.has('before')
          ? json({ entries: [{ kind: 'failed', time: '2026-11-01T10:00:00Z' }], next: '', unknown: [] })
          : json({ entries: [{ kind: 'sign_in', time: '2026-11-20T10:00:00Z' }], next: 'c/1+2', unknown: ['keycloak'] }),
    });
    const { client, wrapper } = setup();
    const { result } = renderHook(() => useSignInHistory('alice'), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.hasNextPage).toBe(true);
    await act(async () => {
      await result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.data?.pages.length).toBe(2));
    expect(result.current.hasNextPage).toBe(false);
    expect(fetchMock.mock.calls.map((c) => urlOf(c[0]))).toEqual([
      '/api/directory/users/alice/signin/history?limit=20',
      '/api/directory/users/alice/signin/history?limit=20&before=c%2F1%2B2',
    ]);
    expect(client.getQueryCache().find({ queryKey: ['signins', 'alice'] })).toBeTruthy();
  });

  it('invalidateSSH reads every SSH key again, and nothing else', async () => {
    mockApi(reads());
    const { client, wrapper } = setup();
    const { result } = renderHook(() => ({ s: useSSHSettings(), v: useVPNDevices() }), { wrapper });
    await waitFor(() => expect(result.current.v.isSuccess && result.current.s.isSuccess).toBe(true));
    const spy = vi.spyOn(client, 'invalidateQueries');
    await invalidateSSH(client);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]?.[0]).toEqual({ queryKey: ['ssh'] });
  });

  it('nothing polls', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = mockApi({
      ...reads(),
      'GET /api/directory/users/alice/signin/history': () => json({ entries: [], next: '', unknown: [] }),
    });
    const { wrapper } = setup();
    const { result } = renderHook(
      () => ({
        settings: useSSHSettings(),
        hosts: useSSHHosts(),
        groups: useHostGroups(),
        grants: useGrants(),
        certs: useCertificates(''),
        vpn: useVPNDevices(),
        names: useDirectoryUsernames(),
        history: useSignInHistory('alice'),
      }),
      { wrapper }
    );
    await waitFor(() => expect(result.current.history.isSuccess && result.current.names.length).toBeTruthy());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(8));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(8);
  });
});
