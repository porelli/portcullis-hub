/**
 * Plan 9f Task 2: a file-share password's line and actions by status
 * (web/myapps.js credHtml). A status the UI doesn't know offers nothing
 * (Review Focus 3).
 */
import { describe, it, expect } from 'vitest';
import { UNKNOWN_CRED, credLine } from '../lib/my-apps/cred';

const day = (iso: string | null | undefined) => (iso ? '3 Dec' : '—');

describe('credLine', () => {
  it('each status, and unknown fails closed', () => {
    expect(credLine({ status: 'active', since: '2026-12-03T10:00:00Z' }, 'bob', day)).toEqual({
      text: 'Password active since 3 Dec',
      parts: ['Password active since 3 Dec'],
      warn: false,
      actions: ['regen', 'revoke'],
    });
    const voided = credLine({ status: 'voided', since: '2026-12-18T10:00:00Z' }, 'bob', day);
    expect(voided.text).toBe('Your password was reset by a restore on 3 Dec; create a new one.');
    expect(voided.warn).toBe(true);
    expect(voided.actions).toEqual(['create']);

    const un = credLine({ status: 'unavailable' }, 'bob.rossi', day);
    expect(un.text).toBe("File sharing isn't available for the username bob.rossi; ask an administrator.");
    expect(un.parts[1]).toEqual({ mono: 'bob.rossi' });
    expect(un.warn).toBe(true);
    expect(un.actions).toEqual([]);
    expect(credLine({ status: 'unavailable' }, '', day).text).toBe(
      "File sharing isn't available for your username; ask an administrator."
    );

    expect(credLine({ status: 'none' }, 'bob', day)).toMatchObject({
      text: 'No password yet',
      warn: false,
      actions: ['create'],
    });

    for (const status of ['frozen', '', 'ACTIVE', 'revoked', '__proto__']) {
      const l = credLine({ status: status as 'active' }, 'bob', day);
      expect(l.text).toBe(UNKNOWN_CRED);
      expect(l.text).toBe("Your file-share password's state can't be shown right now.");
      expect(l.warn).toBe(true);
      expect(l.actions).toEqual([]);
    }
  });
});
