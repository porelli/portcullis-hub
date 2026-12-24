/**
 * The SSH writes' fresh sign-in (the old ssh.js fresh() / write() pair),
 * built on Plan 1's useFreshAuth().
 *
 *   - useFreshThen(): always fresh (Add host, New enrolment code, Remove
 *     host, a privileged grant's Save, Un-revoke, Sign a host key). Call the
 *     returned function from the click itself: it starts freshAuth()
 *     synchronously (the popup opens before any await, so pop-up blockers
 *     allow it), then send(proof).
 *   - useFreshRetry(): on demand (host-group Save, a non-privileged grant's
 *     Save, the SSH settings' Save). send() goes out without a proof; an
 *     answer whose ApiError.kind is fresh_auth_required (the
 *     X-Portcullis-Error-Kind header, never the text) resolves
 *     {needsFresh: true, retry}. retry() must be called from a click: it
 *     starts a new freshAuth() synchronously, then send(proof). A proof is
 *     never reused: every retry() asks for a new one.
 *
 * Every failure rejects: a FreshAuthError with its own text (cancelled has
 * the message ''), any other refusal with its text. The proof is passed to
 * send and never kept.
 */
import { useCallback } from 'react';
import { ApiError } from '@portcullis/api';
import { useFreshAuth, type FreshAuthProof } from '@portcullis/ui';

export type Proof = FreshAuthProof;

/** The error kind of a refusal that a fresh sign-in would lift (contract §18.13). */
export const FRESH_AUTH_REQUIRED = 'fresh_auth_required';

const NO_PROOF = "A fresh sign-in isn't available right now. Try again later.";

export type FreshOptions = { onStatus?: (t: string) => void };

export type FreshThen = <T>(send: (p: Proof) => Promise<T>, opts?: FreshOptions) => Promise<T>;

export type FreshRetryResult<T> =
  | { ok: true; value: T }
  | { ok: false; needsFresh: true; retry: (opts?: FreshOptions) => Promise<T> };

export type FreshRetry = <T>(send: (p?: Proof) => Promise<T>) => Promise<FreshRetryResult<T>>;

/** True for a refusal that asks for a fresh sign-in (its kind, never its text). */
export function needsFreshAuth(err: unknown): boolean {
  return err instanceof ApiError && err.kind === FRESH_AUTH_REQUIRED;
}

/** Always fresh: call from the click itself. Starts freshAuth() synchronously, then send(proof). */
export function useFreshThen(): FreshThen {
  const start = useFreshAuth();
  return useCallback(
    <T>(send: (p: Proof) => Promise<T>, opts?: FreshOptions): Promise<T> =>
      // No await before start(): the popup opens inside the click.
      start({ onStatus: opts?.onStatus }).then((r) => {
        if (r.kind !== 'proof') throw new Error(NO_PROOF);
        return send(r.proof);
      }),
    [start]
  );
}

/**
 * On demand: send() without a proof; a fresh_auth_required answer resolves
 * {needsFresh: true, retry}. retry() must be called from a click.
 */
export function useFreshRetry(): FreshRetry {
  const then = useFreshThen();
  return useCallback(
    async <T>(send: (p?: Proof) => Promise<T>): Promise<FreshRetryResult<T>> => {
      try {
        return { ok: true, value: await send() };
      } catch (err) {
        if (!needsFreshAuth(err)) throw err;
        return { ok: false, needsFresh: true, retry: (opts?: FreshOptions) => then((p) => send(p), opts) };
      }
    },
    [then]
  );
}
