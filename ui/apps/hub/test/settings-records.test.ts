import { describe, it, expect } from 'vitest';
import type { OptionView, Preview } from '@portcullis/api';
import { body, initDraft, isDirty, type Draft } from '../lib/settings/draft';
import {
  addRecord,
  addText,
  canMove,
  changedLabel,
  fieldLabel,
  maxText,
  moveRecord,
  recordLabel,
  recordLines,
  recordsBody,
  recordsFull,
  removeRecord,
  removedLine,
  served,
  servedRule,
  setRecordField,
  undoRemove,
} from '../lib/settings/records';
import { sambaPanel } from './fixtures/settings';

// The Go node tests' Samba-like records option (webui_records_test.go),
// as a panel of its own.
const shares: OptionView = {
  key: 'shares', label: 'Shared folders', type: 'records', applies: 'live', max_items: 3, default_display: '', effect: 'none',
  record: {
    label: 'Share', title: 'name', requires_any: ['readers', 'writers'], fields: [
      { key: 'folder', label: 'Folder', type: 'path', required: true, folder_only: true, target: { service: 'smb', mount: '/shares/{id}' } },
      { key: 'name', label: 'Share name', type: 'string', required: true },
      { key: 'readers', label: 'Readers', type: 'groups' },
      { key: 'read_only', label: 'Read-only', type: 'bool', default: false },
      { key: 'limit', label: 'Limit', type: 'size', allow_unlimited: true },
    ],
  },
};
const goPanel = () => {
  const p = structuredClone(sambaPanel);
  p.options = [shares];
  p.instance = {};
  p.person = {};
  p.groups = {};
  p.ports = {};
  p.port_definitions = [];
  p.records = {
    shares: {
      rev: 'r1', items: [
        { id: 'aaaaaaaa', position: 1, title: 'Family', values: { folder: 'folder:family', name: 'Family', readers: ['family', 'kids'], read_only: true },
          group_ids: { readers: { family: 7, kids: 8 } }, served: true, mounts: { folder: '/shares/aaaaaaaa' }, secrets: {} },
        { id: 'bbbbbbbb', position: 2, title: '', values: { name: '<b>x</b>' }, group_ids: {}, served: false, why: 'Folder is required', mounts: { folder: '/shares/bbbbbbbb' }, secrets: {} },
      ],
    },
  };
  return p;
};
const go = () => initDraft(goPanel());
const ids = (d: Draft, key = 'shares') => d.records[key]!.items.map((i) => i.id);

describe('settings records', () => {
  it('records: add, remove, undo to the old place, move', () => {
    // TestRecordsBodyJS: nothing while the draft is the stored state; then
    // the rev, the WHOLE order (no folder value), the ids still shown,
    // and the removed ids.
    let d = go();
    expect(recordsBody(d)).toBeNull();
    d = setRecordField(d, 'shares', 'bbbbbbbb', 'readers', ['family', 'ops']);
    expect(JSON.stringify(recordsBody(d))).toBe(
      '{"shares":{"rev":"r1","items":[{"id":"aaaaaaaa","values":{"name":"Family","readers":["family","kids"],"read_only":true},"group_ids":{"readers":{"family":7,"kids":8}}},{"id":"bbbbbbbb","values":{"name":"<b>x</b>","readers":["family","ops"]}}]}}',
    );
    d = setRecordField(d, 'shares', 'aaaaaaaa', 'readers', ['kids']);
    d = moveRecord(d, 'shares', 'bbbbbbbb', -1);
    expect(JSON.stringify(recordsBody(d))).toBe(
      '{"shares":{"rev":"r1","items":[{"id":"bbbbbbbb","values":{"name":"<b>x</b>","readers":["family","ops"]}},{"id":"aaaaaaaa","values":{"name":"Family","readers":["kids"],"read_only":true},"group_ids":{"readers":{"kids":8}}}]}}',
    );
    d = removeRecord(d, 'shares', 'bbbbbbbb');
    expect(JSON.stringify(recordsBody(d))).toBe(
      '{"shares":{"rev":"r1","items":[{"id":"aaaaaaaa","values":{"name":"Family","readers":["kids"],"read_only":true},"group_ids":{"readers":{"kids":8}}}],"remove":["bbbbbbbb"]}}',
    );
    // Undo puts it back at its stored position (2), with its stored values.
    d = undoRemove(d, 'shares', 'bbbbbbbb');
    expect(ids(d)).toEqual(['aaaaaaaa', 'bbbbbbbb']);
    expect(d.records.shares!.removed).toEqual([]);
    expect(d.records.shares!.items[1]!.values).toEqual({ name: '<b>x</b>' });
    // A removed first record comes back first, not last.
    let e = removeRecord(go(), 'shares', 'aaaaaaaa');
    expect(ids(e)).toEqual(['bbbbbbbb']);
    e = undoRemove(e, 'shares', 'aaaaaaaa');
    expect(ids(e)).toEqual(['aaaaaaaa', 'bbbbbbbb']);
    expect(recordsBody(e)).toBeNull();
    // Moves past the ends do nothing (and say so).
    const f = go();
    expect(moveRecord(f, 'shares', 'aaaaaaaa', -1)).toBe(f);
    expect(moveRecord(f, 'shares', 'bbbbbbbb', 1)).toBe(f);
    expect(canMove(f.records.shares!, 'aaaaaaaa', -1)).toBe(false);
    expect(canMove(f.records.shares!, 'aaaaaaaa', 1)).toBe(true);
    expect(canMove(f.records.shares!, 'bbbbbbbb', 1)).toBe(false);
  });

  it('a reserved record joins the draft and its base (TestRecordAddedJS)', () => {
    let d = setRecordField(go(), 'shares', 'aaaaaaaa', 'name', 'Fam');
    d = addRecord(d, 'shares', { id: 'cccccccc', rev: 'r2' });
    const b = JSON.stringify(recordsBody(d));
    expect(b).toContain('"rev":"r2"');
    expect(b).toContain('"name":"Fam"');
    expect(b).toContain('{"id":"cccccccc","values":{}}');
    expect(ids(d)).toEqual(['aaaaaaaa', 'bbbbbbbb', 'cccccccc']);
    d = setRecordField(d, 'shares', 'aaaaaaaa', 'name', 'Family');
    expect(recordsBody(d)).toBeNull();
    expect(isDirty(d)).toBe(false);
    // Its view: not served, its mount with the id.
    expect(d.records.shares!.views.cccccccc).toMatchObject({ served: false, why: 'new: fill it in and save', mounts: { folder: '/shares/cccccccc' } });
  });

  it('an edit lands in the values; an empty one clears the field (TestRecordEditJS)', () => {
    let d = setRecordField(go(), 'shares', 'bbbbbbbb', 'name', 'Scans');
    expect(d.records.shares!.items[1]!.values.name).toBe('Scans');
    d = setRecordField(d, 'shares', 'bbbbbbbb', 'name', null);
    expect('name' in d.records.shares!.items[1]!.values).toBe(false);
    expect(fieldLabel(d, 'shares/bbbbbbbb/name')).toBe('Share 2 › Share name');
    expect(fieldLabel(d, 'shares')).toBe('Shared folders');
    expect(['shares/aaaaaaaa', 'shares/bbbbbbbb/name', 'shares/zzzzzzzz', 'shares'].map((k) => changedLabel(go(), k))).toEqual([
      'Shared folders › Family',
      'Share 2 › Share name',
      'Shared folders › Share zzzzzzzz',
      'Shared folders',
    ]);
    // A secret and a folder value are never sent.
    const s = structuredClone(shares);
    s.record!.fields!.push({ key: 'pw', label: 'Password', type: 'secret' });
    const p = goPanel();
    p.options = [s];
    let e = initDraft(p);
    e = setRecordField(e, 'shares', 'aaaaaaaa', 'pw', 'nope');
    e = setRecordField(e, 'shares', 'aaaaaaaa', 'folder', 'folder:other');
    expect(recordsBody(e)).toBeNull();
  });

  it('served words', () => {
    const d = go();
    const r = d.records.shares!;
    expect(served(shares, r.views.aaaaaaaa!, r.items[0])).toEqual({ served: true });
    expect(served(shares, r.views.bbbbbbbb!, r.items[1])).toEqual({ served: false, why: 'Not served: Folder is required' });
    const added = addRecord(d, 'shares', { id: 'cccccccc', rev: 'r2' }).records.shares!;
    expect(served(shares, added.views.cccccccc!, added.items[2])).toEqual({
      served: false,
      why: 'Not served: new: fill it in and save',
      need: 'Give the share a name.',
    });
    expect(served(shares, { served: false }).why).toBe('Not served: not saved yet');
    // Named: no need line.
    const named = setRecordField(addRecord(d, 'shares', { id: 'cccccccc', rev: 'r2' }), 'shares', 'cccccccc', 'name', 'Scans');
    expect(served(shares, named.records.shares!.views.cccccccc!, named.records.shares!.items[2]).need).toBeUndefined();
  });

  it('records html words (TestRecordsHtmlJS)', () => {
    let d = go();
    const r = d.records.shares!;
    expect(r.items.map((it, i) => recordLabel(shares, it, i))).toEqual(['Share 1 · Family', 'Share 2 · <b>x</b>']);
    expect(addText(shares)).toBe('Add share');
    expect(recordsFull(shares, r)).toBe(false);
    // No writers field in this option: the old rule names the key.
    expect(servedRule(shares)).toBe('A share is served once its required fields are set and it has Readers or writers.');
    d = removeRecord(d, 'shares', 'bbbbbbbb');
    expect(removedLine(shares, d.records.shares!, 'bbbbbbbb')).toBe('Removed when you save: Share bbbbbbbb (no file is deleted).');
    expect(removedLine(shares, d.records.shares!, 'aaaaaaaa')).toBe('Removed when you save: Share Family (no file is deleted).');
    d = addRecord(d, 'shares', { id: 'cccccccc', rev: 'r2' });
    // Two items and one removed: at max_items (3) Add is off.
    expect(recordsFull(shares, d.records.shares!)).toBe(true);
    expect(maxText(shares)).toBe('At most 3 shares.');
    d = addRecord(d, 'shares', { id: 'dddddddd', rev: 'r3' });
    expect(recordLabel(shares, d.records.shares!.items[1]!, 1)).toBe('Share 2 · Untitled');
    // The Samba fixture: "Share 2 · Paperwork", at most 16.
    const s = initDraft(structuredClone(sambaPanel));
    const so = s.panel.options.find((o) => o.key === 'shares')!;
    expect(recordLabel(so, s.records.shares!.items[1]!, 1)).toBe('Share 2 · Paperwork');
    expect(maxText(so)).toBe('At most 16 shares.');
    expect(servedRule(so)).toBe('A share is served once its required fields are set and it has Who can open it or Who can change files.');
    expect(maxText({ ...so, max_items: undefined })).toBe('');
    expect(servedRule({ ...so, record: { ...so.record!, requires_any: [] } })).toBe('');
  });

  it("the bar's record lines are the preview's", () => {
    const d = go();
    const p: Preview = {
      effect: 'reload', options: {}, population: { count: 9 }, warnings: [], plan_hash: 'h',
      records: ['Adds the share Untitled (not served until it has a name)', 'Removes the share Old scans: 3 people lose access to it'],
    };
    expect(recordLines(d, p)).toEqual(p.records);
    expect(recordLines(d, { ...p, records: undefined })).toEqual([]);
    expect(recordLines(d)).toEqual([]);
  });

  it('a records draft is part of the body', () => {
    const d = removeRecord(go(), 'shares', 'aaaaaaaa');
    expect(Object.keys(body(d))).toEqual(['records']);
  });
});
