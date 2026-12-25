'use client';

/**
 * Settings → Sign-in's err slots (the old errSlot): the refusal of a
 * control's last change, keyed by the control ("method:<id>", "default",
 * "core:<key>", "template:<id>", "limits"…), shown next to it by
 * <SignInErr errKey> (data-signin-err="<key>", role="alert").
 *
 * They live in the React Query cache at ERRS_KEY = ['signin-errs'] (one
 * map, a root key of its own like the notes', so reading ['signin'] again
 * never wipes them): the cards share them without a context, and the
 * section starts with none on each visit (a fresh mount reads the map the
 * last visit left, so the section clears it when it mounts).
 */
import { useQuery, type QueryClient } from '@tanstack/react-query';
import type { Refusal } from '../refusal';

// Never under a ['signin', …] prefix: invalidating ['signin'] would wipe the refusals.
export const ERRS_KEY = ['signin-errs'] as const;

export type SignInErrs = Readonly<Record<string, Refusal>>;

const NONE: SignInErrs = {};

function useErrs(): SignInErrs {
  const { data } = useQuery({
    queryKey: ERRS_KEY,
    // Only ever set by hand: reading it answers what is there.
    queryFn: ({ client }) => client.getQueryData<SignInErrs>(ERRS_KEY) ?? NONE,
    initialData: NONE,
    staleTime: Infinity,
    gcTime: Infinity,
  });
  return data;
}

/** The refusal shown at key, if any. */
export function useSignInErr(key: string): Refusal | undefined {
  const errs = useErrs();
  return Object.prototype.hasOwnProperty.call(errs, key) ? errs[key] : undefined;
}

/** Shows r at key (null: clears it). */
export function setSignInErr(qc: QueryClient, key: string, r: Refusal | null): void {
  const cur = qc.getQueryData<SignInErrs>(ERRS_KEY) ?? NONE;
  const has = Object.prototype.hasOwnProperty.call(cur, key);
  if (!r && !has) return;
  const next: Record<string, Refusal> = { ...cur };
  if (r) next[key] = r;
  else delete next[key];
  qc.setQueryData(ERRS_KEY, next);
}

/** Clears every slot. */
export function clearSignInErrs(qc: QueryClient): void {
  qc.setQueryData(ERRS_KEY, NONE);
}
