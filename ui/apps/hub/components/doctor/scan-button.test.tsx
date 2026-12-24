import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { OpRecord } from '@portcullis/api';
import DoctorRoute from '../../app/doctor/page';
import { AXE_RULES } from '../../test/test-render';
import { renderPage } from '../../test/instance-render';
import { json } from '../../../../packages/ui/test/session-fixture';
import { NOW, SCAN_ACCEPTED, report, scanDone, scanRunning, serveDoctor } from './test-fixtures';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/doctor',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const root = () => document.querySelector<HTMLElement>('#doctor-root')!;
const loaded = () => waitFor(() => expect(root().querySelector('[data-dr-last]')).toBeTruthy());
const POLL = { timeout: 4000 };

function serve(records: (n: number) => OpRecord, post: () => Response = () => json(SCAN_ACCEPTED, 202)) {
  let reads = 0;
  let polls = 0;
  const posts: string[] = [];
  serveDoctor(report(), {
    'GET /api/doctor': () => {
      reads++;
      return json(report());
    },
    'POST /api/doctor/scan': (req) => {
      posts.push(req.method);
      return post();
    },
    'GET /api/doctor/op': () => json(records(polls++)),
  });
  return { reads: () => reads, polls: () => polls, posts };
}

describe('<ScanButton>', () => {
  it('progress in the status line, then the numeric result note', async () => {
    const s = serve((n) => (n < 2 ? scanRunning : scanDone));
    const { container } = renderPage(<DoctorRoute />);
    await loaded();
    const btn = root().querySelector<HTMLButtonElement>('button[data-dr-scan]')!;
    await waitFor(() => expect(btn).toBeEnabled());
    await userEvent.click(btn);
    expect(s.posts).toEqual(['POST']);
    // The header's status line says how far the scan is; the button is off meanwhile.
    const header = root().querySelector('header')!;
    await waitFor(() =>
      expect(header.querySelector('[data-dr-progress]')).toHaveTextContent(
        'Scanning the shared folders and shared paths… 14 s · 5 of 12 done'
      )
    );
    expect(header.querySelector('[data-dr-progress]')!.getAttribute('role')).toBe('status');
    expect(header.querySelector('[data-dr-last]')).toBeNull();
    expect(btn).toBeDisabled();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Done: the numeric line and the warnings in data-dr-scan-result; the report is read again.
    const n = s.reads();
    const out = root().querySelector<HTMLElement>('[data-dr-scan-result]')!;
    await waitFor(
      () => expect(out).toHaveTextContent("Disk checks done: 11 of 12 scanned, 1 skipped (/mnt/usb isn't mounted)."),
      POLL
    );
    expect(out).toHaveTextContent('/srv/big was read in part (the time limit).');
    await waitFor(() => expect(s.reads()).toBeGreaterThan(n));
    expect(header.querySelector('[data-dr-last]')).toBeTruthy();
    expect(header.querySelector('[data-dr-progress]')).toBeNull();
    expect(btn).toBeEnabled();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // A failed scan: its error, as an alert.
    serve(() => ({ ...scanDone, ok: false, error: 'the disk checks failed: no targets', scan: undefined }));
    renderPage(<DoctorRoute />);
    await loaded();
    await userEvent.click(root().querySelector<HTMLElement>('button[data-dr-scan]')!);
    const out2 = root().querySelector<HTMLElement>('[data-dr-scan-result]')!;
    await waitFor(() => expect(within(out2).getByRole('alert')).toHaveTextContent('the disk checks failed: no targets'));
    cleanup();

    // A refused start (409: one runs already): its error, as an alert.
    serve(() => scanDone, () => json({ error: 'a disk scan is already running' }, 409));
    renderPage(<DoctorRoute />);
    await loaded();
    await userEvent.click(root().querySelector<HTMLElement>('button[data-dr-scan]')!);
    const out3 = root().querySelector<HTMLElement>('[data-dr-scan-result]')!;
    await waitFor(() => expect(within(out3).getByRole('alert')).toHaveTextContent('a disk scan is already running'));
    expect(root().querySelector('button[data-dr-scan]')).toBeEnabled();
  });
});
