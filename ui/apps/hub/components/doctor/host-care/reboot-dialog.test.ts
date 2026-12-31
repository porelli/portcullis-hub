/**
 * The reboot dialog's notes and the stale warnings (host care plan 03 final
 * review): a request the 24 h limit holds past its validity says it will
 * not run; a hold, report only and a waiting request are said; the settings
 * sheet warns as the dialog does.
 */
import { describe, it, expect } from 'vitest';
import { toHostCareModel, type HostCareView } from '../../../lib/host-care/model';
import { READ_AT, status, view, type StatusOver } from '../../../test/fixtures/host-care';
import { DEFAULTS_SHOWN, sheetWarning } from './host-settings-sheet';
import {
  EXPIRES_NOW,
  EXPIRES_WINDOW,
  REPLACES,
  REPORT_ONLY,
  holdText,
  inCurrentWindow,
  rebootHost,
  rebootNotes,
  staleWarning,
  whatHappens,
} from './reboot-dialog';

const NOW = new Date(READ_AT);
/** Host care's own reboot 3 h before READ_AT: the limit holds until 21 Apr 06:01Z. */
const LAST = { at: '2026-04-20T06:01:00Z', by: 'hostcare' as const, result: 'healthy' as const, detail: '' };
const win = (end: string) => ({ start: '2026-04-20T21:00:00Z', end });

function notes(when: 'now' | 'window', s: StatusOver | null, over: Partial<HostCareView> = {}, failed = false) {
  const v = view({ status: s ? status(s) : null, ...(s ? {} : { state: 'unreadable' as const }), ...over });
  const m = toHostCareModel(v, NOW, 'NAS');
  return rebootNotes(when, m, m.state === 'unreadable' ? null : v.status, 'NAS', failed);
}
const ids = (n: ReturnType<typeof notes>) => n.map((x) => x.id);

describe('rebootNotes', () => {
  it('a reboot now the 24 h limit holds past its 6 h says it will not run', () => {
    const n = notes('now', { reboot: { last: LAST } });
    expect(n).toEqual([{ id: 'expires', text: EXPIRES_NOW }]);
    expect(EXPIRES_NOW).toBe(
      'This request expires before then and will not run. Ask for the next window instead, or run `./portcullis host reboot` on the server.'
    );
  });

  it('a reboot now within 6 h of the earliest run says nothing', () => {
    // Host care rebooted 19 h before READ_AT: the limit ends 5 h after it.
    expect(notes('now', { reboot: { last: { ...LAST, at: '2026-04-19T14:01:00Z' } } })).toEqual([]);
    expect(notes('now', { reboot: { last: { ...LAST, by: 'other' } } })).toEqual([]);
  });

  it('a window request whose window ends before the earliest run says so', () => {
    expect(notes('window', { reboot: { last: LAST, window_next: win('2026-04-20T23:00:00Z') } })).toEqual([
      { id: 'expires', text: EXPIRES_WINDOW },
    ]);
    expect(EXPIRES_WINDOW).toMatch(/^The next window ends before then: /);
    expect(notes('window', { reboot: { last: LAST, window_next: win('2026-04-26T03:00:00Z') } })).toEqual([]);
    // No window known: nothing to compare.
    expect(notes('window', { reboot: { last: LAST } })).toEqual([]);
  });

  it('inside the current window → no "will not run" note', () => {
    // window_next started before READ_AT and ends before the earliest run: the
    // request waits for the window after it, whose end the status doesn't give.
    const current = { start: '2026-04-20T08:00:00Z', end: '2026-04-20T10:00:00Z' };
    expect(notes('window', { reboot: { last: LAST, window_next: current } })).toEqual([]);
    expect(notes('window', { reboot: { last: LAST, window_next: { ...current, start: READ_AT } } })).toEqual([]);
  });

  it('whatHappens names the next window start, or the one after the current window without a time', () => {
    expect(whatHappens('window', 'primary', '26 Apr 2026, 03:00 CEST')).toBe(
      'The server reboots in its next maintenance window (26 Apr 2026, 03:00 CEST), after a core backup, if no Portcullis operation is running then. Sign-in is down until it is back.'
    );
    expect(whatHappens('window', 'primary', '20 Apr 2026, 10:00 CEST', true)).toBe(
      'The server reboots in the maintenance window after the current one, after a core backup, if no Portcullis operation is running then. Sign-in is down until it is back.'
    );
    expect(whatHappens('now', 'worker', null, true)).toBe(
      'The server reboots now, if no Portcullis operation is running. Its apps are down until it is back; no core backup is needed.'
    );
    expect(whatHappens('window', 'worker', '26 Apr 2026, 03:00 CEST')).toBe(
      'The server reboots in its next maintenance window (26 Apr 2026, 03:00 CEST), if no Portcullis operation is running then. Its apps are down until it is back; no core backup is needed.'
    );
  });

  it('a Kubernetes node keeps the core-backup wording (plan 05), never the worker words', () => {
    expect(rebootHost('n2', true)).toBe('node');
    expect(rebootHost('primary', false)).toBe('primary');
    expect(rebootHost('nas-garage', false)).toBe('worker');
    expect(whatHappens('now', rebootHost('n2', true), null)).toBe(
      'The server reboots now, after a core backup, if no Portcullis operation is running. Its apps are down until it is back.'
    );
    expect(whatHappens('window', 'node', '26 Apr 2026, 03:00 CEST')).toBe(
      'The server reboots in its next maintenance window (26 Apr 2026, 03:00 CEST), after a core backup, if no Portcullis operation is running then. Its apps are down until it is back.'
    );
  });

  it('inCurrentWindow judges window_next.start by the Hub clock', () => {
    const at = (start: string) => status({ reboot: { window_next: { start, end: '2026-04-20T23:00:00Z' } } });
    expect(inCurrentWindow(at('2026-04-20T08:00:00Z'), READ_AT)).toBe(true);
    expect(inCurrentWindow(at(READ_AT), READ_AT)).toBe(true);
    expect(inCurrentWindow(at('2026-04-20T21:00:00Z'), READ_AT)).toBe(false);
    expect(inCurrentWindow(status(), READ_AT)).toBe(false);
    expect(inCurrentWindow(null, READ_AT)).toBe(false);
  });

  it('a failed last read shows no expiry (its times are old)', () => {
    expect(ids(notes('now', { reboot: { last: LAST } }, {}, true))).toEqual([]);
  });

  it('a hold, report only and a waiting request are said', () => {
    const hold = notes('now', { reboot: { hold: { since: READ_AT, why: 'unhealthy' } } });
    expect(hold).toEqual([{ id: 'hold', text: holdText('NAS') }]);
    expect(hold[0]!.text).toBe(
      "A boot-loop hold is set: this request won't run until you clear it with `sudo ./portcullis host clear-hold` on NAS."
    );
    expect(notes('window', { settings: { source: 'none', seq: null, effective: null } })).toEqual([
      { id: 'report-only', text: REPORT_ONLY },
    ]);
    expect(REPORT_ONLY).toBe("Host care has no settings yet (report only): this request won't run until host care applies settings.");
    const accepted = { id: '3f9a0c1d2e4b5a69', kind: 'reboot_now' as const, state: 'accepted' as const, text: '' };
    expect(notes('now', { reboot: { request: accepted } })).toEqual([{ id: 'replaces', text: REPLACES }]);
    expect(notes('now', { reboot: { request: { ...accepted, state: 'done' } } })).toEqual([]);
    const pending_request = { v: 1, id: '0a9a0c1d2e4b5a69', kind: 'reboot_window' as const, at: READ_AT, actor: 'alice' };
    expect(ids(notes('now', {}, { pending_request }))).toEqual(['replaces']);
    // Unreadable: the Hub's own waiting request is still known.
    expect(ids(notes('now', null, { pending_request }))).toEqual(['replaces']);
  });
});

describe('sheetWarning', () => {
  const model = (v: HostCareView) => toHostCareModel(v, NOW, 'NAS');

  it('unreadable warns, and says the form shows the defaults when nothing is known', () => {
    const v = view({ state: 'unreadable', status: null });
    expect(sheetWarning(v, model(v))).toBe(
      `Host care's status can't be read; the settings apply when host care next reads it. ${DEFAULTS_SHOWN}`
    );
    const pending_settings = {
      v: 1, seq: 8, mode: 'A' as const, window: { days: ['mon' as const], start: '01:00', minutes: 60 }, grace_days: 7,
      updates: 'all' as const, written_at: READ_AT, actor: 'alice',
    };
    const p = view({ state: 'unreadable', status: null, pending_settings });
    expect(sheetWarning(p, model(p))).toBe("Host care's status can't be read; the settings apply when host care next reads it.");
  });

  it('stale warns with the age by the Hub clock; on says nothing', () => {
    const v = view({ state: 'stale', status: status({ written_at: '2026-04-20T04:01:00Z' }) });
    expect(sheetWarning(v, model(v))).toBe("Host care hasn't reported for 5 hours; the settings apply when it next does.");
    const on = view();
    expect(sheetWarning(on, model(on))).toBeNull();
    expect(sheetWarning(on, model(on), true)).toBe("Host care's status can't be read; the settings apply when host care next reads it.");
  });

  it('the dialog wording is unchanged', () => {
    const v = view({ state: 'unreadable', status: null });
    expect(staleWarning(model(v), null)).toBe("Host care's status can't be read; the request runs when host care next reads it.");
  });
});
