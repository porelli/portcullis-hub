/**
 * DNS provider credentials (Plan 7b Task 5), write-only: they live only in
 * the sheet's input state while typed. The submit calls takeCreds, sets the
 * inputs to `cleared` before the request is sent, and posts `credentials`
 * with api.POST from a plain handler: never a useMutation's variables, the
 * query cache, the URL, storage, a toast or a log. Pure: nothing is kept.
 */
import type { DNSCredentialField } from '@portcullis/api';

/** The sheet's typed credential values, by field key. */
export type CredDraft = Record<string, string>;

const valueOf = (draft: CredDraft, key: string): string =>
  Object.prototype.hasOwnProperty.call(draft, key) && typeof draft[key] === 'string' ? draft[key] : '';

/**
 * The request's credentials (only the provider spec's keys, values as
 * typed, empty ones dropped: the old takeCreds) and the emptied draft
 * (every key of the draft and of the spec set to '').
 */
export function takeCreds(
  draft: CredDraft,
  fields: DNSCredentialField[]
): { credentials: Record<string, string>; cleared: CredDraft } {
  const credentials: Record<string, string> = {};
  for (const f of fields) {
    const v = valueOf(draft, f.key);
    if (v !== '') Object.defineProperty(credentials, f.key, { value: v, enumerable: true, writable: true, configurable: true });
  }
  const keys = new Set([...Object.keys(draft), ...fields.map((f) => f.key)]);
  const cleared: CredDraft = {};
  for (const k of keys) Object.defineProperty(cleared, k, { value: '', enumerable: true, writable: true, configurable: true });
  return { credentials, cleared };
}

/** The labels of the required fields left empty (blank counts as empty), in spec order. */
export function missingRequired(draft: CredDraft, fields: DNSCredentialField[]): string[] {
  return fields.filter((f) => f.required && valueOf(draft, f.key).trim() === '').map((f) => f.label);
}
