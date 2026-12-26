import { describe, it, expect } from 'vitest';
import { appliedNote } from '../lib/applied';

describe('appliedNote', () => {
  it('leads by code; the non-admin text; unknown code', () => {
    expect(appliedNote({ applied: true })).toBeUndefined();
    expect(appliedNote({ applied: true, why: '' })).toBeUndefined();
    // A non-admin: the Hub's why is the same sentence; the lead is from the code.
    expect(
      appliedNote({
        applied: false,
        why: 'saved, not applied yet: it applies at the next directory sync',
        why_code: 'pending_sync',
      })
    ).toEqual({ tone: 'info', text: 'Saved, not applied yet: it applies at the next directory sync.' });
    expect(appliedNote({ applied: false, why: 'LLDAP is unavailable', why_code: 'ldap_down' })).toEqual({
      tone: 'warn',
      text: 'Saved, not applied yet: LLDAP can’t be reached right now.',
    });
    expect(
      appliedNote({ applied: false, why: 'stored, but applying it took over 10s', why_code: 'timed_out' })?.text
    ).toBe('Saved; applying it goes on in the background.');
    expect(appliedNote({ applied: true, why: 'family: field city is unknown', why_code: 'group_problems' })).toEqual({
      tone: 'warn',
      text: 'Applied, with problems: family: field city is unknown',
    });
    // Another code, or an unknown one: the general lead, then the why.
    expect(
      appliedNote({
        applied: false,
        why: 'LLDAP is read-only right now. bob is added to family at the next sync.',
        why_code: 'refused',
      })?.text
    ).toBe('Saved, not applied yet: LLDAP is read-only right now. bob is added to family at the next sync.');
    expect(appliedNote({ applied: false, why: 'something', why_code: 'nuclear' })?.text).toBe(
      'Saved, not applied yet: something'
    );
    expect(appliedNote({ applied: false, why_code: '__proto__' })?.text).toBe('Saved, not applied yet.');
    // Not a settle answer at all.
    expect(appliedNote(null)).toBeUndefined();
    expect(appliedNote({ applied: 'no' as never, why: 'x' })).toBeUndefined();
  });
});
