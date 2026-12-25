import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { DNSPlan, DNSProvider, DomainView, LocalNetNote, LocalNetworksView, NavCounts } from '@portcullis/api';
import {
  useDomains,
  useDNSProviders,
  useDNSPlan,
  useLocalNetworks,
  useLocalNetsCheck,
  invalidateNetwork,
  DOMAINS_KEY,
} from '../lib/hub-settings/network/queries';
import { json, mockApi } from '../../../packages/ui/test/session-fixture';

const domain = (name: string, state = 'ready'): DomainView => ({
  name,
  provider: 'porkbun',
  records_ok: true,
  cert_not_after: null,
  last_error: '',
  state,
  caa_ok: true,
  dnssec: '',
});

const PLAN: DNSPlan = {
  name: 'team-a.example.org',
  checked_at: '2026-12-22T10:52:00Z',
  can_write: true,
  items: null,
  caa: { issuer: 'letsencrypt.org', account_uri: '', would_issue: true, account: '', relaxed: null },
  dnssec: { state: 'unsigned', zone: 'example.org', provider_can_sign: true, ds: null, steps: null, can_sign: true },
};

const PROVIDERS: DNSProvider[] = [
  { id: 'porkbun', label: 'Porkbun', fields: [{ key: 'api_key', label: 'API key', required: true }] },
];

const NETS: LocalNetworksView = { networks: ['192.168.0.0/16'], default: false, notes: [] };
const NAV: NavCounts = { backups: null, doctor: null, settings: null } as unknown as NavCounts;

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client }, children);
  return { client, wrapper };
}

const note = (index: number, line: string, over: Partial<LocalNetNote> = {}): LocalNetNote => ({
  index,
  line,
  code: 'broad',
  severity: 'warn',
  text: 'broader than /8: a large share of the internet counts as local',
  ...over,
});

describe('network queries', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('a 503 gives the last known list and the problem', async () => {
    mockApi({
      'GET /api/domains': () => json({ error: 'domains service: connection refused', domains: [domain('a.example.org')] }, 503),
    });
    const { wrapper } = setup();
    const { result } = renderHook(() => useDomains(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({
      list: [domain('a.example.org')],
      problem: 'domains service: connection refused',
      disabled: false,
    });
    vi.unstubAllGlobals();

    mockApi({
      'GET /api/domains': () => json({ error: 'domains are turned off', disabled: true, domains: [] }, 503),
    });
    const other = setup();
    const { result: off } = renderHook(() => useDomains(), { wrapper: other.wrapper });
    await waitFor(() => expect(off.current.isSuccess).toBe(true));
    expect(off.current.data).toEqual({ list: [], problem: 'domains are turned off', disabled: true });
    vi.unstubAllGlobals();

    // A plain answer: no problem; a null list is empty.
    mockApi({ 'GET /api/domains': () => json(null) });
    const plain = setup();
    const { result: ok } = renderHook(() => useDomains(), { wrapper: plain.wrapper });
    await waitFor(() => expect(ok.current.isSuccess).toBe(true));
    expect(ok.current.data).toEqual({ list: [], disabled: false });
    vi.unstubAllGlobals();

    // Any other failure is an error.
    mockApi({ 'GET /api/domains': () => json({ error: 'boom' }, 500) });
    const bad = setup();
    const { result: failed } = renderHook(() => useDomains(), { wrapper: bad.wrapper });
    await waitFor(() => expect(failed.current.isError).toBe(true));
  });

  it('refresh sends ?refresh=1', async () => {
    const fetchMock = mockApi({
      'GET /api/domains/team-a.example.org/dns': () => json(PLAN),
      'GET /api/dns/main': () => json({ ...PLAN, name: 'example.org' }),
    });
    const { client, wrapper } = setup();
    const { result, rerender } = renderHook(({ n, r }: { n: string; r: number }) => useDNSPlan(n, r), {
      wrapper,
      initialProps: { n: 'team-a.example.org', r: 0 },
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    rerender({ n: 'team-a.example.org', r: 1 });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    rerender({ n: 'main', r: 0 });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    rerender({ n: 'main', r: 2 });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    const urls = fetchMock.mock.calls.map(([req]) => {
      const u = new URL((req as Request).url);
      return u.pathname + u.search;
    });
    expect(urls).toEqual([
      '/api/domains/team-a.example.org/dns',
      '/api/domains/team-a.example.org/dns?refresh=1',
      '/api/dns/main',
      '/api/dns/main?refresh=1',
    ]);
    expect(client.getQueryData(['dns', 'team-a.example.org', 1])).toEqual(PLAN);
  });

  it('a stale check answer is dropped', async () => {
    vi.useFakeTimers();
    let releaseOld: (() => void) | undefined;
    const bodies: unknown[] = [];
    mockApi({
      'POST /api/settings/local-networks/check': async (req) => {
        const body = (await req.json()) as { networks: string[] };
        bodies.push(body);
        if (body.networks[0] === '10.0.0.0/8') {
          // The older check answers late.
          await new Promise<void>((r) => (releaseOld = r));
          return json({ notes: [note(0, '10.0.0.0/8', { text: 'OLD' })] });
        }
        return json({ notes: [note(0, '8.0.0.0/6')] });
      },
    });
    const { wrapper } = setup();
    const { result, rerender } = renderHook(({ lines }: { lines: string[] }) => useLocalNetsCheck(lines), {
      wrapper,
      initialProps: { lines: ['  10.0.0.0/8  '] },
    });
    expect(result.current.pending).toBe(true);
    // Debounced: nothing is sent before 300 ms.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(299);
    });
    expect(bodies).toEqual([]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    // Each line is trimmed, nothing dropped.
    expect(bodies).toEqual([{ networks: ['10.0.0.0/8'] }]);
    expect(result.current.pending).toBe(true);

    rerender({ lines: ['8.0.0.0/6', ''] });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(bodies[1]).toEqual({ networks: ['8.0.0.0/6', ''] });
    expect(result.current.pending).toBe(false);
    expect(result.current.notes).toEqual([note(0, '8.0.0.0/6')]);

    // The old answer arrives now: dropped.
    await act(async () => {
      releaseOld?.();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.notes).toEqual([note(0, '8.0.0.0/6')]);
    expect(result.current.pending).toBe(false);

    // The same lines again (a new array) send nothing more.
    rerender({ lines: ['8.0.0.0/6', ''] });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(bodies).toHaveLength(2);
  });

  it('a refused check gives no notes and its error, never a throw', async () => {
    vi.useFakeTimers();
    mockApi({
      'POST /api/settings/local-networks/check': () => json({ error: 'not while impersonating' }, 403),
    });
    const { wrapper } = setup();
    const { result } = renderHook(() => useLocalNetsCheck(['192.168.0.0/16']), { wrapper });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.pending).toBe(false);
    expect(result.current.notes).toEqual([]);
    expect(result.current.error).toBeInstanceOf(Error);
    expect(result.current.error?.message).toContain('not while impersonating');
  });

  it('nothing polls', async () => {
    vi.useFakeTimers();
    const fetchMock = mockApi({
      'GET /api/domains': () => json([domain('a.example.org')]),
      'GET /api/domains/providers': () => json({ providers: PROVIDERS }),
      'GET /api/domains/a.example.org/dns': () => json(PLAN),
      'GET /api/settings/local-networks': () => json(NETS),
      'POST /api/settings/local-networks/check': () => json({ notes: [] }),
    });
    const { wrapper } = setup();
    const { result } = renderHook(
      () => ({
        domains: useDomains(),
        providers: useDNSProviders(),
        plan: useDNSPlan('a.example.org', 0),
        nets: useLocalNetworks(),
        check: useLocalNetsCheck(['192.168.0.0/16']),
      }),
      { wrapper }
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(result.current.providers.data).toEqual(PROVIDERS);
    expect(result.current.nets.data).toEqual(NETS);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it('invalidateNetwork refreshes domains, plans, local networks, VPN and the counts', async () => {
    const fetchMock = mockApi({
      'GET /api/domains': () => json([domain('a.example.org')]),
      'GET /api/domains/providers': () => json({ providers: PROVIDERS }),
      'GET /api/domains/a.example.org/dns': () => json(PLAN),
      'GET /api/settings/local-networks': () => json(NETS),
      'GET /api/nav-counts': () => json(NAV),
    });
    const { client, wrapper } = setup();
    renderHook(
      () => {
        useDomains();
        useDNSProviders();
        useDNSPlan('a.example.org', 0);
        useLocalNetworks();
      },
      { wrapper }
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    const spy = vi.spyOn(client, 'invalidateQueries');
    await act(async () => {
      await invalidateNetwork(client);
    });
    const keys = spy.mock.calls.map(([f]) => JSON.stringify((f as { queryKey: unknown }).queryKey)).sort();
    expect(keys).toEqual(['["dns"]', '["domains"]', '["local-networks"]', '["nav-counts"]', '["vpn"]'].sort());
    // The domains list key sits under ['domains'] (apart from the instance page's array-shaped read).
    expect(DOMAINS_KEY[0]).toBe('domains');
  });
});
