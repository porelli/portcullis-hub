// The browser's zone for this file: Auckland (UTC+13 in December), far
// from the Hub's Rome (UTC+1). Node re-reads TZ when it is assigned, and
// vitest runs each test file in its own worker, so the zone is set before
// anything here formats a date. The first test proves it took effect, so
// the Hub-zone assertions can't pass by accident.
process.env.TZ = 'Pacific/Auckland';

import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { screen } from '@testing-library/react';
import {
  formatHubDateTime,
  formatHubHHMM,
  agoWords,
  hubDate,
  shortHubDateTime,
  useHubTime,
} from '../lib/time/hub-time';
import { json, makeSession, mockApi, renderWithSession } from '../../../packages/ui/test/session-fixture';

const ISO = '2026-12-22T01:30:00Z';

describe('hub time', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('a zone the browser lacks formats in UTC instead of throwing', () => {
    expect(formatHubDateTime(ISO, 'Not/AZone')).toBe('22 Dec 2026, 01:30');
    expect(formatHubHHMM(ISO, 'Local')).toBe('01:30');
    // Cached per zone: a second call answers the same.
    expect(formatHubDateTime(ISO, 'Not/AZone')).toBe('22 Dec 2026, 01:30');
  });

  it("formats in the Hub's zone, not the browser's", () => {
    // The browser zone really is Auckland: its own formatting is 14:30.
    expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('Pacific/Auckland');
    expect(new Date(ISO).getHours()).toBe(14);
    expect(
      new Date(ISO).toLocaleString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    ).toBe('14:30');
    // The Hub's zone wins.
    expect(formatHubDateTime(ISO, 'Europe/Rome')).toBe('22 Dec 2026, 02:30');
    expect(formatHubDateTime(ISO, 'UTC')).toBe('22 Dec 2026, 01:30');
  });

  it("the join is ours, whatever the engine's literals", () => {
    // WebKit-style parts: " at " between the date and the time, and an
    // engine that writes midnight as 24.
    const spy = vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts').mockReturnValue([
      { type: 'day', value: '22' },
      { type: 'literal', value: '/' },
      { type: 'month', value: '12' },
      { type: 'literal', value: '/' },
      { type: 'year', value: '2026' },
      { type: 'literal', value: ' at ' },
      { type: 'hour', value: '24' },
      { type: 'literal', value: '.' },
      { type: 'minute', value: '05' },
    ]);
    try {
      expect(formatHubDateTime(ISO, 'Europe/Rome')).toBe('22 Dec 2026, 00:05');
      expect(formatHubHHMM(ISO, 'Europe/Rome')).toBe('00:05');
    } finally {
      spy.mockRestore();
    }
  });

  it('short months are fixed English, never "Sept"', () => {
    expect(formatHubDateTime('2026-09-05T08:07:00Z', 'UTC')).toBe('5 Sep 2026, 08:07');
    expect(formatHubDateTime('2026-12-31T23:30:00Z', 'Europe/Rome')).toBe('1 Jan 2027, 00:30');
    expect(formatHubHHMM('2026-12-21T23:00:00Z', 'Europe/Rome')).toBe('00:00');
  });

  it('short times drop the current year', () => {
    const now = Date.parse('2026-12-24T09:00:00Z');
    // The Hub's zone (Rome), never the browser's (Auckland: 23 Dec 00:40 would be 23 Dec 13:40).
    expect(shortHubDateTime('2026-12-22T10:40:00Z', 'Europe/Rome', now)).toBe('22 Dec, 11:40');
    expect(shortHubDateTime('2025-12-22T10:40:00Z', 'Europe/Rome', now)).toBe('22 Dec 2025, 11:40');
    // The year is the zone's: 31 Dec 23:30 UTC is already 2027 in Rome.
    expect(shortHubDateTime('2026-12-31T23:30:00Z', 'Europe/Rome', now)).toBe('1 Jan 2027, 00:30');
    expect(shortHubDateTime('2026-12-31T23:30:00Z', 'Europe/Rome', Date.parse('2027-01-01T00:00:00Z'))).toBe(
      '1 Jan, 00:30'
    );
    expect(hubDate('2026-12-29T10:00:00Z', 'Europe/Rome')).toBe('29 Dec 2026');
    expect(hubDate('2026-12-28T23:30:00Z', 'Europe/Rome')).toBe('29 Dec 2026');
    // None, unreadable or before 2000 (a zero time) reads "—", as the old when() did.
    for (const bad of ['', 'not a time', '0001-01-01T00:00:00Z', '1999-12-31T12:00:00Z']) {
      expect(shortHubDateTime(bad, 'Europe/Rome', now)).toBe('—');
      expect(hubDate(bad, 'Europe/Rome')).toBe('—');
    }
    expect(shortHubDateTime(undefined as unknown as string, 'Europe/Rome', now)).toBe('—');
    expect(hubDate(null as unknown as string, 'Europe/Rome')).toBe('—');
  });

  it('an unreadable time reads as given', () => {
    expect(formatHubDateTime('not a time', 'Europe/Rome')).toBe('not a time');
  });

  it('ago words', () => {
    const now = Date.UTC(2026, 11, 22, 12, 0, 0);
    const at = (s: number) => new Date(now - s * 1000).toISOString();
    expect(agoWords(at(9 * 3600), now)).toBe('9 hours ago');
    expect(agoWords(at(-15 * 3600), now)).toBe('in 15 hours');
    expect(agoWords(at(1), now)).toBe('just now');
    expect(agoWords(at(3 * 86400), now)).toBe('3 days ago');
    expect(agoWords(at(45), now)).toBe('45 seconds ago');
    expect(agoWords(at(20 * 60), now)).toBe('20 minutes ago');
  });

  it("useHubTime reads the session's time_zone", async () => {
    mockApi({ 'GET /api/session': () => json(makeSession({ time_zone: 'Europe/Rome' })) });
    function Probe() {
      const t = useHubTime();
      return React.createElement(
        'p',
        { 'data-testid': 'probe' },
        [
          t.zone,
          t.dateTime(ISO),
          t.hhmm(ISO),
          t.ago(ISO, Date.parse(ISO) + 2 * 86400000),
          t.short('2020-03-04T05:06:00Z'),
          t.date(ISO),
        ].join(' | ')
      );
    }
    renderWithSession(React.createElement(Probe));
    expect(await screen.findByTestId('probe')).toHaveTextContent(
      'Europe/Rome | 22 Dec 2026, 02:30 | 02:30 | 2 days ago | 4 Mar 2020, 06:06 | 22 Dec 2026'
    );
  });
});
