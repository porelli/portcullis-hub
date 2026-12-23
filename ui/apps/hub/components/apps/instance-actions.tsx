'use client';

/**
 * An instance's main action (contract §11.7): Enable (after the LAN-only
 * check) or Disable, "Enabling… show progress" while an operation runs,
 * Open Backups while it restores, nothing while it deletes. The Apps list
 * and the instance page share it (the old instActionsHtml / opCardText).
 */
import * as React from 'react';
import Link from 'next/link';
import { api, unwrap, type ApiError, type InstanceView, type OpSummary, type SettingsPanel } from '@portcullis/api';
import { Button, confirm, cn } from '@portcullis/ui';
import { useOpProgress } from '../op/op-progress-context';
import { hasOpError, showOpError } from '../op/op-error-dialog';
import { opWords } from '../op/op-words';
import { useDisable, useEnable } from '../../lib/apps/queries';
import { lanOnlyOpenPorts, type OpenPort } from './lan-only';
import { instanceHref } from '../../lib/updates/format';

/** "Enabling… show progress" (the old opCardText). */
export function opCardText(op: Pick<OpSummary, 'op' | 'stopping'>): string {
  return (op.stopping ? 'Stopping…' : opWords(op.op).short + '…') + ' show progress';
}

function LanBody({ open }: { open: OpenPort[] }) {
  return (
    <div className="space-y-2">
      {open.map((o) => (
        <p key={o.label + '/' + o.port} className="text-warn-text">
          {o.label} will listen on every interface of this server. Make sure your firewall or router blocks port {o.port}{' '}
          from the internet; Docker-published ports bypass ufw.
        </p>
      ))}
      <p className="text-text-muted">
        To listen on one LAN address instead, set the port&apos;s bind address under Settings → Host Ports (or use the
        doctor&apos;s Rebind… after enabling).
      </p>
    </div>
  );
}

async function readPanel(id: string): Promise<SettingsPanel | null> {
  try {
    return await unwrap<SettingsPanel>(await api.GET('/api/instances/{id}/settings', { params: { path: { id } } }));
  } catch {
    return null; // unreadable: warn, never block (the doctor still reports it)
  }
}

/**
 * What an Enable did: the op it started, the LAN-only check declined
 * (nothing sent, or the dialog closed after a refusal), or the POST's
 * refusal when no dialog was open to show it. The setup form's Start
 * (3d) reads it; the buttons ignore it.
 */
export type EnableResult = { opId: string } | { declined: true } | { error: string };

export interface InstanceActionsApi {
  /** from: the button pressed (an op error dialog gives it the focus back). */
  enable(from?: HTMLElement | null): Promise<EnableResult>;
  disable(from?: HTMLElement | null): Promise<void>;
  busy: boolean;
  /** The last refusal when no dialog was open to show it. */
  error: string | null;
}

export function useInstanceActions(id: string): InstanceActionsApi {
  const progress = useOpProgress();
  const enableM = useEnable();
  const disableM = useDisable();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // A refusal that names its op (an OpError answer) gets the op error
  // dialog; any other stays inline (error) or in the confirm.
  const enable = React.useCallback(async (from?: HTMLElement | null): Promise<EnableResult> => {
    setError(null);
    setBusy(true);
    let opErr: ApiError | null = null;
    try {
      const open = lanOnlyOpenPorts(await readPanel(id));
      let opId = '';
      if (open.length) {
        const ok = await confirm({
          title: `Enable ${id}?`,
          body: <LanBody open={open} />,
          ack: {
            label: `I have checked that ${open.length === 1 ? 'this port is' : 'these ports are'} blocked from the internet.`,
            hook: 'lan-ack',
          },
          hooks: { approve: 'lan-go', cancel: 'lan-cancel' },
          confirmLabel: 'Enable',
          onApprove: async () => {
            try {
              opId = (await enableM.mutateAsync(id)).op_id;
            } catch (err) {
              if (!hasOpError(err)) throw err;
              opErr = err;
            }
          },
        });
        if (!ok) return { declined: true };
      } else {
        try {
          opId = (await enableM.mutateAsync(id)).op_id;
        } catch (err) {
          if (hasOpError(err)) opErr = err;
          else {
            const msg = (err as Error).message || 'Failed';
            setError(msg);
            return { error: msg };
          }
        }
      }
      if (opErr) {
        showOpError(opErr, id, from);
        return { error: (opErr as ApiError).message || 'Failed' };
      }
      progress.open(id, opId || undefined);
      return { opId };
    } finally {
      setBusy(false);
    }
  }, [id, enableM, progress]);

  const disable = React.useCallback(async (from?: HTMLElement | null) => {
    setError(null);
    let opId = '';
    let opErr: ApiError | null = null;
    const ok = await confirm({
      title: `Disable ${id}?`,
      body: `Disable ${id} and remove its containers? Its data, settings and backups are kept; Enable starts it again.`,
      confirmLabel: 'Disable',
      danger: true,
      onApprove: async () => {
        try {
          opId = (await disableM.mutateAsync(id)).op_id;
        } catch (err) {
          if (!hasOpError(err)) throw err;
          opErr = err;
        }
      },
    });
    if (!ok) return;
    if (opErr) showOpError(opErr, id, from);
    else progress.open(id, opId || undefined);
  }, [id, disableM, progress]);

  return { enable, disable, busy: busy || enableM.isPending || disableM.isPending, error };
}

/** Why Enable is off: a refused runtime verdict's reasons (on the page, never a tooltip only). */
export function refusedReasons(inst: InstanceView): string[] | null {
  const c = inst.compat;
  if (!c || c.status !== 'refused') return null;
  return c.reasons && c.reasons.length ? c.reasons : ["it can't run on this server's container runtime"];
}

export function InstanceActions({ inst, op, full }: { inst: InstanceView; op?: OpSummary; full?: boolean }) {
  const id = inst.id;
  const progress = useOpProgress();
  const actions = useInstanceActions(id);
  const width = full ? 'w-full' : undefined;

  let body: React.ReactNode = null;
  if (op && op.running) {
    body = (
      <Button variant="outline" size="sm" className={width} data-op-show={id} onClick={() => progress.open(id, op.op_id)}>
        {opCardText(op)}
      </Button>
    );
  } else if (inst.state === 'deleting') {
    body = null;
  } else if (inst.state === 'restoring') {
    body = (
      <Button asChild variant="outline" size="sm" className={width}>
        <Link href={instanceHref(id, 'backups')}>Open Backups</Link>
      </Button>
    );
  } else {
    const on = inst.state === 'enabled';
    const refused = !on && refusedReasons(inst);
    const reasonId = `inst-refused-${id}`;
    body = (
      <>
        <Button
          write
          variant={on ? 'outline' : 'default'}
          size="sm"
          className={width}
          data-inst-toggle={id}
          data-enable={on ? '0' : '1'}
          disabled={actions.busy || !!refused}
          aria-describedby={refused ? reasonId : undefined}
          onClick={(e) => {
            const from = e.currentTarget;
            void (on ? actions.disable(from) : actions.enable(from));
          }}
        >
          {on ? 'Disable' : 'Enable'}
        </Button>
        {refused && (
          <span id={reasonId} className="text-xs text-danger-text">
            Can&apos;t enable: {refused.join('; ')}
          </span>
        )}
      </>
    );
  }

  return (
    <div data-inst-act={id} className={cn('flex flex-col items-stretch gap-1', full ? 'w-full' : 'items-end')}>
      {body}
      {actions.error && (
        <div role="alert" className="text-xs text-danger-text">
          {actions.error}
        </div>
      )}
    </div>
  );
}
