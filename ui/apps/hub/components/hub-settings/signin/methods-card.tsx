'use client';

/**
 * <MethodsCard view> (id="methods"): Settings → Sign-in's methods (the old
 * methodsHtml, web/signin.js; the mockup's "Sign-in methods").
 *
 * - md and up: the table Method, Strength, On, People who have it, one
 *   row data-signin-method-row="<id>"; below md each method is a card
 *   ("Password · on", its switch, then "<score> · <people>" under it).
 * - The TOTP row carries TOTP_LINE (the switch is described by it).
 * - Each switch is an <ApplySwitch> (data-signin-action="method",
 *   data-method="<id>"). A method that is on with off_blocked is locked:
 *   disabled, with "Can't be switched off: <off_blocked>." under it
 *   (<LockedReason>, data-locked = off_blocked_code; no title, no "why?").
 * - Switching on: PUT /api/signin/methods/{m} {on: true} at once;
 *   switching off: useGuarded() (the Hub is asked who it blocks first,
 *   "Switch off <label>?" / Switch off anyway). Done: the toast "<label>
 *   is switched on." / "… off.".
 * - A refusal shows under the row (<SignInErr errKey="method:<id>">: an
 *   in_use one names the templates that need it) and the view is read
 *   again, so the switch shows what the Hub holds (a last_admin_method
 *   one comes back locked with its lock line).
 */
import * as React from 'react';
import { api, unwrap, type SignInChange, type SignInMethodView, type SignInView } from '@portcullis/api';
import { cn, useMediaQuery } from '@portcullis/ui';
import { ApplySwitch, type ApplyResult } from '../apply-switch';
import { SettingsCard } from '../settings-card';
import { Score } from './score';
import { askImpact } from './impact-dialog';
import { SignInErr } from './signin-err';
import { peopleText } from '../../../lib/hub-settings/signin/model';
import { useGuarded, useSignInApply, useSignInErr } from '../../../lib/hub-settings/signin/guarded';

export const METHODS_SUB =
  'What people may set up and use on this server. A method that is off is neither offered nor accepted. Switching one off first asks the Hub who it would block.';

export const METHODS_FOOT =
  'Switching off a method an enabled template needs, or one the last administrators sign in with, is refused, with the templates, apps and people named.';

export const TOTP_LINE =
  'Never the only way in: a code counts only after another switched-on method in the same sign-in.';

const errKey = (m: SignInMethodView) => 'method:' + m.id;

/** The switch's onApply for m: on at once, off through the Hub's impact check. */
function useMethodApply(m: SignInMethodView): (next: boolean) => Promise<ApplyResult> {
  const apply = useSignInApply();
  const guarded = useGuarded(askImpact);
  return async (next: boolean) => {
    const put = async () =>
      unwrap<SignInChange>(
        await api.PUT('/api/signin/methods/{method}', { params: { path: { method: m.id } }, body: { on: next } })
      );
    const r = next
      ? await apply(errKey(m), put)
      : await guarded({
          key: errKey(m),
          draft: { method: m.id, on: false },
          apply: put,
          dialog: { title: `Switch off ${m.label}?`, applyLabel: 'Switch off anyway' },
        });
    return r === 'applied' ? `${m.label} is switched ${next ? 'on' : 'off'}.` : false;
  };
}

function MethodSwitch({ m, lineId }: { m: SignInMethodView; lineId?: string }) {
  const onApply = useMethodApply(m);
  const locked = m.on && m.off_blocked ? m.off_blocked : undefined;
  return (
    <ApplySwitch
      checked={m.on}
      label={m.label}
      onApply={onApply}
      locked={locked}
      lockedCode={locked ? m.off_blocked_code : undefined}
      describedBy={lineId}
      data-signin-action="method"
      data-method={m.id}
    />
  );
}

function People({ m, total }: { m: SignInMethodView; total: number }) {
  return <span className={cn(!m.on && 'text-text-muted')}>{peopleText(m, total)}</span>;
}

function TableRow({ m, total }: { m: SignInMethodView; total: number }) {
  const lineId = React.useId();
  const err = useSignInErr(errKey(m));
  const line = m.id === 'totp' ? TOTP_LINE : '';
  return (
    <>
      <tr data-signin-method-row={m.id} className="border-t border-border align-top">
        <td className="py-2 pr-3">
          {m.label}
          {line ? (
            <div id={lineId} className="mt-0.5 text-xs text-text-muted">
              {line}
            </div>
          ) : null}
        </td>
        <td className="py-2 pr-3">
          <Score tenths={m.tenths} />
        </td>
        <td className="py-1 pr-3">
          <MethodSwitch m={m} lineId={line ? lineId : undefined} />
        </td>
        <td className="py-2 text-sm">
          <People m={m} total={total} />
        </td>
      </tr>
      {err ? (
        <tr>
          <td colSpan={4} className="pb-2">
            <SignInErr errKey={errKey(m)} />
          </td>
        </tr>
      ) : null}
    </>
  );
}

function CardRow({ m, total }: { m: SignInMethodView; total: number }) {
  const lineId = React.useId();
  const line = m.id === 'totp' ? TOTP_LINE : '';
  return (
    <li data-signin-method-row={m.id} className="space-y-1 border-t border-border py-2 first:border-t-0">
      <div className="flex items-start justify-between gap-2">
        <span className="min-w-0 font-medium">
          {m.label} · {m.on ? 'on' : 'off'}
        </span>
        <MethodSwitch m={m} lineId={line ? lineId : undefined} />
      </div>
      <p className="text-sm text-text-muted">
        <Score tenths={m.tenths} /> · <People m={m} total={total} />
      </p>
      {line ? (
        <p id={lineId} className="text-xs text-text-muted">
          {line}
        </p>
      ) : null}
      <SignInErr errKey={errKey(m)} />
    </li>
  );
}

export function MethodsCard({ view }: { view: SignInView }) {
  const wide = useMediaQuery('(min-width: 768px)');
  const methods = view.methods || [];
  const total = view.people_total;
  return (
    <SettingsCard id="methods" title="Sign-in methods" sub={METHODS_SUB}>
      {wide ? (
        <>
          <table className="w-full text-left text-sm [overflow-wrap:anywhere]">
            <thead>
              <tr className="text-xs text-text-muted">
                <th scope="col" className="py-1 pr-3 font-medium">
                  Method
                </th>
                <th scope="col" className="py-1 pr-3 font-medium">
                  Strength
                </th>
                <th scope="col" className="py-1 pr-3 font-medium">
                  On
                </th>
                <th scope="col" className="py-1 font-medium">
                  People who have it
                </th>
              </tr>
            </thead>
            <tbody>
              {methods.map((m) => (
                <TableRow key={m.id} m={m} total={total} />
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-text-muted">{METHODS_FOOT}</p>
        </>
      ) : (
        <ul className="list-none [overflow-wrap:anywhere]">
          {methods.map((m) => (
            <CardRow key={m.id} m={m} total={total} />
          ))}
        </ul>
      )}
    </SettingsCard>
  );
}
