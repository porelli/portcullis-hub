/**
 * The shown-once boxes of a person's page (the old showSecret): what an
 * answer holds becomes the box at the top of the page, never anything
 * else. The value lives only in the page's React state.
 */
import type { ShownOnceBox } from '@portcullis/ui';

export type ShowSecret = (box: ShownOnceBox) => void;

type FmtTime = (iso: string) => string;

/** A new setup link ({invite: {url, expires_at}}), or undefined. */
export function inviteBox(res: unknown, who: string, time: FmtTime): ShownOnceBox | undefined {
  const inv =
    res && typeof res === 'object' ? (res as { invite?: { url?: unknown; expires_at?: unknown } }).invite : undefined;
  if (!inv || typeof inv.url !== 'string' || !inv.url) return undefined;
  const at = typeof inv.expires_at === 'string' ? time(inv.expires_at) : '';
  return {
    title: `One-time setup link for ${who}: send it to them now`,
    value: inv.url,
    meta: (at ? `Expires ${at}. ` : '') + 'It works once and replaces any earlier link. It won’t be shown again.',
  };
}

/** An administrator's recovery command (they get no link from the Hub). */
export function serverInviteBox(cmd: string, who: string, peopleHost: string): ShownOnceBox {
  return {
    title: `${who} is an administrator: recover them on the server`,
    value: cmd,
    meta: `Administrators get their link on the server, not from ${peopleHost || 'this site'}. Run this command there.`,
  };
}

/** A generated password ({password}), or undefined. */
export function passwordBox(res: unknown, who: string): ShownOnceBox | undefined {
  const pw = res && typeof res === 'object' ? (res as { password?: unknown }).password : undefined;
  if (typeof pw !== 'string' || !pw) return undefined;
  return { title: `Password for ${who}: copy it now`, value: pw, meta: 'It won’t be shown again.' };
}
