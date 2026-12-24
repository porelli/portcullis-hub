/**
 * Plan 6 Task 8: useGrantCheck(draft): the server's check of a draft
 * grant, debounced, keyed by a sequence number (Review Focus 3): an answer
 * for an older draft is dropped; pending or failed is {pending: true}.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { json, mockApi, newQueryClient } from '../../../../packages/ui/test/session-fixture';
import { useGrantCheck, type GrantCheckState, type GrantDraft } from './use-grant-check';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const draft = (over: Partial<GrantDraft> = {}): GrantDraft => ({
  group: 'devs',
  host_group: 'web',
  accounts: ['{username}'],
  sudo: 'none',
  ttl_hours: 0,
  port_forwarding: false,
  agent_forwarding: false,
  ...over,
});

function Probe({ d, onState }: { d: GrantDraft | null; onState: (s: GrantCheckState) => void }) {
  onState(useGrantCheck(d).state);
  return null;
}

function mount(d: GrantDraft | null) {
  const out: { current: GrantCheckState | null } = { current: null };
  const onState = (s: GrantCheckState) => {
    out.current = s;
  };
  const client = newQueryClient();
  const r = render(
    <QueryClientProvider client={client}>
      <Probe d={d} onState={onState} />
    </QueryClientProvider>
  );
  const rerender = (n: GrantDraft | null) =>
    r.rerender(
      <QueryClientProvider client={client}>
        <Probe d={n} onState={onState} />
      </QueryClientProvider>
    );
  return { out, rerender };
}

describe('useGrantCheck', () => {
  it('debounced: pending, then the answer for this draft', async () => {
    const bodies: unknown[] = [];
    mockApi({
      'POST /api/ssh/grants/check': async (req) => {
        bodies.push(await req.json());
        return json({ privileged: true, why: 'full sudo', confirm_required: true, fresh_required: true });
      },
    });
    const { out } = mount(draft({ sudo: 'full' }));
    expect(out.current).toEqual({ pending: true });
    expect(bodies).toEqual([]);
    await waitFor(() => expect(out.current?.pending).toBe(false));
    expect(out.current).toEqual({
      pending: false,
      privileged: true,
      why: 'full sudo',
      confirm_required: true,
      fresh_required: true,
    });
    expect(bodies).toEqual([draft({ sudo: 'full' })]);
  });

  it('a stale answer is dropped; a failure or a malformed answer stays pending', async () => {
    let release!: () => void;
    const first = new Promise<void>((r) => (release = r));
    let n = 0;
    mockApi({
      'POST /api/ssh/grants/check': async () => {
        n++;
        if (n === 1) {
          await first;
          return json({ privileged: false, confirm_required: false, fresh_required: false });
        }
        if (n === 2) return new Response('ssh: no group devs2', { status: 400, headers: { 'Content-Type': 'text/plain' } });
        return json({ privileged: false });
      },
    });
    const { out, rerender } = mount(draft());
    await waitFor(() => expect(n).toBe(1));
    rerender(draft({ group: 'devs2' }));
    await act(async () => release());
    expect(out.current?.pending).toBe(true);
    await waitFor(() => expect(n).toBe(2));
    await waitFor(() => expect(out.current).toEqual({ pending: true, error: 'ssh: no group devs2' }));
    rerender(draft({ group: 'devs3' }));
    await waitFor(() => expect(n).toBe(3));
    await new Promise((r) => setTimeout(r, 50));
    expect(out.current?.pending).toBe(true);
  });

  it('no group or host group: no request, pending', async () => {
    const fetch = mockApi({});
    const { out } = mount(draft({ group: '' }));
    await new Promise((r) => setTimeout(r, 400));
    expect(out.current).toEqual({ pending: true });
    expect(fetch).not.toHaveBeenCalled();
  });
});
