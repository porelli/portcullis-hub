/**
 * What Create hands to the person page (web/directory.js showSecret and
 * createUser's notes): the shown-once box for the invite link, the
 * administrator's server command or the generated password, and the
 * notes (applied === false, then each warning).
 *
 * The box goes to 9.0's shown-once flash (module memory, dropped on
 * take, pagehide or after 60 s), never into React state, the TanStack
 * cache, the URL or storage.
 */
import type { CreatedUser } from '@portcullis/api';
import { formatHubDateTime, type ShownOnceBox } from '@portcullis/ui';

/** "saved, not applied yet: <why>" (web/directory.js notApplied). */
export function notApplied(why: string | undefined): string {
  const w = String(why || '')
    .trim()
    .replace(/^stored, but not applied:\s*/i, '');
  return /^saved, not applied yet/i.test(w) ? w : 'saved, not applied yet' + (w ? ': ' + w : '');
}

/** The answer's notes: "saved, not applied yet: …" first when applied is false, then the warnings. */
export function createdNotes(res: CreatedUser): string[] {
  return [...(res.applied === false ? [notApplied(res.why)] : []), ...(res.warnings || [])];
}

/**
 * The shown-once box for who, or null when the answer carries no secret
 * (a password the administrator set). requirePasskey: the password was
 * asked for with require_passkey.
 */
export function createdBox(
  res: CreatedUser,
  who: string,
  requirePasskey: boolean,
  timeZone: string
): Omit<ShownOnceBox, 'notes'> | null {
  if (res.invite) {
    return {
      title: `One-time invite link for ${who}: send it to them now`,
      value: res.invite.url,
      meta: `Expires ${formatHubDateTime(res.invite.expires_at, timeZone)}. It works once and replaces any earlier invite. It won’t be shown again.`,
    };
  }
  if (res.server_invite) {
    return {
      title: `${who} is an administrator: onboard or recover them on the server`,
      value: res.server_invite,
      meta: 'Administrators get their invite link on the server, not through the Hub. Run this command there.',
    };
  }
  if (res.password) {
    return {
      title: `Password for ${who}: copy it now`,
      value: res.password,
      meta: 'It won’t be shown again.' + (requirePasskey ? ` ${who} registers a passkey at first sign-in.` : ''),
    };
  }
  return null;
}
