import { describe, it, expect } from 'vitest';
import { Eye } from 'lucide-react';
import type { HistoryEntry } from '@portcullis/api';
import { HISTORY_PAGE, KIND_STYLE, SHORT, SOURCES, whatText } from '../lib/access/history';

function entry(over: Partial<HistoryEntry> = {}): HistoryEntry {
  return {
    time: '2026-11-20T10:00:00Z',
    kind: 'sign_in',
    methods: [],
    score: null,
    app: '',
    ip: '',
    browser: '',
    by: '',
    reason: '',
    detail: '',
    ...over,
  };
}

describe('access history', () => {
  it('the method and source words, verbatim', () => {
    expect(SHORT).toEqual({
      password: 'password',
      totp: 'authenticator code',
      passkey_synced: 'synced passkey',
      browser_cert: 'browser certificate',
      passkey_device: 'device-bound passkey',
      security_key: 'security key',
      yubikey_cert: 'YubiKey certificate',
    });
    expect(SOURCES).toEqual({
      keycloak: 'sign-ins and failed sign-ins',
      opened: 'apps opened',
      audit: 'certificate and help entries',
    });
    expect(HISTORY_PAGE).toBe(20);
  });

  it('whatText for every kind', () => {
    // TestAccessSignInHistoryNode's two rows.
    expect(whatText(entry({ kind: 'sign_in', methods: ['security_key'], browser: 'Firefox <i>' }))).toBe(
      'Signed in · security key'
    );
    expect(whatText(entry({ kind: 'failed', methods: ['password'], reason: 'bad' }))).toBe(
      'Sign-in failed · password: bad'
    );
    // Case for case.
    expect(whatText(entry({ kind: 'sign_in' }))).toBe('Signed in');
    expect(whatText(entry({ kind: 'sign_in', methods: ['password', 'totp', 'weird'] }))).toBe(
      'Signed in · password + authenticator code + weird'
    );
    expect(whatText(entry({ kind: 'step_up', methods: ['yubikey_cert'] }))).toBe(
      'Signed in with a stronger method · YubiKey certificate'
    );
    expect(whatText(entry({ kind: 'failed' }))).toBe('Sign-in failed');
    expect(whatText(entry({ kind: 'failed', reason: 'expired' }))).toBe('Sign-in failed: expired');
    expect(whatText(entry({ kind: 'confirmed', methods: ['passkey_synced'] }))).toBe(
      'Confirmed it was them · synced passkey'
    );
    expect(whatText(entry({ kind: 'opened', app: 'immich' }))).toBe('Opened immich');
    expect(whatText(entry({ kind: 'opened', methods: ['browser_cert'] }))).toBe(
      'Opened an app · browser certificate'
    );
    expect(whatText(entry({ kind: 'help', by: 'root' }))).toBe('Help from root');
    expect(whatText(entry({ kind: 'help', methods: ['password'] }))).toBe('Help from an administrator');
    expect(whatText(entry({ kind: 'method', detail: 'added a security key' }))).toBe(
      'Sign-in method · added a security key'
    );
    expect(whatText(entry({ kind: 'certificate' }))).toBe('Certificate');
    expect(whatText(entry({ kind: 'ssh_certificate', detail: 'issued for web' }))).toBe(
      'SSH certificate · issued for web'
    );
    expect(whatText(entry({ kind: 'impersonation', by: 'admin', reason: 'ticket 4' }))).toBe(
      'admin signed in as them · “ticket 4”'
    );
    expect(whatText(entry({ kind: 'impersonation' }))).toBe('Someone signed in as them');
    expect(whatText(entry({ kind: 'later_kind' as HistoryEntry['kind'] }))).toBe('later_kind');
    expect(whatText(entry({ kind: '' as HistoryEntry['kind'] }))).toBe('entry');
    expect(whatText(entry({ kind: 'sign_in', methods: undefined as unknown as string[], detail: 'x' }))).toBe(
      'Signed in · x'
    );
  });

  it('kind styles: failed red, impersonation amber with Eye, the others neutral', () => {
    const kinds: HistoryEntry['kind'][] = [
      'sign_in',
      'step_up',
      'failed',
      'confirmed',
      'opened',
      'help',
      'method',
      'certificate',
      'ssh_certificate',
      'impersonation',
    ];
    for (const k of kinds) expect(KIND_STYLE[k].icon).toBeTruthy();
    expect(KIND_STYLE.failed).toMatchObject({ variant: 'danger', word: 'failed' });
    expect(KIND_STYLE.impersonation).toMatchObject({ variant: 'warn', icon: Eye });
    for (const k of kinds.filter((k) => k !== 'failed' && k !== 'impersonation')) {
      expect(KIND_STYLE[k].variant).toBe('secondary');
    }
  });
});
