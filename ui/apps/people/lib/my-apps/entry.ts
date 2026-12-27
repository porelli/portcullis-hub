/**
 * My apps' values and entries (web/myapps.js, word for word): when a
 * change reaches the app, where a value comes from, an entry's status
 * line, its HTML pattern and how its input is read. Pure: the dates come
 * in as a formatter (9.0's useDay).
 */
import type { MyAppEntry, MyAppValue } from '@portcullis/api';

/** When a change of a value reaches the app (an unknown key: ''). */
export const APPLIES: Readonly<Record<string, string>> = {
  live: 'a change applies at once',
  next_request: 'a change applies at your next request',
  next_sign_in: 'a change applies at your next sign-in',
  account_creation: 'set when your account is created in the app (an existing account keeps its value)',
  reload: 'a change applies after the app reloads',
  restart: 'a change applies after the app restarts',
};

/** When an entered value reaches the app (the membership path: within about a minute). */
export const ENTRY_APPLIES: Readonly<Record<string, string>> = {
  live: 'the app picks it up within about a minute',
  reload: 'the app picks it up within about a minute (the app reloads)',
  restart: 'the app picks it up within about a minute (the app restarts)',
  next_sign_in: 'applies at your next sign-in to the app',
  next_request: 'applies to your next requests to the app',
};

/** A map's words for key; '' for a key it doesn't have (never a prototype's). */
export function wordsOf(map: Readonly<Record<string, string>>, key: string | undefined): string {
  return (key && Object.prototype.hasOwnProperty.call(map, key) && map[key]) || '';
}

/** Where the caller's value comes from; '' for a source the UI doesn't know. */
export function reasonText(r?: Partial<MyAppValue['reason']> | null): string {
  const reason = r || {};
  switch (reason.source) {
    case 'group':
      return reason.group ? 'from ' + reason.group : 'from one of your groups';
    case 'combined':
      return reason.groups && reason.groups.length ? 'from ' + reason.groups.join(', ') : 'from your groups';
    case 'default':
      return 'everyone with access';
    case 'fail-closed':
      return "the most restrictive value: your groups' settings could not be combined safely";
  }
  return '';
}

/** An entry has a value (null or absent: not set). */
export function entrySet(e: Pick<MyAppEntry, 'value'>): boolean {
  return e.value !== null && e.value !== undefined;
}

/** An entry's status line: "Not set", "Set by an administrator on <day>" or "Saved <day> · <when>". */
export function entryStatus(e: MyAppEntry, when: (iso: string | null | undefined) => string): string {
  if (!entrySet(e)) return 'Not set';
  if (e.set_by_admin) return 'Set by an administrator on ' + when(e.updated_at);
  const applies = wordsOf(ENTRY_APPLIES, e.applies);
  return 'Saved ' + when(e.updated_at) + (applies ? ' · ' + applies : '');
}

/**
 * A template pattern (^…$, the whole value) as an HTML pattern attribute,
 * which the browser anchors itself: only the outer ^ and an unescaped
 * final $ are removed and the rest is grouped (^a|b$ → (?:a|b)).
 * Browsers compile the attribute with the v flag, which refuses some
 * patterns a template may hold (a bare - in a class, [a-z0-9._=-]): such
 * a pattern gives '' (no attribute; the Hub checks the value at save).
 */
export function htmlPattern(p: string): string {
  let s = String(p);
  if (s.startsWith('^')) s = s.slice(1);
  if (s.endsWith('$') && !s.endsWith('\\$')) s = s.slice(0, -1);
  const out = '(?:' + s + ')';
  try {
    new RegExp('^' + out + '$', 'v');
  } catch {
    return '';
  }
  return out;
}

export const INT_ERROR = 'Enter a whole number, or Clear to remove your value.';
export const EMPTY_ERROR = 'Enter a value, or Clear to remove it.';

/** An entry's input as the value to send, or the words of why it can't be. */
export function readEntry(type: string, raw: string | boolean): { value: unknown } | { error: string } {
  switch (type) {
    case 'bool':
      return { value: raw === true };
    case 'int': {
      const s = String(raw).trim();
      if (!/^-?\d+$/.test(s)) return { error: INT_ERROR };
      return { value: Number(s) };
    }
  }
  const s = typeof raw === 'string' ? raw : '';
  if (s === '') return { error: EMPTY_ERROR };
  return { value: s };
}
