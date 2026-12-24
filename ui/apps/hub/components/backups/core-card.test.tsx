import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { CoreBackupStatus, DoctorFinding } from '@portcullis/api';
import { CoreCard } from './core-card';
import { AXE_RULES, linkHref } from '../../test/test-render';
import { NOW, core, doctor, finding, hoursAgo, run } from './test-fixtures';
import { json, makeSession, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function serve(c: CoreBackupStatus | (() => Response), findings: DoctorFinding[] = []) {
  return mockApi({
    'GET /api/session': () => json(makeSession()),
    'GET /api/backups/core': () => (typeof c === 'function' ? c() : json(c)),
    'GET /api/doctor': () => json(doctor(findings)),
  });
}

async function renderCore(c: CoreBackupStatus | (() => Response), findings: DoctorFinding[] = []) {
  serve(c, findings);
  const r = renderWithSession(<CoreCard />);
  const card = await waitFor(() => {
    const el = document.querySelector<HTMLElement>('#backups-core[data-bk-core]');
    if (!el || el.querySelector('[data-bk-loading]')) throw new Error('core card not loaded');
    return el;
  });
  return { ...r, card };
}

/** The <dd> of the <dt> named label. */
function dd(card: HTMLElement, label: string): HTMLElement {
  const dt = within(card).getByText(label, { selector: 'dt' });
  return dt.nextElementSibling as HTMLElement;
}

describe('<CoreCard>', () => {
  it('core card states', async () => {
    // none: the records aren't where the Hub reads them.
    let { card } = await renderCore(core({ source: 'none' }));
    expect(card.querySelector('[data-bk-core-none]')).toHaveTextContent(
      "The Hub can't see core backups here: core's backup records aren't where the Hub reads them."
    );
    expect(card).not.toHaveTextContent('never recorded');
    cleanup();

    // A records error: escaped, nothing else to trust.
    ({ card } = await renderCore(core({ error: 'backup_local.prom: <b>bad</b>' })));
    const err = card.querySelector('[data-bk-core-error]')!;
    expect(err).toHaveAttribute('role', 'alert');
    expect(err).toHaveTextContent("Core backup records can't be read: backup_local.prom: <b>bad</b>");
    expect(card.querySelector('b')).toBeNull();
    expect(card).not.toHaveTextContent('never');
    cleanup();

    // The request failing: its error in place, escaped.
    ({ card } = await renderCore(() => json({ error: 'HTTP <500>' }, 500)));
    expect(within(card).getByRole('alert')).toHaveTextContent("Can't be read: HTTP <500>.");
    expect(within(card).getByRole('button', { name: 'Try again' })).toBeTruthy();
    cleanup();

    // An old core: no offsite, no config; a 9-day-old local run.
    ({ card } = await renderCore(core({ local: run(216, 60, 2048), stale: true })));
    const age = dd(card, 'Last local backup').querySelector('[data-bk-age]')!;
    expect(age).toHaveTextContent('9 days ago');
    expect(age).toHaveAttribute('data-bk-age', 'warn');
    expect(dd(card, 'Last local backup')).toHaveTextContent('9 Dec 2026, 12:00');
    expect(dd(card, 'Last local backup')).toHaveTextContent('2.0 KiB, took 60 s');
    expect(dd(card, 'Last offsite (restic)')).toHaveTextContent(/^never recorded$/);
    expect(card.querySelector('[data-bk-dest]')).toHaveTextContent(/^not reported by this core$/);
    expect(card.querySelector('[data-bk-next]')).toHaveTextContent(/^not reported by this core$/);
    const note = card.querySelector('[data-bk-core-note]')!;
    expect(note).toHaveTextContent("their schedule (the host's systemd timer), whether offsite is configured");
    expect(note).toHaveTextContent('A failed run writes no record');
    cleanup();

    // A new core, fresh: both runs, offsite configured, the next run ahead.
    ({ card } = await renderCore(
      core({
        local: run(2, 60, 2048),
        offsite: run(1, 300, 99),
        destination: true,
        config_reported: true,
        next_run: hoursAgo(-15),
        config_at: hoursAgo(1),
      })
    ));
    expect(dd(card, 'Last local backup').querySelector('[data-bk-age]')).toHaveTextContent('2 hours ago');
    expect(dd(card, 'Last offsite (restic)').querySelector('[data-bk-age]')).toHaveTextContent('60 minutes ago');
    expect(dd(card, 'Last offsite (restic)')).toHaveTextContent('99 B, took 5 min');
    expect(card.querySelector('[data-bk-dest]')).toHaveTextContent(/^configured$/);
    expect(card.querySelector('[data-bk-next]')).toHaveTextContent('19 Dec 2026, 03:00 (in 15 hours)');
    expect(card.querySelector('[data-bk-core-note]')).not.toHaveTextContent('whether offsite is configured');
    expect(card.querySelector('[data-bk-age="warn"]')).toBeNull();
    expect(card).not.toHaveTextContent('overdue');
    cleanup();

    // No timer, no offsite.
    ({ card } = await renderCore(
      core({ local: run(2, 60, 2048), destination: false, config_reported: true, next_run: null, config_at: hoursAgo(1) })
    ));
    const next = card.querySelector('[data-bk-next]')!;
    expect(next).toHaveTextContent('no backup timer is scheduled');
    expect(next.querySelector('code')).toHaveTextContent('./portcullis backup schedule --systemd');
    const dest = card.querySelector('[data-bk-dest]')!;
    expect(within(dest as HTMLElement).getByText('not configured')).toBeTruthy();
    expect(dest).toHaveTextContent('not configured the backups stay on this server');
    cleanup();

    // Overdue: the server's flag.
    ({ card } = await renderCore(
      core({
        local: run(30, 60, 2048),
        destination: true,
        config_reported: true,
        next_run: hoursAgo(6),
        config_at: hoursAgo(30),
        stale: true,
        overdue: true,
      })
    ));
    expect(card.querySelector('[data-bk-next]')).toHaveTextContent(
      'overdue was due 18 Dec 2026, 06:00 (6 hours ago); core last reported 30 hours ago'
    );
    cleanup();

    // A past next run the server doesn't call overdue: no client clock check.
    ({ card } = await renderCore(
      core({ local: run(2, 60, 2048), config_reported: true, next_run: hoursAgo(6), config_at: hoursAgo(1), overdue: false })
    ));
    expect(card.querySelector('[data-bk-next]')).toHaveTextContent(/^18 Dec 2026, 06:00 \(6 hours ago\)$/);
    expect(card).not.toHaveTextContent('overdue');
    cleanup();

    // Kubernetes: no local record, no next row, no size or duration.
    ({ card } = await renderCore(
      core({ source: 'kubernetes', offsite: run(3, null, null), destination: true, config_reported: false })
    ));
    expect(dd(card, 'Last local backup')).toHaveTextContent(/^not recorded on Kubernetes$/);
    expect(dd(card, 'Last offsite (restic)').querySelector('[data-bk-age]')).toHaveTextContent('3 hours ago');
    expect(card.querySelector('[data-bk-next]')).toBeNull();
    expect(card).not.toHaveTextContent('took');
  });

  it('stale run badge is warn with its words', async () => {
    const { card, container } = await renderCore(
      core({ local: run(2, 360, 18.4 * 1024 ** 3), offsite: run(57, 840, null), destination: true, stale: true })
    );
    const local = dd(card, 'Last local backup').querySelector('[data-bk-age]')!;
    expect(local).toHaveAttribute('data-bk-age', 'ok');
    expect(local).toHaveTextContent(/^2 hours ago$/);
    expect(dd(card, 'Last local backup')).toHaveTextContent('18 Dec 2026, 10:00 2 hours ago 18.4 GiB, took 6 min');
    const offsite = dd(card, 'Last offsite (restic)').querySelector('[data-bk-age]')!;
    expect(offsite).toHaveAttribute('data-bk-age', 'warn');
    expect(offsite).toHaveTextContent(/^2 days ago$/);
    expect(dd(card, 'Last offsite (restic)')).toHaveTextContent(/took 14 min$/);
    expect(within(card).getByRole('heading', { level: 2, name: 'Core backup' })).toBeTruthy();
    expect(card).toHaveTextContent('What ./portcullis backup records on this server.');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('doctor backup_stale line links to the finding', async () => {
    const { card, container } = await renderCore(core({ local: run(30, 60, 2048), stale: true }), [
      finding(),
      finding({ fp: 'fp-muted', title: 'muted one', muted: { reason: 'r', actor: 'a', at: '2026-12-01T00:00:00Z' } }),
      finding({ fp: 'fp-other', kind: 'server_no_recent_backup', title: 'not mine' }),
    ]);
    const line = await waitFor(() => {
      const el = card.querySelector<HTMLElement>('[data-bk-core-finding]');
      if (!el) throw new Error('no doctor line');
      return el;
    });
    expect(card.querySelectorAll('[data-bk-core-finding]')).toHaveLength(1);
    expect(line).toHaveTextContent('Doctor No core backup to the backup destination in the last 26 hours. Open in the Doctor →');
    expect(linkHref(within(line).getByRole('link', { name: 'Open in the Doctor →' }))).toBe('/doctor/?fp=fp-stale-1');
    expect(card).not.toHaveTextContent('muted one');
    expect(card).not.toHaveTextContent('not mine');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it("what the Hub can't see folds into details", async () => {
    const { card, container } = await renderCore(
      core({ local: run(2, 60, 2048), destination: true, config_reported: true, next_run: hoursAgo(-15), config_at: hoursAgo(1) })
    );
    const note = card.querySelector('[data-bk-core-note]')!;
    expect(note.tagName).toBe('DETAILS');
    expect(note).not.toHaveAttribute('open');
    expect(note.querySelector('summary')).toHaveTextContent("What the Hub can't see");
    expect(note).toHaveTextContent(
      'The Hub reads only the times ./portcullis backup records. It can\'t see the backups themselves, the restic repository or its retention, or a backup that failed. A failed run writes no record, so an old “last success” is the only sign of a failure.'
    );
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // The error and none states keep the note, as the old card did.
    const r = await renderCore(core({ error: 'bad' }));
    expect(r.card.querySelector('details[data-bk-core-note]')).toHaveTextContent('whether offsite is configured');
    expect((await axe(r.container, AXE_RULES)).violations).toEqual([]);
  });
});
