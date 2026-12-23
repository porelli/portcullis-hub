import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { screen, cleanup } from '@testing-library/react';
import type { OpRecord } from '@portcullis/api';
import { OpThen } from './op-then';
import { SETUP_OP_ID, setupPortFailed } from './test-fixtures';
import { json, makeSession, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const restarting: OpRecord = {
  op: 'restart',
  op_id: 'aaaa000011112222',
  at: setupPortFailed().at,
  ok: false,
  running: true,
  stoppable: true,
  steps: [{ key: 'down', label: 'Stopping the app', state: 'running' }],
};

/** GET …/op (no op_id): the instance's current record, one per read. */
function serve(current: OpRecord[] | 'missing') {
  let i = 0;
  const reads: string[] = [];
  mockApi({
    'GET /api/session': () => json(makeSession()),
    'GET /api/instances/nextcloud-family/op': (req) => {
      reads.push(new URL(req.url).search);
      if (current === 'missing') return json({ error: 'no operation' }, 404);
      return json(current[Math.min(i++, current.length - 1)]);
    },
  });
  return reads;
}

const then = () => document.querySelector('[data-opp-then]');

describe('<OpThen>', () => {
  it('then: a newer op shows after 2 s and opens it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const reads = serve([restarting]);
    const onShow = vi.fn();
    renderWithSession(<OpThen instance="nextcloud-family" record={setupPortFailed()} onShow={onShow} />);
    await act(() => vi.advanceTimersByTimeAsync(1900));
    expect(reads).toEqual([]);
    expect(then()).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(reads).toEqual(['']);
    await vi.waitFor(() => expect(then()).toBeTruthy());
    const line = then()!.closest('[data-opp-then-line]')!;
    expect(line).toHaveTextContent('then: Restarting (running) show');
    // Still checked every 2 s while it shows.
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(reads.length).toBe(2);
    screen.getByRole('button', { name: 'show' }).click();
    expect(onShow).toHaveBeenCalledWith('aaaa000011112222');
  });

  it('the same op, or none, shows nothing', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const reads = serve([{ ...setupPortFailed(), op_id: SETUP_OP_ID }]);
    renderWithSession(<OpThen instance="nextcloud-family" record={setupPortFailed()} onShow={() => {}} />);
    await act(() => vi.advanceTimersByTimeAsync(2100));
    expect(reads.length).toBe(1);
    expect(then()).toBeNull();
    cleanup();
    serve('missing');
    renderWithSession(<OpThen instance="nextcloud-family" record={setupPortFailed()} onShow={() => {}} />);
    await act(() => vi.advanceTimersByTimeAsync(2100));
    expect(then()).toBeNull();
  });

  it('a running op never checks', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const reads = serve([restarting]);
    renderWithSession(<OpThen instance="nextcloud-family" record={{ ...setupPortFailed(), running: true }} onShow={() => {}} />);
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(reads).toEqual([]);
  });
});
