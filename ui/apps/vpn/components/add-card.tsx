'use client';

/**
 * <AddCard> (#vpn-add): add a device (the old vpn.js renderAdd / add).
 *
 * The click, in this order: the name check (it stops there, inline); the
 * fresh sign-in, called synchronously (the popup opens inside the click);
 * after the proof the key pair, made here; the POST of only the name, the
 * public key and the proof; on 201 the config shown once (the private key
 * goes to the panel only) and the name cleared. A cancelled sign-in shows
 * nothing and makes no key; every other failure shows inline under Add,
 * never as a toast, and drops the key pair.
 *
 * vpn.can_add / why (GET /vpn/api/session) and the devices view's
 * fresh_auth only choose what to draw: POST /vpn/api/devices decides.
 */
import * as React from 'react';
import { CircleX, Lock, Plus } from 'lucide-react';
import { Button, FreshAuthError, Input, useCanWrite, usePeopleFresh, type FreshAuthInfo } from '@portcullis/ui/vpn';
import type { VPNSession } from '@portcullis/api';
import { addBody, nameProblem } from '../lib/bodies';
import { useAddDevice } from '../lib/queries';
import { withNewKey, type ShowConfig } from './key-flow';

export const ADD_OFF_TEXT = "Adding a device isn't available right now.";

/** The line for vpn.why when can_add is false; an unknown why is "not available". */
export function whyText(vpn: VPNSession['vpn']): string {
  switch (vpn.why) {
    case 'vpn_off':
      return 'The VPN is off.';
    case 'not_allowed':
      return 'You are not allowed to use the VPN.';
    case 'directory_unavailable':
      return 'The directory is unavailable: try again later.';
    case 'device_limit':
      return `You have the most devices allowed (${vpn.max_devices}). Remove one to add another.`;
    default:
      return ADD_OFF_TEXT;
  }
}

export interface AddCardProps {
  session: VPNSession;
  /** The devices view's fresh_auth (redirect URI /vpn/); null: no fresh sign-in here. */
  fresh: FreshAuthInfo | null;
  onConfig: ShowConfig;
  onStatus: (text: string) => void;
}

function Problem({ id, text }: { id?: string; text: string }) {
  return (
    <p id={id} role="alert" className="mt-1.5 flex items-start gap-1.5 text-sm text-danger-text">
      <CircleX className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{text}</span>
    </p>
  );
}

export function AddCard({ session, fresh, onConfig, onStatus }: AddCardProps) {
  const ids = React.useId();
  const [name, setName] = React.useState('');
  const [nameErr, setNameErr] = React.useState('');
  const [err, setErr] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const startFresh = usePeopleFresh(fresh);
  const add = useAddDevice();
  const canWrite = useCanWrite();

  const fa = session.fresh_auth;
  const off = !fresh || (!fa.available && fa.why === 'unavailable');
  const blocked = !off && !session.vpn.can_add ? whyText(session.vpn) : '';

  const onAdd = () => {
    // Enter in the field too: nothing starts while writes are blocked.
    if (!canWrite || busy) return;
    setErr('');
    const problem = nameProblem(name);
    setNameErr(problem);
    if (problem) return;
    const wanted = name.trim();
    // No await before this: the popup opens inside the click.
    const flow = startFresh({ onStatus });
    setBusy(true);
    flow
      .then(async (r) => {
        if (r.kind !== 'proof') return;
        onStatus('Adding…');
        await withNewKey(
          wanted,
          async (publicKey) => {
            try {
              return await add.mutateAsync(addBody(wanted, publicKey, r.proof));
            } finally {
              add.reset();
            }
          },
          onConfig
        );
        setName('');
      })
      .catch((e: unknown) => {
        if (e instanceof FreshAuthError && e.reason === 'cancelled') return;
        setErr(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        setBusy(false);
        onStatus('');
      });
  };

  if (off || blocked) {
    return (
      <section id="vpn-add" aria-label="Add a device" className="rounded-lg border border-border bg-surface p-4">
        <p className="text-sm text-text-muted">{off ? ADD_OFF_TEXT : blocked}</p>
      </section>
    );
  }

  return (
    <section id="vpn-add" aria-labelledby={`${ids}-h`} className="rounded-lg border border-border bg-surface p-4">
      <h2 id={`${ids}-h`} className="mb-3 flex items-center gap-2 text-lg font-semibold">
        <Plus className="h-5 w-5" aria-hidden="true" />
        Add a device
      </h2>
      <label htmlFor="vpn-name" className="mb-1 block text-sm font-medium">
        New device name
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id="vpn-name"
          data-vpn-name
          maxLength={64}
          autoComplete="off"
          placeholder="for example bob-phone"
          value={name}
          aria-invalid={nameErr ? true : undefined}
          aria-describedby={`${ids}-hint${nameErr ? ` ${ids}-err` : ''}`}
          onChange={(e) => {
            setName(e.target.value);
            if (nameErr) setNameErr('');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onAdd();
          }}
          className="min-w-0 flex-1 md:max-w-xs"
          style={{ minHeight: 'var(--pc-touch)' }}
        />
        <Button
          write
          type="button"
          data-vpn-act="add"
          onClick={onAdd}
          disabled={busy}
          style={{ minHeight: 'var(--pc-touch)' }}
        >
          <Lock className="h-4 w-4" aria-hidden="true" />
          Add device
        </Button>
      </div>
      {nameErr ? <Problem id={`${ids}-err`} text={nameErr} /> : null}
      {err ? <Problem text={err} /> : null}
      <p id={`${ids}-hint`} className="mt-1.5 text-sm text-text-muted">
        You sign in again in a small window to confirm it&apos;s you. Name: 1–64 characters.
      </p>
    </section>
  );
}
