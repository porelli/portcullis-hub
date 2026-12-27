/**
 * Plan 9f Task 2: My apps' value and entry models (web/myapps.js word for
 * word): when a change applies, where a value comes from, an entry's
 * status line, its HTML pattern and how its input is read.
 */
import { describe, it, expect } from 'vitest';
import type { MyAppEntry } from '@portcullis/api';
import {
  APPLIES,
  ENTRY_APPLIES,
  EMPTY_ERROR,
  INT_ERROR,
  entryStatus,
  htmlPattern,
  readEntry,
  reasonText,
  wordsOf,
} from '../lib/my-apps/entry';

const day = (iso: string | null | undefined) => (iso ? 'DAY(' + iso + ')' : '—');

function entry(over: Partial<MyAppEntry> = {}): MyAppEntry {
  return { key: 'k', label: 'K', applies: 'live', input: { type: 'text' }, value: null, ...over };
}

describe('my-apps entry model', () => {
  it('applies, reasons, status, pattern and reading', () => {
    expect(wordsOf(APPLIES, 'live')).toBe('a change applies at once');
    expect(wordsOf(APPLIES, 'account_creation')).toBe(
      'set when your account is created in the app (an existing account keeps its value)'
    );
    expect(wordsOf(APPLIES, 'restart')).toBe('a change applies after the app restarts');
    expect(wordsOf(APPLIES, 'nope')).toBe('');
    expect(wordsOf(APPLIES, 'toString')).toBe('');
    expect(wordsOf(ENTRY_APPLIES, 'live')).toBe('the app picks it up within about a minute');
    expect(wordsOf(ENTRY_APPLIES, 'next_request')).toBe('applies to your next requests to the app');
    expect(wordsOf(ENTRY_APPLIES, 'account_creation')).toBe('');

    expect(reasonText({ source: 'group', group: 'family' })).toBe('from family');
    expect(reasonText({ source: 'group' })).toBe('from one of your groups');
    expect(reasonText({ source: 'combined', groups: ['a', 'b'] })).toBe('from a, b');
    expect(reasonText({ source: 'combined' })).toBe('from your groups');
    expect(reasonText({ source: 'default' })).toBe('everyone with access');
    expect(reasonText({ source: 'fail-closed' })).toBe(
      "the most restrictive value: your groups' settings could not be combined safely"
    );
    expect(reasonText({ source: 'secret' })).toBe('');
    expect(reasonText(undefined)).toBe('');

    expect(entryStatus(entry(), day)).toBe('Not set');
    expect(entryStatus(entry({ value: false, updated_at: '2026-12-20T10:00:00Z' }), day)).toBe(
      'Saved DAY(2026-12-20T10:00:00Z) · the app picks it up within about a minute'
    );
    expect(entryStatus(entry({ value: 'x', applies: 'odd', updated_at: 'T' }), day)).toBe('Saved DAY(T)');
    expect(entryStatus(entry({ value: 'x', set_by_admin: true, updated_at: 'T' }), day)).toBe(
      'Set by an administrator on DAY(T)'
    );

    expect(htmlPattern('^a|b$')).toBe('(?:a|b)');
    expect(htmlPattern('^\\$x$')).toBe('(?:\\$x)');
    expect(htmlPattern('a\\$')).toBe('(?:a\\$)');
    expect(htmlPattern('@[a-z]+:example\\.org')).toBe('(?:@[a-z]+:example\\.org)');
    // The browser's v flag refuses a bare - in a class: no attribute (the Hub checks at save).
    expect(htmlPattern('^@[a-z0-9._=-]+:[a-z0-9.-]+$')).toBe('');
    expect(htmlPattern('^@[a-z0-9._=\\-]+$')).toBe('(?:@[a-z0-9._=\\-]+)');

    expect(readEntry('int', 'three')).toEqual({ error: INT_ERROR });
    expect(readEntry('int', '')).toEqual({ error: INT_ERROR });
    expect(readEntry('int', '1.5')).toEqual({ error: INT_ERROR });
    expect(readEntry('int', '-3')).toEqual({ value: -3 });
    expect(readEntry('int', ' 4 ')).toEqual({ value: 4 });
    expect(readEntry('bool', true)).toEqual({ value: true });
    expect(readEntry('bool', false)).toEqual({ value: false });
    expect(readEntry('text', '')).toEqual({ error: EMPTY_ERROR });
    expect(readEntry('enum', '')).toEqual({ error: EMPTY_ERROR });
    expect(readEntry('text', '@bob:example.org')).toEqual({ value: '@bob:example.org' });
    expect(readEntry('text', ' keeps spaces ')).toEqual({ value: ' keeps spaces ' });
  });
});
