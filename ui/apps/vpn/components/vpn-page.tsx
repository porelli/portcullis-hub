'use client';

/**
 * <VPNPage>: the person's own VPN devices at people.<domain>/vpn/ (the old
 * vpn.html / vpn.js), reachable off the VPN: every read and write is under
 * /vpn/api/.
 *
 * The one-time configuration lives only in this page's `secret` state
 * while the panel shows; the panel's Done, Esc, pagehide and unmount set
 * it to null, and the panel is then not rendered.
 */
import * as React from 'react';
import { renewBody } from '../lib/bodies';
import { useMyVPNDevices, useRemoveDevice, useRenewDevice, type VPNDeviceView } from '../lib/queries';
import { useVPNSession } from '../lib/session';
import type { VPNDeviceConfig } from '@portcullis/api';
import { Button, Skeleton, usePeopleFresh } from '@portcullis/ui/vpn';
import { AddCard } from './add-card';
import { ConfigPanel } from './config-panel';
import { DeviceList } from './device-list';
import { askRemove, askRenew } from './device-dialogs';
import { RenameSheet } from './rename-sheet';

export const INTRO =
  'Connect your own devices to the Portcullis VPN. A new device needs a fresh sign-in; its private key is made in this browser and never leaves it.';

// seq: each configuration is its own panel (a new Done), keyed by a counter, never by the key.
type Secret = { seq: number; name: string; cfg: VPNDeviceConfig; privateKey: string };
let secretSeq = 0;

/**
 * The one configuration on show: show() replaces it (a new panel), and
 * drop(seq) drops only that one, so a replaced panel's unmount Done never
 * wipes the configuration that replaced it.
 */
export function useShownConfig() {
  const [secret, setSecret] = React.useState<Secret | null>(null);
  const show = React.useCallback((name: string, cfg: VPNDeviceConfig, privateKey: string) => {
    setSecret({ seq: ++secretSeq, name, cfg, privateKey });
  }, []);
  const drop = React.useCallback((seq: number) => setSecret((s) => (s && s.seq === seq ? null : s)), []);
  return { secret, show, drop };
}

export function VPNPage() {
  const session = useVPNSession();
  const q = useMyVPNDevices();
  const { secret, show: showConfig, drop: dropConfig } = useShownConfig();
  const [status, setStatus] = React.useState('');
  const [renaming, setRenaming] = React.useState<VPNDeviceView | null>(null);
  const [rowError, setRowError] = React.useState<{ id: string; text: string } | null>(null);
  const renew = useRenewDevice();
  const remove = useRemoveDevice();
  const view = q.data;
  const startFresh = usePeopleFresh(view?.fresh_auth ?? null);

  const onRenew = (d: VPNDeviceView) => {
    setRowError(null);
    void askRenew(d.name, {
      fresh: startFresh,
      post: async (publicKey, proof) => {
        try {
          return await renew.mutateAsync({ id: d.id, body: renewBody(publicKey, proof) });
        } finally {
          renew.reset();
        }
      },
      onConfig: showConfig,
      onStatus: setStatus,
    });
  };

  const onRemove = (d: VPNDeviceView) => {
    setRowError(null);
    void askRemove(d.name).then((yes) => {
      if (!yes) return;
      remove.mutate(d.id, { onError: (e) => setRowError({ id: d.id, text: e.message }) });
    });
  };

  return (
    <div className="mx-auto flex w-full max-w-5xl min-w-0 flex-col gap-4 p-4 md:p-6">
      <header>
        <h1 className="text-xl font-semibold">VPN devices</h1>
        <p className="text-sm text-text-muted">Your devices on the Portcullis VPN</p>
      </header>
      <p id="vpn-intro" className="text-sm">
        {INTRO}
      </p>
      {view ? <AddCard session={session} fresh={view.fresh_auth} onConfig={showConfig} onStatus={setStatus} /> : null}
      {secret ? (
        <ConfigPanel
          key={secret.seq}
          name={secret.name}
          cfg={secret.cfg}
          privateKey={secret.privateKey}
          onDone={() => dropConfig(secret.seq)}
        />
      ) : null}
      {q.isError ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-4 text-sm">
          <span>Couldn&apos;t load your devices: {q.error instanceof Error ? q.error.message : String(q.error)}.</span>
          <Button type="button" variant="outline" size="sm" onClick={() => void q.refetch()} disabled={q.isFetching}>
            Try again
          </Button>
        </div>
      ) : view ? (
        <DeviceList
          devices={view.devices}
          rowError={rowError}
          onRename={(d) => {
            setRowError(null);
            setRenaming(d);
          }}
          onRenew={onRenew}
          onRemove={onRemove}
        />
      ) : (
        <div aria-busy="true" aria-label="Loading your devices" className="flex flex-col gap-2">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      )}
      <p id="vpn-status" role="status" className="text-sm text-text-muted">
        {status}
      </p>
      {renaming ? <RenameSheet device={renaming} onClose={() => setRenaming(null)} /> : null}
    </div>
  );
}
