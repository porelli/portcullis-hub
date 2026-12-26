import { describe, it, expect } from 'vitest';
import type { SignInMethodRow } from '@portcullis/api';
import { certTag, historyLine, methodLine, unknownNote } from '../lib/signin/methods';
import { signinView } from './signin-fixtures';

const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : '');
const NOW = Date.parse('2026-12-22T12:00:00Z');

describe('methodLine', () => {
  it('method lines for every state, person and self', () => {
    const v = signinView();
    const m = (id: string) => v.methods.find((x) => x.id === id)!;
    const line = (row: SignInMethodRow, mode: 'self' | 'person' = 'person') => methodLine(row, v, mode, day);
    expect(line(m('password'))).toEqual({
      sub: 'set 2026-11-02 · weakest: some apps may not accept it',
      tag: { word: 'set', tone: 'success' },
    });
    expect(line({ ...m('password'), state: 'unknown' })).toEqual({
      sub: 'couldn’t be read right now',
      tag: { word: 'unknown', tone: 'warn' },
    });
    expect(line({ ...m('password'), state: 'none' }).sub).toBe('not set · weakest: some apps may not accept it');
    expect(line(m('passkey_device'))).toEqual({
      sub: 'a passkey that never leaves its device',
      tag: { word: 'off on this server', tone: 'outline' },
    });
    expect(line(m('passkey_synced')).tag).toEqual({ word: '1', tone: 'success' });
    expect(line({ ...m('security_key'), passkeys: [], state: 'none' })).toEqual({
      sub: 'none yet',
      tag: { word: 'none', tone: 'outline' },
    });
    expect(line(m('totp')).sub).toBe('after your password (or key)');
    const three = { ...m('totp'), authenticators: [1, 2, 3].map((i) => ({ id: `a${i}`, label: 'x', created_at: '' })) };
    expect(line(three).sub).toBe('after your password (or key) · 3 set up: the most allowed');
    expect(line({ ...m('totp'), authenticators: [], state: 'none' }).sub).toBe(
      'none yet · a code from an authenticator app on your phone, after your password (or key)'
    );
    expect(line(m('browser_cert'))).toEqual({
      sub: 'a file you install in this browser / computer · 2 of 3 allowed',
      tag: { word: '2', tone: 'success' },
    });
    // The only YubiKey certificate is revoked: none yet (self: an administrator issues it).
    expect(line(m('yubikey_cert')).sub).toBe('none yet');
    expect(line(m('yubikey_cert'), 'self').sub).toBe('none yet: an administrator issues it');
    const live = signinView({
      certificates: [
        { serial: 'A', kind: 'yubikey', status: 'valid', not_before: '', not_after: '2027-06-01T00:00:00Z' },
      ],
    });
    expect(
      methodLine(
        live.methods.find((x) => x.id === 'yubikey_cert')!,
        live,
        'person',
        day
      )
    ).toEqual({
      sub: 'valid until 2027-06-01',
      tag: { word: 'valid', tone: 'success' },
    });
  });

  it('certificate tags, history lines and the unknown note', () => {
    expect(certTag({ status: 'valid', not_after: '' }, NOW).word).toBe('valid');
    expect(certTag({ status: 'expiring', not_after: '2026-12-25T12:00:00Z' }, NOW).word).toBe('expires in 3 days');
    expect(certTag({ status: 'expiring', not_after: '2026-12-22T11:00:00Z' }, NOW).word).toBe('expires today');
    expect(certTag({ status: 'expired', not_after: '' }, NOW)).toEqual({ word: 'expired', tone: 'danger' });
    expect(certTag({ status: 'revoked', not_after: '' }, NOW).word).toBe('revoked');
    expect(certTag({ status: 'odd' as never, not_after: '' }, NOW).word).toBe('unknown');
    expect(historyLine({ kind: 'sign_in', methods: ['security_key'], ip: '203.0.113.7', browser: 'Firefox' })).toEqual({
      what: 'Signed in · security key',
      kind: 'ok',
      where: 'Firefox · 203.0.113.7',
    });
    expect(historyLine({ kind: 'failed', methods: ['password'], reason: 'bad' }).what).toBe(
      'Sign-in failed · password: bad'
    );
    expect(historyLine({ kind: 'impersonation', by: 'alice', reason: 'checking' })).toMatchObject({
      what: 'alice signed in as you · “checking”',
      kind: 'imp',
    });
    expect(historyLine({ kind: 'sign_in', detail: 'Setup link used' }).what).toBe('Signed in · Setup link used');
    expect(historyLine({ kind: 'weird' as never }).what).toBe('weird');
    expect(unknownNote(['keycloak', '<x>'])).toBe(
      'Some of the history couldn’t be read right now (sign-ins and failed sign-ins, <x>): what’s shown may be incomplete.'
    );
    expect(unknownNote([])).toBe('');
  });
});
