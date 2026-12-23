'use client';

/**
 * The mail provider slot's calls and words (contract §19.9; the old
 * web/mailprovider.js): an instance's Mail tab view, the wire / re-confirm
 * and unwire PUTs, the switch and the void's retry. Every provider-derived
 * text (its name, version, checks, refusals, the warning) is returned as a
 * plain string, rendered as text, never as HTML.
 */
import { useQuery } from '@tanstack/react-query';
import {
  api,
  unwrap,
  type AsyncOp,
  type MailProviderBody,
  type MailProviderGetView,
  type MailSwitchBody,
  type MailWireAccepted,
} from '@portcullis/api';
import { FreshAuthError, type FreshAuthProof } from '@portcullis/ui';
import { fullDate } from '../instance/format';

export const mailProviderKey = (id: string) => ['mail-provider', id] as const;

/** GET /api/instances/{id}/mail-provider: read while the tab (or the dialog's target) is shown; no poll, as the old tab. */
export function useMailProvider(id: string, enabled = true) {
  return useQuery({
    queryKey: mailProviderKey(id),
    enabled: enabled && !!id,
    queryFn: async () =>
      unwrap<MailProviderGetView>(await api.GET('/api/instances/{id}/mail-provider', { params: { path: { id } } })),
  });
}

/**
 * PUT {wired: true, confirm, block_hash, …proof}: wire, or re-confirm a held
 * template. The Go handler (mailProviderBody) reads only the fields sent;
 * the cast is because the schema lists every field as required.
 */
export async function wireMail(id: string, confirm: string, blockHash: string, proof: FreshAuthProof) {
  const body = { wired: true, confirm, block_hash: blockHash, ...proof };
  return unwrap<MailWireAccepted>(
    await api.PUT('/api/instances/{id}/mail-provider', {
      params: { path: { id } },
      body: body as MailProviderBody,
    })
  );
}

/** PUT {wired: false, drain}: unwire (the old UI's body, exactly). */
export async function unwireMail(id: string, drain: boolean) {
  const body = { wired: false, drain };
  return unwrap<MailWireAccepted>(
    await api.PUT('/api/instances/{id}/mail-provider', {
      params: { path: { id } },
      body: body as MailProviderBody,
    })
  );
}

/** POST /api/mail/provider/retry-void {}: 202 the op (409 when none is owed). */
export async function retryMailVoid() {
  return unwrap<AsyncOp>(await api.POST('/api/mail/provider/retry-void', { body: {} }));
}

/** POST /api/mail/provider/switch {to, confirm, confirm_empty, …proof}. */
export async function switchMail(body: MailSwitchBody) {
  return unwrap<MailWireAccepted>(await api.POST('/api/mail/provider/switch', { body }));
}

export const NOT_THIS_SERVER = "not this server's mail server";
export const SIGNIN_CANCELLED = 'The sign-in was cancelled: nothing changed.';
export const SIGNIN_BLOCKED = 'Your browser blocked the sign-in window. Allow pop-ups for this page, then click again.';
export const NO_FRESH_AUTH = "A fresh sign-in isn't available: try again in a moment.";
export const DRAIN_HOW = 'Every mail domain drains first; the provider stops once they are all off.';
export const NOW_HOW = 'Mail stops now: senders may bounce.';
export const PASSWORDS_VOIDED = 'Every mail password is voided.';
export const NO_OTHER =
  'There is no other mail server to switch to. Add one from the Marketplace first (it stays unwired until you switch), then come back here.';
export const DEFAULT_PHRASE = '<n> mailboxes start empty';

/** "Type the instance id <id> to confirm." (Review Focus 5). */
export const typeIdFirst = (id: string) => 'Type the instance id ' + id + ' to confirm.';

/** A sentence's end: its own full stop, else one. */
const sentence = (s: string) => (/[.!?…]$/.test(s.trim()) ? s.trim() : s.trim() + '.');

/** The Mail server fact: "wired · 3 domains", or "not this server's mail server". */
export function modeText(v: MailProviderGetView): string {
  return v.wired ? v.mode : NOT_THIS_SERVER;
}

/** The provider's facts ({name, version, checks}), or null when it didn't answer. */
export function providerFacts(p: unknown): { name: string; version: string; checks: string } | null {
  if (!p || typeof p !== 'object') return null;
  const o = p as Record<string, unknown>;
  const str = (x: unknown) => (typeof x === 'string' || typeof x === 'number' ? String(x) : '');
  const checks = Array.isArray(o.checks) ? o.checks.map(str).filter(Boolean).join(', ') : '';
  return { name: str(o.name), version: str(o.version), checks };
}

/** "A void of every mail password is owed (<reason>, since <date>): <error>." */
export function voidText(v: NonNullable<MailProviderGetView['void']>): string {
  return sentence(
    'A void of every mail password is owed (' + v.reason + ', since ' + fullDate(v.since) + ')' + (v.error ? ': ' + v.error : '')
  );
}

/** The held re-confirm's reason, as a sentence. */
export function heldText(h: NonNullable<MailProviderGetView['held']>): string {
  return sentence(h.reason);
}

/** The wire form shows when it isn't wired, or held, and nothing refuses it. */
export function canWire(v: MailProviderGetView): boolean {
  return (!v.wired || !!v.held) && !(v.refused_because || []).length;
}

/** The unwire dialog's first line. */
export const unwireHow = (drain: boolean) => (drain ? DRAIN_HOW : NOW_HOW);

/** A failed fresh sign-in or write: the text shown inline. */
export function failureText(err: unknown): string {
  if (err instanceof FreshAuthError) {
    if (err.reason === 'cancelled') return SIGNIN_CANCELLED;
    if (err.reason === 'blocked') return SIGNIN_BLOCKED;
    return err.message || SIGNIN_CANCELLED;
  }
  return (err instanceof Error && err.message) || 'Failed';
}
