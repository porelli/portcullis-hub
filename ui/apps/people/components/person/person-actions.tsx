'use client';

/**
 * <PersonActions>: the Sign-in card's account actions (.msi-person-acts;
 * the old userAction), each only as the view's `can` says:
 *   - Send setup link… (<SetupLinkDialog>);
 *   - Remove all passkeys… (typed): a new link for a non-administrator,
 *     the server command for an administrator, in the shown-once box;
 *   - Remove authenticator apps… (typed);
 *   - Require passkey, Clear pending (no dialog).
 * Refusals stay in their dialog; a no-dialog action's refusal shows under
 * the buttons.
 */
import * as React from 'react';
import { KeyRound, Link2, Trash2 } from 'lucide-react';
import { requestJSON, type HelpCan, type SignInMethodRow } from '@portcullis/api';
import { Button, formatHubDateTime, toast, typedConfirm, useSession } from '@portcullis/ui';
import { PASSKEY_KINDS } from '../../lib/signin/methods';
import { inviteBox, serverInviteBox, type ShowSecret } from './secret-box';

export interface PersonActionsProps {
  user: string;
  /** The person is an administrator (no setup link from the Hub). */
  admin: boolean;
  /** The recovery command for an administrator (the directory's server_invite). */
  serverInvite?: string;
  can: Partial<HelpCan>;
  methods: readonly SignInMethodRow[];
  onSetupLink: () => void;
  onSecret: ShowSecret;
  /** After a change (the card reads again). */
  onChanged: () => void;
}

const enc = encodeURIComponent;

export function PersonActions({
  user,
  admin,
  serverInvite,
  can,
  methods,
  onSetupLink,
  onSecret,
  onChanged,
}: PersonActionsProps) {
  const session = useSession();
  const zone = session.time_zone || 'UTC';
  const [err, setErr] = React.useState('');
  const path = `/api/directory/users/${enc(user)}`;
  const keys = methods.filter((m) => PASSKEY_KINDS.includes(m.id)).flatMap((m) => m.passkeys || []);
  const auths = methods.find((m) => m.id === 'totp')?.authenticators || [];
  let peopleHost = '';
  try {
    peopleHost = new URL(session.people_url).host;
  } catch {
    peopleHost = '';
  }

  const removePasskeys = () => {
    const invite = !admin;
    void typedConfirm({
      expected: user,
      title: `Remove all of ${user}’s passkeys?`,
      danger: true,
      body: (
        <>
          <p>
            {invite ? (
              <>
                Remove <b>all</b> passkeys of {user}, sign them out everywhere and create a new setup link so they can
                register a new key.
              </>
            ) : (
              <>
                Remove <b>all</b> passkeys of {user} and sign them out everywhere. {user} is an administrator: they get
                no link from the Hub. Recover them on the server with {serverInvite || `./portcullis invite ${user}`}.
              </>
            )}
          </p>
          {keys.length > 0 && (
            <ul className="mt-2 list-disc pl-5 text-sm">
              {keys.map((k) => (
                <li key={k.id}>{(k.label || 'unnamed') + ' · ' + (k.model || 'unknown model')}</li>
              ))}
            </ul>
          )}
        </>
      ),
      confirmLabel: invite ? 'Remove passkeys and create a link' : 'Remove passkeys',
      hooks: { approve: 'act=reset-passkeys' },
      onApprove: async () => {
        const res = await requestJSON<{ count?: number }>(`${path}/remove-passkeys`, {
          method: 'POST',
          body: { confirm: user, invite },
        });
        toast.success(`${res?.count || 0} passkey(s) removed`);
        const box = invite
          ? inviteBox(res, user, (iso) => formatHubDateTime(iso, zone))
          : serverInviteBox(serverInvite || `./portcullis invite ${user}`, user, peopleHost);
        if (box) onSecret(box);
        onChanged();
      },
    });
  };

  const removeAuthenticators = () => {
    const n = auths.length;
    void typedConfirm({
      expected: user,
      title: `Remove ${user}’s authenticator apps?`,
      danger: true,
      body: (
        <p>
          Remove <b>all</b> authenticator apps of {user} and sign them out everywhere. Their passkeys stay; they can set
          up a new app on their Sign-in page.
        </p>
      ),
      confirmLabel: `Remove ${n || 'all'} authenticator app${n === 1 ? '' : 's'}`,
      hooks: { approve: 'act=reset-authenticators' },
      onApprove: async () => {
        const res = await requestJSON<{ count?: number }>(`${path}/remove-authenticators`, {
          method: 'POST',
          body: { confirm: user },
        });
        toast.success(`${res?.count || 0} authenticator app(s) removed`);
        onChanged();
      },
    });
  };

  const simple = (what: 'require-passkey' | 'clear-actions', done: string) => async () => {
    setErr('');
    try {
      await requestJSON(`${path}/${what}`, { method: 'POST', body: {} });
      toast.success(done);
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const any =
    can.setup_link || can.remove_passkeys || can.remove_authenticators || can.require_passkey || can.clear_actions;
  if (!any) return null;
  return (
    <div className="space-y-1">
      <div className="msi-person-acts flex flex-wrap gap-2">
        {can.setup_link === true && (
          <Button type="button" write data-act="invite" data-user={user} onClick={onSetupLink}>
            <Link2 className="size-4" aria-hidden="true" />
            Send setup link…
          </Button>
        )}
        {can.require_passkey === true && (
          <Button
            type="button"
            variant="outline"
            write
            data-act="require-passkey"
            data-user={user}
            onClick={simple('require-passkey', `${user} will be asked to register a passkey at next sign-in`)}
          >
            <KeyRound className="size-4" aria-hidden="true" />
            Require passkey
          </Button>
        )}
        {can.clear_actions === true && (
          <Button
            type="button"
            variant="outline"
            write
            data-act="clear-actions"
            data-user={user}
            onClick={simple('clear-actions', 'Cleared pending actions')}
          >
            Clear pending
          </Button>
        )}
        {can.remove_passkeys === true && (
          <Button
            type="button"
            variant="outline"
            write
            data-act="reset-passkeys"
            data-user={user}
            onClick={removePasskeys}
          >
            <Trash2 className="size-4" aria-hidden="true" />
            Remove all passkeys…
          </Button>
        )}
        {can.remove_authenticators === true && (
          <Button
            type="button"
            variant="outline"
            write
            data-act="reset-authenticators"
            data-user={user}
            onClick={removeAuthenticators}
          >
            <Trash2 className="size-4" aria-hidden="true" />
            Remove authenticator apps…
          </Button>
        )}
      </div>
      {err && (
        <p role="alert" className="text-sm text-danger-text">
          {err}
        </p>
      )}
    </div>
  );
}
