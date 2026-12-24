import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act } from 'react';
import { screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { OpRecord } from '@portcullis/api';
import { opClock } from '../../lib/updates/format';
import { OpProgressSheet } from './op-progress-sheet';
import { OP_ID, failed, failedAfterSwitch, running, stopped, setupPortFailed } from './test-fixtures';
import {
  IMPERSONATING,
  json,
  makeSession,
  mockApi,
  renderWithSession,
} from '../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

/** Stub matchMedia so `(min-width: 768px)` reports `wide`. */
function stubWide(wide: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('min-width: 768px') ? wide : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

beforeEach(() => stubWide(true));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const OP_PATH = 'GET /api/instances/firefly-iii/op';
const STOP_PATH = 'POST /api/instances/firefly-iii/op/stop';

/**
 * Serves the session and the op record: each GET answers the next record
 * of `records` (the last one repeats). Returns the fetch mock and the
 * Stop request bodies.
 */
function serve(records: OpRecord[], opts: { stop?: OpRecord; stopStatus?: number; impersonating?: boolean } = {}) {
  let i = 0;
  const stopBodies: unknown[] = [];
  const fetchMock = mockApi({
    'GET /api/session': () =>
      json(makeSession(opts.impersonating ? { impersonation: IMPERSONATING } : {})),
    [OP_PATH]: (req) => {
      expect(new URL(req.url).searchParams.get('op_id')).toBe(OP_ID);
      const r = records[Math.min(i, records.length - 1)]!;
      i++;
      return json(r);
    },
    [STOP_PATH]: async (req) => {
      stopBodies.push(await req.json());
      return json(opts.stop ?? running({ stopping: true }), opts.stopStatus ?? 202);
    },
  });
  const opCalls = () => fetchMock.mock.calls.filter(([r]) => `${r.method} ${new URL(r.url).pathname}` === OP_PATH).length;
  return { fetchMock, stopBodies, opCalls };
}

function renderSheet(onClose = () => {}) {
  return renderWithSession(<OpProgressSheet instance="firefly-iii" opId={OP_ID} onClose={onClose} />);
}

const stopButton = () => document.querySelector<HTMLButtonElement>('[data-opp-stop]');
const liveRegion = () => document.querySelector('[aria-live="polite"]')!;

describe('opClock', () => {
  it('HH:MM on the local clock today, with the date on another day', () => {
    const now = new Date(2026, 11, 22, 9, 0);
    expect(opClock(new Date(2026, 11, 22, 14, 5).toISOString(), now)).toBe('14:05');
    expect(opClock(new Date(2026, 11, 21, 3, 2).toISOString(), now)).toBe('Dec 21 03:02');
    expect(opClock(undefined, now)).toBe('');
    expect(opClock('not a time', now)).toBe('');
  });
});

describe('<OpProgressSheet>', () => {
  it('titles a running update and says it keeps going', async () => {
    serve([running()]);
    renderSheet();
    const dialog = await screen.findByRole('dialog', { name: 'Updating firefly-iii' });
    expect(dialog).toHaveAccessibleDescription(
      'Started by admin@example.org at 14:21 · you can close this, it keeps going'
    );
    // HH:MM is monospace.
    expect(screen.getByText('14:21').tagName).toBe('CODE');
    expect(stopButton()).toHaveTextContent('Stop');
    expect(document.querySelector('[data-opp-close]')).toHaveTextContent('Close');
  });

  it('the scrolling steps are a named region the keyboard can reach', async () => {
    serve([running()]);
    renderSheet();
    const body = await screen.findByRole('region', { name: 'Steps' });
    expect(body).toHaveAttribute('tabindex', '0');
    expect(body.className).toMatch(/overflow-y-auto/);
    await waitFor(() => expect(body).toHaveTextContent('Downloading the new images'));
  });

  it('is a right sheet from md up and a bottom sheet below', async () => {
    serve([running()]);
    stubWide(false);
    renderSheet();
    const dialog = await screen.findByRole('dialog', { name: 'Updating firefly-iii' });
    expect(dialog.className).toMatch(/bottom-0/);
    cleanup();
    stubWide(true);
    renderSheet();
    const wide = await screen.findByRole('dialog', { name: 'Updating firefly-iii' });
    expect(wide.className).toMatch(/right-0/);
  });

  it('names the maintenance window, and the end once ended', async () => {
    serve([failedAfterSwitch()]);
    renderSheet();
    const dialog = await screen.findByRole('dialog', { name: 'Updating firefly-iii failed' });
    expect(dialog).toHaveAccessibleDescription('Started by the maintenance window at 03:02 · ended at 03:12');
    expect(stopButton()).toBeNull();
  });

  it('after a Stop: who stopped it and that the previous version is back', async () => {
    serve([stopped()]);
    renderSheet();
    const dialog = await screen.findByRole('dialog', { name: 'firefly-iii was not updated' });
    expect(dialog).toHaveAccessibleDescription('Stopped by admin@example.org at 14:23 · the previous version is back');
  });

  it('Stop asks inline, Keep going is focused, Yes stop posts op_id', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm');
    const { stopBodies } = serve([running()]);
    renderSheet();
    await screen.findByRole('dialog', { name: 'Updating firefly-iii' });
    const user = userEvent.setup();

    await user.click(stopButton()!);
    const q = document.getElementById('opp-confirm-q')!;
    expect(q.tagName).toBe('P');
    expect(q).toHaveTextContent('Stop updating firefly-iii and undo what it did?');
    const keep = document.querySelector<HTMLButtonElement>('[data-opp-stop-cancel]')!;
    expect(keep).toHaveTextContent('Keep going');
    expect(keep).toHaveFocus();
    expect(stopButton()).toBeNull();

    // Keep going puts the footer back, nothing is sent.
    await user.click(keep);
    expect(document.getElementById('opp-confirm-q')).toBeNull();
    expect(stopButton()).toHaveFocus();
    expect(stopBodies).toEqual([]);

    await user.click(stopButton()!);
    const go = document.querySelector<HTMLButtonElement>('[data-opp-stop-go]')!;
    expect(go).toHaveTextContent('Yes, stop');
    expect(go).toHaveAttribute('aria-describedby', 'opp-confirm-q');
    expect(go).toHaveAccessibleDescription('Stop updating firefly-iii and undo what it did?');
    await user.click(go);
    await waitFor(() => expect(stopBodies).toEqual([{ op_id: OP_ID }]));
    // The 202's record is stopping.
    expect(await screen.findByRole('dialog', { name: 'Stopping firefly-iii — undoing' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Stopping…' })).toBeDisabled();
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it('a refused Stop says why', async () => {
    serve([running()], { stop: running({ point_of_no_return: true }), stopStatus: 409 });
    renderSheet();
    await screen.findByRole('dialog', { name: 'Updating firefly-iii' });
    const user = userEvent.setup();
    await user.click(stopButton()!);
    await user.click(document.querySelector<HTMLButtonElement>('[data-opp-stop-go]')!);
    expect(await screen.findByRole('status')).toHaveTextContent('Stop refused: the operation is past the point of no return.');
  });

  it('Stop is hidden past the point of no return', async () => {
    serve([running({ point_of_no_return: true })]);
    renderSheet();
    await screen.findByRole('dialog', { name: 'Updating firefly-iii' });
    expect(stopButton()).toBeNull();
    expect(screen.getByText('past the point of no return — finishing')).toBeVisible();
    expect(document.querySelector('[data-opp-close]')).toBeTruthy();
  });

  it('Stop is hidden when the op is not stoppable', async () => {
    serve([running({ stoppable: false })]);
    renderSheet();
    await screen.findByRole('dialog', { name: 'Updating firefly-iii' });
    expect(stopButton()).toBeNull();
  });

  it('Stop is read-only while impersonating', async () => {
    serve([running()], { impersonating: true });
    renderSheet();
    await screen.findByRole('dialog', { name: 'Updating firefly-iii' });
    expect(stopButton()).toBeDisabled();
    expect(stopButton()).toHaveAttribute('title', 'Read-only while impersonating');
  });

  it('Close closes', async () => {
    serve([running()]);
    const onClose = vi.fn();
    renderSheet(onClose);
    await screen.findByRole('dialog', { name: 'Updating firefly-iii' });
    await userEvent.click(document.querySelector<HTMLButtonElement>('[data-opp-close]')!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('polls at 1000 ms while open and running, not once ended', async () => {
    vi.useFakeTimers();
    const { opCalls } = serve([running(), running(), failed()]);
    renderSheet();
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(opCalls()).toBe(1);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(opCalls()).toBe(2);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(opCalls()).toBe(3);
    expect(screen.getByRole('dialog', { name: 'Updating firefly-iii failed' })).toBeTruthy();
    // Ended: no more polls.
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(opCalls()).toBe(3);
  });

  it('announces once on running → failed', async () => {
    vi.useFakeTimers();
    serve([running(), running(), failed()]);
    renderSheet();
    const seen: string[] = [];
    const note = () => {
      const t = liveRegion().textContent ?? '';
      if (seen[seen.length - 1] !== t) seen.push(t);
    };
    await act(() => vi.advanceTimersByTimeAsync(10));
    note();
    await act(() => vi.advanceTimersByTimeAsync(1000));
    note();
    await act(() => vi.advanceTimersByTimeAsync(1000));
    note();
    await act(() => vi.advanceTimersByTimeAsync(1000));
    note();
    expect(seen).toEqual(['', 'Updating firefly-iii failed']);
  });

  it('opp ids and hooks are on the sheet', async () => {
    serve([running()]);
    renderSheet();
    const dialog = await screen.findByRole('dialog', { name: 'Updating firefly-iii' });
    expect(dialog.id).toBe('op-panel');
    const title = document.getElementById('opp-title')!;
    expect(dialog).toContainElement(title);
    expect(title).toHaveTextContent('Updating firefly-iii');
    expect(document.getElementById('opp-sub')).toHaveTextContent('Started by admin@example.org at 14:21');
    expect(dialog).toContainElement(document.getElementById('opp-live'));
    expect(document.getElementById('opp-live')).toHaveAttribute('aria-live', 'polite');
    const body = document.getElementById('opp-body')!;
    await waitFor(() => expect(body).toHaveTextContent('Downloading the new images'));
    const actions = document.getElementById('opp-actions')!;
    expect(actions).toContainElement(document.querySelector('[data-opp-close]'));
    expect(actions).toContainElement(document.querySelector('[data-opp-stop]'));
    // The Stop confirm's hooks (Plan 2) stay.
    await userEvent.click(stopButton()!);
    expect(actions).toContainElement(document.getElementById('opp-confirm-q'));
    expect(actions).toContainElement(document.querySelector('[data-opp-stop-cancel]'));
    expect(actions).toContainElement(document.querySelector('[data-opp-stop-go]'));
  });

  it('record gone and another op id texts', async () => {
    // Rotated away while the sheet is open: the last record, then 404.
    let n = 0;
    mockApi({
      'GET /api/session': () => json(makeSession()),
      [OP_PATH]: () => (n++ === 0 ? json(running()) : json({ error: 'no such operation' }, 404)),
    });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderSheet();
    await screen.findByRole('dialog', { name: 'Updating firefly-iii' });
    expect(stopButton()).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(1100));
    expect(
      await screen.findByRole('dialog', { name: 'Updating firefly-iii — its record is no longer kept' })
    ).toBeTruthy();
    expect(document.getElementById('opp-body')).toHaveTextContent(
      "The Hub no longer keeps this operation's record (it keeps the last 20 per app): its outcome can't be read. Check the app to see where it stands."
    );
    expect(stopButton()).toBeNull();
    vi.useRealTimers();
    cleanup();

    // The Hub answers another operation's record.
    serve([{ ...running(), op_id: 'another0000000000' }]);
    renderSheet();
    await waitFor(() =>
      expect(document.getElementById('opp-sub')).toHaveTextContent(
        "The record can't be read right now: the Hub answered another operation."
      )
    );
    expect(document.getElementById('opp-title')).toHaveTextContent('firefly-iii');
    expect(document.getElementById('opp-body')).not.toHaveTextContent('Downloading the new images');
    expect(stopButton()).toBeNull();
  });

  it('an interrupted or undo-failed op offers Stop / Stop again', async () => {
    serve([{ ...failed(), interrupted: true, stoppable: true }]);
    renderSheet();
    await screen.findByRole('dialog', { name: 'Updating firefly-iii was interrupted' });
    expect(stopButton()).toHaveTextContent('Stop');
    cleanup();
    serve([{ ...stopped(), error: 'undo: restore failed', stoppable: true }]);
    renderSheet();
    await screen.findByRole('dialog', { name: 'Stopping firefly-iii — the undo failed' });
    expect(stopButton()).toHaveTextContent('Stop again');
  });

  it('a hint with an action gets Open Settings in the sheet', async () => {
    serve([{ ...setupPortFailed(), op_id: OP_ID }]);
    renderSheet();
    await screen.findByRole('dialog', { name: 'Setting up firefly-iii failed' });
    expect(document.querySelector('[data-open-ports="firefly-iii"]')).toHaveTextContent('Open Settings');
  });

  it('passes axe (running, the inline confirm, failed)', async () => {
    serve([running()]);
    const { baseElement } = renderSheet();
    await screen.findByRole('dialog', { name: 'Updating firefly-iii' });
    const rules = { rules: { 'color-contrast': { enabled: false } } };
    expect((await axe(baseElement, rules)).violations).toEqual([]);
    await userEvent.click(stopButton()!);
    expect((await axe(baseElement, rules)).violations).toEqual([]);
    cleanup();
    serve([failedAfterSwitch()]);
    const second = renderSheet();
    await screen.findByRole('dialog', { name: 'Updating firefly-iii failed' });
    expect((await axe(second.baseElement, rules)).violations).toEqual([]);
  });

  it('opens _usage and its Stop posts the storage stop', async () => {
    const stopBodies: unknown[] = [];
    const fetchMock = mockApi({
      'GET /api/session': () => json(makeSession()),
      'GET /api/usage/storage/op': () =>
        json({
          op: 'measure_storage',
          op_id: 'measure001',
          at: new Date().toISOString(),
          ok: false,
          running: true,
          stoppable: true,
          actor: 'admin@example.org',
          steps: [
            { key: 'scan', label: 'Scanning storage', state: 'running', started_at: new Date().toISOString() },
          ],
        }),
      'POST /api/usage/storage/op/stop': async (req) => {
        stopBodies.push(await req.json());
        return json(
          {
            op: 'measure_storage',
            op_id: 'measure001',
            at: new Date().toISOString(),
            ok: false,
            running: true,
            stopping: true,
            stoppable: false,
            actor: 'admin@example.org',
            steps: [],
          },
          202
        );
      },
    });

    renderWithSession(<OpProgressSheet instance="_usage" opId="measure001" onClose={() => {}} />);
    await screen.findByRole('dialog', { name: /storage/i });
    const user = userEvent.setup();
    await user.click(stopButton()!);
    await user.click(document.querySelector<HTMLButtonElement>('[data-opp-stop-go]')!);
    await waitFor(() => expect(stopBodies).toEqual([{ op_id: 'measure001' }]));

    // Verify it called the storage stop endpoint, not the instance endpoint
    const stopCalls = fetchMock.mock.calls.filter(
      ([r]) => r.method === 'POST' && new URL(r.url).pathname === '/api/usage/storage/op/stop'
    );
    expect(stopCalls.length).toBe(1);

    // Verify it never called the instance stop endpoint
    const instanceStopCalls = fetchMock.mock.calls.filter(
      ([r]) => r.method === 'POST' && new URL(r.url).pathname === '/api/instances/_usage/op/stop'
    );
    expect(instanceStopCalls.length).toBe(0);
  });
});
