/**
 * Plan 7a Task 2: Settings → Sign-in's reads, the template preview
 * (debounced, sequence-keyed: Review Focus 1) and afterChange (the view,
 * the notes and the Settings counts after every write).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { RuleNode, SignInChange, SignInView, TemplatePreview } from '@portcullis/api';
import {
  IMPERSONATIONS_KEY,
  NOTES_KEY,
  PREVIEW_MS,
  SIGNIN_KEY,
  afterChange,
  setSignInNotes,
  useImpersonations,
  usePreview,
  useSignIn,
  useSignInNotes,
  type PreviewDraft,
} from '../lib/hub-settings/signin/queries';
import { NAV_COUNTS_KEY } from '../lib/nav/queries';
import { json, mockApi } from '../../../packages/ui/test/session-fixture';

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client }, children);
  return { client, wrapper };
}

const VIEW = { methods: [], templates: [], default: 'strong', people_total: 3 } as unknown as SignInView;

const answer = (tenths: number): TemplatePreview => ({
  sentence: `score ${tenths}`,
  score: { tenths, reason: '' },
  affected: [],
  unusable: [],
  groups: [],
  code_only: [],
});

const rule = (...items: string[]): RuleNode => ({ op: 'any', items });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('sign-in queries', () => {
  it('the preview waits 300 ms and drops an older answer', async () => {
    vi.useFakeTimers();
    expect(PREVIEW_MS).toBe(300);
    const bodies: unknown[] = [];
    const held: Array<(r: Response) => void> = [];
    mockApi({
      'POST /api/signin/templates/preview': async (req) => {
        bodies.push(await req.json());
        return new Promise<Response>((resolve) => held.push(resolve));
      },
    });
    const { wrapper } = setup();
    const { result, rerender } = renderHook((d: PreviewDraft | null) => usePreview(d), {
      wrapper,
      initialProps: { name: ' Engineering ', rule: rule('family:passkey') } as PreviewDraft | null,
    });
    expect(result.current).toEqual({ pending: true });
    await act(() => vi.advanceTimersByTimeAsync(PREVIEW_MS - 1));
    expect(bodies).toEqual([]);
    expect(result.current.pending).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(bodies).toEqual([{ name: 'Engineering', rule: rule('family:passkey') }]);

    // A new draft within the first's flight: its own request, 300 ms after its edit.
    rerender({ id: 'eng', name: 'Engineering', rule: rule('family:passkey', 'security_key') });
    expect(result.current.pending).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(PREVIEW_MS));
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).toEqual({ id: 'eng', name: 'Engineering', rule: rule('family:passkey', 'security_key') });

    // The second answers first, then the first: only the second counts.
    await act(async () => {
      held[1]!(json(answer(35)));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current).toEqual({ pending: false, preview: answer(35) });
    await act(async () => {
      held[0]!(json(answer(20)));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current).toEqual({ pending: false, preview: answer(35) });

    // Edits faster than 300 ms send only the last one; an empty name is left out.
    rerender({ name: '', rule: rule('password') });
    await act(() => vi.advanceTimersByTimeAsync(100));
    rerender({ name: '', rule: rule('totp') });
    await act(() => vi.advanceTimersByTimeAsync(100));
    rerender({ name: '', rule: rule('yubikey_cert') });
    expect(result.current.preview).toBeUndefined();
    await act(() => vi.advanceTimersByTimeAsync(PREVIEW_MS));
    expect(bodies.slice(2)).toEqual([{ rule: rule('yubikey_cert') }]);

    // A failed preview: its text, not pending, no preview.
    await act(async () => {
      held[2]!(new Response('sign-in: the rule is empty', { status: 400, headers: { 'Content-Type': 'text/plain' } }));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current).toEqual({ pending: false, error: 'sign-in: the rule is empty' });

    // No draft: nothing asked, nothing pending.
    rerender(null);
    await act(() => vi.advanceTimersByTimeAsync(PREVIEW_MS * 2));
    expect(bodies).toHaveLength(3);
    expect(result.current).toEqual({ pending: false });
  });

  it('a new view runs the preview again; nothing is cached', async () => {
    let n = 0;
    mockApi({
      'POST /api/signin/templates/preview': () => json(answer(++n * 10)),
    });
    const { client, wrapper } = setup();
    const { result, unmount } = renderHook(() => usePreview({ name: 'T', rule: rule('password') }), { wrapper });
    await waitFor(() => expect(result.current.preview?.score.tenths).toBe(10));
    // A method switched elsewhere: a new ['signin'] view, the same draft previewed again.
    act(() => {
      client.setQueryData(SIGNIN_KEY, VIEW);
    });
    await waitFor(() => expect(result.current.preview?.score.tenths).toBe(20));
    unmount();
    await waitFor(() => expect(client.getQueryCache().findAll({ queryKey: ['signin-preview'] })).toHaveLength(0));
  });

  it('the reads, their keys; neither polls', async () => {
    mockApi({
      'GET /api/signin': () => json(VIEW),
      'GET /api/impersonations': () => new Response('nope', { status: 503, headers: { 'Content-Type': 'text/plain' } }),
    });
    const { client, wrapper } = setup();
    const { result } = renderHook(() => ({ view: useSignIn(), imp: useImpersonations() }), { wrapper });
    await waitFor(() => expect(result.current.view.isSuccess).toBe(true));
    await waitFor(() => expect(result.current.imp.isError).toBe(true));
    expect(result.current.view.data).toEqual(VIEW);
    expect(result.current.imp.error?.message).toBe('nope');
    expect(SIGNIN_KEY).toEqual(['signin']);
    expect(IMPERSONATIONS_KEY).toEqual(['impersonations']);
    for (const key of [SIGNIN_KEY, IMPERSONATIONS_KEY]) {
      const q = client.getQueryCache().find({ queryKey: key, exact: true });
      const opts = q?.observers[0]?.options as { refetchInterval?: unknown } | undefined;
      expect(opts?.refetchInterval ?? false).toBe(false);
    }
  });

  it('afterChange writes the view, keeps the notes and reads the counts again', async () => {
    const reads: string[] = [];
    mockApi({
      'GET /api/signin': () => {
        reads.push('signin');
        return json({ ...VIEW, default: 'standard' });
      },
      'GET /api/nav-counts': () => {
        reads.push('counts');
        return json({});
      },
    });
    const { client, wrapper } = setup();
    const { result } = renderHook(() => ({ view: useSignIn(), notes: useSignInNotes() }), { wrapper });
    await waitFor(() => expect(result.current.view.isSuccess).toBe(true));
    expect(result.current.notes).toEqual([]);
    const counts = vi.spyOn(client, 'invalidateQueries');

    // A change with its view: written as it came, no read.
    const ch: SignInChange = { view: { ...VIEW, default: 'strong' }, warnings: ['Immich warns'], restarts: ['immich', 'jellyfin'] };
    reads.length = 0;
    await act(() => afterChange(client, ch));
    expect(client.getQueryData(SIGNIN_KEY)).toEqual(ch.view);
    expect(client.getQueryData(NOTES_KEY)).toEqual(['Immich warns', 'Restarting to apply the change: immich, jellyfin']);
    await waitFor(() => expect(result.current.notes).toEqual(['Immich warns', 'Restarting to apply the change: immich, jellyfin']));
    expect(reads).not.toContain('signin');
    expect(counts.mock.calls.some(([f]) => JSON.stringify(f?.queryKey) === JSON.stringify(NAV_COUNTS_KEY))).toBe(true);

    // No change (a 204): the view read again, the notes cleared.
    counts.mockClear();
    await act(() => afterChange(client));
    await waitFor(() => expect((client.getQueryData(SIGNIN_KEY) as SignInView).default).toBe('standard'));
    expect(reads).toContain('signin');
    await waitFor(() => expect(result.current.notes).toEqual([]));
    expect(counts.mock.calls.some(([f]) => JSON.stringify(f?.queryKey) === JSON.stringify(NAV_COUNTS_KEY))).toBe(true);

    // A view-less change still carries its notes; a write elsewhere sets its own.
    await act(() => afterChange(client, { view: null, warnings: [], restarts: ['nextcloud'] }));
    await waitFor(() => expect(result.current.notes).toEqual(['Restarting to apply the change: nextcloud']));
    act(() => setSignInNotes(client, ['Limits saved.']));
    await waitFor(() => expect(result.current.notes).toEqual(['Limits saved.']));
    // Invalidating ['signin'] (Try again) never wipes the notes.
    await act(() => client.invalidateQueries({ queryKey: SIGNIN_KEY }));
    expect(client.getQueryData(NOTES_KEY)).toEqual(['Limits saved.']);
  });

  it('afterChange rejects when the view cannot be read again, and still reads the counts', async () => {
    mockApi({
      'GET /api/signin': () => new Response('down', { status: 503, headers: { 'Content-Type': 'text/plain' } }),
      'GET /api/nav-counts': () => json({}),
    });
    const { client, wrapper } = setup();
    renderHook(() => useSignIn(), { wrapper });
    await waitFor(() => expect(client.getQueryState(SIGNIN_KEY)?.status).toBe('error'));
    const counts = vi.spyOn(client, 'invalidateQueries');
    await expect(afterChange(client)).rejects.toThrow('down');
    expect(counts.mock.calls.some(([f]) => JSON.stringify(f?.queryKey) === JSON.stringify(NAV_COUNTS_KEY))).toBe(true);
  });
});
