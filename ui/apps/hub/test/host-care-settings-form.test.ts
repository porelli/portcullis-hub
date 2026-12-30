/**
 * The host care settings form (contract §21.3, §21.16): it starts from what
 * the Hub last wrote, else the host's effective settings, else the
 * defaults; it sends exactly the strict body; a refusal's reason id is said
 * in words.
 */
import { describe, it, expect } from 'vitest';
import { status, view } from './fixtures/host-care';
import {
  DEFAULT_SETTINGS,
  LENGTHS,
  bodyOf,
  formOf,
  formProblem,
  lengthWords,
  refusalWords,
  settingsWords,
} from '../lib/host-care/settings-form';

describe('host care settings form', () => {
  it('the defaults are the contract defaults', () => {
    expect(DEFAULT_SETTINGS).toEqual({
      mode: 'C',
      window: { days: ['sun'], start: '03:00', minutes: 120 },
      grace_days: 14,
      updates: 'security',
    });
  });

  it('lengths run 60 to 360 in steps of 30', () => {
    expect(LENGTHS[0]).toBe(60);
    expect(LENGTHS[LENGTHS.length - 1]).toBe(360);
    expect(LENGTHS).toHaveLength(11);
    expect(LENGTHS.every((m) => m % 30 === 0)).toBe(true);
    expect(lengthWords(60)).toBe('1 h');
    expect(lengthWords(90)).toBe('1 h 30 min');
    expect(lengthWords(75)).toBe('1 h 15 min');
  });

  it('starts from the effective settings, else the defaults', () => {
    const eff = { mode: 'A' as const, window: { days: ['sat' as const, 'mon' as const], start: '22:30', minutes: 240 }, grace_days: 3, updates: 'all' as const };
    expect(formOf(view({ status: status({ settings: { effective: eff } }) }))).toEqual({
      mode: 'A', days: ['mon', 'sat'], start: '22:30', minutes: 240, grace: '3', updates: 'all',
    });
    expect(formOf(view({ status: status({ settings: { effective: null, source: 'none' } }) }))).toEqual({
      mode: 'C', days: ['sun'], start: '03:00', minutes: 120, grace: '14', updates: 'security',
    });
    expect(formOf(null)).toEqual(formOf(view({ status: null, state: 'unreadable' })));
  });

  it('pending settings win over the effective ones', () => {
    const v = view({
      pending_settings: {
        v: 1, seq: 8, mode: 'B', window: { days: ['wed'], start: '01:00', minutes: 60 }, grace_days: 30, updates: 'all',
        written_at: '2026-04-20T09:00:30Z', actor: 'alice',
      },
    });
    expect(formOf(v)).toEqual({ mode: 'B', days: ['wed'], start: '01:00', minutes: 60, grace: '30', updates: 'all' });
  });

  it('the body is exactly the strict keys', () => {
    const b = bodyOf({ mode: 'A', days: ['sun', 'mon'], start: '04:15', minutes: 150, grace: '7', updates: 'all' });
    expect(b).toEqual({ mode: 'A', window: { days: ['mon', 'sun'], start: '04:15', minutes: 150 }, grace_days: 7, updates: 'all' });
    expect(Object.keys(b)).toEqual(['mode', 'window', 'grace_days', 'updates']);
    expect(Object.keys(b.window)).toEqual(['days', 'start', 'minutes']);
  });

  it('names what keeps the form from being sent', () => {
    const ok = { mode: 'C' as const, days: ['sun' as const], start: '03:00', minutes: 120, grace: '14', updates: 'security' as const };
    expect(formProblem(ok)).toBe('');
    expect(formProblem({ ...ok, days: [] })).toBe('Pick at least one day.');
    expect(formProblem({ ...ok, start: '' })).toBe('Pick a start time from 00:00 to 23:59.');
    expect(formProblem({ ...ok, start: '24:00' })).toBe('Pick a start time from 00:00 to 23:59.');
    expect(formProblem({ ...ok, grace: '0' })).toBe('The grace period is 1 to 90 days.');
    expect(formProblem({ ...ok, grace: '91' })).toBe('The grace period is 1 to 90 days.');
    expect(formProblem({ ...ok, grace: '2.5' })).toBe('The grace period is 1 to 90 days.');
    expect(formProblem({ ...ok, minutes: 30 })).toBe('The length is 60 to 360 minutes.');
  });

  it('says every reason id in words', () => {
    const ids = ['bad_seq', 'bad_mode', 'bad_days', 'duplicate_day', 'bad_start', 'bad_minutes', 'bad_grace', 'bad_updates', 'bad_time', 'bad_actor'];
    const words = ids.map((id) => refusalWords(`invalid host care settings: hostcare: invalid document: ${id}`));
    for (const [i, w] of words.entries()) {
      expect(w, ids[i]).not.toContain(ids[i]);
      expect(w, ids[i]).toMatch(/^The Hub refused the settings: .+\.$/);
    }
    expect(new Set(words).size).toBe(ids.length);
    expect(refusalWords('invalid host care settings: hostcare: invalid document: bad_grace')).toBe(
      'The Hub refused the settings: the grace period must be 1 to 90 days.'
    );
    // Anything else is said as the Hub said it.
    expect(refusalWords('invalid JSON body')).toBe('invalid JSON body');
  });

  it('describes the settings in one line', () => {
    expect(
      settingsWords({ mode: 'C', window: { days: ['sun'], start: '03:00', minutes: 120 }, grace_days: 14, updates: 'security' })
    ).toBe('Mode C · window Sun 03:00 for 2 h · grace 14 days · security updates');
    expect(
      settingsWords({ mode: 'A', window: { days: ['mon', 'wed'], start: '22:30', minutes: 90 }, grace_days: 1, updates: 'all' })
    ).toBe('Mode A · window Mon, Wed 22:30 for 1 h 30 min · grace 1 day · all updates');
  });
});
