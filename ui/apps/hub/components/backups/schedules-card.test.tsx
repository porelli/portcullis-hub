import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { BackupScheduleView, DoctorFinding } from '@portcullis/api';
import { SchedulesCard } from './schedules-card';
import { AXE_RULES, linkHref } from '../../test/test-render';
import { NOW, doctor, finding, sched } from './test-fixtures';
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

async function renderScheds(list: BackupScheduleView[], findings: DoctorFinding[] = []) {
  mockApi({
    'GET /api/session': () => json(makeSession()),
    'GET /api/backups/schedules': () => json(list),
    'GET /api/doctor': () => json(doctor(findings)),
  });
  const r = renderWithSession(<SchedulesCard />);
  const card = await waitFor(() => {
    const el = document.querySelector<HTMLElement>('[data-bk-scheds]');
    if (!el || !el.querySelector('[data-bk-sched]')) throw new Error('schedules not loaded');
    return el;
  });
  return { ...r, card };
}

const row = (card: HTMLElement, server: string) => card.querySelector<HTMLElement>(`[data-bk-sched="${server}"]`)!;

describe('<SchedulesCard>', () => {
  it('rows, skipped words and Change links', async () => {
    const { card, container } = await renderScheds([
      sched({ schedule: { mode: 'weekly', hour: 3, weekday: 0 }, next_run: '2026-12-20T03:00:00Z', instances: 2 }),
      sched({
        server: 'nas-2',
        name: 'nas-2',
        state: 'unreachable',
        schedule: { mode: 'daily', hour: 4, weekday: 0 },
        next_run: '2026-12-19T04:00:00Z',
        instances: 1,
        skipped: true,
      }),
      sched({ server: 'w1', name: '<w>', state: 'offline', schedule: { mode: 'off', hour: 0, weekday: 0 }, next_run: null, instances: 0 }),
    ]);
    expect(within(card).getByRole('heading', { level: 2, name: 'Scheduled instance backups' })).toBeTruthy();
    expect(card).toHaveTextContent(
      "Set per server under Settings → Servers. Each server's enabled instances are backed up in turn at the hour (the Hub's time zone); the 3 newest scheduled archives are kept per instance."
    );

    const primary = row(card, 'primary');
    expect(primary).toHaveTextContent('This server');
    expect(primary).toHaveTextContent('weekly on Sunday at 03:00 · next 20 Dec 2026, 03:00 (in 2 days) · 2 instances');
    expect(primary).not.toHaveTextContent('Primary');
    expect(primary).not.toHaveTextContent('skipped');

    const nas = row(card, 'nas-2');
    expect(within(nas).getByText('unreachable')).toBeTruthy();
    expect(nas).toHaveTextContent(
      "daily at 04:00 · next 19 Dec 2026, 04:00 (in 16 hours), skipped while the server isn't ready · 1 instance"
    );

    // Markup in a name is text; a schedule that's off has no next part.
    const w1 = row(card, 'w1');
    expect(w1).toHaveTextContent('<w>');
    expect(w1.querySelector('w')).toBeNull();
    expect(within(w1).getByText('offline')).toBeTruthy();
    expect(w1).toHaveTextContent(/off · 0 instances/);
    expect(w1).not.toHaveTextContent('next');

    for (const r of [primary, nas, w1]) {
      expect(linkHref(within(r).getByRole('link', { name: 'Change…' }))).toBe('/settings/?section=servers');
    }
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('doctor findings line', async () => {
    const one = await renderScheds([sched()], [finding({ fp: 'a', kind: 'server_no_recent_backup' }), finding()]);
    const box = await waitFor(() => {
      const el = one.card.querySelector<HTMLElement>('[data-bk-sched-findings]');
      if (!el || !el.textContent) throw new Error('no findings line');
      return el;
    });
    expect(box).toHaveTextContent('Doctor 1 server has no recent scheduled backup. Open the Doctor →');
    expect(linkHref(within(box).getByRole('link', { name: 'Open the Doctor →' }))).toBe('/doctor/');
    expect((await axe(one.container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    const two = await renderScheds(
      [sched()],
      [finding({ fp: 'a', kind: 'server_no_recent_backup' }), finding({ fp: 'b', kind: 'server_no_recent_backup' })]
    );
    await waitFor(() =>
      expect(two.card.querySelector('[data-bk-sched-findings]')).toHaveTextContent('2 servers have no recent scheduled backup.')
    );
    cleanup();

    // None (a muted one doesn't count): no line.
    const none = await renderScheds(
      [sched()],
      [finding({ fp: 'a', kind: 'server_no_recent_backup', muted: { reason: 'r', actor: 'a', at: '2026-12-01T00:00:00Z' } })]
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(none.card.querySelector('[data-bk-sched-findings]')?.textContent || '').toBe('');
  });
});
