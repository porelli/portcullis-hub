import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  useApplyFix,
  useDismiss,
  useDoctorReport,
  useFolderNames,
  useMute,
  usePreviewFix,
  useScan,
  useUnmute,
} from '../lib/doctor/queries';
import { json, mockApi } from '../../../packages/ui/test/session-fixture';

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client }, children);
  return { client, wrapper };
}

const ACC = { op_id: 'o1', op: 'doctor_scan', instance: '_doctor', poll: '/api/doctor/op' };
const PLAN = { fp: 'f1', fix_kind: 'rebind_port', lines: ['x'], plan_hash: 'h', touches_data: false };
const empty = () => new Response(null, { status: 204 });

describe('doctor queries', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('the report has a 10 s staleTime and the folder names map ids', async () => {
    mockApi({
      'GET /api/doctor': () => json({ findings: [], counts: {}, muted: 0, scans: [] }),
      'GET /api/folders': () => json({ folders: [{ id: 'photos', name: 'Family photos' }] }),
    });
    const { client, wrapper } = setup();
    const { result } = renderHook(() => ({ r: useDoctorReport(), names: useFolderNames() }), { wrapper });
    await waitFor(() => expect(result.current.r.isSuccess).toBe(true));
    await waitFor(() => expect(result.current.names).toEqual({ photos: 'Family photos' }));
    expect(client.getQueryCache().find({ queryKey: ['doctor'] })?.options).toMatchObject({ staleTime: 10000 });
  });

  it('every write sends JSON and reads the report and nav counts again, done or failed', async () => {
    const sent: { key: string; body: unknown; type: string | null }[] = [];
    const fail = new Set<string>();
    const answer: Record<string, () => Response> = {
      'POST /api/doctor/findings/f1/preview': () => json(PLAN),
      'POST /api/doctor/findings/f1/apply': () => json(ACC, 202),
      'POST /api/doctor/findings/f1/mute': empty,
      'DELETE /api/doctor/findings/f1/mute': empty,
      'POST /api/instances/immich/ai/dismiss': () => json({ status: 'ok', instance: 'immich', user: 'bob' }),
      'POST /api/doctor/scan': () => json(ACC, 202),
    };
    const routes: Record<string, (r: Request) => Promise<Response>> = {};
    for (const [key, ok] of Object.entries(answer)) {
      routes[key] = async (r: Request) => {
        const text = await r.text();
        sent.push({ key, body: text ? JSON.parse(text) : undefined, type: r.headers.get('content-type') });
        return fail.has(key) ? json({ error: 'changed since' }, 409) : ok();
      };
    }
    mockApi(routes);
    const { client, wrapper } = setup();
    const spy = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(
      () => ({
        preview: usePreviewFix(),
        apply: useApplyFix(),
        mute: useMute(),
        unmute: useUnmute(),
        dismiss: useDismiss(),
        scan: useScan(),
      }),
      { wrapper }
    );
    const calls: [string, () => Promise<unknown>][] = [
      ['POST /api/doctor/findings/f1/preview', () => result.current.preview.mutateAsync({ fp: 'f1', params: { fix: 'rebind_port' } })],
      ['POST /api/doctor/findings/f1/apply', () => result.current.apply.mutateAsync({ fp: 'f1', plan_hash: 'h', params: { fix: 'rebind_port' } })],
      ['POST /api/doctor/findings/f1/mute', () => result.current.mute.mutateAsync({ fp: 'f1', reason: 'known', token: 't' })],
      ['DELETE /api/doctor/findings/f1/mute', () => result.current.unmute.mutateAsync('f1')],
      ['POST /api/instances/immich/ai/dismiss', () => result.current.dismiss.mutateAsync({ instance: 'immich', user: 'bob', companion: 'c' })],
      ['POST /api/doctor/scan', () => result.current.scan.mutateAsync()],
    ];

    for (const failing of [false, true]) {
      for (const [key, run] of calls) {
        if (failing) fail.add(key);
        spy.mockClear();
        await act(async () => {
          if (failing) await expect(run()).rejects.toMatchObject({ status: 409 });
          else await run();
        });
        const keys = spy.mock.calls.map(([f]) => JSON.stringify(f?.queryKey));
        expect(keys, key).toEqual(expect.arrayContaining(['["doctor"]', '["nav-counts"]']));
      }
    }

    const first = (key: string) => sent.find((s) => s.key === key)!;
    expect(first('POST /api/doctor/findings/f1/preview').body).toEqual({ params: { fix: 'rebind_port' } });
    expect(first('POST /api/doctor/findings/f1/apply').body).toEqual({ plan_hash: 'h', params: { fix: 'rebind_port' } });
    expect(first('POST /api/doctor/findings/f1/mute').body).toEqual({ reason: 'known', token: 't' });
    expect(first('DELETE /api/doctor/findings/f1/mute').body).toBeUndefined();
    expect(first('POST /api/instances/immich/ai/dismiss').body).toEqual({ user: 'bob', companion: 'c' });
    expect(first('POST /api/doctor/scan').body).toEqual({});
    for (const s of sent) if (s.body !== undefined) expect(s.type, s.key).toContain('application/json');
  });
});
