/**
 * The text editor's suggestions (the old renderSuggest / insert): the
 * values of the field whose string is being typed, else field names and
 * keywords; nothing inside a string that isn't a value.
 */
import type { FieldLike } from './tree';

export type Suggestion = { from: string; text: string; label: string };

const VALUE_RE =
  /([a-z][a-z0-9_]*)\s*(?:!=|=|in\s*\(\s*(?:"(?:[^"\\]|\\.)*"\s*,\s*)*|reports-to)\s*"((?:[^"\\]|\\.)*)$/i;

const KEYWORDS = ['and', 'or', 'not', 'in (', 'is empty', 'reports-to', '= "', '!= "'];

/** The suggestions for the text before the caret. */
export function suggest(before: string, fields: readonly FieldLike[], usernames: readonly string[]): Suggestion[] {
  const sv = VALUE_RE.exec(before);
  if (sv) {
    const name = (sv[1] || '').toLowerCase();
    const part = sv[2] || '';
    const f = fields.find((x) => x.name === name);
    const isPerson = /reports-to\s*"[^"]*$/i.test(before) || (f && f.kind === 'person');
    const pool = isPerson ? usernames : (f && f.values) || [];
    const p = part.toLowerCase();
    return pool
      .filter((v) => v.toLowerCase().startsWith(p))
      .slice(0, 12)
      .map((v) => ({ from: part, text: v.replace(/["\\]/g, '\\$&') + '"', label: v }));
  }
  // Inside a string: nothing.
  if ((before.replace(/\\./g, '').match(/"/g) || []).length % 2 !== 0) return [];
  const w = /([a-z_][a-z0-9_-]*)$/i.exec(before);
  const part = w ? (w[1] || '').toLowerCase() : '';
  const words = fields.map((f) => f.name).concat(KEYWORDS);
  return words
    .filter((x) => x.startsWith(part) && x !== part)
    .slice(0, 14)
    .map((x) => ({ from: w ? w[1] || '' : '', text: x + (x.endsWith('"') || x.endsWith('(') ? '' : ' '), label: x }));
}

/** text with ins replacing from just before caret; the new caret after it. */
export function insert(text: string, caret: number, from: string, ins: string): { text: string; caret: number } {
  const start = Math.max(0, caret - (from || '').length);
  return { text: text.slice(0, start) + ins + text.slice(caret), caret: start + ins.length };
}
