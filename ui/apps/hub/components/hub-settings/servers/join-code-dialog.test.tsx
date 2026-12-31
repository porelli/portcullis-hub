/**
 * Plan 7f Task 6: <JoinCodeDialog id answer node onClose> (was
 * web/servers.js codeDialogHtml / openCodeDialog; TestJoinCodeDialogForgets
 * and the dialog half of TestClusterNodeAddDialog; Review Focus 1). The
 * join code is shown once: only in this dialog's React state; an outside
 * click keeps it; Done, Esc and pagehide close it and forget it; the
 * cluster one-liner never holds it; the enrolment op is polled every 2 s
 * only while it shows.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { OpRecord } from '@portcullis/api';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { CODE_USED, COPY_FAILED, JoinCodeDialog, type JoinAnswer } from './join-code-dialog';
import { renderServers, serveServers } from './test-helpers';

const CODE = 'pcj2.SECRET-JOIN-CODE';
const POLL = '/api/servers/n4/op?op_id=abc';
// 10:15 UTC = 11:15 in Rome (the Hub's zone), this year there (short() adds a year otherwise):
// Rome's year, not UTC's, which is still the old one from 23:00Z on 31 Dec.
const ROME_YEAR = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', year: 'numeric' }).format(new Date());
const EXPIRES = ROME_YEAR + '-11-16T10:15:00Z';

const WORKER: JoinAnswer = { code: CODE, expires_at: EXPIRES, op_id: 'abc', op: 'server_enrol', poll: '/api/servers/lab/op?op_id=abc' };
const NODE: JoinAnswer = {
  code: CODE,
  expires_at: EXPIRES,
  op_id: 'abc',
  op: 'node_join',
  poll: POLL,
  role: 'server',
  notice: 'Joining as a server gives this machine full control of the cluster (cluster-admin).',
  warnings: ["an even number of servers doesn't add failure tolerance", '<img src=x onerror=alert(1)>'],
  command: 'curl -fsSL https://example.org/node/join.sh | sudo sh',
};

beforeEach(() => {
  stubWide(true);
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The section side: the answer in state until the dialog says it closed. */
function Page({
  answer,
  node = false,
  onClosed,
  onUsed,
}: {
  answer: JoinAnswer;
  node?: boolean;
  onClosed?: () => void;
  onUsed?: () => void;
}) {
  const [held, setHeld] = React.useState<JoinAnswer | null>(answer);
  return (
    <div>
      <button type="button">Outside</button>
      {held && (
        <JoinCodeDialog
          id={node ? 'n4' : 'lab'}
          answer={held}
          node={node}
          onClose={() => {
            setHeld(null);
            onClosed?.();
          }}
          onUsed={onUsed}
        />
      )}
    </div>
  );
}

const box = () => document.querySelector<HTMLElement>('[data-srv-code-dialog]');

function domHoldsCode(): boolean {
  if ((document.documentElement.outerHTML || '').includes(CODE)) return true;
  for (const el of Array.from(document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea'))) {
    if (el.value.includes(CODE)) return true;
  }
  return false;
}

function nothingStored() {
  for (const s of [localStorage, sessionStorage]) {
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i) || '';
      expect(k + (s.getItem(k) || '')).not.toContain(CODE);
    }
  }
  expect(location.href).not.toContain(CODE);
}

function cacheHoldsCode(client: import('@tanstack/react-query').QueryClient): boolean {
  return JSON.stringify([
    client
      .getQueryCache()
      .getAll()
      .map((q) => [q.queryKey, q.state.data]),
    client
      .getMutationCache()
      .getAll()
      .map((m) => [m.state.data, m.state.variables]),
  ]).includes(CODE);
}

function rec(running: boolean): OpRecord {
  return {
    op_id: 'abc',
    op: 'node_join',
    ok: !running,
    running,
    steps: [
      { key: 'issued', label: 'Code issued', state: 'done' },
      { key: 'enrolled', label: 'Waiting for the machine to join', state: running ? 'running' : 'done' },
    ],
  } as unknown as OpRecord;
}

describe('<JoinCodeDialog>', () => {
  it('shown once and forgotten', async () => {
    const writeText = vi.fn<(t: string) => Promise<void>>(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const logs = [vi.spyOn(console, 'log'), vi.spyOn(console, 'info'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'error')];
    const sent = serveServers();
    const onClosed = vi.fn();
    const { baseElement, client } = renderServers(<Page answer={WORKER} onClosed={onClosed} />);
    const dialog = await screen.findByRole('dialog', { name: 'Join code for lab' });
    expect(box()).not.toBeNull();
    expect(dialog.querySelector('#srv-code-title')?.textContent).toBe('Join code for lab');
    expect(dialog.textContent).toContain('On the new server, in its Portcullis checkout, run:');
    expect(dialog.querySelector('[data-srv-cmd]')?.textContent).toBe('./portcullis worker join');
    expect(dialog.textContent).toContain(
      'and paste this code when it asks. It works once, until 16 Nov, 11:15. It’s shown only here: closing this box forgets it.'
    );
    expect(dialog.querySelector('[data-srv-code]')?.textContent).toBe(CODE);
    expect(dialog.querySelector('[data-srv-code-act="copy"]')?.textContent).toContain('Copy code');
    expect(dialog.querySelector('[data-srv-code-act="close"]')?.textContent).toBe('Done');
    // A worker has no progress panel, notice or warnings; nothing polled.
    expect(dialog.querySelector('[data-srv-progress]')).toBeNull();
    expect(dialog.querySelector('[data-srv-notice]')).toBeNull();
    expect(sent.filter((s) => s.path.includes('/op'))).toEqual([]);
    nothingStored();
    expect(cacheHoldsCode(client)).toBe(false);
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);

    // Copy copies the exact code; the toast never holds it.
    fireEvent.click(dialog.querySelector('[data-srv-code-act="copy"]')!);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(CODE));
    expect(await screen.findByText('Code copied.')).toBeTruthy();
    // The inline Copy beside the command copies the command.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Copy the command' }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith('./portcullis worker join'));

    // An outside click keeps it open.
    const outside = screen.getByRole('button', { name: 'Outside', hidden: true });
    await act(async () => {
      fireEvent.pointerDown(outside);
      fireEvent.mouseDown(outside);
      fireEvent.pointerUp(outside);
      fireEvent.click(outside);
      fireEvent.focusIn(outside);
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(box()).not.toBeNull();
    expect(box()!.querySelector('[data-srv-code]')?.textContent).toBe(CODE);

    // Done closes it; then no node, value, storage, URL or cache holds the code.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(box()).toBeNull());
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(domHoldsCode()).toBe(false);
    nothingStored();
    expect(cacheHoldsCode(client)).toBe(false);
    for (const l of logs) for (const call of l.mock.calls) expect(JSON.stringify(call)).not.toContain(CODE);
  });

  it('Esc closes it and forgets the code', async () => {
    serveServers();
    const onClosed = vi.fn();
    renderServers(<Page answer={WORKER} onClosed={onClosed} />);
    await screen.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(box()).toBeNull());
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(domHoldsCode()).toBe(false);
    nothingStored();
  });

  it('pagehide forgets it', async () => {
    serveServers();
    const onClosed = vi.fn();
    renderServers(<Page answer={WORKER} onClosed={onClosed} />);
    await screen.findByRole('dialog');
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    await waitFor(() => expect(box()).toBeNull());
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(domHoldsCode()).toBe(false);
  });

  it('forgets the code even when the page keeps passing it', async () => {
    serveServers();
    renderServers(<JoinCodeDialog id="lab" answer={WORKER} onClose={() => {}} />);
    await screen.findByRole('dialog');
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(box()).toBeNull());
    expect(domHoldsCode()).toBe(false);
  });

  it('a clipboard failure says to select it, and logs nothing', async () => {
    const writeText = vi.fn<(t: string) => Promise<void>>(async () => {
      throw new Error('denied ' + CODE);
    });
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const logs = [vi.spyOn(console, 'log'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'error')];
    serveServers();
    renderServers(<Page answer={WORKER} />);
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(dialog.querySelector('[data-srv-code-act="copy"]')!);
    expect(await within(dialog).findByText(COPY_FAILED)).toBeTruthy();
    expect(COPY_FAILED).toBe('Select the code and copy it.');
    // The code is selected for a manual copy.
    expect(window.getSelection()?.toString()).toBe(CODE);
    expect(screen.queryByText('Code copied.')).toBeNull();
    for (const l of logs) for (const call of l.mock.calls) expect(JSON.stringify(call)).not.toContain(CODE);
  });

  it('node: notice, warnings, one-liner without the code, progress polled while open', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    let running = true;
    const sent = serveServers({ 'GET /api/servers/n4/op': () => json(rec(running)) });
    const polls = () => sent.filter((s) => s.path === POLL).length;
    const onUsed = vi.fn();
    const { baseElement, client } = renderServers(<Page answer={NODE} node onUsed={onUsed} />);
    const dialog = await screen.findByRole('dialog', { name: 'Join code for a server node' });
    expect(dialog.querySelector('[data-srv-notice]')?.textContent).toContain('cluster-admin');
    const warnings = dialog.querySelector('[data-srv-warnings]')!;
    expect(warnings.tagName).toBe('UL');
    expect([...warnings.querySelectorAll('li')].map((l) => l.textContent)).toEqual(NODE.warnings);
    expect(dialog.querySelector('img')).toBeNull();
    expect(dialog.textContent).toContain('an even number of servers');
    expect(dialog.textContent).toContain('On the new machine, run:');
    const cmd = dialog.querySelector('[data-srv-cmd]')!;
    expect(cmd.textContent).toBe('curl -fsSL https://example.org/node/join.sh | sudo sh');
    expect(cmd.textContent).not.toContain('pcj2');
    expect(dialog.textContent).toContain(
      'and paste this code when the script asks (never on the command line). It works once, until 16 Nov, 11:15. It’s shown only here: closing this box forgets it.'
    );
    expect(dialog.querySelector('[data-srv-code]')?.textContent).toBe(CODE);
    expect(dialog.textContent).toContain('Progress');

    // The op: read on open, then every 2 s while it runs.
    await waitFor(() => expect(dialog.querySelector('[data-srv-progress] [data-step="enrolled"]')).not.toBeNull());
    expect(polls()).toBe(1);
    expect(dialog.querySelector('[data-step="enrolled"]')?.getAttribute('data-state')).toBe('running');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(polls()).toBe(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    await waitFor(() => expect(polls()).toBe(2));
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);
    expect(onUsed).not.toHaveBeenCalled();

    // The op ends well while it shows (R20): polling stops; the code and
    // Copy code are gone, "The code has been used." in their place, and the
    // dialog stays open with the progress.
    running = false;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    await waitFor(() => expect(dialog.querySelector('[data-srv-progress-end]')?.textContent).toBe('done'));
    await waitFor(() => expect(box()?.querySelector('[data-srv-code]')).toBeNull());
    expect(box()).not.toBeNull();
    expect(box()!.querySelector('[data-srv-code-act="copy"]')).toBeNull();
    expect(within(box()!).queryByRole('button', { name: 'Copy the code' })).toBeNull();
    expect(box()!.querySelector('[data-srv-code-used]')?.textContent).toBe(CODE_USED);
    expect(CODE_USED).toBe('The code has been used.');
    // The page is told, so it drops its own copy of the code (finding 5).
    expect(onUsed).toHaveBeenCalledTimes(1);
    expect(box()!.querySelector('[data-srv-progress] [data-step="enrolled"]')?.getAttribute('data-state')).toBe('done');
    expect(domHoldsCode()).toBe(false);
    expect(cacheHoldsCode(client)).toBe(false);
    const ended = polls();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(polls()).toBe(ended);
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);

    // Closed: forgotten, and the op is no longer read.
    fireEvent.click(dialog.querySelector('[data-srv-code-act="close"]')!);
    await waitFor(() => expect(box()).toBeNull());
    expect(domHoldsCode()).toBe(false);
    expect(cacheHoldsCode(client)).toBe(false);
    nothingStored();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(polls()).toBe(ended);
  });

  it('node: closing while it runs stops the poll', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const sent = serveServers({ 'GET /api/servers/n4/op': () => json(rec(true)) });
    const polls = () => sent.filter((s) => s.path === POLL).length;
    renderServers(<Page answer={{ ...NODE, role: 'agent', warnings: [], notice: '' }} node />);
    const dialog = await screen.findByRole('dialog', { name: 'Join code for an agent node' });
    expect(dialog.querySelector('[data-srv-notice]')).toBeNull();
    expect(dialog.querySelector('[data-srv-warnings]')).toBeNull();
    await waitFor(() => expect(polls()).toBe(1));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(box()).toBeNull());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(polls()).toBe(1);
    expect(domHoldsCode()).toBe(false);
  });

  it('node: an op error keeps the code until the close', async () => {
    const failed = { ...rec(false), ok: false, error: 'the node never joined' } as OpRecord;
    serveServers({ 'GET /api/servers/n4/op': () => json(failed) });
    const onUsed = vi.fn();
    renderServers(<Page answer={NODE} node onUsed={onUsed} />);
    const dialog = await screen.findByRole('dialog', { name: 'Join code for a server node' });
    await waitFor(() => expect(dialog.querySelector('[data-srv-progress-end]')?.textContent).toBe('the node never joined'));
    expect(onUsed).not.toHaveBeenCalled();
    expect(dialog.querySelector('[data-srv-code]')?.textContent).toBe(CODE);
    expect(dialog.querySelector('[data-srv-code-act="copy"]')).not.toBeNull();
    expect(dialog.querySelector('[data-srv-code-used]')).toBeNull();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(box()).toBeNull());
    expect(domHoldsCode()).toBe(false);
  });

  it('unmounted without a close (the sub flips): the page drops the answer, a remount shows nothing', async () => {
    serveServers();
    const onClosed = vi.fn();
    const ctl = { show: (_v: boolean) => {} };
    /** The section: the answer in state; `shown` stands for the seam being drawn (the servers sub). */
    function Section() {
      const [held, setHeld] = React.useState<JoinAnswer | null>(WORKER);
      const [shown, setShown] = React.useState(true);
      React.useEffect(() => {
        ctl.show = setShown;
      }, []);
      return shown && held ? (
        <JoinCodeDialog
          id="lab"
          answer={held}
          onClose={() => {
            setHeld(null);
            onClosed();
          }}
        />
      ) : null;
    }
    renderServers(<Section />);
    await screen.findByRole('dialog', { name: 'Join code for lab' });
    act(() => ctl.show(false));
    await waitFor(() => expect(onClosed).toHaveBeenCalledTimes(1));
    act(() => ctl.show(true));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(box()).toBeNull();
    expect(domHoldsCode()).toBe(false);
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it('a development-mode effect replay (StrictMode) does not close it', async () => {
    serveServers();
    const onClosed = vi.fn();
    renderServers(
      <React.StrictMode>
        <Page answer={WORKER} onClosed={onClosed} />
      </React.StrictMode>
    );
    await screen.findByRole('dialog', { name: 'Join code for lab' });
    await new Promise((r) => setTimeout(r, 30));
    expect(onClosed).not.toHaveBeenCalled();
    expect(box()?.querySelector('[data-srv-code]')?.textContent).toBe(CODE);
  });
});
