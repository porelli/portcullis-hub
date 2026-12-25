/**
 * Plan 7f Task 6: <EnrolProgress poll> (was web/servers.js stepsHtml and
 * the code dialog's progress panel): one <li data-step data-state> per
 * step with an icon and the state in words, the label and its detail as
 * text, then the op's done or error line.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { OpRecord } from '@portcullis/api';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { EnrolProgress, STATE_WORDS } from './enrol-progress';
import { renderServers, serveServers } from './test-helpers';

const POLL = '/api/servers/n4/op?op_id=abc';

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function rec(o: Partial<OpRecord>): OpRecord {
  return { op_id: 'abc', op: 'server_enrol', ok: false, running: true, steps: [], ...o } as unknown as OpRecord;
}

const items = () => [...document.querySelectorAll<HTMLElement>('[data-step]')];

describe('<EnrolProgress>', () => {
  it('steps with state and words', async () => {
    serveServers({
      'GET /api/servers/n4/op': () =>
        json(
          rec({
            running: true,
            steps: [
              { key: 'issued', label: 'Code issued', state: 'done' },
              { key: 'join', label: 'Waiting for the machine to join', state: 'running', detail: 'n4 <b>' },
              { key: 'k3s', label: 'k3s agent ready', state: 'waiting' },
              { key: 'mesh', label: 'Mesh peer up', state: 'failed' },
              { key: 'x', label: 'Stopped step', state: 'stopped' },
              { key: 'y', label: 'Odd step', state: 'sideways' as never },
            ],
          })
        ),
    });
    const { container } = renderServers(<EnrolProgress poll={POLL} />);
    await waitFor(() => expect(items()).toHaveLength(6));
    expect(items().map((li) => [li.getAttribute('data-step'), li.getAttribute('data-state')])).toEqual([
      ['issued', 'done'],
      ['join', 'running'],
      ['k3s', 'waiting'],
      ['mesh', 'failed'],
      ['x', 'stopped'],
      ['y', 'sideways'],
    ]);
    // Each step: an icon (hidden) and the state in words, then the label.
    for (const li of items()) expect(li.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(items()[0]!.textContent).toBe(STATE_WORDS.done + ': Code issued');
    expect(items()[1]!.textContent).toBe('running: Waiting for the machine to join n4 <b>');
    expect(items()[2]!.textContent).toBe('waiting: k3s agent ready');
    expect(items()[3]!.textContent).toBe('failed: Mesh peer up');
    expect(items()[4]!.textContent).toBe('stopped: Stopped step');
    // An unknown state shows its own text.
    expect(items()[5]!.textContent).toBe('sideways: Odd step');
    // Untrusted detail is text.
    expect(container.querySelector('b')).toBeNull();
    // While running: no end line.
    expect(container.querySelector('[data-srv-progress-end]')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('the end: done, its error, or stopped', async () => {
    const steps = [{ key: 'done', label: 'Done', state: 'done' as const }];
    serveServers({ 'GET /api/servers/n4/op': () => json(rec({ running: false, ok: true, steps })) });
    const ok = renderServers(<EnrolProgress poll={POLL} />);
    await waitFor(() => expect(ok.container.querySelector('[data-srv-progress-end]')?.textContent).toBe('done'));
    expect((await axe(ok.container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    serveServers({ 'GET /api/servers/n4/op': () => json(rec({ running: false, ok: false, error: 'the join code expired', steps })) });
    const bad = renderServers(<EnrolProgress poll={POLL} />);
    await waitFor(() => expect(bad.container.querySelector('[data-srv-progress-end]')?.textContent).toBe('the join code expired'));
    cleanup();

    serveServers({ 'GET /api/servers/n4/op': () => json(rec({ running: false, ok: false, steps })) });
    const stopped = renderServers(<EnrolProgress poll={POLL} />);
    await waitFor(() => expect(stopped.container.querySelector('[data-srv-progress-end]')?.textContent).toBe('stopped'));
  });

  it('an unsafe poll URL is never read', async () => {
    const sent = serveServers();
    renderServers(<EnrolProgress poll="https://evil.example/x" />);
    await screen.findByText('Waiting for the first report…');
    expect(sent.filter((s) => s.path.includes('evil'))).toEqual([]);
  });
});
