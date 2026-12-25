/**
 * Settings → Mail's test fixtures (Plan 7d): GET /api/mail/settings'
 * view, a provider summary and GET /api/mail/status. The provider's
 * texts are the hostile ones of TestWebMailStates (Review Focus 4).
 */
import type { MailProviderSummary, MailSettingsView, MailStatusView } from '@portcullis/api';

const bound = (min: number, max: number) => ({ min, max });

export function mailView(over: Partial<MailSettingsView> = {}): MailSettingsView {
  return {
    mail: 'on',
    kubernetes: false,
    hostname: 'mail.example.org',
    primary_domain: 'example.org',
    domains: [],
    spam: {
      reject_score: 15,
      junk_score: 5,
      dnsbl: { spamhaus: true, spamcop: false, barracuda: false },
      allow: [],
      block: [],
    },
    limits: { recipients_per_hour: 100, recipients_per_day: 1000 },
    quotas: [],
    quota_default_bytes: 10 * 1024 ** 3,
    bounds: {
      junk_score: bound(1, 100),
      reject_score: bound(1, 100),
      recipients_per_hour: bound(1, 100000),
      recipients_per_day: bound(1, 100000),
      quota_bytes: bound(1024 ** 3, 1024 ** 4),
      quota_rows: bound(0, 100),
      list_entries: bound(0, 1000),
      relay_port: bound(1, 65535),
      duration_hours: bound(24, 8760),
    },
    lists: [],
    relay: null,
    submission_lan_only: false,
    dkim_rotate: '2160h',
    former_retention: '720h',
    pending_removal: null,
    ...over,
  } as MailSettingsView;
}

export function mailProvider(over: Partial<MailProviderSummary> = {}): MailProviderSummary {
  return {
    instance: 'stalwart',
    template: 'stalwart',
    label: '<img src=x onerror=alert(1)>',
    version: '<b>1</b>',
    mode: 'void',
    void: null,
    held: false,
    admin_view: false,
    ...over,
  };
}

export const HOSTILE_VOID = { reason: 'restore', since: '2026-11-17T00:00:00Z', error: '<script>' };

export function mailStatus(p: MailProviderSummary | null, over: Partial<MailStatusView> = {}): MailStatusView {
  return { mail: 'on', reachable: true, status: null, domains: [], provider: p, ...over };
}

/**
 * TestSettingsMailPanel's view (Plan 7d Task 5): the main domain on with
 * no groups, team-b draining with the hostile group "team_b<x>", spamcop
 * off, "a.example" always accepted, and the "team_b = 20" quota as a
 * saved row (q-1) plus a second one (q-2) for the per-row refusal.
 */
export function mailPanelView(over: Partial<MailSettingsView> = {}): MailSettingsView {
  return mailView({
    domains: [
      { name: 'example.org', enabled: true, state: 'on', groups: [], main: true },
      { name: 'team-b.example.net', enabled: false, state: 'draining', groups: ['team_b<x>'], main: false },
    ],
    spam: {
      reject_score: 15,
      junk_score: 5,
      dnsbl: { spamhaus: true, spamcop: false, barracuda: true },
      allow: ['a.example'],
      block: [],
    },
    limits: { recipients_per_hour: 300, recipients_per_day: 1000 },
    quotas: [
      { id: 'q-1', group: 'team_b', bytes: 21474836480 },
      { id: 'q-2', group: 'family', bytes: 5 * 1024 ** 3 },
    ],
    ...over,
  });
}
