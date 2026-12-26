/**
 * Plan 9a Task 2: the import review's model (lib/import.ts): an older
 * re-check's answer is dropped (Review Focus 1), any issue blocks Apply,
 * known code or not (Review Focus 2), the apply rows, and the CSV neutralises
 * formulas (Review Focus 4).
 */
import { describe, it, expect } from 'vitest';
import type { ImportReview } from '@portcullis/api';
import {
  applyBlockedWhy,
  buildApply,
  cellView,
  csvBlob,
  csvCell,
  initImport,
  issueWords,
  reduce,
  reviewedName,
  shownRows,
  stats,
  statusWords,
  type ImportState,
} from '../lib/import';
import { FIELDS, USERS, importAnswer } from './people-data';

const fresh = (): ImportState => initImport('people.csv', importAnswer());
const clean = (s: ImportState): ImportState => reduce(s, { type: 'tick', key: '2', on: false }); // gina off

describe('people lib/import', () => {
  it('stale answers are dropped', () => {
    let s = clean(fresh());
    expect(applyBlockedWhy(s, FIELDS)).toBe('');
    // An edit: a re-check is owed.
    s = reduce(s, { type: 'cell', r: 1, c: 3, value: 'Oslo' });
    const sentAt1 = { seq: s.seq, rows: s.rows.map((r) => [...r]) };
    expect(s.pending).toBe(true);
    expect(applyBlockedWhy(s, FIELDS)).toBe('checking your edits…');
    // Another edit before the first answer arrives.
    s = reduce(s, { type: 'cell', r: 1, c: 3, value: 'Lyon' });
    const badReview: ImportReview = { ...s.review, rows: s.review.rows.map((rr) => ({ ...rr, user: 'older' })) };
    const after = reduce(s, { type: 'reviewAnswer', seq: sentAt1.seq, sentRows: sentAt1.rows, review: badReview });
    expect(after).toBe(s); // ignored: rows, pending and Apply untouched
    expect(after.pending).toBe(true);
    expect(applyBlockedWhy(after, FIELDS)).toBe('checking your edits…');
    // The right seq but other rows than the ones on screen: ignored too.
    expect(reduce(s, { type: 'reviewAnswer', seq: s.seq, sentRows: sentAt1.rows, review: badReview })).toBe(s);
    // The latest answer lands.
    const latest = reduce(s, {
      type: 'reviewAnswer',
      seq: s.seq,
      sentRows: s.rows.map((r) => [...r]),
      review: s.review,
    });
    expect(latest.pending).toBe(false);
    expect(applyBlockedWhy(latest, FIELDS)).toBe('');
    // A failed re-check: the error blocks Apply until the next answer.
    const failed = reduce(s, { type: 'reviewAnswer', seq: s.seq, sentRows: s.rows, error: 'Hub unreachable' });
    expect(failed.error).toBe('Hub unreachable');
    expect(applyBlockedWhy(failed, FIELDS)).toBe('fix the error above first');
  });

  it('apply is blocked by issues, known or not', () => {
    const s = fresh();
    expect(applyBlockedWhy(s, FIELDS)).toBe(
      "2 problems to fix first (gina: email: not an email address; gina: city: “Rome” isn't one of Milan, Lyon, Oslo)"
    );
    expect(stats(s, FIELDS).problems.map((p) => p.field)).toEqual(['email', 'city']);
    // An unknown code on a field: the server's text, counted, Apply blocked.
    const answer = importAnswer();
    answer.review.rows[0] = {
      ...answer.review.rows[0]!,
      problems: ['team: too many'],
      issues: [{ field: 'team', code: 'quota_exceeded', text: 'team: too many' }],
    };
    const u = clean(initImport('people.csv', answer));
    expect(stats(u, FIELDS).problems).toEqual([{ user: 'zoe', field: 'team', text: 'team: too many' }]);
    expect(applyBlockedWhy(u, FIELDS)).toBe('1 problem to fix first (zoe: team: too many)');
    // Problems without issues still block.
    const answer2 = importAnswer();
    answer2.review.rows[0] = { ...answer2.review.rows[0]!, problems: ['something new'], issues: [] };
    expect(applyBlockedWhy(clean(initImport('people.csv', answer2)), FIELDS)).toBe(
      '1 problem to fix first (zoe: something new)'
    );
    // Nothing ticked: nothing to apply.
    let none = clean(fresh());
    for (const k of ['0', '1']) none = reduce(none, { type: 'tick', key: k, on: false });
    expect(applyBlockedWhy(none, FIELDS)).toBe('nothing to apply');
  });

  it('apply rows for new, changed and removed', () => {
    let s = clean(fresh());
    s = reduce(s, { type: 'tick', key: 'm:frank', on: true });
    expect(buildApply(s, USERS)).toEqual([
      {
        user: 'zoe',
        create: true,
        display_name: 'Zoe Park',
        email: 'zoe@example.org',
        attrs: { city: ['Oslo'], team: ['work'] },
      },
      { user: 'bob', attrs: { city: ['Lyon'], team: ['family', 'guests'] } },
      { user: 'frank', remove: true },
    ]);
    const st = stats(s, FIELDS);
    expect(statusWords(st, s.show)).toBe('1 new · 2 changed · 1 not in file · 3 unchanged (hidden)');
    expect(st.apply).toBe(3);
  });

  it('cells: edited, kept current, and filters', () => {
    let s = fresh();
    s = reduce(s, { type: 'cell', r: 1, c: 3, value: 'Oslo' });
    expect(cellView(s, 1, 3, USERS, new Set(['city', 'team']))).toEqual({
      value: 'Oslo',
      current: ['Milan'],
      note: '(edited; file said Lyon)',
    });
    s = reduce(s, { type: 'keep', r: 1, c: 3, users: USERS });
    expect(cellView(s, 1, 3, USERS, new Set(['city', 'team']))).toEqual({
      value: 'Milan',
      current: null,
      note: '(kept current; file said Lyon)',
    });
    s = reduce(s, { type: 'q', q: 'bo' });
    expect(shownRows(s).map((r) => r.rr.user)).toEqual(['bob']);
    s = reduce(reduce(s, { type: 'q', q: '' }), { type: 'show', status: 'changed', on: false });
    expect(shownRows(s).map((r) => r.rr.user)).toEqual(['zoe', 'frank']);
    // + add row: a placeholder before the people not in the file.
    s = reduce(s, { type: 'addRow' });
    expect(s.rows).toHaveLength(7);
    expect(s.review.rows[6]).toMatchObject({ user: '(empty)', status: 'new' });
    expect(s.review.rows[7]?.user).toBe('frank');
  });

  it('issue words from the code, never the text', () => {
    const rr = importAnswer().review.rows[2];
    expect(issueWords({ field: 'email', code: 'invalid_email', text: 'x' }, FIELDS, rr)).toBe(
      'email: not an email address'
    );
    expect(issueWords({ field: 'city', code: 'not_allowed_value', text: 'x' }, FIELDS, rr)).toBe(
      "city: “Rome” isn't one of Milan, Lyon, Oslo"
    );
    expect(issueWords({ field: 'display_name', code: 'required', text: 'x' })).toBe('name: required');
    expect(
      issueWords({ field: '', code: 'needs_permission', text: 'creating new users requires the invite permission' })
    ).toBe('creating new users requires the invite permission');
    expect(issueWords({ field: 'team', code: 'quota_exceeded', text: 'team: too many' })).toBe('team: too many');
  });

  it('csv cells neutralise formulas', async () => {
    expect(csvCell('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"');
    expect(csvCell('@cmd')).toBe('"\'@cmd"');
    expect(csvCell('-1')).toBe('"\'-1"');
    expect(csvCell('plain')).toBe('"plain"');
    expect(csvCell(undefined)).toBe('""');
    let s = fresh();
    s = reduce(s, { type: 'cell', r: 0, c: 1, value: '=HYPERLINK("x")' });
    const blob = csvBlob(s);
    expect(blob.type).toBe('text/csv;charset=utf-8');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // the BOM
    const text = new TextDecoder().decode(bytes.slice(3));
    const lines = text.split('\r\n');
    expect(lines[0]).toBe('"username","display_name","email","city","team"');
    expect(lines[1]).toBe('"zoe","\'=HYPERLINK(""x"")","zoe@example.org","Oslo","work"');
    expect(text.endsWith('\r\n')).toBe(true);
    expect(text.includes('\n') && !/[^\r]\n/.test(text)).toBe(true);
    expect(reviewedName('people.csv')).toBe('people-reviewed.csv');
    expect(reviewedName('Team.CSV')).toBe('Team-reviewed.csv');
    expect(reviewedName('export')).toBe('export-reviewed.csv');
  });
});
