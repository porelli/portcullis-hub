'use client';

/**
 * The Servers section (Plan 7f; the contract is in ../sections.tsx).
 *
 * - ?sub= (servers | ha) and ?server= come from useSectionQuery, read
 *   once. The sub is kept in state; ha is honoured only on Kubernetes
 *   (useRuntime), anything else falls back to servers. The URL is then
 *   replaced (never pushed) with sectionHref('servers'), plus sub=ha
 *   while the HA pill is shown.
 * - On Kubernetes the <SubNav> pills come first. Then the servers card in
 *   the old root #servers-root, or the HA page (Task 8) in
 *   <div id="ha-section"><div id="ha-root">, which is not in the DOM
 *   anywhere else (the old `hidden`).
 * - The header's status line: serversStatus() (with HA on / off on
 *   Kubernetes once the HA view is read), or haStatus() on the HA pill.
 * - ?server=<id> (refHref's target): once the list is read, that row is
 *   scrolled to and flashed (data-opt-flash, 2.5 s).
 * - The card's Settings… and Add open the sheets of Tasks 5–6, held here
 *   (open). Revoke… and Remove… open Task 7's typed confirms straight from
 *   the menu's callbacks (typedConfirm is imperative; the sign-in window
 *   opens in the dialog's approve click). A revoke whose answer was lost
 *   starts <RevokeWatch> above the card, in #servers-root (a new one
 *   replaces it); its outcome reads the list again.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ServersPage } from '@portcullis/api';
import type { SectionProps } from '../sections';
import { useSectionQuery } from '../section-query';
import { useSectionStatus } from '../section-status';
import { sectionHref } from '../../../lib/hub-settings/sections';
import { useRuntime } from '../../../lib/apps/queries';
import { clusterMode, isClusterNode, serversStatus, siteNames } from '../../../lib/hub-settings/servers/model';
import { haStatus } from '../../../lib/hub-settings/servers/ha';
import { invalidateServers, useHA, useServers } from '../../../lib/hub-settings/servers/queries';
import { useFreshThen } from '../../../lib/access/fresh';
import { ServersCard } from '../servers/servers-card';
import { SubNav, type ServersSub } from '../servers/sub-nav';
import { HAPage } from '../servers/ha-page';
import { ServerSettingsSheet } from '../servers/server-settings-sheet';
import { AddServerSheet, type Added } from '../servers/add-server-sheet';
import { JoinCodeDialog } from '../servers/join-code-dialog';
import { removeServer, revokeServer, type LostRevoke } from '../servers/revoke-remove';
import { RevokeWatch } from '../servers/revoke-watch';

/** What the card opened (Tasks 5–6 draw it). */
type Open =
  | { kind: 'settings'; id: string }
  | { kind: 'add' }
  // The add's answer, held only until the join dialog closes (the code is
  // shown once); its code is dropped as soon as the node has joined (R20).
  | ({ kind: 'join' } & Added);

const FLASH_MS = 2500;

export function ServersSection({ query }: SectionProps) {
  const first = useSectionQuery('servers', query);
  const [picked, setSub] = React.useState<ServersSub>(() => (first.get('sub') === 'ha' ? 'ha' : 'servers'));
  const runtime = useRuntime();
  const known = runtime.isSuccess || runtime.isError;
  const kube = runtime.data?.runtime === 'kubernetes';
  // ha only on Kubernetes: once the runtime is known to be anything else, the servers.
  const sub: ServersSub = picked === 'ha' && known && !kube ? 'servers' : picked;
  // Declared after useSectionQuery: its replace runs first, then this one keeps sub=ha.
  React.useEffect(() => {
    window.history.replaceState(window.history.state, '', sectionHref('servers', sub === 'ha' ? { sub: 'ha' } : undefined));
  }, [sub]);

  const servers = useServers();
  const ha = useHA(kube);
  const page = servers.data;
  const showHA = kube && sub === 'ha';

  useSectionStatus(
    showHA
      ? page
        ? haStatus(ha.data, page.servers)
        : undefined
      : page
        ? serversStatus(page, kube && ha.data ? ha.data.enabled : undefined)
        : servers.isError
          ? "The servers couldn't be loaded"
          : undefined
  );

  // ?server=<id>: once, when its row is drawn.
  const target = first.get('server');
  const flashed = React.useRef(false);
  React.useEffect(() => {
    if (!target || flashed.current || !page || showHA) return;
    const row = [...document.querySelectorAll<HTMLElement>('[data-server]')].find((el) => el.getAttribute('data-server') === target);
    if (!row) return;
    flashed.current = true;
    row.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    row.setAttribute('data-opt-flash', '');
    window.setTimeout(() => row.removeAttribute('data-opt-flash'), FLASH_MS);
  }, [target, page, showHA]);

  const [open, setOpen] = React.useState<Open | null>(null);
  // The node has joined (R20): the join answer stays for the progress, without its code.
  const dropCode = React.useCallback(
    () => setOpen((o) => (o?.kind === 'join' ? { ...o, answer: { ...o.answer, code: '' } } : o)),
    []
  );
  const qc = useQueryClient();
  const freshThen = useFreshThen();
  // The lost revoke being watched; n keys a new watch (a second lost revoke restarts it).
  const [lost, setLost] = React.useState<(LostRevoke & { n: number }) | null>(null);
  const onLost = React.useCallback((l: LostRevoke) => setLost((o) => ({ ...l, n: (o ? o.n : 0) + 1 })), []);

  const nodes = page ? page.servers.filter(isClusterNode).length : undefined;
  const pending = sub === 'ha' && !known;

  return (
    <div className="min-w-0 space-y-3">
      {kube ? <SubNav current={sub} nodes={nodes} onPick={setSub} /> : null}
      {pending ? (
        <p className="text-sm text-text-muted">Loading…</p>
      ) : showHA ? (
        <div id="ha-section" className="min-w-0">
          <div id="ha-root" className="min-w-0">
            <HAPage />
          </div>
        </div>
      ) : (
        <div id="servers-root" className="min-w-0 space-y-3">
          {lost ? (
            <RevokeWatch key={lost.n} id={lost.id} name={lost.name} listed={lost.listed} onEnd={() => void invalidateServers(qc)} />
          ) : null}
          <ServersCard
            page={page}
            error={servers.error}
            onRetry={() => void servers.refetch()}
            kube={kube}
            onSettings={(id) => setOpen({ kind: 'settings', id })}
            onAdd={() => setOpen({ kind: 'add' })}
            onRevoke={(s) => void revokeServer(s, page, freshThen, { qc, onLost })}
            onRemove={(s) => void removeServer(s, page, freshThen, { qc })}
          />
          <Opened open={open} page={page} onOpen={setOpen} onClose={() => setOpen(null)} onUsed={dropCode} />
        </div>
      )}
    </div>
  );
}

/** The seam for Tasks 5–6: each draws its sheet or dialog for `open` and calls onClose. */
function Opened({
  open,
  page,
  onOpen,
  onClose,
  onUsed,
}: {
  open: Open | null;
  page: ServersPage | undefined;
  onOpen: (o: Open) => void;
  onClose: () => void;
  onUsed: () => void;
}) {
  switch (open?.kind) {
    case 'settings':
      return <ServerSettingsSheet id={open.id} onClose={onClose} />;
    case 'add':
      return (
        <AddServerSheet
          kind={clusterMode(page) ? 'cluster-node' : 'worker'}
          sites={siteNames(page)}
          onAdded={(a) => onOpen({ kind: 'join', ...a })}
          onClose={onClose}
        />
      );
    case 'join':
      return (
        <JoinCodeDialog
          id={open.id}
          answer={open.answer}
          node={open.node}
          onClose={onClose}
          onUsed={onUsed}
        />
      );
    default:
      return null;
  }
}
