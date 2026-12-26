/**
 * Where a person's app value comes from (GET …/users/{u}/apps values[]),
 * from the list of groups and the note word: never by splitting the
 * joined `from` text (a group name may hold ", ").
 */
import type { PersonValue } from '@portcullis/api';

export type FromPart = { group: string } | { text: string };

const NOTES: Record<string, string> = {
  default: 'default',
  fail_closed: 'fail-closed',
  own_entry: 'own entry',
  everyone: 'everyone with access',
};

export function fromParts(v: Partial<PersonValue> | null | undefined): FromPart[] {
  if (!v) return [];
  const out: FromPart[] = [];
  for (const g of Array.isArray(v.from_groups) ? v.from_groups : []) {
    if (typeof g === 'string' && g) out.push({ group: g });
  }
  const note = typeof v.from_note === 'string' ? v.from_note : '';
  if (note === 'set_by') out.push({ text: v.set_by ? `set by ${v.set_by}` : 'set by hand' });
  else if (Object.prototype.hasOwnProperty.call(NOTES, note)) out.push({ text: NOTES[note]! });
  return out;
}
