'use client';

/**
 * <InviteAdvanced> (administrators; web/directory.js inviteFormHtml's
 * "Advanced"): onboard with a password instead of an invite link, only
 * while the Password sign-in method is on (the Hub refuses it otherwise);
 * while it is off, only the note saying why.
 *
 * The password is the sheet's state only: cleared on close and pagehide,
 * never put in the URL or the cache.
 */
import * as React from 'react';
import { Lock } from 'lucide-react';
import { Input, Label } from '@portcullis/ui';
import type { InviteForm, InviteProblem } from '../../lib/invite';

export type InviteAdvancedProps = {
  passwordOn: boolean;
  form: Pick<InviteForm, 'usePassword' | 'pwMode' | 'password' | 'requirePasskey'>;
  problem: InviteProblem | null;
  set: (patch: Partial<InviteForm>) => void;
};

const CHOICE = 'flex items-start gap-2 py-1';

export function InviteAdvanced({ passwordOn, form, problem, set }: InviteAdvancedProps) {
  if (!passwordOn) {
    return (
      <p className="flex items-start gap-2 text-sm text-text-muted" data-pw-onboard-off="">
        <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          Onboarding with a password isn’t offered: the Password sign-in method is off (Hub → Settings → Sign-in).
        </span>
      </p>
    );
  }
  const bad = problem?.field === 'password' ? problem.text : '';
  return (
    <fieldset className="pd-fieldset min-w-0">
      <legend className="mb-1 text-sm font-semibold">Advanced</legend>
      <label className={CHOICE} style={{ minHeight: 'var(--pc-touch)' }}>
        <input
          type="checkbox"
          id="nu-use-password"
          checked={form.usePassword}
          onChange={(e) => set({ usePassword: e.target.checked })}
          className="mt-1 h-5 w-5 shrink-0"
        />
        <span>Onboard with a password instead of an invite link</span>
      </label>
      {form.usePassword ? (
        <div className="mt-1 flex flex-col gap-2 pl-7">
          <div role="radiogroup" aria-label="Password" className="flex flex-col">
            <label className={CHOICE} style={{ minHeight: 'var(--pc-touch)' }}>
              <input
                type="radio"
                name="nu-pwmode"
                value="generate"
                checked={form.pwMode === 'generate'}
                onChange={() => set({ pwMode: 'generate', password: '' })}
                className="mt-1 h-5 w-5 shrink-0"
              />
              <span>Generate a strong password (shown once)</span>
            </label>
            <label className={CHOICE} style={{ minHeight: 'var(--pc-touch)' }}>
              <input
                type="radio"
                name="nu-pwmode"
                value="set"
                checked={form.pwMode === 'set'}
                onChange={() => set({ pwMode: 'set' })}
                className="mt-1 h-5 w-5 shrink-0"
              />
              <span>Set one</span>
            </label>
          </div>
          <div>
            <Label htmlFor="nu-password">Password</Label>
            <Input
              id="nu-password"
              type="password"
              className="mt-1"
              autoComplete="new-password"
              placeholder="at least 12 characters"
              disabled={form.pwMode !== 'set'}
              value={form.password}
              onChange={(e) => set({ password: e.target.value })}
              aria-invalid={bad ? true : undefined}
              aria-describedby={bad ? 'nu-password-err' : undefined}
            />
            {bad ? (
              <p id="nu-password-err" role="alert" className="mt-1 text-sm text-danger-text">
                {bad}
              </p>
            ) : null}
          </div>
          <label className={CHOICE} style={{ minHeight: 'var(--pc-touch)' }}>
            <input
              type="checkbox"
              id="nu-require-passkey"
              checked={form.requirePasskey}
              onChange={(e) => set({ requirePasskey: e.target.checked })}
              className="mt-1 h-5 w-5 shrink-0"
            />
            <span>Require passkey registration at first sign-in</span>
          </label>
        </div>
      ) : null}
    </fieldset>
  );
}
