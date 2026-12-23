/**
 * Settings refusals by field: the Hub names what a refusal concerns
 * (ApiError.field, contract §13.12's grammar) and the tab shows it there,
 * with the bar's "Refused (409): see <label>." — the old placeError's
 * placement and words, read from the field instead of the message text.
 *
 * Draft keys: an option is its key; a row is "<key>\u0000<uid>"; a
 * record field is its address "<key>/<id>/<field>"; the sign-in template
 * pick is PICK_KEY, the sign-in mode SIGNIN_KEY, the public exceptions
 * PUBLIC_KEY and a host port's row portKey(<KEY>) (its bind address too).
 */
import type { ApiError } from '@portcullis/api';
import type { Draft } from './draft';
import { fieldLabel, recordFields } from './records';

export const PICK_KEY = 'signin-pick';
/** The sign-in mode's slot (field sign_in). */
export const SIGNIN_KEY = 'signin-mode';
/** The public exceptions' slot (field public_access: it never names a token). */
export const PUBLIC_KEY = 'public-access';
/** A host port's row (fields ports.<KEY> and ports.<KEY>_BIND). */
export const portKey = (key: string): string => 'port:' + key;

const PORT = /^ports\.([A-Za-z0-9_]{1,64})$/;
const SETTING = /^settings\.([a-z][a-z0-9_]*)(?:\.(.+))?$/;
const RECORD_FIELD = /^record\.([a-z2-7]{8})\.([a-z][a-z0-9_]*)$/;

/**
 * The draft key err concerns, or undefined (the bar). With the draft, a
 * group names its row (any case, as the directory's), a record field is
 * kept only while the draft has that record and field, and an option the
 * panel hasn't got is the bar's; without it, the option or address as
 * named.
 */
export function fieldKey(err: Pick<ApiError, 'field'>, d?: Draft): string | undefined {
  const field = err.field || '';
  if (field === 'sign_in_template') return PICK_KEY;
  if (field === 'sign_in') return SIGNIN_KEY;
  if (field === 'public_access') return PUBLIC_KEY;
  const pm = PORT.exec(field);
  if (pm) {
    const k = pm[1]!;
    if (!d) return portKey(k);
    const defs = d.panel.port_definitions || [];
    const def = defs.find((p) => p.key === k) || defs.find((p) => p.key + '_BIND' === k);
    return def ? portKey(def.key) : undefined;
  }
  const m = SETTING.exec(field);
  if (!m) return undefined;
  const key = m[1]!;
  const rest = m[2] || '';
  const o = d ? d.panel.options.find((x) => x.key === key) : undefined;
  if (d && !o) return undefined;
  const rf = RECORD_FIELD.exec(rest);
  if (rf) {
    const addr = key + '/' + rf[1] + '/' + rf[2];
    if (!d) return addr;
    const has = (d.records[key]?.items || []).some((x) => x.id === rf[1]);
    return has && recordFields(o!).some((f) => f.key === rf[2]) ? addr : key;
  }
  if (rest.startsWith('group.')) {
    const g = rest.slice('group.'.length).toLowerCase();
    const row = d ? (d.groups[key] || []).find((r) => r.group.toLowerCase() === g) : undefined;
    return row ? key + '\u0000' + row.uid : key;
  }
  return key; // the option itself, or one person's value (person.<user>)
}

/** The refusal's own words where it is shown: 409s say so, other non-400 statuses name theirs. */
export function refusalText(err: Pick<ApiError, 'status' | 'message'>): string {
  const pre = err.status === 409 ? 'Refused (409): ' : err.status === 400 ? '' : err.status ? 'Error ' + err.status + ': ' : '';
  return pre + (err.message || String(err));
}

/** The label a draft key is called by in the bar. */
export function errorLabel(d: Draft, key: string): string {
  if (key === PICK_KEY) return 'Sign-in';
  if (key === SIGNIN_KEY) return 'Sign-in mode';
  if (key === PUBLIC_KEY) return 'Public exceptions';
  if (key.startsWith('port:')) {
    const k = key.slice('port:'.length);
    const def = (d.panel.port_definitions || []).find((p) => p.key === k);
    return def ? def.label || def.key : k;
  }
  const opt = key.split('\u0000')[0]!;
  return fieldLabel(d, opt);
}

/**
 * The bar's line for a refusal shown at draft key's field, called label:
 * "Refused (409): see <label>." or "See <label>." (the pick's, as the
 * old: "see Sign-in.", decided by the key, never by the label).
 */
export function barError(err: Pick<ApiError, 'status'>, key: string, label: string): string {
  if (key === PICK_KEY) return (err.status === 409 ? 'Refused (409): ' : '') + 'see Sign-in.';
  return err.status === 409 ? 'Refused (409): see ' + label + '.' : 'See ' + label + '.';
}
