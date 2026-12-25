/**
 * Plan 7a Task 2: Settings → Sign-in's constants and words (web/signin.js),
 * with TestSignInImpactListClipped's clipped list (Review Focus 5).
 */
import { describe, it, expect } from 'vitest';
import type { Blocked, ImpersonationsView, SignInTemplateView, SignInView } from '@portcullis/api';
import {
  CORE_PAGES,
  FAMILIES,
  LEAF_LABEL,
  LIMIT_FIELDS,
  LIST_MAX,
  METHODS,
  blockedParts,
  blocksAnyone,
  defaultLabel,
  idFromName,
  inUseWhy,
  leafLabel,
  limitsProblem,
  minLeft,
  num,
  peopleText,
  plural,
  scoreText,
  scoreTone,
  signinStatus,
  templateById,
  usable,
  usedByText,
} from '../lib/hub-settings/signin/model';

const people = (n: number, prefix = 'user'): Blocked[] =>
  Array.from({ length: n }, (_, i) => ({ user: prefix + i, why: 'synced passkey only' }));

const tpl = (over: Partial<SignInTemplateView>): SignInTemplateView => ({
  id: 'strong',
  name: 'Strong',
  rule: { op: 'any', items: ['security_key', 'yubikey_cert'] },
  sentence: 'a YubiKey',
  score: { tenths: 40, reason: 'r' },
  enabled: true,
  built_in: true,
  used_by: [],
  ...over,
});

const method = (id: string, on: boolean) => ({ id, label: id, tenths: 10, on, available: true, people: 1 });

const VIEW = {
  methods: [
    method('password', false),
    method('totp', true),
    method('passkey_synced', true),
    method('browser_cert', false),
    method('passkey_device', true),
    method('security_key', true),
    method('yubikey_cert', true),
  ],
  people_total: 14,
  templates: [
    tpl({ id: 'basic', name: 'Basic', enabled: false, score: { tenths: 10, reason: '' } }),
    tpl({ id: 'standard', name: 'Standard', score: { tenths: 20, reason: '' } }),
    tpl({ id: 'strong', name: 'Strong' }),
    tpl({ id: 'yubikey-and-certificate', name: 'YubiKey + certificate', enabled: false }),
    tpl({ id: 'password-and-code', name: 'Password + authenticator code', enabled: false }),
    tpl({ id: 'family', name: 'Family easy', built_in: false, problem: 'a password alone' }),
  ],
  default: 'strong',
  core: {},
  add_stronger: false,
  mds: {} as SignInView['mds'],
  core_warnings: {},
  limits: { browser_cert_days: 90, browser_cert_max_active: 3, history_days: 90 },
  ceiling_days: 365,
  effective: { browser_cert_days: 90, browser_cert_max_active: 3, history_days: 90 },
} as unknown as SignInView;

describe('the sign-in model', () => {
  it('blocked lists clip at 12 with the full count', () => {
    expect(LIST_MAX).toBe(12);
    // 20 blocked: the first 12 and "and 8 more"; the count is of everyone.
    const twenty = people(20);
    const p = blockedParts(twenty, LIST_MAX);
    expect(p.shown.map((b) => b.user)).toEqual(twenty.slice(0, 12).map((b) => b.user));
    expect(p.shown.at(-1)).toEqual({ user: 'user11', why: 'synced passkey only' });
    expect(p.more).toBe(8);
    expect(p.shown.some((b) => b.user === 'user12')).toBe(false);
    expect(plural(twenty.length, 'person', 'people')).toBe('20 people');
    // Review Focus 5: 40 blocked = 12 names and "and 28 more".
    expect(blockedParts(people(40), LIST_MAX)).toMatchObject({ more: 28 });
    expect(blockedParts(people(40), LIST_MAX).shown).toHaveLength(12);
    // Exactly 12: nothing more.
    expect(blockedParts(people(12), LIST_MAX)).toEqual({ shown: people(12), more: 0 });
    // Without max: never clipped.
    const all = blockedParts(people(20, 'u'));
    expect(all.shown).toHaveLength(20);
    expect(all.shown.at(-1)?.user).toBe('u19');
    expect(all.more).toBe(0);
    expect(blockedParts(undefined)).toEqual({ shown: [], more: 0 });
    // The list's input is never changed.
    const input = people(20);
    blockedParts(input, LIST_MAX);
    expect(input).toHaveLength(20);
    // Who a change blocks: someone blocked, or people unknown.
    expect(blocksAnyone({ affected: [], unknown: '' })).toBe(false);
    expect(blocksAnyone({ affected: [{ kind: 'core', instance: 'portal', name: 'Portal', blocked: [] }], unknown: '' })).toBe(false);
    expect(blocksAnyone({ affected: [{ kind: 'core', instance: 'portal', name: 'Portal', blocked: twenty }], unknown: '' })).toBe(true);
    expect(blocksAnyone({ affected: [], unknown: 'the inventory is not read yet' })).toBe(true);
    expect(blocksAnyone(undefined)).toBe(false);
  });

  it('words: people, scores, default label, limits, id from name, status line', () => {
    // The constants, verbatim.
    expect(METHODS).toEqual([
      ['password', 'Password'],
      ['totp', 'Authenticator app'],
      ['passkey_synced', 'Synced passkey'],
      ['browser_cert', 'Browser certificate'],
      ['passkey_device', 'Device-bound passkey'],
      ['security_key', 'YubiKey touch'],
      ['yubikey_cert', 'YubiKey certificate'],
    ]);
    expect(FAMILIES).toEqual([
      ['family:yubikey', 'YubiKey (touch or certificate)'],
      ['family:certificate', 'Certificate (YubiKey or browser)'],
      ['family:passkey', 'Passkey (any kind)'],
    ]);
    expect(Object.keys(LEAF_LABEL)).toHaveLength(10);
    expect(leafLabel('totp')).toBe('Authenticator app');
    expect(leafLabel('family:passkey')).toBe('Passkey (any kind)');
    expect(leafLabel('carrier_pigeon')).toBe('carrier_pigeon');
    expect(CORE_PAGES.map(([k]) => k)).toEqual(['portal', 'hub', 'people', 'directory', 'metrics', 'traefik']);
    expect(CORE_PAGES[3]).toEqual(['directory', 'Directory']);

    // Scores.
    expect(num(25)).toBe('2.5');
    expect(num(40)).toBe('4.0');
    expect(num(0)).toBe('0.0');
    expect(num(-3)).toBe('0.0');
    expect(num(7.9)).toBe('0.7');
    expect(scoreText(tpl({ score: { tenths: 25, reason: '' } }).score)).toBe('2.5 / 5');
    expect(scoreText(undefined)).toBe('0.0 / 5');
    expect([0, 10, 11, 29, 30, 50].map(scoreTone)).toEqual(['lo', 'lo', 'mid', 'mid', 'hi', 'hi']);

    // People.
    expect(peopleText({ on: true, people: 12 }, 14)).toBe('12 of 14');
    expect(peopleText({ on: true, people: -1 }, 14)).toBe('not known yet');
    expect(peopleText({ on: true, people: 3 }, -1)).toBe('not known yet');
    expect(peopleText({ on: false, people: 3 }, 14)).toBe('off: not offered, not accepted');
    expect(peopleText({ on: false, people: -1 }, -1)).toBe('off: not offered, not accepted');

    // Templates.
    expect(usable(tpl({}))).toBe(true);
    expect(usable(tpl({ enabled: false }))).toBe(false);
    expect(usable(tpl({ problem: 'x' }))).toBe(false);
    expect(templateById(VIEW, 'standard')?.name).toBe('Standard');
    expect(templateById(VIEW, 'gone')).toBeUndefined();
    expect(defaultLabel(VIEW)).toBe('Default (Strong · 4.0 / 5)');
    expect(defaultLabel({ ...VIEW, default: 'gone' })).toBe('Default (gone)');
    expect(usedByText(tpl({}))).toBe('—');
    const used = tpl({
      used_by: [
        { kind: 'instance', id: 'nextcloud-family', name: 'Nextcloud · Family' },
        { kind: 'instance', id: 'immich', name: 'Immich' },
      ],
    });
    expect(usedByText(used)).toBe('Nextcloud · Family, Immich');
    expect(inUseWhy(used)).toBe("Can't be disabled: used by Nextcloud · Family, Immich. Pick another template there first.");

    // Limits: labels, units, hints (the mockup's words, with the bounds), bounds.
    expect(LIMIT_FIELDS.map((f) => [f.key, f.label, f.unit, f.hint(...f.bounds(VIEW)), f.bounds(VIEW)])).toEqual([
      ['browser_cert_days', 'Browser certificate lifetime', 'days', 'The most a person can pick when creating one (1–365).', [1, 365]],
      ['browser_cert_max_active', 'Browser certificates per person', 'valid at once', '1–20', [1, 20]],
      ['history_days', 'Sign-in history kept', 'days', 'Also how long Keycloak keeps its sign-in events (30–3650).', [30, 3650]],
    ]);
    expect(LIMIT_FIELDS[0]!.bounds({ ceiling_days: 0 })).toEqual([1, 1]);
    const ok = { browser_cert_days: '90', browser_cert_max_active: '3', history_days: ' 90 ' };
    expect(limitsProblem(ok, VIEW)).toBe('');
    expect(limitsProblem({ ...ok, browser_cert_days: '366' }, VIEW)).toBe(
      'Browser certificate lifetime must be a whole number from 1 to 365.'
    );
    expect(limitsProblem({ ...ok, browser_cert_max_active: '2.5' }, VIEW)).toBe(
      'Browser certificates per person must be a whole number from 1 to 20.'
    );
    expect(limitsProblem({ ...ok, history_days: '29' }, VIEW)).toBe('Sign-in history kept must be a whole number from 30 to 3650.');
    expect(limitsProblem({ ...ok, history_days: '' }, VIEW)).toBe('Sign-in history kept must be a whole number from 30 to 3650.');
    expect(limitsProblem({ browser_cert_max_active: '3', history_days: '90' }, VIEW)).toBe(
      'Browser certificate lifetime must be a whole number from 1 to 365.'
    );
    expect(limitsProblem({ ...ok, browser_cert_days: 90 }, VIEW)).toBe('');

    // The id from a name, case for case.
    expect(idFromName('Engineering')).toBe('engineering');
    expect(idFromName('Family easy')).toBe('family-easy');
    expect(idFromName('YubiKey + certificate')).toBe('yubikey-certificate');
    expect(idFromName('Café Ünïcode')).toBe('cafe-unicode');
    expect(idFromName('  2FA for admins!  ')).toBe('fa-for-admins');
    expect(idFromName('123')).toBe('');
    expect(idFromName('')).toBe('');
    expect(idFromName(undefined)).toBe('');
    expect(idFromName('-leading and trailing-')).toBe('leading-and-trailing');
    expect(idFromName('a'.repeat(40))).toBe('a'.repeat(32));
    expect(idFromName('abcdefghij abcdefghij abcdefghij-xyz')).toBe('abcdefghij-abcdefghij-abcdefghij');
    expect(idFromName('abcdefghij abcdefghij abcdefghi xyz')).toBe('abcdefghij-abcdefghij-abcdefghi');

    // The status line: with an impersonation running, and without.
    const now = Date.parse('2026-12-22T14:06:00Z');
    const imp: ImpersonationsView = {
      allowed: true,
      max_minutes: 30,
      running: [
        {
          id: 'i1',
          admin: 'root',
          person: 'alice',
          reason: 'checking her quota',
          started: '2026-12-22T14:02:00Z',
          until: '2026-12-22T14:31:30Z',
          ended: null,
          how: '',
        },
      ],
      recent: [],
    };
    expect(signinStatus(VIEW, imp, now)).toBe(
      '7 methods, 5 on · 6 templates, the default is Strong (4.0 / 5) · root is signed in as alice (26 min left)'
    );
    expect(signinStatus(VIEW, { ...imp, running: [] }, now)).toBe('7 methods, 5 on · 6 templates, the default is Strong (4.0 / 5)');
    expect(signinStatus(VIEW, undefined, now)).toBe('7 methods, 5 on · 6 templates, the default is Strong (4.0 / 5)');
    const two = {
      ...imp,
      running: [...imp.running, { ...imp.running[0]!, id: 'i2', admin: 'ops', person: 'bob', until: '2026-12-22T14:06:20Z' }],
    };
    expect(signinStatus(VIEW, two, now)).toBe(
      '7 methods, 5 on · 6 templates, the default is Strong (4.0 / 5) · root is signed in as alice (26 min left), ops is signed in as bob (1 min left)'
    );
    const small = { ...VIEW, methods: [method('password', true)], templates: [tpl({})] } as SignInView;
    expect(signinStatus(small, undefined, now)).toBe('1 method, 1 on · 1 template, the default is Strong (4.0 / 5)');
    expect(signinStatus({ ...VIEW, default: 'gone' }, undefined, now)).toBe('7 methods, 5 on · 6 templates, the default is gone');

    // Minutes left count from until: at least 1 while it runs, 0 once past.
    expect(minLeft('2026-12-22T14:31:30Z', now)).toBe(26);
    expect(minLeft('2026-12-22T14:06:01Z', now)).toBe(1);
    expect(minLeft('2026-12-22T14:05:00Z', now)).toBe(0);
    expect(minLeft('not a time', now)).toBe(0);
  });
});
