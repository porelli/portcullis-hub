/**
 * Per-group rows (a person-scope option's rows, a group-scope option's
 * values) and "who gets what", ported from the frozen web/settings.js
 * (rowsFrom / rowsBody, groupChoices / rowGroupError, moveRow, the who
 * gets what block). Every function returns new rows; the rows it was
 * given are never changed (a no-op answers them as they are).
 */
import type { GroupValue, GroupValueInput, OptionPreview, OptionView, PersonPreview, PopulationView } from '@portcullis/api';
import { UNRESOLVED, plural } from './values';

/**
 * One row: uid is the draft's own (never sent); group0 / gid0 are the
 * group and id the panel showed, so a row keeps its group_id while it
 * names the same group.
 */
export type GroupRow = { uid: string; group: string; value: unknown; group0?: string; gid0?: number };

let uidSeq = 0;
/** A draft-unique row id. */
export const nextUid = (): string => 'r' + ++uidSeq;

/** The panel's rows as draft rows. */
export function rowsFrom(list: GroupValue[] | null | undefined): GroupRow[] {
  return (list || []).map((r) => ({ uid: nextUid(), group: r.group, value: r.value, group0: r.group, gid0: r.group_id || 0 }));
}

/** Rows as the API takes them: added rows (and rows moved to another group) carry no group_id. */
export function rowsBody(rows: GroupRow[]): GroupValueInput[] {
  return rows.map((r) => {
    const out: GroupValueInput = { group: r.group, value: r.value };
    if (r.gid0 && r.group === r.group0) out.group_id = r.gid0;
    return out;
  });
}

/** rows with the row uid moved to index to (rows itself when it can't move). */
export function moveRow(rows: GroupRow[], uid: string, to: number): GroupRow[] {
  const i = rows.findIndex((r) => r.uid === uid);
  if (i < 0 || to < 0 || to >= rows.length || to === i) return rows;
  const out = rows.slice();
  const [r] = out.splice(i, 1);
  out.splice(to, 0, r!);
  return out;
}

/** rows with a new row (no group yet) of value at the end. */
export function addRow(rows: GroupRow[], value: unknown): GroupRow[] {
  return [...rows, { uid: nextUid(), group: '', value, group0: '', gid0: 0 }];
}

/** rows without the row uid (rows itself when there is none). */
export function removeRow(rows: GroupRow[], uid: string): GroupRow[] {
  return rows.some((r) => r.uid === uid) ? rows.filter((r) => r.uid !== uid) : rows;
}

/** rows with the row uid naming group. */
export function setRowGroup(rows: GroupRow[], uid: string, group: string): GroupRow[] {
  return rows.map((r) => (r.uid === uid ? { ...r, group } : r));
}

/** rows with the row uid's value. */
export function setRowValue(rows: GroupRow[], uid: string, value: unknown): GroupRow[] {
  return rows.map((r) => (r.uid === uid ? { ...r, value } : r));
}

export type GroupChoice = { name: string; disabled?: boolean; reason?: string };

/**
 * The groups a row of o may name: a privileged option's group_choices
 * (the refused ones with why), else every directory group; those another
 * row uses are "already has a row".
 */
export function groupChoices(o: OptionView, rows: GroupRow[], uid: string, directoryGroups: string[]): GroupChoice[] {
  const used = new Set(rows.filter((x) => x.uid !== uid).map((x) => x.group.toLowerCase()));
  const choices: GroupChoice[] = o.privileged
    ? (o.group_choices || []).map((c) => ({
        name: c.name,
        disabled: !!c.disabled,
        reason: c.disabled ? "can't grant a privileged value: " + (c.reason || 'refused') : '',
      }))
    : directoryGroups.map((g) => ({ name: g }));
  return choices.map((c) =>
    used.has(c.name.toLowerCase()) && !c.disabled ? { ...c, disabled: true, reason: 'already has a row' } : c,
  );
}

/**
 * Why a row's group v can't be used, or null. stored: v is the row's
 * group as saved (it may have gone from the directory since).
 */
export function rowGroupError(
  o: OptionView,
  rows: GroupRow[],
  uid: string,
  v: string,
  stored: boolean,
  directoryGroups: string[],
): string | null {
  if (!v) return 'choose a group';
  const choices = groupChoices(o, rows, uid, directoryGroups);
  if (!choices.length) return null; // the directory's groups unknown: the server decides
  const c = choices.find((x) => x.name.toLowerCase() === v.toLowerCase());
  if (!c) {
    if (stored) return 'group ' + v + ' is no longer in the directory: choose another or remove the row';
    return o.privileged ? 'not one of the groups that can get this value' : 'no group of that name in the directory';
  }
  return c.disabled ? c.reason || null : null;
}

/** The uids of saved rows whose group is no longer in directory (none while the directory is unknown). */
export function staleRows(rows: GroupRow[], directory: string[]): string[] {
  if (!directory.length) return [];
  const known = new Set(directory.map((g) => g.toLowerCase()));
  return rows.filter((r) => r.group && r.group === r.group0 && !known.has(r.group.toLowerCase())).map((r) => r.uid);
}

// ── who gets what ──────────────────────────────────────────────────────

/** One person's line: their value and the group that gave it (also: their other groups). */
export type WhoRow = { user: string; value: string; from: string; group?: string; also?: string[] };

/** A person's value as shown ("… (fail-closed)"). */
export function personValue(p: PersonPreview): string {
  if (p.display === UNRESOLVED) return UNRESOLVED;
  return p.display + (p.reason?.source === 'fail-closed' ? ' (fail-closed)' : '');
}

/**
 * A person's line. The old reasonText's sources, in the mockup's words: a
 * group's value is "from <group>" with the person's other groups as
 * "also" (the old "largest of a (v), b (v)").
 */
function whoRow(p: PersonPreview): WhoRow {
  const r = p.reason || ({} as PersonPreview['reason']);
  const row: WhoRow = { user: p.user, value: personValue(p), from: '' };
  switch (r.source) {
    case 'group':
      row.from = 'from ' + r.group;
      row.group = r.group;
      if ((r.others || []).length) row.also = r.others!.map((c) => c.group);
      break;
    case 'default':
      row.from = 'everyone else with access';
      break;
    case 'combined':
      row.from = 'combined from ' + (r.groups || []).join(', ');
      break;
    case 'fail-closed':
      row.from =
        'fail-closed: the rows could not be resolved safely' +
        ((r.others || []).length ? ' (' + r.others!.map((c) => c.group).join(', ') + ')' : '');
      break;
  }
  return row;
}

/** A who row's why, as the mockup says it: "from family_adults (also in family_kids)". */
export function whyText(r: WhoRow): string {
  return r.from + (r.also && r.also.length ? ' (also in ' + r.also.join(', ') + ')' : '');
}

export type WhoPage = { rows: WhoRow[]; total: number; page: number; pages: number; range: string };

/**
 * Who gets what, from the preview's resolution of o (the Hub resolves:
 * the rows, the resolve rule and the directory are the server's to
 * apply), searched by q (user, value or why) and paged: page (0-based,
 * clamped to the last) of size people; range is "1–3 of 9".
 */
export function whoGetsWhat(_o: OptionView, op: OptionPreview | undefined, q: string, page: number, size = 3): WhoPage {
  const hits = whoMatches(op, q);
  const pages = Math.max(1, Math.ceil(hits.length / size));
  const at = Math.min(Math.max(page, 0), pages - 1);
  const rows = hits.slice(at * size, (at + 1) * size);
  const range = hits.length ? at * size + 1 + '–' + Math.min(hits.length, (at + 1) * size) + ' of ' + hits.length : '';
  return { rows, total: hits.length, page: at, pages, range };
}

/** The preview's people as who rows, those q matches (user, value or why, any case). */
function whoMatches(op: OptionPreview | undefined, q: string): WhoRow[] {
  const all = (op?.people || []).map(whoRow);
  const needle = q.trim().toLowerCase();
  if (!needle) return all;
  return all.filter(
    (row) =>
      row.user.toLowerCase().includes(needle) ||
      row.value.toLowerCase().includes(needle) ||
      whyText(row).toLowerCase().includes(needle),
  );
}

/** The old list's notes ('' when there are people to show). */
export function whoNote(pop: PopulationView, op: OptionPreview | undefined, q: string, previewError: string): string {
  if (pop.why) return 'Nobody gets a per-person value: ' + pop.why + '.';
  if (!op) return previewError ? 'No preview: fix the error above.' : 'Loading the preview…';
  if (!whoMatches(op, q).length) return q.trim() ? 'Nobody matches.' : 'Nobody has access.';
  return '';
}

/** "2 members of <group> have no access to <name> and get nothing." (the group is the link between). */
export function noAccessLines(op: OptionPreview, name: string): { group: string; before: string; after: string }[] {
  return Object.entries(op.no_access || {})
    .filter(([, n]) => n > 0)
    .map(([group, n]) => ({
      group,
      before: plural(n, 'member', 'members') + ' of ',
      after: ' ' + (n === 1 ? 'has' : 'have') + ' no access to ' + name + ' and ' + (n === 1 ? 'gets' : 'get') + ' nothing.',
    }));
}
