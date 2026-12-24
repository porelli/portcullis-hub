'use client';

/**
 * The people SSH card's reads and helpers (web/myssh.js mount() and
 * httpsURL(); contract §18, spec §9.11). People listener only.
 *
 *   - useMySSH() reads GET /api/me/ssh; usePersonSSH(u) reads GET
 *     /api/directory/users/{u}/ssh. Any refusal (403, 404, 503, or any
 *     other failure), or enabled: false, gives null: the card renders
 *     nothing, as mount() left its element hidden.
 *   - shortFP / httpsURL: the Hub app's lib/access/model.ts rules (the
 *     people app can't import from apps/hub).
 *   - shortWhen: the Hub app's shortHubDateTime (lib/time/hub-time.ts):
 *     "17 Nov, 18:00" in the Hub's zone, the year when it isn't this one,
 *     "—" for none.
 */
import * as React from 'react';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { api, unwrap, type MySSHView } from '@portcullis/api';
import { useSession } from '@portcullis/ui';

export const SSH_CARD_KEY = ['ssh-card'] as const;

/** The card to show: none while loading, after any failure, or when SSH is off. */
function shown(q: { isError: boolean; data: MySSHView | undefined }): MySSHView | null {
  return !q.isError && q.data && q.data.enabled ? q.data : null;
}

/** The caller's card, or null (refused or SSH off). */
export function useMySSH(): MySSHView | null {
  const q = useQuery({
    queryKey: [...SSH_CARD_KEY, 'me'],
    // A refusal is the answer (mount() hid the card): never asked again.
    retry: false,
    queryFn: async () => unwrap<MySSHView>(await api.GET('/api/me/ssh', {})),
  });
  return shown(q);
}

/** A person's card (administrators, sign_in_help holders who may help them), or null. */
export function usePersonSSH(u: string): MySSHView | null {
  const q = useQuery({
    queryKey: [...SSH_CARD_KEY, 'user', u],
    enabled: !!u,
    retry: false,
    queryFn: async () =>
      unwrap<MySSHView>(await api.GET('/api/directory/users/{u}/ssh', { params: { path: { u } } })),
  });
  return shown(q);
}

/** Read every SSH card again (after a revoke). */
export function invalidateSSHCards(qc: QueryClient): Promise<void> {
  return qc.invalidateQueries({ queryKey: SSH_CARD_KEY });
}

/** "SHA256:Ke77…u3Ld": the first and last 4 characters after SHA256:. */
export function shortFP(fp: string | null | undefined): string {
  const s = String(fp || '');
  const prefix = s.startsWith('SHA256:') ? 'SHA256:' : '';
  const rest = s.slice(prefix.length);
  return rest.length <= 9 ? s : `${prefix}${rest.slice(0, 4)}…${rest.slice(-4)}`;
}

/** The old myssh.js check: the URL only when it is https, else ''. */
export function httpsURL(u: string | null | undefined): string {
  try {
    return new URL(String(u || '')).protocol === 'https:' ? String(u) : '';
  } catch {
    return '';
  }
}

// As the Hub app's hub-time.ts: Intl supplies only the numeric fields in
// the zone (engines differ in en-GB's literals), the string is joined here.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const formats = new Map<string, Intl.DateTimeFormat>();

const newFormat = (timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
    timeZone,
  });

function fields(d: Date, zone: string) {
  let f = formats.get(zone);
  if (!f) {
    // A zone this browser's ICU lacks throws a RangeError: UTC instead.
    try {
      f = newFormat(zone);
    } catch {
      f = newFormat('UTC');
    }
    formats.set(zone, f);
  }
  const out = { day: 0, month: 0, year: 0, hour: 0, minute: 0 };
  for (const p of f.formatToParts(d)) {
    if (p.type in out) out[p.type as keyof typeof out] = parseInt(p.value, 10);
  }
  out.hour %= 24;
  return out;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** "17 Nov, 18:00" in zone ("22 Dec 2025, 11:40" in another year); "—" for none or before 2000. */
export function shortWhen(iso: string | null | undefined, zone: string, nowMs: number): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime()) || d.getUTCFullYear() < 2000) return '—';
  const f = fields(d, zone);
  const year = f.year === fields(new Date(nowMs), zone).year ? '' : ` ${f.year}`;
  return `${f.day} ${MONTHS[f.month - 1] ?? '?'}${year}, ${pad(f.hour)}:${pad(f.minute)}`;
}

/** shortWhen in the session's zone, against this moment. */
export function useShortWhen(): (iso: string | null | undefined) => string {
  const zone = useSession().time_zone || 'UTC';
  return React.useCallback((iso) => shortWhen(iso, zone, Date.now()), [zone]);
}
