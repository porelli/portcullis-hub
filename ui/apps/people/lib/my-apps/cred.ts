/**
 * A file-share password's row (web/myapps.js credHtml; contract §13.16):
 * its line and the actions it offers, by status. A status the UI doesn't
 * know offers nothing (Review Focus 3: fail closed).
 */
import type { MyAppCredential } from '@portcullis/api';

export type CredAction = 'create' | 'regen' | 'revoke';

/** A line part: text, or a username drawn in <Mono>. */
export type CredPart = string | { mono: string };

export interface CredLine {
  /** The whole line as text. */
  text: string;
  /** The same line in parts (a username in <Mono>). */
  parts: CredPart[];
  warn: boolean;
  actions: CredAction[];
}

export const UNKNOWN_CRED = "Your file-share password's state can't be shown right now.";

function line(parts: CredPart[], warn: boolean, actions: CredAction[]): CredLine {
  const text = parts.map((p) => (typeof p === 'string' ? p : p.mono)).join('');
  return { text, parts, warn, actions };
}

/** Credential c's line for user (session.user) with days from when. */
export function credLine(
  c: Pick<MyAppCredential, 'status' | 'since'>,
  user: string,
  when: (iso: string | null | undefined) => string
): CredLine {
  switch (c.status as string) {
    case 'active':
      return line(['Password active since ' + when(c.since)], false, ['regen', 'revoke']);
    case 'voided':
      return line(['Your password was reset by a restore on ' + when(c.since) + '; create a new one.'], true, [
        'create',
      ]);
    case 'unavailable':
      return user
        ? line(["File sharing isn't available for the username ", { mono: user }, '; ask an administrator.'], true, [])
        : line(["File sharing isn't available for your username; ask an administrator."], true, []);
    case 'none':
      return line(['No password yet'], false, ['create']);
  }
  return line([UNKNOWN_CRED], true, []);
}
