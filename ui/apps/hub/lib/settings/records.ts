/**
 * Records groups (contract §13.20), ported from the frozen
 * web/settings.js records block (1122–1387).
 *
 * d.records[key]: a records option's draft — rev (the revision the panel
 * read), items (the draft's order: {id, values, gids}), removed (ids
 * removed in the draft), views (the stored records as the panel read
 * them, by id) and base (the stored state as a save body part, to tell
 * what changed). Every record is stored: "Add" reserves one at once (POST
 * …/settings/records/<key>, answering {id, rev}), so a record always has
 * its id. A field is addressed <key>/<id>/<field>.
 *
 * Every change returns a new Draft; the one given is never changed (a
 * no-op answers it as it is).
 */
import type {
  ManifestOption,
  OptionView,
  Preview,
  RecordAdded,
  RecordItemInput,
  RecordsChange,
  RecordsView,
  RecordView,
} from '@portcullis/api';
import type { Draft } from './draft';

export type RecordItem = { id: string; values: Record<string, unknown>; gids: Record<string, Record<string, number>> };
/** A stored record as the panel read it (a reserved one: no position, title or secrets). */
export type RecordViewDraft = Partial<RecordView> & { served?: boolean; why?: string };
export type RecordsDraft = {
  rev: string;
  items: RecordItem[];
  removed: string[];
  views: Record<string, RecordViewDraft>;
  base: string;
};

/** What the record helpers read of a records option. */
type HasRecord = Partial<Pick<OptionView, 'record'>>;
type RecordsOption = Partial<Pick<OptionView, 'record' | 'max_items'>>;

export const recordFields = (o: HasRecord): ManifestOption[] => (o.record && o.record.fields) || [];
/** The record's noun as the template says it ("Share"; "Item" without one). */
export const recordNoun = (o: HasRecord): string => (o.record && o.record.label) || 'Item';
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const ADDRESS = /^([a-z][a-z0-9_]*)\/([a-z2-7]{8})\/([a-z][a-z0-9_]*)$/;
const RECORD = /^([a-z][a-z0-9_]*)\/([a-z2-7]{8})$/;

/** A folder value ("folder:<id>[/<sub>]") → {id, sub}, else null. */
export function folderRefOf(v: unknown): { id: string; sub: string } | null {
  const m = typeof v === 'string' ? /^folder:([a-z][a-z0-9-]{0,30})(?:\/(.+))?$/.exec(v) : null;
  return m ? { id: m[1]!, sub: m[2] || '' } : null;
}

/** The panel's records of o as a draft. */
export function recordsFrom(o: RecordsOption, view: RecordsView | undefined): RecordsDraft {
  const v = view || { rev: '', items: [] };
  const r: RecordsDraft = { rev: v.rev || '', items: [], removed: [], views: {}, base: '' };
  for (const it of v.items || []) {
    r.items.push({ id: it.id, values: { ...(it.values || {}) }, gids: it.group_ids || {} });
    r.views[it.id] = it;
  }
  r.base = recordsPart(o, r);
  return r;
}

/**
 * One record as a save sends it: every field value but secrets and
 * folder values (a folder changes only through an assignment), and per
 * group field the ids the panel showed for the names still there.
 */
export function recordItemBody(o: RecordsOption, it: RecordItem): RecordItemInput {
  const out: RecordItemInput = { id: it.id, values: {} };
  for (const f of recordFields(o)) {
    const v = it.values[f.key];
    if (f.type === 'secret' || v === undefined || v === null) continue;
    if (f.type === 'path' && folderRefOf(v)) continue;
    out.values[f.key] = v;
    const ids = (it.gids || {})[f.key];
    if (ids && (f.type === 'group' || f.type === 'groups')) {
      const keep: Record<string, number> = {};
      for (const n of Array.isArray(v) ? v : [v]) {
        if (typeof n === 'string' && Object.prototype.hasOwnProperty.call(ids, n)) keep[n] = ids[n]!;
      }
      if (Object.keys(keep).length) {
        out.group_ids = out.group_ids || {};
        out.group_ids[f.key] = keep;
      }
    }
  }
  return out;
}

function recordsPart(o: RecordsOption, r: RecordsDraft): string {
  return JSON.stringify({ items: r.items.map((it) => recordItemBody(o, it)), remove: r.removed });
}

const optionOf = (d: Draft, key: string) => d.panel.options.find((o) => o.key === key);

/** The keys of the records options the draft changed. */
export function changedRecordKeys(d: Draft): string[] {
  return Object.keys(d.records).filter((k) => {
    const o = optionOf(d, k);
    return o && recordsPart(o, d.records[k]!) !== d.records[k]!.base;
  });
}

/**
 * The save body's records (null: none changed): per changed option the
 * rev, the whole order and the removed ids. rev and items are always
 * sent (the server requires both).
 */
export function recordsBody(d: Draft): Record<string, RecordsChange> | null {
  let out: Record<string, RecordsChange> | null = null;
  for (const key of changedRecordKeys(d)) {
    const r = d.records[key]!;
    const o = optionOf(d, key)!;
    const b: RecordsChange = { rev: r.rev, items: r.items.map((it) => recordItemBody(o, it)) };
    if (r.removed.length) b.remove = r.removed.slice();
    (out = out || {})[key] = b;
  }
  return out;
}

function withRecords(d: Draft, key: string, fn: (r: RecordsDraft, o: OptionView) => RecordsDraft | null): Draft {
  const r = d.records[key];
  const o = optionOf(d, key);
  if (!r || !o) return d;
  const next = fn(r, o);
  return next ? { ...d, records: { ...d.records, [key]: next } } : d;
}

/**
 * The one-step add answered {id, rev}: the record is stored (empty, not
 * served yet), so it joins the draft and its base; the draft's other
 * edits are kept.
 */
export function addRecord(d: Draft, key: string, reserved: RecordAdded): Draft {
  return withRecords(d, key, (r, o) => {
    if (r.items.some((x) => x.id === reserved.id) || r.removed.includes(reserved.id)) return null;
    const it: RecordItem = { id: reserved.id, values: {}, gids: {} };
    const base = JSON.parse(r.base) as { items: RecordItemInput[]; remove: string[] };
    base.items.push(recordItemBody(o, it));
    const mounts: Record<string, string> = {};
    for (const f of recordFields(o)) {
      if (f.type === 'path' && f.target && f.target.mount) mounts[f.key] = f.target.mount.replace('{id}', reserved.id);
    }
    return {
      ...r,
      base: JSON.stringify(base),
      rev: reserved.rev,
      items: [...r.items, it],
      views: {
        ...r.views,
        [reserved.id]: { id: reserved.id, values: {}, group_ids: {}, served: false, why: 'new: fill it in and save', mounts },
      },
    };
  });
}

/** The record id taken out of the draft's order (removed when you save). */
export function removeRecord(d: Draft, key: string, id: string): Draft {
  return withRecords(d, key, (r) => {
    if (!r.items.some((x) => x.id === id)) return null;
    return { ...r, items: r.items.filter((x) => x.id !== id), removed: [...r.removed, id] };
  });
}

/** A removed record back at its stored position, with its stored values. */
export function undoRemove(d: Draft, key: string, id: string): Draft {
  return withRecords(d, key, (r) => {
    if (!r.removed.includes(id)) return null;
    const v = r.views[id] || {};
    const items = r.items.slice();
    const pos = Math.min(Math.max((v.position || items.length + 1) - 1, 0), items.length);
    items.splice(pos, 0, { id, values: { ...(v.values || {}) }, gids: v.group_ids || {} });
    return { ...r, items, removed: r.removed.filter((x) => x !== id) };
  });
}

/** Whether record id can move by dir (-1 up, 1 down). */
export function canMove(r: RecordsDraft, id: string, dir: -1 | 1): boolean {
  const i = r.items.findIndex((x) => x.id === id);
  return i >= 0 && i + dir >= 0 && i + dir < r.items.length;
}

/** Record id one place up (-1) or down (1) in the draft's order. */
export function moveRecord(d: Draft, key: string, id: string, dir: -1 | 1): Draft {
  return withRecords(d, key, (r) => {
    if (!canMove(r, id, dir)) return null;
    const items = r.items.slice();
    const i = items.findIndex((x) => x.id === id);
    const [it] = items.splice(i, 1);
    items.splice(i + dir, 0, it!);
    return { ...r, items };
  });
}

/** A record field's value (null / undefined clears the field). */
export function setRecordField(d: Draft, key: string, id: string, field: string, value: unknown): Draft {
  return withRecords(d, key, (r) => {
    const i = r.items.findIndex((x) => x.id === id);
    if (i < 0) return null;
    const values = { ...r.items[i]!.values };
    if (value === null || value === undefined) delete values[field];
    else values[field] = value;
    const items = r.items.slice();
    items[i] = { ...r.items[i]!, values };
    return { ...r, items };
  });
}

/** The record's title (its title field's text, trimmed; '' for none). */
export function recordTitle(o: HasRecord, it: RecordItem | undefined): string {
  const t = o.record && o.record.title;
  const v = t && it ? it.values[t] : null;
  return typeof v === 'string' && v.trim() ? v.trim() : '';
}

/** A card's title: "Share 2 · Paperwork" ("Share 3 · Untitled" without a title). */
export function recordLabel(o: HasRecord, r: RecordItem, index: number): string {
  return recordNoun(o) + ' ' + (index + 1) + ' · ' + (recordTitle(o, r) || 'Untitled');
}

/**
 * A record's served state: served, or why not ("Not served: not saved
 * yet"); need is what the draft still lacks for its title ("Give the
 * share a name.") when the title field is required and empty.
 */
export function served(
  o: HasRecord,
  view: RecordViewDraft,
  item?: RecordItem,
): { served: boolean; why?: string; need?: string } {
  const out: { served: boolean; why?: string; need?: string } = view.served
    ? { served: true }
    : { served: false, why: 'Not served: ' + (view.why || 'not saved yet') };
  const t = o.record && o.record.title;
  const tf = t ? recordFields(o).find((f) => f.key === t) : undefined;
  if (item && tf && tf.required && !recordTitle(o, item)) out.need = 'Give the ' + lowerFirst(recordNoun(o)) + ' a name.';
  return out;
}

/** "Add share". */
export const addText = (o: HasRecord): string => 'Add ' + lowerFirst(recordNoun(o));

/** At max_items (kept and removed records count until the save): Add is off. */
export function recordsFull(o: RecordsOption, r: RecordsDraft): boolean {
  const max = typeof o.max_items === 'number' ? o.max_items : 0;
  return max > 0 && r.items.length + r.removed.length >= max;
}

/** "At most 16 shares." ('' without a max). */
export function maxText(o: RecordsOption): string {
  if (!(typeof o.max_items === 'number' && o.max_items > 0)) return '';
  return 'At most ' + o.max_items + ' ' + lowerFirst(recordNoun(o)) + 's.';
}

/** The requires_any fields' labels, for "… and it has <a> or <b>." (none: []). */
export function servedRuleFields(o: HasRecord): string[] {
  const any = (o.record && o.record.requires_any) || [];
  return any.map((k) => recordFields(o).find((f) => f.key === k)?.label || k);
}

/** "A share is served once its required fields are set and it has Readers or Writers." ('' without requires_any). */
export function servedRule(o: HasRecord): string {
  const names = servedRuleFields(o);
  if (!names.length) return '';
  return 'A ' + lowerFirst(recordNoun(o)) + ' is served once its required fields are set and it has ' + names.join(' or ') + '.';
}

/** "Removed when you save: Share Old scans (no file is deleted)." */
export function removedLine(o: HasRecord, r: RecordsDraft, id: string): string {
  const v = r.views[id] || {};
  return 'Removed when you save: ' + recordNoun(o) + ' ' + (v.title || id) + ' (no file is deleted).';
}

/** A field address's label, "Share 2 › Share name" (its position in the draft); else the option's label. */
export function fieldLabel(d: Draft, key: string): string {
  const m = ADDRESS.exec(key);
  const o = optionOf(d, m ? m[1]! : key);
  if (!m || !o) return (o && o.label) || key;
  const i = (d.records[m[1]!]?.items || []).findIndex((x) => x.id === m[2]);
  const f = recordFields(o).find((x) => x.key === m[3]);
  return recordNoun(o) + ' ' + (i + 1) + ' › ' + ((f && f.label) || m[3]);
}

/**
 * How the save's flash names a changed key: an option's label, a record
 * field's "Share 2 › Share name", a record added, moved or removed
 * ("<key>/<id>") as "Shared folders › Family".
 */
export function changedLabel(d: Draft, k: string): string {
  if (ADDRESS.test(k) && optionOf(d, k.split('/')[0]!)) return fieldLabel(d, k);
  const m = RECORD.exec(k);
  const o = m ? optionOf(d, m[1]!) : undefined;
  const r = m ? d.records[m[1]!] : undefined;
  if (m && o && r) {
    const it = r.items.find((x) => x.id === m[2]);
    const title = it ? recordTitle(o, it) : r.views[m[2]!]?.title || '';
    return (o.label || o.key) + ' › ' + (title || recordNoun(o) + ' ' + m[2]);
  }
  return optionOf(d, k)?.label || k;
}

/** The bar's record lines: what the save does to records, as the preview says it. */
export function recordLines(_d: Draft, preview?: Preview | null): string[] {
  return (preview && preview.records) || [];
}
