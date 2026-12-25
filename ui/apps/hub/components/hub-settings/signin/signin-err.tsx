'use client';

/**
 * <SignInErr errKey>: the refusal shown at a Settings → Sign-in control
 * (the old errSlot, web/signin.js; data-signin-err="<key>"), nothing when
 * there is none; an in_use one is <InUseNote> (what needs it), anything
 * else its text (role="alert"). The slots live in
 * lib/hub-settings/signin/errs.ts.
 */
import * as React from 'react';
import { InUseNote } from '../in-use-note';
import { useSignInErr } from '../../../lib/hub-settings/signin/errs';
import { isInUse } from '../../../lib/hub-settings/refusal';

export function SignInErr({ errKey }: { errKey: string }) {
  const r = useSignInErr(errKey);
  if (!r) return null;
  if (isInUse(r)) {
    return (
      <div data-signin-err={errKey} className="mt-1">
        <InUseNote refusal={r} />
      </div>
    );
  }
  return (
    <p data-signin-err={errKey} role="alert" className="mt-1 break-words text-sm text-danger-text">
      {r.text}
    </p>
  );
}
