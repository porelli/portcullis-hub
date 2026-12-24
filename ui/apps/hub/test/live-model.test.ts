/**
 * Plan 5 Task 14: the Live page's pure model (web/live.js's words, the
 * strip, who, the op lines; the word cases of TestLiveSectionsRender and
 * TestLiveSectionsErrors).
 */
import { describe, it, expect } from 'vitest';
import type { LiveOp } from '@portcullis/api';
import {
  SHORT,
  agoText,
  fmtRate,
  hhmmss,
  nextPollSeconds,
  opLine,
  refreshMessage,
  routeHref,
  signinWhat,
  stripItems,
  who,
} from '../lib/live/model';
import { NOW, emptyView, failingView, liveView } from '../components/live/test-fixtures';

const hhmm = (iso: string) => iso.slice(11, 16);

describe('lib/live/model', () => {
  it('strip, words and op lines', () => {
    // The strip (TestLiveSectionsRender): own people only, no AI tile without its source.
    expect(stripItems(liveView()).map((i) => [i.label, i.value])).toEqual([
      ['People signed in', '2'],
      ['Active now', '1'],
      ['Operations running', '2'],
      ['Failed sign-ins (1 h)', '3'],
      ['VPN devices online', '3'],
    ]);
    expect(stripItems(liveView()).find((i) => i.label.startsWith('Failed'))?.bad).toBe(true);
    // The AI count's lower bound.
    const ai = { ...liveView(), extras: { vpn_online: 3, ai_active: 4, ai_incomplete: true } };
    expect(stripItems(ai).at(-1)).toEqual({ label: 'AI clients active (15 min)', value: '≥ 4' });
    // A truncated people list is a lower bound.
    const trunc = liveView();
    trunc.people.truncated = true;
    expect(stripItems(trunc).slice(0, 2).map((i) => i.value)).toEqual(['≥ 2', '≥ 1']);
    // TestLiveSectionsErrors: can't be read, never 0.
    expect(stripItems(failingView()).map((i) => [i.label, i.value])).toEqual([
      ['People signed in', 'can’t be read'],
      ['Operations running', '0'],
      ['Failed sign-ins (1 h)', 'can’t be read'],
      ['VPN devices online', 'can’t be read'],
      ['AI clients active (15 min)', '0'],
    ]);
    expect(stripItems(emptyView()).map((i) => i.value)).toEqual(['0', '0', '0', '0']);

    // agoText, verbatim.
    expect(agoText('2026-12-18T14:29:30Z', NOW)).toBe('just now');
    expect(agoText('2026-12-18T14:00:00Z', NOW)).toBe('30 min');
    expect(agoText('2026-12-18T11:00:00Z', NOW)).toBe('3 h');
    expect(agoText('2026-12-15T14:30:00Z', NOW)).toBe('3 days');
    expect(agoText('2026-12-18T15:00:00Z', NOW)).toBe('just now');
    expect(agoText('', NOW)).toBe('');
    expect(agoText('nope', NOW)).toBe('');

    // SHORT and signinWhat, verbatim.
    expect(SHORT.security_key).toBe('security key');
    expect(SHORT.yubikey_cert).toBe('YubiKey certificate');
    const ev = liveView().signins.events;
    expect(ev.map(signinWhat)).toEqual([
      'Signed in · security key',
      'Sign-in failed · password: wrong password',
      'Signed in as them',
      'Signed in',
      'Signed in',
    ]);
    expect(signinWhat({ kind: 'step_up', methods: ['yubikey_cert'], error: '' })).toBe(
      'Signed in with a stronger method · YubiKey certificate'
    );
    expect(signinWhat({ kind: 'confirmed', methods: ['passkey_synced', 'odd'], error: '' })).toBe(
      'Confirmed it was them · synced passkey + odd'
    );
    expect(signinWhat({ kind: 'weird', methods: [], error: '' })).toBe('weird');

    // who: "<by> as <user>" only when an administrator acted.
    expect(who('carol', 'root')).toEqual({ as: 'root', user: 'carol' });
    expect(who('carol', '')).toEqual({ user: 'carol' });

    // Rates in binary units; null is not measured.
    expect(fmtRate(2048)).toBe('2.0 KiB/s');
    expect(fmtRate(10)).toBe('10 B/s');
    expect(fmtRate(200 * 1024 * 1024)).toBe('200 MiB/s');
    expect(fmtRate(null)).toBeNull();

    // Op lines.
    const [run, batch] = liveView().ops;
    expect(opLine(run!, false, NOW, hhmm)).toEqual({
      what: 'Enabling Grafana',
      step: 'step 2 of 3: Start <i>',
      by: 'started by schedule',
      when: 'for 1 min',
      error: '',
      stopping: false,
      action: { kind: 'progress', key: 'grafana' },
    });
    expect(opLine(batch!, false, NOW, hhmm)).toMatchObject({
      what: 'Updating apps',
      step: '',
      by: 'started by the maintenance window',
      when: 'for 2 min',
      action: { kind: 'open', href: '/updates/' },
    });
    const failed = liveView().failed_ops[0]!;
    expect(opLine(failed, true, NOW, hhmm)).toMatchObject({
      what: 'Backing up Chat',
      error: 'disk <full>',
      by: 'started by root',
      when: 'at 14:00',
      action: { kind: 'open', href: '/apps/instance/?id=chat' },
    });
    // "Updating <target_label>"; a storage measurement names itself once.
    const base = { ...batch!, open: undefined };
    const upd = { ...base, key: 'immich', instance: 'immich', op: 'update', target_label: 'Nextcloud · Family', target_kind: 'instance' } as LiveOp;
    expect(opLine({ ...upd, at: '2026-12-18T14:28:00Z' }, false, NOW, hhmm).what).toBe('Updating Nextcloud · Family');
    const usage = { ...base, key: '_usage', op: 'usage_measure', target_label: 'storage', target_kind: 'usage', open: { route: '/usage/', params: { view: 'storage' }, label: 'Open' } } as LiveOp;
    expect(opLine(usage, false, NOW, hhmm)).toMatchObject({ what: 'Measuring storage', action: { kind: 'open', href: '/usage/?view=storage' } });
    const scan = { ...base, key: '_doctor', op: 'doctor_scan', target_label: 'the doctor’s scan', target_kind: 'doctor' } as LiveOp;
    expect(opLine({ ...scan, at: '2026-12-18T14:29:50Z' }, false, NOW, hhmm)).toMatchObject({ what: 'Working on the doctor’s scan', when: 'just now', action: null });
    // An unknown route gives no link; stopping is said.
    const odd = { ...base, open: { route: '/nowhere/', label: 'Open' }, stopping: true } as LiveOp;
    expect(opLine(odd, false, NOW, hhmm)).toMatchObject({ action: null, stopping: true });
    expect(routeHref({ route: '/access/', params: { section: 'signins', user: 'a b' }, label: 'Open' })).toBe('/access/?section=signins&user=a+b');
    expect(routeHref(undefined)).toBeNull();

    // The refresh line's parts.
    expect(nextPollSeconds(0)).toBe(10);
    expect(nextPollSeconds(1)).toBe(20);
    expect(nextPollSeconds(5)).toBe(60);
    expect(refreshMessage(502, 'Bad Gateway', '<html>')).toBe('502 Bad Gateway');
    expect(refreshMessage(502, '', '')).toBe('502 Bad Gateway');
    expect(refreshMessage(500, '', { error: 'live: boom' })).toBe('live: boom');
    expect(refreshMessage(599, '', null)).toBe('599');
    expect(hhmmss(Date.parse('2026-12-18T14:29:52Z'), 'UTC')).toBe('14:29:52');
    expect(hhmmss(Date.parse('2026-12-18T14:29:52Z'), 'Europe/Rome')).toBe('15:29:52');
  });
});
