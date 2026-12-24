/**
 * Plan 6 Task 11: the people SSH card's helpers (lib/ssh.ts): the short
 * fingerprint, the https-only download URL and the Hub-zone times (the
 * same rules as the Hub app's lib/access/model.ts and lib/time/hub-time.ts).
 */
import { describe, it, expect } from 'vitest';
import { httpsURL, shortFP, shortWhen } from '../lib/ssh';

describe('people lib/ssh', () => {
  it('shortFP keeps the first and last 4 after SHA256:', () => {
    expect(shortFP('SHA256:Ke77abcdefghijklmnopqrstuvwxyzu3Ld')).toBe('SHA256:Ke77…u3Ld');
    expect(shortFP('SHA256:abc')).toBe('SHA256:abc');
    expect(shortFP('')).toBe('');
    expect(shortFP(undefined)).toBe('');
  });

  it('httpsURL is the URL only when it is https', () => {
    expect(httpsURL('https://github.com/porelli/portcullis-hub/releases')).toBe(
      'https://github.com/porelli/portcullis-hub/releases'
    );
    expect(httpsURL('javascript:alert(1)')).toBe('');
    expect(httpsURL('http://example.org/')).toBe('');
    expect(httpsURL('not a url')).toBe('');
    expect(httpsURL(undefined)).toBe('');
  });

  it('shortWhen reads in the Hub zone', () => {
    const now = Date.parse('2026-11-17T12:00:00Z');
    expect(shortWhen('2026-11-17T18:00:00Z', 'UTC', now)).toBe('17 Nov, 18:00');
    expect(shortWhen('2026-11-17T18:00:00Z', 'Europe/Rome', now)).toBe('17 Nov, 19:00');
    expect(shortWhen('2025-12-22T11:40:00Z', 'UTC', now)).toBe('22 Dec 2025, 11:40');
    expect(shortWhen('', 'UTC', now)).toBe('—');
    expect(shortWhen('0001-01-01T00:00:00Z', 'UTC', now)).toBe('—');
    expect(shortWhen('2026-11-17T18:00:00Z', 'Not/AZone', now)).toBe('17 Nov, 18:00');
  });
});
