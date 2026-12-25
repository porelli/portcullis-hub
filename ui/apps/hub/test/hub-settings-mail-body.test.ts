/**
 * Plan 7d Task 2: Settings → Mail's drafts and save bodies (the old
 * readSettings / readSensitive, plus quota ids and the default size), the
 * bounds checks keyed by the API's field names (Review Focus 3), and the
 * change count.
 */
import { describe, it, expect } from 'vitest';
import type { MailBounds, MailSettingsView } from '@portcullis/api';
import {
  changesOf,
  draftOf,
  everydayBody,
  newQuotaRow,
  quotaField,
  sensitiveBody,
  sensitiveDraftOf,
  sensitiveSaveBody,
  settingsBody,
  validateSensitive,
  validateSettings,
  type SettingsDraft,
} from '../lib/hub-settings/mail/body';

const GiB = 2 ** 30;

const BOUNDS: MailBounds = {
  junk_score: { min: 1, max: 99 },
  reject_score: { min: 2, max: 100 },
  recipients_per_hour: { min: 1, max: 100000 },
  recipients_per_day: { min: 1, max: 100000 },
  quota_bytes: { min: 1, max: 2 ** 40 },
  quota_rows: { min: 0, max: 100 },
  list_entries: { min: 0, max: 1000 },
  relay_port: { min: 1, max: 65535 },
  duration_hours: { min: 24, max: 8760 },
};

// TestSettingsMailPanel's view, with 7d's additions.
const VIEW = {
  mail: 'on',
  kubernetes: false,
  hostname: 'mail.example.org',
  primary_domain: 'example.org',
  domains: [
    { name: 'example.org', enabled: true, state: 'on', groups: [], main: true },
    {
      name: 'team-b.example.net',
      enabled: false,
      state: 'draining',
      groups: ['team_b<x>'],
      main: false,
    },
  ],
  spam: {
    reject_score: 15,
    junk_score: 5,
    dnsbl: { spamhaus: true, spamcop: false, barracuda: true },
    allow: ['a.example'],
    block: [],
  },
  limits: { recipients_per_hour: 300, recipients_per_day: 1000 },
  quotas: [{ id: 'q-1', group: 'team_b', bytes: 21474836480 }],
  quota_default_bytes: 10 * GiB,
  bounds: BOUNDS,
  lists: [],
  relay: null,
  submission_lan_only: false,
  dkim_rotate: '4320h',
  former_retention: '720h',
  pending_removal: null,
} as unknown as MailSettingsView;

const RELAY_VIEW = {
  ...VIEW,
  relay: {
    host: 'smtp.example.net',
    port: 587,
    username: 'u',
    spf_include: '_spf.example.net',
    password_set: true,
  },
} as MailSettingsView;

describe('mail save bodies', () => {
  it('the draft reads the view as typed strings', () => {
    const d = draftOf(VIEW);
    expect(d).toEqual({
      primary_domain: 'example.org',
      junk: '5',
      reject: '15',
      dnsbl: { spamhaus: true, spamcop: false, barracuda: true },
      allow: 'a.example',
      block: '',
      rph: '300',
      rpd: '1000',
      quotas: [{ id: 'q-1', key: 'q-1', group: 'team_b', gib: '20' }],
      quota_default_gib: '10',
    });
    // Deterministic: the same view gives the same draft.
    expect(draftOf(VIEW)).toEqual(d);
  });

  it('the save body matches the old readSettings', () => {
    const d: SettingsDraft = {
      ...draftOf(VIEW),
      allow: '  a.example \n\n  b@example.com  \n',
      block: '\n',
      quotas: [
        { id: 'q-1', key: 'q-1', group: ' team_b ', gib: ' 20 ' },
        { key: 'n-1', group: 'family', gib: '1.5' },
      ],
    };
    expect(settingsBody(d)).toEqual({
      primary_domain: 'example.org',
      spam: {
        reject_score: 15,
        junk_score: 5,
        dnsbl: { spamhaus: true, spamcop: false, barracuda: true },
        allow: ['a.example', 'b@example.com'],
        block: [],
      },
      limits: { recipients_per_hour: 300, recipients_per_day: 1000 },
      quotas: [
        { id: 'q-1', group: 'team_b', bytes: 21474836480 },
        { group: 'family', bytes: 1610612736 },
      ],
      quota_default_bytes: 10737418240,
    });
    // The untouched view's body is the view's values.
    const b = settingsBody(draftOf(VIEW));
    expect(b.quotas).toEqual([{ id: 'q-1', group: 'team_b', bytes: 21474836480 }]);
    expect(Object.keys(b)).toEqual(['primary_domain', 'spam', 'limits', 'quotas', 'quota_default_bytes']);
  });

  it('new rows get a key that is never an id', () => {
    const d = draftOf(VIEW);
    const a = newQuotaRow(d.quotas);
    expect(a).toEqual({ key: 'n-1', group: '', gib: '' });
    const b = newQuotaRow([...d.quotas, a]);
    expect(b.key).toBe('n-2');
    expect(quotaField(a, 'group')).toBe('quotas.record.n-1.group');
    expect(quotaField(d.quotas[0]!, 'bytes')).toBe('quotas.record.q-1.bytes');
  });

  it('rows saved before ids existed (id "") get distinct client keys and go without an id', () => {
    const old = {
      ...VIEW,
      quotas: [
        { id: '', group: 'family', bytes: 2 * GiB },
        { id: 'q-1', group: 'team_b', bytes: 20 * GiB },
        { id: '', group: 'guests', bytes: GiB },
      ],
    } as MailSettingsView;
    const d = draftOf(old);
    expect(d.quotas).toEqual([
      { key: 'n-1', group: 'family', gib: '2' },
      { id: 'q-1', key: 'q-1', group: 'team_b', gib: '20' },
      { key: 'n-2', group: 'guests', gib: '1' },
    ]);
    expect(new Set(d.quotas.map((q) => q.key)).size).toBe(3);
    // Deterministic, so an untouched draft counts no changes.
    expect(draftOf(old)).toEqual(d);
    expect(changesOf(draftOf(old), d)).toBe(0);
    // A new row's key is not taken by them.
    expect(newQuotaRow(d.quotas).key).toBe('n-3');
    expect(quotaField(d.quotas[0]!, 'group')).toBe('quotas.record.n-1.group');
    // The everyday body and the sensitive save's carried part send them without an id.
    const want = [
      { group: 'family', bytes: 2 * GiB },
      { id: 'q-1', group: 'team_b', bytes: 20 * GiB },
      { group: 'guests', bytes: GiB },
    ];
    expect(settingsBody(d).quotas).toEqual(want);
    expect(everydayBody(old).quotas).toEqual(want);
  });

  it('the sensitive body: relay null, password only when typed, "" to clear', () => {
    const none = sensitiveDraftOf(VIEW);
    expect(none).toEqual({
      relay_none: true,
      host: '',
      port: '587',
      username: '',
      spf_include: '',
      password: '',
      clear_password: false,
      dkim_rotate: '4320h',
      former_retention: '720h',
    });
    expect(sensitiveBody({ ...none, password: 'typed-but-no-relay' })).toEqual({
      dkim_rotate: '4320h',
      former_retention: '720h',
      relay: null,
    });

    const r = sensitiveDraftOf(RELAY_VIEW);
    expect(r).toMatchObject({
      relay_none: false,
      host: 'smtp.example.net',
      port: '587',
      password: '',
    });
    // Untyped: no password key at all (the saved one is kept).
    const kept = sensitiveBody({
      ...r,
      host: ' smtp.example.net ',
      dkim_rotate: ' 4320h ',
    });
    expect(kept).toEqual({
      dkim_rotate: '4320h',
      former_retention: '720h',
      relay: {
        host: 'smtp.example.net',
        port: 587,
        username: 'u',
        spf_include: '_spf.example.net',
      },
    });
    expect('password' in (kept.relay as object)).toBe(false);
    // Typed: sent as typed (never trimmed).
    expect(sensitiveBody({ ...r, password: ' s3cr3t ' }).relay).toMatchObject({
      password: ' s3cr3t ',
    });
    // Clear it: "".
    expect(sensitiveBody({ ...r, clear_password: true }).relay).toMatchObject({
      password: '',
    });
    expect(sensitiveBody({ ...r, clear_password: true, password: 'x' }).relay).toMatchObject({ password: '' });

    // The sensitive save carries the saved everyday values.
    expect(sensitiveSaveBody(RELAY_VIEW, { ...r, password: 'pw' })).toEqual({
      primary_domain: 'example.org',
      spam: VIEW.spam,
      limits: VIEW.limits,
      quotas: [{ id: 'q-1', group: 'team_b', bytes: 21474836480 }],
      quota_default_bytes: 10 * GiB,
      dkim_rotate: '4320h',
      former_retention: '720h',
      relay: {
        host: 'smtp.example.net',
        port: 587,
        username: 'u',
        spf_include: '_spf.example.net',
        password: 'pw',
      },
    });
  });

  it('validation messages by field', () => {
    const ok = draftOf(VIEW);
    expect(validateSettings(ok, BOUNDS)).toEqual({});

    expect(validateSettings({ ...ok, reject: '4', junk: '5' }, BOUNDS)).toEqual({
      'spam.reject_score': 'Reject must be above Junk.',
    });
    expect(validateSettings({ ...ok, junk: '0' }, BOUNDS)).toEqual({
      'spam.junk_score': 'Junk at: 1 to 99.',
    });
    expect(validateSettings({ ...ok, junk: '5x' }, BOUNDS)).toEqual({
      'spam.junk_score': 'Junk at: 1 to 99.',
    });
    expect(validateSettings({ ...ok, reject: '101' }, BOUNDS)).toEqual({
      'spam.reject_score': 'Reject at: 2 to 100.',
    });
    expect(validateSettings({ ...ok, reject: '' }, BOUNDS)).toEqual({
      'spam.reject_score': 'Reject at: 2 to 100.',
    });

    expect(validateSettings({ ...ok, rph: '0', rpd: '100001' }, BOUNDS)).toEqual({
      'limits.recipients_per_hour': 'Recipients per hour: 1 to 100000.',
      'limits.recipients_per_day': 'Recipients per day: 1 to 100000.',
    });

    const rows = (...r: SettingsDraft['quotas']) => ({ ...ok, quotas: r });
    expect(
      validateSettings(
        rows(
          { id: 'q-1', key: 'q-1', group: 'team_b', gib: '0' },
          { key: 'n-1', group: 'family', gib: '1025' },
          { key: 'n-2', group: '  ', gib: '5' },
          { key: 'n-3', group: 'team_b', gib: '5' },
          { key: 'n-4', group: 'kids', gib: '' }
        ),
        BOUNDS
      )
    ).toEqual({
      'quotas.record.q-1.bytes': '1 to 1024 GiB.',
      'quotas.record.n-1.bytes': '1 to 1024 GiB.',
      'quotas.record.n-2.group': 'A group name is needed.',
      'quotas.record.n-3.group': 'team_b is listed twice.',
      'quotas.record.n-4.bytes': '1 to 1024 GiB.',
    });
    expect(validateSettings({ ...ok, quota_default_gib: '0' }, BOUNDS)).toEqual({
      quota_default_bytes: '1 to 1024 GiB.',
    });
    expect(validateSettings({ ...ok, quota_default_gib: '1024' }, BOUNDS)).toEqual({});

    const many = Array.from({ length: 101 }, (_, i) => ({
      key: `n-${i + 1}`,
      group: `g${i}`,
      gib: '1',
    }));
    expect(validateSettings(rows(...many), BOUNDS)).toEqual({
      quotas: 'At most 100 groups.',
    });
    expect(validateSettings(rows(...many.slice(0, 100)), BOUNDS)).toEqual({});

    expect(validateSettings({ ...ok, allow: 'a.example\nnot a domain\n', block: 'x@@y' }, BOUNDS)).toEqual({
      'spam.allow': 'One domain or address per line.',
      'spam.block': 'One domain or address per line.',
    });
    // Case and blank lines are fine (the Hub lowercases; blank lines drop).
    expect(validateSettings({ ...ok, allow: '\n A.Example \n\nbob@Example.com\n' }, BOUNDS)).toEqual({});
  });

  it('sensitive validation', () => {
    const r = sensitiveDraftOf(RELAY_VIEW);
    expect(validateSensitive(r, BOUNDS)).toEqual({});
    expect(validateSensitive({ ...r, port: '0' }, BOUNDS)).toEqual({
      'relay.port': '1 to 65535.',
    });
    expect(validateSensitive({ ...r, port: '65536' }, BOUNDS)).toEqual({
      'relay.port': '1 to 65535.',
    });
    // No relay: the port isn't checked.
    expect(validateSensitive({ ...r, relay_none: true, port: '' }, BOUNDS)).toEqual({});
    expect(validateSensitive({ ...r, dkim_rotate: '23h', former_retention: '8761h' }, BOUNDS)).toEqual({
      dkim_rotate: '24h to 8760h.',
      former_retention: '24h to 8760h.',
    });
    expect(validateSensitive({ ...r, dkim_rotate: 'soon' }, BOUNDS)).toEqual({
      dkim_rotate: '24h to 8760h.',
    });
    expect(validateSensitive({ ...r, dkim_rotate: '8760h', former_retention: '24h' }, BOUNDS)).toEqual({});
  });

  it('changes count each field once, each quota row once', () => {
    const base = draftOf(VIEW);
    expect(changesOf(base, base)).toBe(0);
    expect(changesOf(base, { ...base, junk: '6', allow: 'a.example\nb.example' })).toBe(2);
    // Same numbers typed differently are no change; blank lines are no change.
    expect(changesOf(base, { ...base, junk: ' 5 ', allow: '\na.example\n' })).toBe(0);
    expect(
      changesOf(base, {
        ...base,
        dnsbl: { ...base.dnsbl, spamcop: true, barracuda: false },
      })
    ).toBe(2);
    // One row edited (group and size): 1; one added: 1; one removed: 1.
    expect(
      changesOf(base, {
        ...base,
        quotas: [{ id: 'q-1', key: 'q-1', group: 'team_c', gib: '30' }],
      })
    ).toBe(1);
    expect(
      changesOf(base, {
        ...base,
        quotas: [...base.quotas, { key: 'n-1', group: 'kids', gib: '5' }],
      })
    ).toBe(1);
    expect(changesOf(base, { ...base, quotas: [] })).toBe(1);
    expect(changesOf(base, { ...base, quota_default_gib: '12' })).toBe(1);
  });
});
