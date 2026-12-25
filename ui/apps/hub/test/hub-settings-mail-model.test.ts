/**
 * Plan 7d Task 2: Settings → Mail's pure model — the slot states
 * (TestWebMailStates' views), the void and pending words, the domain
 * badges and hints, GiB, and the section's status line.
 */
import { describe, it, expect } from 'vitest';
import type { MailPendingView, MailProviderSummary, MailSettingsView, MailStatusView } from '@portcullis/api';
import {
  DRAIN_WARNING,
  GiB,
  KUBE_TEXT,
  OFF_TEXT,
  bytesOf,
  domainState,
  gib,
  groupsHint,
  mailStatusLine,
  modeWord,
  pendingWho,
  slotState,
  voidText,
} from '../lib/hub-settings/mail/model';

const view = (over: Partial<MailSettingsView> = {}): MailSettingsView =>
  ({
    mail: 'on',
    kubernetes: false,
    hostname: 'mail.example.org',
    domains: [],
    spam: {},
    limits: {},
    ...over,
  }) as unknown as MailSettingsView;

const provider = (over: Partial<MailProviderSummary> = {}): MailProviderSummary => ({
  instance: 'stalwart',
  template: 'stalwart',
  label: '<img src=x onerror=alert(1)>',
  version: '<b>1</b>',
  mode: 'void',
  void: {
    reason: 'restore',
    since: '2026-11-17T00:00:00Z',
    error: '<script>',
  } as MailProviderSummary['void'],
  held: false,
  admin_view: false,
  ...over,
});

const status = (p: MailProviderSummary | null, extra: Record<string, unknown> = {}): MailStatusView =>
  ({
    mail: 'on',
    reachable: true,
    status: null,
    domains: [],
    provider: p,
    ...extra,
  }) as unknown as MailStatusView;

describe('mail model', () => {
  it('the texts are the old ones', () => {
    expect(OFF_TEXT).toBe('Mail is off: run ./portcullis mail enable on the host');
    expect(KUBE_TEXT).toBe("Mail isn't available on Kubernetes yet (Docker or rootless Podman only)");
    expect(DRAIN_WARNING).toBe(
      'Turning mail off removes the MX after the MTA-STS max_age (up to 7 days); mail sent meanwhile is still received.'
    );
  });

  it('slot states', () => {
    // TestWebMailStates: {mail: off} → closed (no status at all).
    expect(slotState({ mail: 'off' } as unknown as MailSettingsView, null)).toBe('closed');
    expect(slotState(view(), status(null))).toBe('none');
    expect(slotState(view(), null)).toBe('none');
    expect(slotState(view(), status(provider()))).toBe('wired');
    // Kubernetes wins over everything.
    expect(slotState(view({ kubernetes: true }), status(provider()))).toBe('kube');
    expect(slotState(view({ kubernetes: true, mail: 'off' }), null)).toBe('kube');
    // Off wins over a wired provider.
    expect(slotState(view({ mail: 'off' }), status(provider()))).toBe('closed');
  });

  it('domain states', () => {
    expect(domainState('on')).toEqual({ word: 'on', variant: 'success' });
    expect(domainState('draining')).toEqual({
      word: 'draining',
      variant: 'warn',
    });
    expect(domainState('off')).toEqual({ word: 'off', variant: 'secondary' });
    expect(domainState('anything')).toEqual({
      word: 'off',
      variant: 'secondary',
    });
  });

  it('void and pending words', () => {
    const p = provider();
    expect(voidText(p)).toBe(
      "A void of every mail password is owed (restore): <script>. People can't sign in to mail until it succeeds."
    );
    expect(voidText({ ...p, void: { ...p.void!, error: '' } })).toBe(
      "A void of every mail password is owed (restore). People can't sign in to mail until it succeeds."
    );
    expect(modeWord(p)).toBe('void');
    expect(modeWord(provider({ mode: 'normal', held: true }))).toBe('normal · held');

    const pr: MailPendingView = {
      since: '2026-11-15T09:00:00Z',
      confirmed: false,
      confirm_phrase: 'remove 2 mailboxes',
      accounts: [
        { username: 'carla', uuid: 'u-1', revoked: true },
        { username: 'erin', uuid: 'u-2', revoked: false },
      ],
    };
    expect(pendingWho(pr)).toBe('carla (mail passwords revoked), erin (revoking failed: retrying)');
    // Text, never markup.
    expect(
      pendingWho({
        ...pr,
        accounts: [{ username: 'bob<x>', uuid: 'u', revoked: false }],
      })
    ).toBe('bob<x> (revoking failed: retrying)');
  });

  it('groups hint and GiB', () => {
    expect(groupsHint({ main: true })).toBe('every mailbox (main domain)');
    expect(groupsHint({ main: false })).toBe('nobody (added domain)');
    expect(GiB).toBe(2 ** 30);
    expect(gib(21474836480)).toBe(20);
    expect(bytesOf('20')).toBe(21474836480);
    expect(bytesOf(' 1.5 ')).toBe(1610612736);
    expect(bytesOf(0.1)).toBe(Math.round(0.1 * GiB));
  });

  it('status line', () => {
    const v = view({
      domains: [
        {
          name: 'example.org',
          enabled: true,
          state: 'on',
          groups: [],
          main: true,
        },
        {
          name: 'b.example',
          enabled: true,
          state: 'on',
          groups: [],
          main: false,
        },
        {
          name: 'c.example',
          enabled: false,
          state: 'draining',
          groups: [],
          main: false,
        },
      ],
    });
    const wired = provider({
      label: 'Stalwart',
      version: '0.13.2',
      void: null,
      mode: 'normal',
    });
    expect(mailStatusLine(v, status(wired, { status: { mailboxes: 14 } }))).toBe(
      'Stalwart 0.13.2 is the mail server · mail on for 2 of 3 domains · 14 mailboxes'
    );
    // No count from status.status: no mailbox part.
    expect(mailStatusLine(v, status(wired))).toBe('Stalwart 0.13.2 is the mail server · mail on for 2 of 3 domains');
    expect(mailStatusLine(v, status(wired, { status: { former: [] } }))).toBe(
      'Stalwart 0.13.2 is the mail server · mail on for 2 of 3 domains'
    );
    // The label falls back to the template; singulars.
    const one = view({
      domains: [
        {
          name: 'example.org',
          enabled: true,
          state: 'on',
          groups: [],
          main: true,
        },
      ],
    });
    expect(mailStatusLine(one, status({ ...wired, label: '', version: '' }, { status: { mailboxes: 1 } }))).toBe(
      'stalwart is the mail server · mail on for 1 of 1 domain · 1 mailbox'
    );
    expect(mailStatusLine(v, status(null))).toBe('No mail server is wired');
    expect(mailStatusLine(view({ mail: 'off' }), null)).toBe('Mail is off');
    expect(mailStatusLine(view({ kubernetes: true }), status(wired))).toBe("Mail isn't available on Kubernetes yet");
  });
});
