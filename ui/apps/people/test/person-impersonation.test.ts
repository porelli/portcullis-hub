/**
 * Plan 9b Task 7: signing in as someone else, the words: times in UTC
 * whatever the zone (TestImpersonationTimesUTC), the reason rule, the
 * refusal words by code (Review Focus 4), the stored start.
 */
import { describe, it, expect, afterEach } from 'vitest';
import {
  IMP_KEY,
  maxMinutesOf,
  minutesLeftWords,
  nextURL,
  reasonProblem,
  refusalWords,
  runningLine,
  startRecord,
} from '../lib/person/impersonation';

const oldTZ = process.env.TZ;
afterEach(() => {
  process.env.TZ = oldTZ;
  sessionStorage.clear();
});

const RUN = {
  admin: 'alice',
  person: 'bob',
  reason: 'checking his calendar sync',
  started: '2026-11-12T14:02:00Z',
  until: '2026-11-12T14:32:00Z',
};

describe('impersonation words', () => {
  it('UTC whatever the zone', () => {
    process.env.TZ = 'Pacific/Auckland';
    const now = Date.parse('2026-11-12T14:13:30Z');
    expect(runningLine(RUN, now)).toBe(
      'alice is signed in as bob since 14:02 UTC · reason “checking his calendar sync” · 19 min left (until 14:32 UTC)'
    );
    process.env.TZ = 'Europe/Rome';
    expect(runningLine(RUN, now)).toContain('since 14:02 UTC');
    // At least 1 while it runs; 0 once ended or unreadable.
    expect(minutesLeftWords(RUN.until, Date.parse('2026-11-12T14:31:59Z'))).toBe('1 min left');
    expect(minutesLeftWords(RUN.until, Date.parse('2026-11-12T14:33:00Z'))).toBe('0 min left');
    expect(minutesLeftWords('nope', 0)).toBe('0 min left');
    expect(maxMinutesOf(12)).toBe(12);
    expect([0, 31, undefined, null].map((n) => maxMinutesOf(n))).toEqual([30, 30, 30, 30]);
  });

  it('refusal words by code; an unknown code', () => {
    const w = (c: string) => refusalWords(c, 'gina');
    expect(w('target_admin')).toBe('Signing in as gina isn’t possible: gina is an administrator.');
    expect(w('switched_off')).toBe('Signing in as gina isn’t possible: it is switched off (Hub → Settings → Sign-in).');
    expect(w('self')).toBe('Signing in as gina isn’t possible: you can’t sign in as yourself.');
    expect(w('no_yubikey')).toBe(
      'Signing in as gina isn’t possible: it needs security keys or YubiKey certificates switched on.'
    );
    for (const c of [
      'protected',
      'disabled',
      'caller_running',
      'target_running',
      'unfinished',
      'admins_only',
      'reason',
      'no_session',
      'unavailable',
    ]) {
      expect(w(c)).toMatch(/^Signing in as gina isn’t possible: .+\.$/);
    }
    expect(w('unfinished')).toBe(
      'Signing in as gina isn’t possible: gina has an unfinished sign-in step (a setup link?): finish or cancel it first.'
    );
    // Unknown: never the raw code; no code: the Hub's text; nothing: right now.
    expect(w('constructor')).toBe('Signing in as gina isn’t possible right now.');
    expect(refusalWords('brand_new', 'gina', 'some text')).toBe('Signing in as gina isn’t possible right now.');
    expect(refusalWords('', 'gina', 'the Hub says no.')).toBe('Signing in as gina isn’t possible: the Hub says no.');
    expect(refusalWords(undefined, 'gina')).toBe('Signing in as gina isn’t possible right now.');
  });

  it('the reason rule, the start link and the stored start', () => {
    expect(reasonProblem('ok')).toBe('Type a reason (3–200 characters, one line).');
    expect(reasonProblem('two\nlines')).not.toBe('');
    expect(reasonProblem('a\u202eb c')).not.toBe('');
    expect(reasonProblem('x'.repeat(201))).not.toBe('');
    expect(reasonProblem('  checking his calendar sync  ')).toBe('');
    expect(reasonProblem('😀😀😀')).toBe('');

    expect(nextURL('https://auth.example.org/x', 'https:')).toBe('https://auth.example.org/x');
    expect(nextURL('http://auth.example.org/x', 'https:')).toBe('');
    expect(nextURL('http://127.0.0.1/x', 'http:')).toBe('http://127.0.0.1/x');
    expect(nextURL('javascript:alert(1)', 'http:')).toBe('');
    expect(nextURL(undefined, 'https:')).toBe('');

    expect(startRecord.get()).toBeNull();
    startRecord.set({ user: 'bob', id: 'imp-1' });
    expect(JSON.parse(sessionStorage.getItem(IMP_KEY)!)).toEqual({ user: 'bob', id: 'imp-1' });
    expect(startRecord.get()).toEqual({ user: 'bob', id: 'imp-1' });
    sessionStorage.setItem(IMP_KEY, '{"user":1}');
    expect(startRecord.get()).toBeNull();
    sessionStorage.setItem(IMP_KEY, 'not json');
    expect(startRecord.get()).toBeNull();
    startRecord.forget();
    expect(sessionStorage.length).toBe(0);
  });
});
