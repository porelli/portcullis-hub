// Hub time, never the browser's: the browser is put far from the Hub (Review Focus 4).
process.env.TZ = 'Pacific/Auckland';

/**
 * Plan 7f Task 5: <ScheduleField> (the old detailHtml's mode / hour /
 * weekday): the segmented Off / Daily / Weekly, the weekday for weekly
 * only, the hours 00:00–23:00 as the Hub's hours, and the Hub's zone
 * named under them with the Backups page link.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { AXE_RULES, linkHref, stubWide } from '../../../test/test-render';
import { scheduleText } from '../../../lib/hub-settings/servers/model';
import { HOUR_PICK, ScheduleField, scheduleProblem, type ScheduleValue } from './schedule-field';
import { renderServers, serveServers } from './test-helpers';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/settings',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const ZONE_TEXT = 'The Hub’s time zone (Europe/Rome). Every instance on this server is backed up; the results are on the Backups page.';

function Harness({ start, onValue, disabled }: { start: ScheduleValue; onValue?: (v: ScheduleValue) => void; disabled?: boolean }) {
  const [v, setV] = React.useState(start);
  return (
    <ScheduleField
      value={v}
      disabled={disabled}
      onChange={(p) => {
        const next = { ...v, ...p };
        setV(next);
        onValue?.(next);
      }}
    />
  );
}

const q = <T extends Element>(sel: string) => document.querySelector<T>(sel);

describe('<ScheduleField>', () => {
  it("modes, weekday for weekly only, hours 00–23, the Hub's zone named", async () => {
    expect(new Date('2026-12-22T03:00:00Z').getTimezoneOffset()).toBe(-780); // the browser is in Auckland
    serveServers();
    const seen: ScheduleValue[] = [];
    const { container } = renderServers(<Harness start={{ mode: 'weekly', hour: 4, weekday: 0 }} onValue={(v) => seen.push(v)} />);

    // The Hub's zone, named, with the Backups page link.
    await waitFor(() => expect(q('[data-srv-zone]')!.textContent).toBe(ZONE_TEXT));
    expect(linkHref(within(q<HTMLElement>('[data-srv-zone]')!).getByRole('link', { name: 'Backups page' }))).toBe('/backups/');

    // The segmented mode: one radiogroup, Off / Daily / Weekly.
    const group = q<HTMLElement>('[data-srv-mode]')!;
    expect(group.getAttribute('role')).toBe('radiogroup');
    expect(screen.getByRole('radiogroup', { name: 'Scheduled backups' })).toBe(group);
    const radios = within(group).getAllByRole('radio') as HTMLInputElement[];
    expect(radios.map((r) => [r.value, r.closest('label')!.textContent, r.checked])).toEqual([
      ['off', 'Off', false],
      ['daily', 'Daily', false],
      ['weekly', 'Weekly', true],
    ]);

    // Weekly: On (Sunday first) and At, the Hub's hour as given (04:00 in Rome, not Auckland's).
    const weekday = q<HTMLSelectElement>('select[data-srv-weekday]')!;
    expect(screen.getByLabelText('On')).toBe(weekday);
    expect([...weekday.options].map((o) => [o.value, o.textContent])).toEqual([
      ['0', 'Sunday'],
      ['1', 'Monday'],
      ['2', 'Tuesday'],
      ['3', 'Wednesday'],
      ['4', 'Thursday'],
      ['5', 'Friday'],
      ['6', 'Saturday'],
    ]);
    expect(weekday.value).toBe('0');
    const hour = q<HTMLSelectElement>('select[data-srv-hour]')!;
    expect(screen.getByLabelText('At')).toBe(hour);
    const opts = [...hour.options].map((o) => [o.value, o.textContent]);
    expect(opts).toHaveLength(24);
    expect(opts[0]).toEqual(['0', '00:00']);
    expect(opts[4]).toEqual(['4', '04:00']);
    expect(opts[23]).toEqual(['23', '23:00']);
    expect(hour.value).toBe('4');
    expect(scheduleText({ mode: 'weekly', hour: 4, weekday: 0 })).toBe('weekly on Sunday at 04:00');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Picks go out as numbers.
    await userEvent.selectOptions(weekday, '3');
    await userEvent.selectOptions(hour, '23');
    expect(seen.at(-1)).toEqual({ mode: 'weekly', hour: 23, weekday: 3 });

    // Daily: no weekday picker; At stays.
    await userEvent.click(radios[1]!);
    expect(seen.at(-1)!.mode).toBe('daily');
    expect(q('[data-srv-weekday]')).toBeNull();
    expect(q('[data-srv-hour]')).not.toBeNull();
    // Off: still no weekday.
    await userEvent.click(radios[0]!);
    expect(seen.at(-1)!.mode).toBe('off');
    expect(q('[data-srv-weekday]')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // An hour outside 0–23 (or not a whole number) can't be sent: "—" and the field says so.
    serveServers();
    renderServers(<Harness start={{ mode: 'daily', hour: 24, weekday: 0 }} />);
    await waitFor(() => expect(q('[data-srv-zone]')!.textContent).toBe(ZONE_TEXT));
    const bad = q<HTMLSelectElement>('select[data-srv-hour]')!;
    expect(bad.value).toBe('');
    expect(bad.getAttribute('aria-invalid')).toBe('true');
    expect(q('[data-srv-err="schedule"]')!.textContent).toBe(HOUR_PICK);
    expect(scheduleProblem({ mode: 'daily', hour: -1, weekday: 0 })).toBe(HOUR_PICK);
    expect(scheduleProblem({ mode: 'daily', hour: '4.5', weekday: 0 })).toBe(HOUR_PICK);
    expect(scheduleProblem({ mode: 'off', hour: 23, weekday: 0 })).toBe('');
    expect(scheduleProblem({ mode: 'weekly', hour: 3, weekday: 7 })).not.toBe('');
    // A daily schedule's stray weekday doesn't matter (it is sent as 0).
    expect(scheduleProblem({ mode: 'daily', hour: 3, weekday: 9 })).toBe('');
    cleanup();

    // Disabled (impersonating): every control is off, the values still show.
    serveServers({}, { impersonating: true });
    const ro = renderServers(<Harness start={{ mode: 'weekly', hour: 4, weekday: 0 }} disabled />);
    await waitFor(() => expect(q('[data-srv-zone]')!.textContent).toBe(ZONE_TEXT));
    expect([...document.querySelectorAll<HTMLInputElement>('[data-srv-mode] input')].every((r) => r.disabled)).toBe(true);
    expect(q<HTMLSelectElement>('[data-srv-weekday]')!.disabled).toBe(true);
    expect(q<HTMLSelectElement>('[data-srv-hour]')!.disabled).toBe(true);
    expect(q<HTMLSelectElement>('[data-srv-hour]')!.value).toBe('4');
    expect((await axe(ro.container, AXE_RULES)).violations).toEqual([]);
  });
});
