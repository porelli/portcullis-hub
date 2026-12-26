/**
 * A person's sign-in view for the Sign-in card tests (the mockup's bob):
 * a synced passkey and a YubiKey touch, an authenticator app, two live
 * browser certificates and an expired one, a YubiKey certificate.
 */
import type { HelpCan, PersonSignIn } from '@portcullis/api';

export const NO_HELP: HelpCan = {
  setup_link: false,
  remove_passkeys: false,
  remove_authenticators: false,
  revoke: false,
  issue: false,
  password: false,
  impersonate: false,
  require_passkey: false,
  clear_actions: false,
  mail_aliases: false,
  mail_revoke: false,
  vpn_remove: false,
  ssh_revoke: false,
};
export const ALL_HELP: HelpCan = Object.fromEntries(Object.keys(NO_HELP).map((k) => [k, true])) as HelpCan;

export function signinView(over: Partial<PersonSignIn> = {}, label = 'iPhone'): PersonSignIn {
  return {
    user: 'bob',
    methods: [
      { id: 'password', label: 'Password', on: true, state: 'set', password_set_at: '2026-11-02T10:00:00Z' },
      {
        id: 'totp',
        label: 'Authenticator app',
        on: true,
        state: 'set',
        authenticators: [{ id: 'otp-1', label: 'Pixel', created_at: '2026-10-01T10:00:00Z' }],
      },
      {
        id: 'passkey_synced',
        label: 'Synced passkey',
        on: true,
        state: 'set',
        passkeys: [
          { id: 'pk-1', label, kind: 'passkey_synced', model: 'iCloud Keychain', created_at: '2026-09-01T10:00:00Z' },
        ],
      },
      { id: 'browser_cert', label: 'Browser certificate', on: true, state: 'set' },
      { id: 'passkey_device', label: 'Device-bound passkey', on: false, state: 'off' },
      {
        id: 'security_key',
        label: 'Security key',
        on: true,
        state: 'set',
        passkeys: [
          {
            id: 'sk-1',
            label: 'Blue key',
            kind: 'security_key',
            model: 'YubiKey 5C',
            created_at: '2026-08-01T10:00:00Z',
          },
        ],
      },
      { id: 'yubikey_cert', label: 'YubiKey certificate', on: true, state: 'set' },
    ],
    certificates: [
      {
        serial: '4F2A9C01',
        kind: 'browser',
        status: 'valid',
        not_before: '2026-12-01T00:00:00Z',
        not_after: '2027-03-01T00:00:00Z',
      },
      {
        serial: '4F2A9C00',
        kind: 'browser',
        status: 'expiring',
        not_before: '2026-11-01T00:00:00Z',
        not_after: '2026-12-25T12:00:00Z',
      },
      {
        serial: '3E000001',
        kind: 'browser',
        status: 'expired',
        not_before: '2025-01-01T00:00:00Z',
        not_after: '2025-06-01T00:00:00Z',
      },
      {
        serial: '7E00B1C5',
        kind: 'yubikey',
        status: 'revoked',
        not_before: '2026-01-01T00:00:00Z',
        not_after: '2027-01-01T00:00:00Z',
      },
    ],
    apps: [
      {
        kind: 'instance',
        id: 'jellyfin',
        name: 'Jellyfin',
        template: 'standard',
        template_name: 'Standard',
        score: null as never,
        ok: true,
      },
      {
        kind: 'instance',
        id: 'vault',
        name: 'Vault',
        template: 'strong',
        template_name: 'Strong',
        score: null as never,
        ok: false,
      },
      {
        kind: 'instance',
        id: 'wiki',
        name: 'Wiki',
        template: 'x',
        template_name: 'Custom',
        score: null as never,
        ok: null,
      },
    ],
    limits: { limits: {} as never, ceiling_days: 0, effective: { browser_cert_max_active: 3 } as never },
    active_browser_certs: 2,
    add_stronger: true,
    fresh_auth: {
      authorize_url: 'https://auth.example.org/realms/portcullis/protocol/openid-connect/auth',
      client_id: 'portcullis-people',
      redirect_uri: 'https://people.example.org/freshauth/callback',
    } as never,
    account_url: '',
    cert_fresh: ['security_key'],
    cert_fresh_refusal: '',
    max_authenticators: 3,
    can: NO_HELP,
    impersonation: null,
    impersonate_refusal: '',
    impersonate_refusal_code: '',
    max_minutes: 30,
    ...over,
  };
}
