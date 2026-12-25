/**
 * Plan 7a Task 2: the template editor's rule tree (web/signin.js editRule,
 * marksFor), ported from webui_signin_test.go's TestSignInEditorRoundTrip,
 * TestSignInEditorDepthLimit, TestSignInEditorItemLimit,
 * TestSignInTreeEditing, TestSignInGreyedOut and TestSignInPreviewParts'
 * UI half.
 */
import { describe, it, expect } from 'vitest';
import type { RuleNode, TemplatePreview } from '@portcullis/api';
import { MAX_ITEMS, MAX_LEVEL, editRule, marksFor, pathKey, topGroup } from '../lib/hub-settings/signin/rule';

/** The spec's example: ((password AND YubiKey touch) OR (YubiKey AND passkey)) AND certificate. */
const NESTED: RuleNode = {
  op: 'all',
  items: [
    {
      op: 'any',
      items: [
        { op: 'all', items: ['password', 'security_key'] },
        { op: 'all', items: ['family:yubikey', 'family:passkey'] },
      ],
    },
    'family:certificate',
  ],
};

/** internal/signin/builtin.go's five rules. */
const BUILT_IN: RuleNode[] = [
  { op: 'any', items: ['family:passkey', 'family:certificate', 'password'] },
  { op: 'any', items: ['family:passkey', 'family:certificate'] },
  { op: 'any', items: ['security_key', 'yubikey_cert'] },
  { op: 'all', items: ['yubikey_cert', 'security_key'] },
  { op: 'all', items: ['password', 'totp'] },
];

/** The old round-trip test's rules (beyond the nested example). */
const OLD_SHAPES: RuleNode[] = [
  { op: 'any', items: ['family:passkey', 'family:certificate', 'password'] },
  { op: 'all', items: ['yubikey_cert', 'security_key'] },
  {
    op: 'any',
    items: [{ op: 'all', items: ['password', { op: 'any', items: ['passkey_synced', 'passkey_device'] }] }, 'security_key'],
  },
];

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const opOf = (r: RuleNode) => (typeof r === 'string' ? 'any' : r.op);

describe('the rule tree', () => {
  it('round trip of every built-in shape and the nested example', () => {
    expect(MAX_LEVEL).toBe(3);
    expect(MAX_ITEMS).toBe(8);
    for (const r of [...BUILT_IN, ...OLD_SHAPES, NESTED]) {
      const want = JSON.stringify(r);
      expect(JSON.stringify(topGroup(r))).toBe(want);
      // A no-op edit (the top group's own op) and a refused one answer the same JSON.
      const same = editRule(r, { kind: 'op', path: [], op: opOf(r) });
      expect(same.refused).toBeUndefined();
      expect(JSON.stringify(same.rule)).toBe(want);
      const refused = editRule(r, { kind: 'remove', path: [] });
      expect(refused.refused).toBe('the top group stays');
      expect(JSON.stringify(refused.rule)).toBe(want);
    }
    // A bare leaf is an "any of" group holding it.
    expect(topGroup('password')).toEqual({ op: 'any', items: ['password'] });
    expect(pathKey([0, 1, 2])).toBe('0.1.2');
    expect(pathKey([])).toBe('');
  });

  it('groups nest up to 3 levels', () => {
    // Level 1 (the top group): + group works.
    const one = editRule({ op: 'any', items: ['password'] }, { kind: 'add-group', path: [] });
    expect(one.refused).toBeUndefined();
    expect(one.rule).toEqual({ op: 'any', items: ['password', { op: 'all', items: [] }] });
    // Level 2: works.
    const two = editRule(one.rule, { kind: 'add-group', path: [1] });
    expect(two.refused).toBeUndefined();
    expect(two.rule).toEqual({ op: 'any', items: ['password', { op: 'all', items: [{ op: 'all', items: [] }] }] });
    // Level 3: refused, the rule as it was.
    const three = editRule(two.rule, { kind: 'add-group', path: [1, 0] });
    expect(three.refused).toBe('Groups nest up to 3 levels.');
    expect(three.rule).toEqual(two.rule);
    // The nested example's two level-3 groups refuse it too; its level-2 one doesn't.
    expect(editRule(NESTED, { kind: 'add-group', path: [0, 0] }).refused).toBe('Groups nest up to 3 levels.');
    expect(editRule(NESTED, { kind: 'add-group', path: [0, 1] }).refused).toBe('Groups nest up to 3 levels.');
    expect(editRule(NESTED, { kind: 'add-group', path: [0] }).refused).toBeUndefined();
  });

  it('8 items a group; no leaf twice in a group, but in another', () => {
    const eight: RuleNode = {
      op: 'any',
      items: [
        'password',
        'passkey_synced',
        'passkey_device',
        'security_key',
        'yubikey_cert',
        'family:yubikey',
        'family:passkey',
        { op: 'all', items: ['password'] },
      ],
    };
    const before = JSON.stringify(eight);
    const ninth = editRule(eight, { kind: 'add-leaf', path: [], leaf: 'browser_cert' });
    expect(ninth.refused).toBe('A group holds at most 8 items: put some in a group of their own.');
    expect(JSON.stringify(ninth.rule)).toBe(before);
    const ninthGroup = editRule(eight, { kind: 'add-group', path: [] });
    expect(ninthGroup.refused).toBe('A group holds at most 8 items: put some in a group of their own.');
    // The nested group (1 item) still takes more.
    expect(editRule(eight, { kind: 'add-leaf', path: [7], leaf: 'totp' }).refused).toBeUndefined();

    expect(editRule({ op: 'any', items: ['password'] }, { kind: 'add-leaf', path: [], leaf: 'password' }).refused).toBe(
      'Password is already in this group.'
    );
    expect(editRule({ op: 'any', items: ['family:passkey'] }, { kind: 'add-leaf', path: [], leaf: 'family:passkey' }).refused).toBe(
      'Passkey (any kind) is already in this group.'
    );
    const elsewhere = editRule(
      { op: 'any', items: ['password', { op: 'all', items: ['security_key'] }] },
      { kind: 'add-leaf', path: [1], leaf: 'password' }
    );
    expect(elsewhere).toEqual({ rule: { op: 'any', items: ['password', { op: 'all', items: ['security_key', 'password'] }] } });
    const deep = editRule(
      { op: 'any', items: [{ op: 'all', items: [{ op: 'any', items: ['password'] }] }] },
      { kind: 'add-group', path: [0, 0] }
    );
    expect(deep.refused).toBe('Groups nest up to 3 levels.');
    expect(editRule({ op: 'any', items: ['password'] }, { kind: 'add-leaf', path: [], leaf: 'nope' }).refused).toBe('unknown method');
    // Adding into a leaf, or a path that isn't there.
    expect(editRule({ op: 'any', items: ['password'] }, { kind: 'add-leaf', path: [0], leaf: 'totp' }).refused).toBe('not a group');
    expect(editRule({ op: 'any', items: ['password'] }, { kind: 'add-group', path: [3] }).refused).toBe('not a group');
  });

  it('add, remove and toggle, each a new rule', () => {
    const steps: Parameters<typeof editRule>[1][] = [
      { kind: 'add-leaf', path: [], leaf: 'security_key' },
      { kind: 'add-group', path: [] },
      { kind: 'add-leaf', path: [2], leaf: 'password' },
      { kind: 'add-leaf', path: [2], leaf: 'yubikey_cert' },
      { kind: 'op', path: [2], op: 'any' },
      { kind: 'op', path: [], op: 'all' },
      { kind: 'remove', path: [0] },
      { kind: 'remove', path: [1, 0] },
      { kind: 'remove', path: [] },
    ];
    const want: RuleNode[] = [
      { op: 'any', items: ['family:passkey', 'security_key'] },
      { op: 'any', items: ['family:passkey', 'security_key', { op: 'all', items: [] }] },
      { op: 'any', items: ['family:passkey', 'security_key', { op: 'all', items: ['password'] }] },
      { op: 'any', items: ['family:passkey', 'security_key', { op: 'all', items: ['password', 'yubikey_cert'] }] },
      { op: 'any', items: ['family:passkey', 'security_key', { op: 'any', items: ['password', 'yubikey_cert'] }] },
      { op: 'all', items: ['family:passkey', 'security_key', { op: 'any', items: ['password', 'yubikey_cert'] }] },
      { op: 'all', items: ['security_key', { op: 'any', items: ['password', 'yubikey_cert'] }] },
      { op: 'all', items: ['security_key', { op: 'any', items: ['yubikey_cert'] }] },
      { op: 'all', items: ['security_key', { op: 'any', items: ['yubikey_cert'] }] }, // the top group stays
    ];
    let rule: RuleNode = { op: 'any', items: ['family:passkey'] };
    steps.forEach((e, i) => {
      const input = rule;
      const snapshot = clone(input);
      const r = editRule(input, e);
      expect(r.rule, `step ${i}`).toEqual(want[i]);
      // The input is never changed in place.
      expect(input, `step ${i} input`).toEqual(snapshot);
      if (i < steps.length - 1) {
        expect(r.refused, `step ${i}`).toBeUndefined();
        expect(r.rule, `step ${i} is a new rule`).not.toBe(input);
      } else {
        expect(r.refused).toBe('the top group stays');
      }
      rule = r.rule;
    });
    // Removing a path that isn't there; a bad op.
    expect(editRule({ op: 'any', items: ['password'] }, { kind: 'remove', path: [4] }).refused).toBe('no such part');
    expect(
      editRule({ op: 'any', items: ['password'] }, { kind: 'op', path: [], op: 'some' as unknown as 'all' }).refused
    ).toBe('not a group');
  });

  it("marks from the preview's unusable, groups and code_only", () => {
    // Password off (TestSignInPreviewParts' first answer).
    const preview: TemplatePreview = {
      sentence: 's',
      score: { tenths: 44, reason: 'its strongest part' },
      affected: [],
      unusable: [[0, 0]],
      groups: [
        { path: [], tenths: 44 },
        { path: [0], tenths: 39 },
        { path: [0, 0], tenths: 0 },
        { path: [0, 1], tenths: 39 },
      ],
      code_only: [],
    };
    const m = marksFor(NESTED, preview);
    expect([...m.keys()]).toEqual(['', '0', '0.0', '0.0.0', '0.0.1', '0.1', '0.1.0', '0.1.1', '1']);
    expect(m.get('0.0')).toEqual({ why: "a part of it can't be met", tenths: 0 });
    // Its parts are greyed out with it, without a reason of their own.
    expect(m.get('0.0.0')).toEqual({ inside: true });
    expect(m.get('0.0.1')).toEqual({ inside: true });
    // Every group has its score; the usable parts no mark.
    expect(m.get('')).toEqual({ tenths: 44 });
    expect(m.get('0')).toEqual({ tenths: 39 });
    expect(m.get('0.1')).toEqual({ tenths: 39 });
    expect(m.get('0.1.0')).toEqual({});
    expect(m.get('1')).toEqual({});
    expect(['', '0', '0.0', '0.1'].map((k) => m.get(k)?.tenths)).toEqual([44, 39, 0, 39]);

    // A switched-off method says why (the browser certificate too); a family with none on.
    const off = marksFor(
      { op: 'any', items: ['password', 'browser_cert', 'family:certificate', 'security_key'] },
      { sentence: '', score: { tenths: 0, reason: '' }, affected: [], unusable: [[0], [1], [2]], groups: [], code_only: [] }
    );
    expect([...off.values()]).toEqual([
      {},
      { why: 'off on this server' },
      { why: 'off on this server' },
      { why: 'none of its methods is on' },
      {},
    ]);
    // An "any of" group none of whose parts can be met.
    const anyOff = marksFor(
      { op: 'all', items: [{ op: 'any', items: ['password'] }] },
      { sentence: '', score: { tenths: 0, reason: '' }, affected: [], unusable: [[0]], groups: [], code_only: [] }
    );
    expect(anyOff.get('0')).toEqual({ why: 'none of its parts can be met' });

    // A code-only group carries the preview's problem (or the default words).
    const code: RuleNode = { op: 'any', items: [{ op: 'all', items: ['totp'] }, 'security_key'] };
    const withProblem = marksFor(code, {
      sentence: '',
      score: { tenths: 0, reason: '' },
      affected: [],
      problem: 'An authenticator code is never enough on its own.',
      unusable: [],
      groups: [{ path: [0], tenths: 15 }],
      code_only: [[0]],
    });
    expect(withProblem.get('0')).toEqual({ codeOnly: true, why: 'An authenticator code is never enough on its own.', tenths: 15 });
    const noProblem = marksFor(code, {
      sentence: '',
      score: { tenths: 0, reason: '' },
      affected: [],
      unusable: [],
      groups: [],
      code_only: [[0]],
    });
    expect(noProblem.get('0')).toEqual({ codeOnly: true, why: "an authenticator code can't be the only way in" });

    // No preview yet: every node, no marks.
    const none = marksFor(NESTED);
    expect(none.size).toBe(9);
    expect([...none.values()].every((x) => Object.keys(x).length === 0)).toBe(true);
    // A bare leaf rule is walked as its top group.
    expect([...marksFor('password').keys()]).toEqual(['', '0']);
  });
});
