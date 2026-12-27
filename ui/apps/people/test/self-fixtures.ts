/**
 * One's own Sign-in view and mail view for the Plan 9e tests: the
 * mockup's bob (9b's signinView without the person-only fields), with a
 * limit of 3 browser certificates and the fresh-auth client.
 */
import type { MailPasswordView, MyMailView, MySignIn } from '@portcullis/api';
import { signinView } from './signin-fixtures';

export const FRESH = {
  authorize_url: 'https://auth.example.org/realms/portcullis/protocol/openid-connect/auth',
  client_id: 'portcullis-fresh-auth',
  redirect_uri: 'https://people.example.org/signin',
};

export function mySignIn(over: Partial<MySignIn> = {}, label?: string): MySignIn {
  const p = signinView({}, label);
  return {
    user: p.user,
    methods: p.methods,
    certificates: p.certificates,
    apps: p.apps,
    limits: {
      limits: { browser_cert_days: 30, browser_cert_max_active: 3, history_days: 365 },
      ceiling_days: 30,
      effective: { browser_cert_days: 30, browser_cert_max_active: 3, history_days: 365 },
    } as MySignIn['limits'],
    active_browser_certs: p.active_browser_certs,
    add_stronger: p.add_stronger,
    fresh_auth: FRESH,
    account_url: 'https://auth.example.org/realms/portcullis/account/account-security/signing-in',
    cert_fresh: ['passkey_synced', 'passkey_device', 'security_key', 'yubikey_cert'],
    cert_fresh_refusal: 'creating a certificate needs a passkey or YubiKey sign-in that people.example.org accepts',
    max_authenticators: 3,
    ...over,
  };
}

export function mailPw(over: Partial<MailPasswordView> = {}): MailPasswordView {
  return {
    id: 'm1',
    label: 'iPhone Mail',
    created_at: '2026-11-15T09:00:00Z',
    expires_at: null,
    last_used: null,
    status: 'active',
    state: 'active',
    ...over,
  };
}

export function myMail(over: Partial<MyMailView> = {}): MyMailView {
  return {
    addresses: ['bob@example.org', 'bob@team.example.org'],
    server: 'mail.example.org',
    imaps: 993,
    submissions: 465,
    submission: 587,
    username: 'bob@example.org',
    passwords: [
      mailPw(),
      mailPw({
        id: 'm2',
        label: 'Thunderbird',
        status: 'voided',
        state: 'reset_by_restore',
        voided_reason: 'reset by a restore',
        expires_at: '2027-11-15T09:00:00Z',
      }),
    ],
    max_passwords: 5,
    ...over,
  };
}
