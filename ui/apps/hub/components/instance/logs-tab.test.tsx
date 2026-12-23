import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { LogLine, LogsView, OpRecord } from '@portcullis/api';
import { LogsTab, clockTime } from './logs-tab';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import { FAMILY, haEnableFailed } from '../../test/fixtures/instance';
import { json } from '../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const LOGS = `GET /api/templates/logs/${FAMILY}`;
const at = (h: number, m: number, s: number) => new Date(2026, 11, 22, h, m, s).toISOString();
const line = (o: Partial<LogLine>): LogLine => ({ service: 'app', ts: at(7, 41, 2), level: '', line: '', ...o });
const view = (lines: LogLine[], services = ['app', 'db', 'office', 'redis']): LogsView => ({ lines, services });

const familyLogs = view([
  line({ line: '[notice] Apache/2.4.62 configured -- resuming normal operations' }),
  line({ service: 'office', ts: at(7, 41, 9), level: 'warn', line: 'wsd-00001: Warning: unable to set seccomp filter' }),
  line({ service: 'office', ts: at(7, 41, 12), level: 'error', line: 'ERROR: loolwsd exited with status 1' }),
  line({ service: 'db', ts: at(7, 41, 13), level: 'info', line: 'LOG:  checkpoint complete' }),
  line({ service: 'redis', ts: '', line: '1:M Ready to accept connections tcp' }),
]);

const restartFailed: OpRecord = {
  ...haEnableFailed,
  op: 'restart',
  at: at(7, 41, 0),
  error: 'office: container exited with code 1',
  hint: 'Port 9980 is used by another app. Change the Office port in Settings → Host ports.',
  output: 'Container pc-nextcloud-family-office-1  Starting\nError response from daemon: driver failed programming external connectivity…\nexit 1\n',
  rolled_back: true,
};

const pane = () => {
  const el = document.querySelector<HTMLElement>('[data-ipane="logs"]');
  if (!el) throw new Error('no logs pane');
  return el;
};
const viewer = () =>
  waitFor(() => {
    const el = document.querySelector<HTMLElement>('[data-log-lines]');
    if (!el) throw new Error('no viewer');
    return el;
  });
const logReads = (sent: { path: string; query: string }[]) =>
  sent.filter((s) => s.path === `/api/templates/logs/${FAMILY}`).map((s) => new URLSearchParams(s.query));

/** The tab as the page renders it: inside its data-ipane pane. */
const Pane = () => (
  <div data-ipane="logs">
    <LogsTab id={FAMILY} />
  </div>
);

describe('<LogsTab>', () => {
  it('last failed op shows error, hint and output first', async () => {
    // The fixture's year is this year (only the clock is faked).
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 23, 9, 0, 0));
    servePage({ lastop: { [FAMILY]: restartFailed }, routes: { [LOGS]: () => json(familyLogs) } });
    const { container } = renderPage(<Pane />);
    const v = await viewer();
    const rec = await waitFor(() => {
      const el = pane().querySelector<HTMLElement>('[data-log-lastop]');
      if (!el) throw new Error('no op record');
      return el;
    });
    expect(rec).toHaveTextContent('Last operation: restart');
    expect(within(rec).getByText('failed')).toBeTruthy();
    // The mockup's short date.
    expect(within(rec).getByText('22 Dec 07:41')).toBeTruthy();
    expect(rec).toHaveTextContent('rolled back (compose down: containers and network removed, volumes kept)');
    expect(rec).toHaveTextContent('office: container exited with code 1');
    expect(rec).toHaveTextContent('Port 9980 is used by another app. Change the Office port in Settings → Host ports.');
    // No hint_action yet (Plan 3d): the hint is plain text.
    expect(within(rec).queryByRole('button', { name: 'Open Settings' })).toBeNull();
    const out = rec.querySelector('details')!;
    expect(within(out).getByText('Output (3 lines)')).toBeTruthy();
    expect(out.querySelector('pre')).toHaveTextContent('driver failed programming external connectivity');
    expect(within(rec).getByRole('button', { name: 'show steps' })).toHaveAttribute('data-op-show', FAMILY);
    // First: before the pickers and the viewer.
    const pick = pane().querySelector('#log-service')!;
    expect(rec.compareDocumentPosition(pick) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(rec.compareDocumentPosition(v) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await within(v).findByText('ERROR: loolwsd exited with status 1');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('an ok or running last op is not shown', async () => {
    servePage({
      lastop: { [FAMILY]: { ...restartFailed, ok: true, error: undefined } },
      routes: { [LOGS]: () => json(familyLogs) },
    });
    renderPage(<Pane />);
    const v = await viewer();
    await within(v).findByText('ERROR: loolwsd exited with status 1');
    expect(pane().querySelector('[data-log-lastop]')).toBeNull();
  });

  it('pickers send service and lines', async () => {
    const sent = servePage({ routes: { [LOGS]: () => json(familyLogs) } });
    const { container } = renderPage(<Pane />);
    await within(await viewer()).findByText('ERROR: loolwsd exited with status 1');
    let reads = logReads(sent);
    expect(reads).toHaveLength(1);
    expect(reads[0]!.get('lines')).toBe('200');
    expect(reads[0]!.has('service')).toBe(false);

    const svc = pane().querySelector<HTMLSelectElement>('#log-service')!;
    expect(svc).toHaveAttribute('data-log-service');
    expect(svc).toHaveAttribute('data-log-service-pick');
    expect(screen.getByLabelText('Show')).toBe(svc);
    expect([...svc.options].map((o) => o.text)).toEqual(['All containers', 'app', 'db', 'office', 'redis']);
    expect(svc.value).toBe('');
    const lines = pane().querySelector<HTMLSelectElement>('[data-log-lines-pick]')!;
    expect(lines).toHaveAccessibleName('Lines');
    expect([...lines.options].map((o) => o.text)).toEqual(['100 lines', '200 lines', '500 lines']);
    expect(lines.value).toBe('200');

    await userEvent.selectOptions(svc, 'db');
    await waitFor(() => expect(logReads(sent)).toHaveLength(2));
    reads = logReads(sent);
    expect(reads[1]!.get('service')).toBe('db');
    expect(reads[1]!.get('lines')).toBe('200');

    await userEvent.selectOptions(lines, '500');
    await waitFor(() => expect(logReads(sent)).toHaveLength(3));
    reads = logReads(sent);
    expect(reads[2]!.get('service')).toBe('db');
    expect(reads[2]!.get('lines')).toBe('500');

    const refresh = pane().querySelector<HTMLButtonElement>('[data-log-reload]')!;
    expect(refresh).toHaveTextContent('Refresh');
    await userEvent.click(refresh);
    await waitFor(() => expect(logReads(sent)).toHaveLength(4));
    reads = logReads(sent);
    expect(reads[3]!.get('service')).toBe('db');
    expect(reads[3]!.get('lines')).toBe('500');

    // No polling: nothing more without a click.
    await new Promise((r) => setTimeout(r, 50));
    expect(logReads(sent)).toHaveLength(4);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('levels show as words, not only colour', async () => {
    servePage({ routes: { [LOGS]: () => json(familyLogs) } });
    renderPage(<Pane />);
    const v = await viewer();
    expect(v.tagName).toBe('PRE');
    expect(v).toHaveAttribute('role', 'log');
    expect(v).toHaveAttribute('aria-live', 'off');
    await within(v).findByText('ERROR: loolwsd exited with status 1');
    const rows = [...v.querySelectorAll<HTMLElement>('[data-log-row]')];
    expect(rows).toHaveLength(5);
    const chip = (r: HTMLElement) => r.querySelector('[data-log-level]')?.textContent ?? null;
    expect(rows.map(chip)).toEqual([null, 'warn', 'error', null, null]);
    // service, local HH:MM:SS, then the line; a blank time when ts is "".
    expect(rows[0]!.querySelector('[data-log-service-name]')).toHaveTextContent('app');
    expect(rows[0]!.querySelector('[data-log-time]')).toHaveTextContent('07:41:02');
    expect(rows[2]!.querySelector('[data-log-time]')).toHaveTextContent('07:41:12');
    expect(rows[4]!.querySelector('[data-log-time]')!.textContent!.trim()).toBe('');
    expect(rows[4]).toHaveTextContent('1:M Ready to accept connections tcp');
  });

  it('clockTime is the local HH:MM:SS, blank for "" or junk', () => {
    expect(clockTime(new Date(2026, 0, 2, 3, 4, 5).toISOString())).toBe('03:04:05');
    expect(clockTime('2026-12-22T07:41:02.123456789Z')).toBe(clockTime('2026-12-22T07:41:02Z'));
    expect(clockTime('')).toBe('');
    expect(clockTime('not a time')).toBe('');
  });

  it('a long line wraps on the phone', async () => {
    const long = 'x'.repeat(5000);
    servePage({ routes: { [LOGS]: () => json(view([line({ line: long })])) } });
    renderPage(<Pane />);
    const v = await viewer();
    const text = await within(v).findByText(long);
    const row = text.closest<HTMLElement>('[data-log-row]')!;
    const cls = row.className.split(/\s+/);
    // Below md the row wraps; from md the viewer scrolls inside itself.
    expect(cls).toEqual(expect.arrayContaining(['whitespace-pre-wrap', 'break-words', 'md:whitespace-pre']));
    expect(v.className.split(/\s+/)).toEqual(expect.arrayContaining(['overflow-auto', 'max-w-full']));
    // It stays dark in the light theme (it is code): fixed colours, never the theme's surface.
    expect(v.className).toMatch(/\bbg-neutral-950\b/);
    expect(v.className).not.toMatch(/\bbg-(surface|bg)\b/);
  });

  it('an HTML-looking line renders as text', async () => {
    const html = '<img src=x onerror="alert(1)"><b>bold</b><script>alert(2)</script>';
    servePage({ routes: { [LOGS]: () => json(view([line({ line: html })])) } });
    renderPage(<Pane />);
    const v = await viewer();
    expect(await within(v).findByText(html)).toBeTruthy();
    expect(v.querySelector('img, b, script')).toBeNull();
  });

  it('empty says No log lines.', async () => {
    servePage({ routes: { [LOGS]: () => json(view([], [])) } });
    const { container } = renderPage(<Pane />);
    const v = await viewer();
    await waitFor(() => expect(v).toHaveTextContent('No log lines.'));
    const svc = pane().querySelector<HTMLSelectElement>('#log-service')!;
    expect([...svc.options].map((o) => o.text)).toEqual(['All containers']);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('a refused read is an inline alert', async () => {
    servePage({ routes: { [LOGS]: () => json({ error: 'invalid service' }, 400) } });
    renderPage(<Pane />);
    const alert = await waitFor(() => {
      const a = within(pane()).getByRole('alert');
      return a;
    });
    expect(alert).toHaveTextContent('Failed to load container logs: invalid service');
    expect(pane().querySelector('[data-log-reload]')).toBeTruthy();
  });
});
