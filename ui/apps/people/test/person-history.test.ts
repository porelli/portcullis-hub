/**
 * Plan 9b Task 3: the directory history's words, from the fields the Hub
 * parsed (web/directory.js historyWords / personHistoryWords).
 */
import { describe, it, expect } from 'vitest';
import type { DirHistoryEntry } from '@portcullis/api';
import { dayIn } from '@portcullis/ui';
import { actorWords, historyWords, rawLine, resultTag, visible } from '../lib/person/history';

const NOW = Date.parse('2026-12-22T12:00:00Z');
const day = (iso: string | null | undefined) => dayIn(iso, 'Europe/Rome', NOW);

function entry(over: Partial<DirHistoryEntry>): DirHistoryEntry {
  return { time: '2026-12-22T09:58:00Z', actor: 'alice', action: '', target: '', result: 'ok', ...over };
}

describe('person history words', () => {
  it('words from structured fields', () => {
    const bob = { user: 'bob' };
    // The mockup's six AUD rows.
    expect(
      historyWords(
        entry({
          action: 'group.expiry',
          target: 'kids',
          kind: 'group.expiry',
          group: 'kids',
          subject: 'bob',
          until: '2027-01-06T00:00:00Z',
        }),
        bob,
        day
      )
    ).toBe('kids: set the end of bob to 6 Jan 2027');
    expect(
      historyWords(entry({ action: 'user.invite', target: 'bob', kind: 'user.invite', subject: 'bob' }), bob, day)
    ).toBe('sent a new invite');
    expect(historyWords(entry({ action: 'user.details', target: 'bob', kind: 'user.details' }), bob, day)).toBe(
      'changed the details'
    );
    const refused = entry({
      action: 'user.remove_passkeys',
      target: 'bob',
      kind: 'user.remove_passkeys',
      result: 'refused',
    });
    expect(historyWords(refused, bob, day)).toBe('reset the passkeys');
    expect(resultTag(refused)).toEqual({ word: 'refused', tone: 'warn' });
    expect(resultTag(entry({ result: 'error' }))).toEqual({ word: 'error', tone: 'danger' });
    expect(resultTag(entry({}))).toBeUndefined();
    expect(
      historyWords(
        entry({
          action: 'group.add_member',
          target: 'family',
          kind: 'group.add_member',
          group: 'family',
          subject: 'bob',
        }),
        bob,
        day
      )
    ).toBe('family: added bob');
    expect(historyWords(entry({ action: 'user.create', target: 'bob', kind: 'user.create' }), bob, day)).toBe(
      'created the account'
    );
    expect(actorWords(entry({ actor: 'dana', via: 'ai', client: 'claude-desktop' }))).toBe(
      'dana via AI (claude-desktop)'
    );
    expect(actorWords(entry({ actor: 'portcullis-hub (rules)' }))).toBe('the rules');

    // Every group branch, on a group page (no group prefix).
    const kids = { group: 'kids' };
    const g = (over: Partial<DirHistoryEntry>) => historyWords(entry({ group: 'kids', ...over }), kids, day);
    expect(g({ kind: 'group.sync', subject: 'bob', joined: true, cause: 'rule' })).toBe(
      'bob joined — matches the rule'
    );
    expect(g({ kind: 'group.sync', subject: 'bob', joined: false, cause: 'exception_expired' })).toBe(
      'bob left — their added-by-hand entry ended'
    );
    expect(g({ kind: 'group.sync', joined: true, cause: 'reverted' })).toBe(
      'someone joined again — undoing a change made outside the Hub'
    );
    expect(
      g({
        kind: 'group.exception',
        op: 'add',
        subject: 'bob',
        include: true,
        until: '2027-01-06T00:00:00Z',
        reason: 'school trip',
      })
    ).toBe('added bob by hand until 6 Jan 2027 — “school trip”');
    expect(g({ kind: 'group.exception', op: 'add', subject: 'bob', include: false })).toBe('kept bob out');
    expect(g({ kind: 'group.exception', op: 'remove', subject: 'bob' })).toBe('removed the entry of bob');
    expect(g({ kind: 'group.exception' })).toBe('changed an entry');
    expect(g({ kind: 'group.rule', op: 'manual' })).toBe('made the group manual');
    expect(g({ kind: 'group.rule', op: 'convert', rule: 'age < 18' })).toBe('made the group rule-based: age < 18');
    expect(g({ kind: 'group.rule', op: 'set', rule: 'city = "Milan"' })).toBe('changed the rule to city = "Milan"');
    expect(g({ kind: 'group.expiry', subject: 'bob' })).toBe('removed the end of bob');
    expect(g({ kind: 'group.remove_member', subject: 'bob' })).toBe('removed bob');
    expect(g({ kind: 'group.remove_member', subject: 'bob', reason: 'account deleted' })).toBe(
      'removed bob (account deleted)'
    );
    expect(g({ kind: 'group.add_member', subject: 'bob', reason: 'account created' })).toBe(
      'added bob (account created)'
    );
    expect(g({ kind: 'group.allow_any_field', op: 'on' })).toBe(
      "turned on “Allow any profile field in this group's rule”"
    );
    expect(g({ kind: 'group.create' })).toBe('created the group');
  });

  it('unknown and missing kind fall back to action and target; previews hidden', () => {
    const bob = { user: 'bob' };
    // Written before the Hub parsed entries: no kind at all.
    expect(historyWords(entry({ action: 'group.expiry', target: 'kids' }), bob, day)).toBe('group.expiry kids');
    expect(historyWords(entry({ action: 'field.create', target: 'city', kind: 'field.create' }), bob, day)).toBe(
      'field.create city'
    );
    expect(historyWords(entry({ action: 'user.frobnicate', target: 'bob', kind: 'user.frobnicate' }), bob, day)).toBe(
      'user.frobnicate bob'
    );
    // Malformed answers never throw nor say undefined.
    const odd = { time: 'x', result: 'ok' } as unknown as DirHistoryEntry;
    expect(historyWords(odd, bob, day)).toBe('a change');
    expect(rawLine(odd)).not.toContain('undefined');
    expect(actorWords(odd)).toBe('');
    const rows = visible([entry({ action: 'group.convert_preview' }), entry({ action: 'user.create' })]);
    expect(rows.map((r) => r.action)).toEqual(['user.create']);
    expect(rawLine(entry({ action: 'user.update', target: 'bob', detail: 'email=x', error: 'nope' }))).toBe(
      'user.update bob · email=x · nope'
    );
  });
});
