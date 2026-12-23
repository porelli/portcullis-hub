'use client';

/**
 * <SignInMode draft dispatch error>: the sign-in mode of an app with its
 * own login (auth.native_login), the old index.html renderSignIn and
 * toggleSignIn, inside data-signin-mode:
 *
 * - the radios data-signin-toggle, "Portcullis sign-in, then the app's
 *   own login" (who reaches the app's login page) and "App's own login
 *   only" (the template's note); the latter is off with "— not allowed by
 *   this template" when !allow_without_gateway: the client never offers
 *   what the template refuses (the Hub refuses it too);
 * - the native choice's warning, the old words;
 * - "Save to apply: …" while the choice differs from the saved one;
 * - the Hub's blocked note and the refusal slot data-signin-err (field
 *   sign_in, lib/settings/errors SIGNIN_KEY).
 *
 * The draft's access.signIn is what's sent (body(d)); nothing else is.
 */
import * as React from 'react';
import { Mono, READ_ONLY_REASON, useCanWrite, useSession } from '@portcullis/ui';
import { type Draft, setSignIn } from '../../lib/settings/draft';
import { peopleGroupHref } from '../../lib/apps/people';
import { appliesText } from '../../lib/settings/values';
import { useEditorOff } from './editors/option-field';

export interface SignInModeProps {
  draft: Draft;
  /** Applies a change to the newest draft. */
  dispatch: (fn: (d: Draft) => Draft) => void;
  /** The refusal shown here ('' / undefined for none). */
  error?: string;
}

const CHOICE = 'flex items-start gap-2 py-1';

export function SignInMode({ draft, dispatch, error }: SignInModeProps) {
  const si = draft.panel.sign_in;
  const off = useEditorOff();
  const canWrite = useCanWrite();
  const { people_url: peopleURL } = useSession();
  const name = React.useId();
  if (!si) return null;
  const mode = draft.access.signIn;
  const native = mode === 'native';
  const pending = mode !== draft.base.access.sign_in;
  const allowNative = !!si.allow_without_gateway;
  const pick = (m: string) => dispatch((d) => setSignIn(d, m));

  return (
    <div data-signin-mode="" className="flex min-w-0 flex-col gap-2 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-medium">Sign-in mode</span>
        <span className="text-xs text-text-muted sm:ml-auto">{appliesText({ effect: 'restart' })}</span>
      </div>
      <div>
        <label className={CHOICE} style={{ minHeight: 'var(--pc-touch)' }}>
          <input
            type="radio"
            name={name}
            value="gateway"
            data-signin-toggle=""
            checked={!native}
            disabled={off}
            onChange={() => pick('gateway')}
            aria-describedby={name + 'gw'}
            className="mt-1 h-5 w-5"
          />
          <span>Portcullis sign-in, then the app&apos;s own login</span>
        </label>
        <div id={name + 'gw'} className="pl-7 text-sm text-text-muted">
          {si.access_group ? (
            <>
              Members of{' '}
              <a className="underline" href={peopleGroupHref(peopleURL, si.access_group)} target="_blank" rel="noopener">
                <Mono>{si.access_group}</Mono>
              </a>{' '}
              only
            </>
          ) : (
            'Any signed-in user'
          )}{' '}
          reach the app&apos;s login page; the sign-in template below applies on every request.
        </div>
      </div>
      <div>
        <label className={CHOICE} style={{ minHeight: 'var(--pc-touch)' }}>
          <input
            type="radio"
            name={name}
            value="native"
            data-signin-toggle=""
            checked={native}
            disabled={off || !allowNative}
            onChange={() => pick('native')}
            aria-describedby={allowNative && !si.note ? undefined : name + 'nat'}
            className="mt-1 h-5 w-5"
          />
          <span className={allowNative ? undefined : 'text-text-muted'}>App&apos;s own login only</span>
        </label>
        {(!allowNative || si.note) && (
          <div id={name + 'nat'} className="pl-7 text-sm text-text-muted">
            {!allowNative && <em>{' — not allowed by this template'}</em>}
            {!allowNative && si.note && ' '}
            {si.note}
          </div>
        )}
      </div>
      {!canWrite && <div className="text-xs text-text-muted">{READ_ONLY_REASON}</div>}
      {native && (
        <div data-signin-warn="" className="rounded border border-danger px-3 py-2 text-sm text-danger-text">
          No Portcullis in front of this app: no forward-auth, no group-gate, no hardware key. Anyone on the internet reaches the
          app&apos;s own login page (TLS tier <Mono>public@file</Mono>); only the app&apos;s own accounts protect it.
        </div>
      )}
      {pending && (
        <div data-signin-pending="" className="rounded border border-warn px-3 py-2 text-sm text-warn-text">
          Save to apply: the sign-in template below follows the sign-in mode after saving.
        </div>
      )}
      {si.blocked && <div className="text-sm text-warn-text">{si.blocked}</div>}
      <div data-signin-err="" role="alert" hidden={!error} className="text-sm text-danger-text">
        {error || ''}
      </div>
    </div>
  );
}
