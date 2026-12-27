import { afterEach, describe, expect, it, vi } from 'vitest';
import { hubLocalToISO, isoToHubLocal } from '../lib/groups/until';

const NOW = Date.parse('2026-12-26T12:00:00Z');

describe('until in the Hub zone', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('Hub zone both ways', () => {
    // The browser's zone is far from the Hub's: it must not matter.
    vi.stubEnv('TZ', 'Pacific/Auckland');
    expect(isoToHubLocal('2027-01-31T17:00:00Z', 'Europe/Rome')).toBe('2027-01-31T18:00');
    expect(hubLocalToISO('2027-01-31T18:00', 'Europe/Rome', NOW)).toBe('2027-01-31T17:00:00Z');
    // Summer time: +2.
    expect(hubLocalToISO('2027-07-01T09:30', 'Europe/Rome', NOW)).toBe('2027-07-01T07:30:00Z');
    expect(isoToHubLocal('2027-07-01T07:30:00Z', 'Europe/Rome')).toBe('2027-07-01T09:30');
    expect(hubLocalToISO('2027-01-31T18:00', 'UTC', NOW)).toBe('2027-01-31T18:00:00Z');
    // Empty means no end.
    expect(hubLocalToISO('', 'Europe/Rome', NOW)).toBeNull();
    expect(isoToHubLocal(null, 'Europe/Rome')).toBe('');
    expect(isoToHubLocal('never', 'Europe/Rome')).toBe('');
    expect(isoToHubLocal('garbage', 'Europe/Rome')).toBe('');
    // The past and nonsense throw.
    expect(() => hubLocalToISO('2026-12-01T10:00', 'Europe/Rome', NOW)).toThrow('Pick a time in the future.');
    expect(() => hubLocalToISO('2027-02-30T10:00', 'Europe/Rome', NOW)).toThrow('Pick a time in the future.');
    expect(() => hubLocalToISO('tomorrow', 'Europe/Rome', NOW)).toThrow('Pick a time in the future.');
  });
});
