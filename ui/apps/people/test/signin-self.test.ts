/** Plan 9e Task 2: one's own Sign-in page's model (the old mysignin.js self mode). */
import { describe, it, expect } from 'vitest';
import {
  accountURL,
  authActionWords,
  browserCertLimit,
  certFreshProblem,
  daysProblem,
  mayAddCode,
  passwordProblem,
  safeFilename,
  selfOffers,
} from '../lib/signin/self';
import { labelProblem } from '../lib/signin/labels';
import { mySignIn } from './self-fixtures';

describe('self model', () => {
  it('offers: read-only, server-managed, methods off', () => {
    const v = mySignIn();
    const ro = selfOffers(v, 'alice');
    expect(Object.values(ro).every((x) => x === false)).toBe(true);
    expect(selfOffers(v, '')).toEqual({
      password: true,
      addPasskey: true,
      rename: true,
      authenticators: true,
      createBrowser: true,
      revokeOwnBrowser: true,
      renew: true,
      managed: false,
    });
    const managed = selfOffers(mySignIn({ user: 'portcullis-x' }), '');
    expect(managed).toEqual({
      password: false,
      addPasskey: true,
      rename: true,
      authenticators: false,
      createBrowser: false,
      revokeOwnBrowser: false,
      renew: false,
      managed: true,
    });
    expect(selfOffers(mySignIn({ user: 'Admin' }), '').managed).toBe(true);
    // A method switched off (or not `on`) offers nothing.
    const off = mySignIn({
      methods: mySignIn().methods.map((m) =>
        m.id === 'password' ? { ...m, state: 'off' as const } : m.id === 'totp' ? { ...m, on: false } : m
      ),
    });
    expect(selfOffers(off, '').password).toBe(false);
    expect(selfOffers(off, '').authenticators).toBe(false);
  });

  it('account URL https only; certificates checked before the window', () => {
    expect(accountURL(mySignIn(), 'https:')).toBe(
      'https://auth.example.org/realms/portcullis/account/account-security/signing-in'
    );
    expect(accountURL(mySignIn({ account_url: 'http://auth.example.org/x' }), 'https:')).toBe('');
    expect(accountURL(mySignIn({ account_url: 'http://localhost:8080/x' }), 'http:')).toBe('http://localhost:8080/x');
    expect(accountURL(mySignIn({ account_url: 'javascript:alert(1)' }), 'https:')).toBe('');
    expect(accountURL(mySignIn({ account_url: ' https://x' }), 'https:')).toBe('');
    expect(accountURL(mySignIn({ account_url: '' }), 'https:')).toBe('');

    // Set passkeys meet cert_fresh: go ahead.
    expect(certFreshProblem(mySignIn())).toBe('');
    // cert_fresh: synced passkeys only, and none set: the refusal.
    const methods = mySignIn().methods.map((m) => (m.id === 'passkey_synced' ? { ...m, state: 'none' as const } : m));
    const v = mySignIn({ cert_fresh: ['passkey_synced'], methods });
    expect(certFreshProblem(v)).toBe(
      'creating a certificate needs a passkey or YubiKey sign-in that people.example.org accepts'
    );
    expect(certFreshProblem(mySignIn({ cert_fresh: [], cert_fresh_refusal: '' }))).toBe(
      'creating a certificate needs a passkey or YubiKey sign-in'
    );
  });

  it('add code: add_stronger or a strong enough set method', () => {
    expect(mayAddCode(mySignIn({ add_stronger: true }))).toBe(true);
    // add_stronger off, a passkey set (2.5 ≥ 1.5): offered.
    expect(mayAddCode(mySignIn({ add_stronger: false }))).toBe(true);
    // add_stronger off and only a password: ask your admin.
    const pwOnly = mySignIn({
      add_stronger: false,
      methods: mySignIn().methods.map((m) => (m.id === 'password' ? m : { ...m, state: 'none' as const })),
    });
    expect(mayAddCode(pwOnly)).toBe(false);
    // An unknown method id never counts.
    expect(
      mayAddCode(
        mySignIn({ add_stronger: false, methods: [{ id: 'constructor', label: 'x', on: true, state: 'set' }] })
      )
    ).toBe(false);
  });

  it('password, days and filename rules', () => {
    expect(passwordProblem('a'.repeat(11), 'a'.repeat(11))).toBe('The password must be 12 to 128 characters.');
    expect(passwordProblem('a'.repeat(129), 'a'.repeat(129))).toBe('The password must be 12 to 128 characters.');
    expect(passwordProblem('a'.repeat(12), 'b'.repeat(12))).toBe('The two passwords differ.');
    expect(passwordProblem('a'.repeat(12), 'a'.repeat(12))).toBe('');
    expect(daysProblem('07', 30)).toBe('');
    expect(daysProblem('30', 30)).toBe('');
    expect(daysProblem('3.5', 30)).toBe('Pick 1 to 30 days.');
    expect(daysProblem('31', 30)).toBe('Pick 1 to 30 days.');
    expect(daysProblem('0', 30)).toBe('Pick 1 to 30 days.');
    expect(daysProblem('', 30)).toBe('Pick 1 to 30 days.');
    expect(safeFilename('../../x.p12')).toBe('browser-certificate.p12');
    expect(safeFilename('../../etc/passwd.p12')).toBe('browser-certificate.p12');
    expect(safeFilename('bob-browser-certificate-20261222.p12')).toBe('bob-browser-certificate-20261222.p12');
    expect(safeFilename('a b/c.p12')).toBe('abc.p12');
    expect(safeFilename('')).toBe('browser-certificate.p12');
    expect(browserCertLimit(mySignIn())).toEqual({ active: 2, max: 3, full: false });
    expect(browserCertLimit(mySignIn({ active_browser_certs: 3 }))).toEqual({ active: 3, max: 3, full: true });
  });

  it('label rules', () => {
    expect(labelProblem('a'.repeat(65), 'passkey')).toBe('A passkey name is 1–64 characters on one line.');
    expect(labelProblem('a\u202eb', 'passkey')).toBe('A passkey name is 1–64 characters on one line.');
    expect(labelProblem('   ', 'authenticator')).toBe('An authenticator name is 1–64 characters on one line.');
    expect(labelProblem('a\nb', 'mail')).toBe('A mail password label is 1–64 characters on one line.');
    expect(labelProblem('“iPhone”</b>', 'mail')).toBe('');
    expect(labelProblem('🔑'.repeat(64), 'passkey')).toBe('');
  });

  it('authenticator words', () => {
    expect(authActionWords('add', 'success', 0, 1)).toEqual({
      text: 'Authenticator app added. Add a second one (another phone, or a password manager) so you can still sign in if you lose this one.',
      ok: true,
    });
    expect(authActionWords('add', 'success', 1, 2)).toEqual({ text: 'Authenticator app added.', ok: true });
    expect(authActionWords('replace', 'success', 1, 1)).toEqual({ text: 'Authenticator app replaced.', ok: true });
    expect(authActionWords('remove', 'success', 2, 1)).toEqual({ text: 'Authenticator app removed.', ok: true });
    expect(authActionWords('add', 'cancelled', 0, 0)).toEqual({ text: 'Nothing changed.', ok: true });
    expect(authActionWords('add', 'error', 0, 0)).toEqual({ text: 'That didn’t work: nothing changed.', ok: false });
    expect(authActionWords('add', '', 0, 0).ok).toBe(false);
  });
});
