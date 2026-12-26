/**
 * The CSV import review's pure model (web/directory.js importUpload,
 * reReview, importStats, renderImport, buildApply, importApply,
 * csvCell / importDownload): the review state and its reducer, the counts,
 * why Apply is blocked, the rows Apply sends, the issue words and the CSV
 * the review downloads. No React here.
 *
 * Review rows line up with the file's rows (review.rows[i] is rows[i] for
 * i < rows.length); the people not in the file follow. Edits are local
 * and win: a re-check's answer replaces the review only while nothing was
 * edited since it was sent (seq) and the rows it read are still the
 * current ones. The server's rows never replace the table.
 */
import type {
  ImportApplyResult,
  ImportApplyRow,
  ImportIssue,
  ImportReview,
  ImportReviewAnswer,
  ImportReviewRow,
} from '@portcullis/api';
import type { ListField, ListUser } from './list';
import { plural } from './list';

export type RowStatus = 'new' | 'changed' | 'missing' | 'same';
export const STATUSES: RowStatus[] = ['new', 'changed', 'missing', 'same'];

export type ImportResult = ImportApplyResult['rows'][number];

export type ImportState = {
  file: string;
  header: string[];
  rows: string[][];
  /** The file's rows as uploaded (null for a row added here). */
  orig: (string[] | null)[];
  review: ImportReview;
  /** File rows ticked off (a row is ticked unless tick[i] === false). */
  tick: Record<number, boolean>;
  /** People not in the file ticked for removal. */
  tickMissing: Record<string, boolean>;
  show: Record<RowStatus, boolean>;
  q: string;
  pending: boolean;
  seq: number;
  error: string;
  results: ImportResult[] | null;
};

/** The review of a fresh upload (unchanged rows hidden). */
export function initImport(file: string, answer: ImportReviewAnswer): ImportState {
  return {
    file,
    header: [...answer.header],
    rows: answer.rows.map((r) => [...r]),
    orig: answer.rows.map((r) => [...r]),
    review: answer.review,
    tick: {},
    tickMissing: {},
    show: { new: true, changed: true, missing: true, same: false },
    q: '',
    pending: false,
    seq: 0,
    error: '',
    results: null,
  };
}

export type ImportAction =
  | { type: 'cell'; r: number; c: number; value: string }
  | { type: 'keep'; r: number; c: number; users: ListUser[] }
  | { type: 'addRow' }
  | { type: 'tick'; key: string; on: boolean }
  | { type: 'show'; status: RowStatus; on: boolean }
  | { type: 'q'; q: string }
  | { type: 'reviewSent' }
  | { type: 'reviewAnswer'; seq: number; sentRows: string[][]; review?: ImportReview; error?: string }
  | { type: 'applied'; results: ImportResult[] };

function sameRows(a: string[][], b: string[][]): boolean {
  return a.length === b.length && a.every((r, i) => sameList(r, b[i] || []));
}

/** An edit: the rows change, seq bumps and a re-check is owed. */
function edited(s: ImportState, rows: string[][], extra: Partial<ImportState> = {}): ImportState {
  return { ...s, ...extra, rows, seq: s.seq + 1, pending: true };
}

export function reduce(s: ImportState, a: ImportAction): ImportState {
  switch (a.type) {
    case 'cell': {
      const old = s.rows[a.r];
      if (!old || a.c < 0 || a.c >= s.header.length) return s;
      // A short row grows to the cell edited.
      const row = [...old];
      while (row.length <= a.c) row.push('');
      row[a.c] = a.value;
      return edited(
        s,
        s.rows.map((r, i) => (i === a.r ? row : r))
      );
    }
    case 'keep': {
      const col = s.header[a.c];
      const cur = col === undefined ? null : currentOf(s, a.r, col, a.users);
      if (cur === null) return s;
      return reduce(s, { type: 'cell', r: a.r, c: a.c, value: cur.join('|') });
    }
    case 'addRow': {
      const rows = [...s.rows, s.header.map(() => '')];
      // A placeholder review row until the server answers, before the missing ones.
      const placeholder: ImportReviewRow = {
        user: '(empty)',
        status: 'new',
        cells: {},
        problems: ['username is required'],
        issues: [{ field: 'username', code: 'required', text: 'username is required' }],
      };
      const revRows = [...s.review.rows];
      revRows.splice(rows.length - 1, 0, placeholder);
      return edited(s, rows, {
        orig: [...s.orig, null],
        show: { ...s.show, new: true },
        review: { ...s.review, rows: revRows },
      });
    }
    case 'tick': {
      if (a.key.startsWith('m:')) return { ...s, tickMissing: { ...s.tickMissing, [a.key.slice(2)]: a.on } };
      const i = Number(a.key);
      if (!Number.isInteger(i) || i < 0) return s;
      return { ...s, tick: { ...s.tick, [i]: a.on } };
    }
    case 'show':
      return { ...s, show: { ...s.show, [a.status]: a.on } };
    case 'q':
      return { ...s, q: a.q };
    case 'reviewSent':
      return s.pending ? s : { ...s, pending: true };
    case 'reviewAnswer': {
      // An older answer: a newer edit's re-check follows.
      if (a.seq !== s.seq || !sameRows(a.sentRows, s.rows)) return s;
      return {
        ...s,
        review: a.review ?? s.review,
        error: a.review ? '' : a.error || '',
        pending: false,
      };
    }
    case 'applied':
      return { ...s, results: a.results };
  }
}

/** The person named on row i (case-insensitive), or undefined. */
function userOf(name: string, users: ListUser[]): ListUser | undefined {
  const n = name.trim().toLowerCase();
  return n ? users.find((u) => u.username.toLowerCase() === n) : undefined;
}

export function colIndex(s: ImportState, name: string): number {
  return s.header.indexOf(name);
}

/** The username a file row names now. */
export function rowUser(s: ImportState, i: number): string {
  const c = colIndex(s, 'username');
  return String((c >= 0 && s.rows[i] ? s.rows[i][c] : '') || '').trim();
}

/**
 * What Portcullis has for column col of row i (display_name and email from
 * the directory, a field from the review's cell), or null when there is
 * nothing to compare (a new person, a column that isn't a field).
 */
export function currentOf(s: ImportState, i: number, col: string, users: ListUser[]): string[] | null {
  const rr = s.review.rows[i];
  if (!rr || rr.status === 'new') return null;
  const u = userOf(rowUser(s, i), users);
  if (col === 'display_name') return u ? [u.display_name || ''] : null;
  if (col === 'email') return u ? [u.email || ''] : null;
  const cell = rr.cells && rr.cells[col];
  return cell ? cell.current || [] : null;
}

/** A cell's values as the server reads them (display_name and email whole, a field split on |). */
export function splitCell(col: string, v: string): string[] {
  if (col === 'display_name' || col === 'email') return v.trim() ? [v.trim()] : [];
  return v
    .split('|')
    .map((x) => x.trim())
    .filter(Boolean);
}

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

export type CellView = {
  value: string;
  /** What Portcullis has, when it differs from the cell (else null). */
  current: string[] | null;
  /** "(edited; file said x)" / "(kept current; file said x)", or ''. */
  note: string;
};

/** Column j of file row i, as the grid draws it. */
export function cellView(s: ImportState, i: number, j: number, users: ListUser[], fieldNames: Set<string>): CellView {
  const col = s.header[j] ?? '';
  const value = s.rows[i]?.[j] ?? '';
  const known = col === 'display_name' || col === 'email' || fieldNames.has(col);
  const cur = known ? currentOf(s, i, col, users) : null;
  const differs = cur !== null && !sameList(cur, splitCell(col, value));
  const o = s.orig[i];
  const orig = o ? (o[j] ?? '') : null;
  let note = '';
  if (orig !== null && orig !== value) {
    const kept = cur !== null && !differs;
    note = `(${kept ? 'kept current' : 'edited'}; file said ${orig || 'nothing'})`;
  }
  return { value, current: differs ? cur : null, note };
}

/** Is review row i ticked (a missing person: ticked for removal)? */
export function rowTicked(s: ImportState, i: number, rr: ImportReviewRow): boolean {
  if (rr.status === 'missing') return !!s.tickMissing[rr.user];
  return s.tick[i] !== false;
}

/**
 * A row's issues: issues as the server sends them. A row with problems but
 * no issues (never from this Hub) counts each problem as a row issue, so
 * nothing slips past Apply.
 */
export function issuesOf(rr: ImportReviewRow): ImportIssue[] {
  const issues = Array.isArray(rr.issues) ? rr.issues : [];
  if (issues.length || !(rr.problems || []).length) return issues;
  return rr.problems.map((text) => ({ field: '', code: '', text }));
}

export type ImportStats = {
  new: number;
  changed: number;
  missing: number;
  same: number;
  apply: number;
  problems: { user: string; field: string; text: string }[];
};

/** The counts, the rows Apply would send, and the issues on those rows (words from issueWords). */
export function stats(s: ImportState, fields: ListField[] = []): ImportStats {
  const out: ImportStats = { new: 0, changed: 0, missing: 0, same: 0, apply: 0, problems: [] };
  s.review.rows.forEach((rr, i) => {
    if (rr.status in out) out[rr.status as RowStatus]++;
    if (rr.status === 'same' || !rowTicked(s, i, rr)) return;
    out.apply++;
    for (const is of issuesOf(rr))
      out.problems.push({ user: rr.user, field: is.field, text: issueWords(is, fields, rr) });
  });
  return out;
}

/** "1 new · 2 changed · 1 not in file · 3 unchanged (hidden)". */
export function statusWords(st: ImportStats, show: Record<RowStatus, boolean>): string {
  return `${st.new} new · ${st.changed} changed · ${st.missing} not in file · ${st.same} unchanged${show.same ? '' : ' (hidden)'}`;
}

/** Why Apply is disabled, in the order the old footer checked; '' when it may run. */
export function applyBlockedWhy(s: ImportState, fields: ListField[] = []): string {
  if (s.pending) return 'checking your edits…';
  if (s.error) return 'fix the error above first';
  const st = stats(s, fields);
  if (st.problems.length) {
    const first = st.problems.slice(0, 3).map((p) => `${p.user}: ${p.text}`);
    return `${plural(st.problems.length, 'problem')} to fix first (${first.join('; ')}${st.problems.length > 3 ? '; …' : ''})`;
  }
  if (!st.apply) return 'nothing to apply';
  return '';
}

/**
 * The rows Apply sends (the old buildApply): a new row creates with every
 * non-empty file value; a changed row sends only what differs; a ticked
 * missing person is {user, remove: true}. Unchanged and unticked rows are left out.
 */
export function buildApply(s: ImportState, users: ListUser[]): ImportApplyRow[] {
  const out: ImportApplyRow[] = [];
  const dcol = colIndex(s, 'display_name');
  const ecol = colIndex(s, 'email');
  s.review.rows.forEach((rr, i) => {
    if (rr.status === 'same' || !rowTicked(s, i, rr)) return;
    if (rr.status === 'missing') {
      out.push({ user: rr.user, remove: true });
      return;
    }
    const row = s.rows[i] || [];
    const user = rowUser(s, i);
    const u = userOf(user, users);
    const r: ImportApplyRow = { user };
    const dn = dcol >= 0 ? String(row[dcol] || '').trim() : '';
    const em = ecol >= 0 ? String(row[ecol] || '').trim() : '';
    const attrs: Record<string, string[]> = {};
    for (const [name, cell] of Object.entries(rr.cells || {})) {
      const file = cell.file || [];
      if (rr.status === 'new') {
        if (file.length) attrs[name] = file;
      } else if (!sameList(cell.current || [], file)) {
        attrs[name] = file;
      }
    }
    if (rr.status === 'new') {
      r.create = true;
      r.display_name = dn;
      r.email = em;
    } else {
      if (dn && (!u || dn !== u.display_name)) r.display_name = dn;
      if (em && (!u || em !== u.email)) r.email = em;
    }
    if (Object.keys(attrs).length) r.attrs = attrs;
    out.push(r);
  });
  return out;
}

/** The file rows to show (and their review row index), by the Show filters and the username filter. */
export function shownRows(s: ImportState): { i: number; rr: ImportReviewRow }[] {
  const q = s.q.trim().toLowerCase();
  const out: { i: number; rr: ImportReviewRow }[] = [];
  s.review.rows.forEach((rr, i) => {
    if (!s.show[rr.status as RowStatus]) return;
    const name = rr.status === 'missing' ? rr.user : rowUser(s, i);
    if (q && !name.toLowerCase().includes(q)) return;
    out.push({ i, rr });
  });
  return out;
}

/** "Effect on rule-based groups": each group's added and removed counts, by name. */
export function effectOf(review: ImportReview): { group: string; add: number; remove: number }[] {
  return Object.keys(review.effect || {})
    .sort()
    .map((g) => {
      const [add, remove] = review.effect[g] || [0, 0];
      return { group: g, add: Number(add) || 0, remove: Number(remove) || 0 };
    });
}

/** The column name the words use ("name" for display_name, a field's own name). */
export function colWord(field: string): string {
  return field === 'display_name' ? 'name' : field;
}

/** The file values of the issue's field that its code is about (the list's bad ones). */
function valuesOf(is: ImportIssue, fields: ListField[], rr?: ImportReviewRow): string[] {
  const file = rr?.cells?.[is.field]?.file || [];
  if (is.code === 'not_allowed_value') {
    const f = fields.find((x) => x.name === is.field);
    const allowed = new Set((f?.values || []).map((v) => v.toLowerCase()));
    return file.filter((v) => !allowed.has(v.toLowerCase()));
  }
  return file.length === 1 ? file : [];
}

const quoted = (vs: string[]) => vs.map((v) => `“${v}”`).join(', ');

/**
 * An issue in the mockup's words, from its code and field (never its
 * text): "email: not an email address", "city: “Rome” isn't one of Milan,
 * Lyon, Oslo", "<field>: required". An unknown code, or a row-level one
 * whose text already reads well, gives the server's text.
 */
export function issueWords(is: ImportIssue, fields: ListField[] = [], rr?: ImportReviewRow): string {
  const f = colWord(is.field);
  switch (is.code) {
    case 'required':
      return is.field ? `${f}: required` : is.text;
    case 'invalid_email':
      return 'email: not an email address';
    case 'cannot_clear':
      return is.field ? `${f}: can't be cleared by import` : is.text;
    case 'too_long':
      if (is.field === 'display_name') return 'name: at most 128 characters';
      return is.field ? `${f}: too long (at most 1024 characters)` : is.text;
    case 'single_valued':
      return is.field ? `${f}: takes one value` : is.text;
    case 'not_allowed_value': {
      const field = fields.find((x) => x.name === is.field);
      const bad = valuesOf(is, fields, rr);
      if (!is.field || !field || !bad.length) return is.text;
      return `${f}: ${quoted(bad)} isn't one of ${(field.values || []).join(', ')}`;
    }
    case 'unknown_person': {
      const bad = valuesOf(is, fields, rr);
      return is.field && bad.length ? `${f}: ${quoted(bad)} isn't anyone in the directory` : is.text;
    }
    case 'admin_only':
      return is.field ? `${f}: only an administrator can change it` : is.text;
    default:
      // short_row, cell_count, duplicate, needs_permission, admin_target,
      // reserved, deleted, and any code this UI doesn't know.
      return is.text;
  }
}

/** One CSV cell: always quoted; a cell a spreadsheet would run (=, +, -, @, tab, CR) gets a leading '. */
export function csvCell(v: unknown): string {
  let s = String(v == null ? '' : v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}

/** The review as a CSV file: a BOM, every cell quoted, CRLF lines. */
export function csvBlob(s: ImportState): Blob {
  const lines = [s.header, ...s.rows].map((r) => s.header.map((_, j) => csvCell(r[j])).join(','));
  return new Blob(['\ufeff' + lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });
}

/** "<file minus .csv>-reviewed.csv". */
export function reviewedName(file: string): string {
  return (file || 'people.csv').replace(/(\.csv)?$/i, '-reviewed.csv');
}
