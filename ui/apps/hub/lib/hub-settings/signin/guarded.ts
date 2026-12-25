'use client';

/**
 * Settings → Sign-in's ask-the-Hub-first flow (the old guarded / act /
 * resolvePending, web/signin.js).
 *
 * - useGuarded(ask)(c): a change that can block people (a method switched
 *   off, a default pick, a core-page pick). The draft goes to POST
 *   /api/signin/impact first: nobody blocked → c.apply() at once; someone
 *   blocked or people unknown → ask(…) (the cards pass askImpact, the
 *   who-it-blocks dialog in components/), and nothing is sent
 *   until it is approved ('cancelled' when it isn't). A draft the Hub
 *   refuses shows at c.key's err slot and opens no dialog ('refused'):
 *   ['signin'] and the Settings counts are read again, as after a refused
 *   apply.
 * - useSignInApply()(key, apply): a change that never asks (a method
 *   switched on, a template on or off…), and the end of a guarded one.
 *   Done → afterChange (the view, the notes, the counts): 'applied'. A
 *   refusal shows at key's err slot, ['signin'] is read again so the
 *   control shows what the Hub holds, and the Settings counts are read
 *   again (ledger R4): 'refused'. A cancelled fresh sign-in shows nothing.
 *   Applied but the view couldn't be read again: 'applied', with "Saved,
 *   but the sign-in settings couldn't be read again: <why>" at key.
 *
 * Each call clears key's slot first.
 */
import * as React from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api, unwrap, type SignInChange, type SignInDraft, type SignInImpact } from '@portcullis/api';
import { invalidateSettingsCounts } from '../attention';
import { refusalOf, shownRefusal } from '../refusal';
import { blocksAnyone } from './model';
import { setSignInErr } from './errs';
import { SIGNIN_KEY, afterChange } from './queries';

export { blocksAnyone };
export { ERRS_KEY, clearSignInErrs, setSignInErr, useSignInErr } from './errs';

export type GuardResult = 'applied' | 'cancelled' | 'refused';

/** What the who-it-blocks dialog is asked with. */
export interface AskImpact {
  imp: SignInImpact;
  /** The control's err slot key (data-signin-confirm). */
  key: string;
  title: string;
  applyLabel: string;
}

/** Opens the who-it-blocks dialog; true once approved (nothing is applied by it). */
export type AskImpactFn = (a: AskImpact) => Promise<boolean>;

export interface GuardedChange {
  /** The err slot: method:<id> | default | core:<key>. */
  key: string;
  /** POST /api/signin/impact's body. */
  draft: SignInDraft;
  /** The change itself; its SignInChange, or null (a 204: the view is read again). */
  apply: () => Promise<SignInChange | null>;
  dialog: { title: string; applyLabel: string };
}

async function runApply(
  qc: QueryClient,
  key: string,
  apply: () => Promise<SignInChange | null>
): Promise<'applied' | 'refused'> {
  setSignInErr(qc, key, null);
  let ch: SignInChange | null;
  try {
    ch = await apply();
  } catch (err) {
    const r = shownRefusal(err);
    if (r) setSignInErr(qc, key, r);
    // What the Hub holds now: the control goes back to it.
    void qc.invalidateQueries({ queryKey: SIGNIN_KEY, exact: true });
    void invalidateSettingsCounts(qc);
    return 'refused';
  }
  try {
    await afterChange(qc, ch);
  } catch (err) {
    const r = refusalOf(err);
    setSignInErr(qc, key, { ...r, text: "Saved, but the sign-in settings couldn't be read again: " + r.text });
  }
  return 'applied';
}

/** A change that applies at once (see the top of this file). */
export function useSignInApply(): (key: string, apply: () => Promise<SignInChange | null>) => Promise<'applied' | 'refused'> {
  const qc = useQueryClient();
  return React.useCallback((key, apply) => runApply(qc, key, apply), [qc]);
}

/** Asks the Hub who the draft newly blocks; nobody → apply() at once; else ask(…). */
export function useGuarded(ask: AskImpactFn): (c: GuardedChange) => Promise<GuardResult> {
  const qc = useQueryClient();
  return React.useCallback(
    async (c: GuardedChange) => {
      setSignInErr(qc, c.key, null);
      let imp: SignInImpact;
      try {
        imp = await unwrap<SignInImpact>(await api.POST('/api/signin/impact', { body: c.draft }));
      } catch (err) {
        const r = shownRefusal(err);
        if (r) setSignInErr(qc, c.key, r);
        // After any refused change the view is read again (the control
        // goes back to what the Hub holds), and so are the counts.
        void qc.invalidateQueries({ queryKey: SIGNIN_KEY, exact: true });
        void invalidateSettingsCounts(qc);
        return 'refused';
      }
      if (blocksAnyone(imp)) {
        const ok = await ask({ imp, key: c.key, title: c.dialog.title, applyLabel: c.dialog.applyLabel });
        if (!ok) return 'cancelled';
      }
      return runApply(qc, c.key, c.apply);
    },
    [qc, ask]
  );
}
