/**
 * The confirm page's pure rules (contract §15.6; plan 8 Task 6):
 * the id's shape, the typed check, the relative "Valid until" and the final
 * words per state. Times read in the Hub zone (session.time_zone).
 */
import type { ConfirmationState, ConfirmationView } from '@portcullis/api';
import { formatHubHHMM } from '../lib/hub-time';

/** A confirmation id (base32 and dashes): anything else is "No such confirmation" without a request. */
export const ID_RE = /^[A-Za-z2-7-]{1,64}$/;

/** The old typed check: the input, trimmed, equals typed exactly (case-sensitive); an empty typed never matches. */
export function matches(input: string, typed: string): boolean {
  return typed !== '' && input.trim() === typed;
}

/**
 * "(in 9 min)" (whole minutes, down) or, under a minute, "(in 40 s)" (at
 * least 1 s); "" once passed or for an unreadable time. Computed once at
 * load: the Hub judges expiry (an expired decision answers 409 expired).
 */
export function relativeIn(expires: string, nowMs: number): string {
  const ms = new Date(expires).getTime() - nowMs;
  if (Number.isNaN(ms) || ms <= 0) return '';
  const s = Math.max(1, Math.floor(ms / 1000));
  return s >= 60 ? `(in ${Math.floor(s / 60)} min)` : `(in ${s} s)`;
}

/** The #cf-state-text words: the line, and the smaller line under it. */
export interface FinalWords {
  main: string;
  sub?: string;
}

type Times = Pick<ConfirmationView, 'expires' | 'decided_at'>;

/** The final words per decided state. */
export const FINAL: Record<Exclude<ConfirmationState, 'pending'>, (v: Times, zone: string) => FinalWords> = {
  approved: (v, zone) => ({
    main: 'Approved. Go back to your AI client and ask it to try again.',
    sub: `This approval works once, for exactly these arguments, until ${formatHubHHMM(v.expires, zone)}.`,
  }),
  declined: () => ({ main: 'Declined. Nothing was done.' }),
  expired: (v, zone) => ({
    main: `This confirmation expired at ${formatHubHHMM(v.expires, zone)}. Nothing was done.`,
    sub: 'Ask your AI client to try again: it gets a new link.',
  }),
  consumed: (v, zone) => ({
    main: 'This approval was already used.',
    sub: v.decided_at
      ? `The AI client ran the action at ${formatHubHHMM(v.decided_at, zone)}. There’s nothing to do here.`
      : 'There’s nothing to do here.',
  }),
};

/** FINAL[state], or the old text for any other state. */
export function finalWords(state: string, v: Times, zone: string): FinalWords {
  if (Object.prototype.hasOwnProperty.call(FINAL, state)) {
    return FINAL[state as keyof typeof FINAL](v, zone);
  }
  return { main: `This confirmation is ${state}. There is nothing to do here.` };
}
