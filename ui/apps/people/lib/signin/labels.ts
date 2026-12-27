/**
 * labelProblem: why raw isn't a passkey, authenticator app or mail
 * password name ('' when it is). The Hub's rule (contract §5.1, the old
 * mysignin.js labelProblem): trimmed, 1–64 characters (code points), one
 * line, no control or bidi character.
 */
export type LabelKind = 'passkey' | 'authenticator' | 'mail';

/** Control and bidi characters the Hub refuses in a name. */
export const LABEL_BAD = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;

const WORDS: Record<LabelKind, string> = {
  passkey: 'A passkey name is 1–64 characters on one line.',
  authenticator: 'An authenticator name is 1–64 characters on one line.',
  mail: 'A mail password label is 1–64 characters on one line.',
};

export function labelProblem(raw: string, kind: LabelKind): string {
  const t = String(raw ?? '').trim();
  const n = Array.from(t).length;
  if (n < 1 || n > 64 || LABEL_BAD.test(t)) return WORDS[kind] ?? WORDS.passkey;
  return '';
}
