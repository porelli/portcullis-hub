'use client';

/**
 * <Grants> (web/ssh.js renderGrants(); mockup (b) Grants): SSH access →
 * Grants, ACCESS_SLOTS.ssh.grants.
 *
 * - Reads useGrants() (no polling; again after each write).
 * - A DataTable: Group (<Mono>), Host group (<Mono>), Accounts in words,
 *   sudo, Certificate lifetime ("8 h (default)" without its own), Forwarding,
 *   the server's privileged badge (warn) with its why under it, then Edit…
 *   and Delete…. Each row is data-ssh-grant="<id>". Below md the cards
 *   "family-ssh → web" / "own account · 8 h". The badge follows only the
 *   server's privileged (port forwarding is, ruling 2026-12-24).
 * - Empty: "No grants yet.". The footer says what a grant is and what
 *   privileged means.
 * - deleteGrant(g): <DeleteGrantDialog>, "Delete the grant <group> → <host
 *   group>?" with the at-most lifetime, Cancel (focused), Delete and open
 *   Certificates (deletes, then goes to /access/?section=ssh&sub=certs)
 *   and a red Delete the grant. A dialog of its own, not confirm(): it has
 *   two approve buttons. A refusal stays in the dialog.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { api, unwrap, type SSHGrantView } from '@portcullis/api';
import {
  Badge,
  Button,
  DataTable,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Mono,
  Skeleton,
  toast,
} from '@portcullis/ui';
import { ACCOUNT_WORDS, grantRights } from '../../lib/access/model';
import { invalidateSSH, useGrants } from '../../lib/access/queries';
import { SectionError } from '../access/section-error';
import type { AccessGo, SlotProps } from '../access/slots';
import { PHONE } from './code-dialog';
import { GrantSheet } from './grant-sheet';

export const GRANTS_FOOTER =
  'A grant gives the members of one group short-lived certificates for one host group. Privileged = full sudo, the root account, port forwarding or agent forwarding.';

const accountsText = (g: SSHGrantView) => (g.accounts || []).map(ACCOUNT_WORDS).join(', ');
const lifetime = (g: SSHGrantView) => `${g.effective_ttl_hours} h` + (g.ttl_hours ? '' : ' (default)');
const forwarding = (g: SSHGrantView) =>
  [g.port_forwarding ? 'ports' : '', g.agent_forwarding ? 'agent' : ''].filter(Boolean).join(', ') || '—';

function Privileged({ g }: { g: SSHGrantView }) {
  if (!g.privileged) return null;
  return (
    <div className="min-w-0 space-y-0.5">
      <Badge variant="warn">privileged</Badge>
      {g.why && <span className="block break-words text-xs text-text-muted">{g.why}</span>}
    </div>
  );
}

interface RowCtx {
  edit: (g: SSHGrantView) => void;
  remove: (g: SSHGrantView) => void;
}

function Actions({ g, ctx }: { g: SSHGrantView; ctx: RowCtx }) {
  return (
    <div className="flex flex-wrap items-start justify-end gap-1">
      <Button type="button" variant="outline" size="sm" aria-label={`Edit ${g.id}…`} onClick={() => ctx.edit(g)}>
        Edit…
      </Button>
      <Button
        write
        type="button"
        variant="ghost"
        size="sm"
        className="text-danger-text"
        aria-label={`Delete ${g.id}…`}
        onClick={() => ctx.remove(g)}
      >
        Delete…
      </Button>
    </div>
  );
}

function Card({ g, ctx }: { g: SSHGrantView; ctx: RowCtx }) {
  return (
    <div className="min-w-0 space-y-2 rounded-lg border border-border bg-surface p-3 text-sm">
      <p className="min-w-0 break-all font-semibold">
        <Mono>{g.group}</Mono> → <Mono>{g.host_group}</Mono>
      </p>
      <p className="break-words text-text-muted">{grantRights(g)}</p>
      <Privileged g={g} />
      <Actions g={g} ctx={ctx} />
    </div>
  );
}

export interface DeleteGrantDialogProps {
  grant: SSHGrantView | null;
  onClose: () => void;
  go: AccessGo;
}

export function DeleteGrantDialog({ grant: g, onClose, go }: DeleteGrantDialogProps) {
  const qc = useQueryClient();
  const cancelRef = React.useRef<HTMLButtonElement>(null);
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);

  const close = () => {
    if (!busy) onClose();
  };

  const remove = async (thenCerts: boolean) => {
    if (!g || busy) return;
    setBusy(true);
    setError('');
    try {
      await unwrap<void>(await api.DELETE('/api/ssh/grants/{id}', { params: { path: { id: g.id } } }));
      void invalidateSSH(qc);
      toast.success(`Deleted the grant ${g.group} → ${g.host_group}.`);
      setBusy(false);
      onClose();
      if (thenCerts) go({ section: 'ssh', sub: 'certs' });
    } catch (err) {
      void invalidateSSH(qc);
      setBusy(false);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <Dialog open={!!g} onOpenChange={(o) => !o && close()}>
      {g && (
        <DialogContent
          className={PHONE}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            cancelRef.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle className="break-all">
              Delete the grant {g.group} → {g.host_group}?
            </DialogTitle>
            <DialogDescription>
              Its certificates keep working until they expire (at most {g.effective_ttl_hours} h). To end them now,
              revoke them under Certificates.
            </DialogDescription>
          </DialogHeader>
          {error && (
            <p role="alert" className="break-words text-sm text-danger-text">
              {error}
            </p>
          )}
          <DialogFooter className="gap-2">
            <Button ref={cancelRef} type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button write type="button" variant="outline" disabled={busy} onClick={() => void remove(true)}>
              Delete and open Certificates
            </Button>
            <Button write type="button" variant="danger" disabled={busy} onClick={() => void remove(false)}>
              Delete the grant
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}

export function Grants({ go }: SlotProps) {
  const q = useGrants();
  const [editing, setEditing] = React.useState<SSHGrantView | null>(null);
  const [deleting, setDeleting] = React.useState<SSHGrantView | null>(null);
  const ctx = React.useMemo<RowCtx>(() => ({ edit: setEditing, remove: setDeleting }), []);
  const columns = React.useMemo<ColumnDef<SSHGrantView>[]>(
    () => [
      { id: 'group', header: 'Group', cell: ({ row }) => <Mono>{row.original.group}</Mono> },
      { id: 'host_group', header: 'Host group', cell: ({ row }) => <Mono>{row.original.host_group}</Mono> },
      { id: 'accounts', header: 'Accounts', cell: ({ row }) => accountsText(row.original) },
      { id: 'sudo', header: 'sudo', cell: ({ row }) => (row.original.sudo === 'full' ? 'sudo' : '—') },
      { id: 'ttl', header: 'Certificate lifetime', cell: ({ row }) => lifetime(row.original) },
      { id: 'fwd', header: 'Forwarding', cell: ({ row }) => forwarding(row.original) },
      {
        id: 'privileged',
        header: () => <span className="sr-only">Privileged</span>,
        cell: ({ row }) => <Privileged g={row.original} />,
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">Actions</span>,
        cell: ({ row }) => <Actions g={row.original} ctx={ctx} />,
      },
    ],
    [ctx]
  );

  if (q.error && !q.data) {
    return <SectionError what="grants" error={q.error} onRetry={() => void q.refetch()} />;
  }
  const grants = q.data;
  if (!grants) return <Skeleton data-ssh-loading="" className="h-32 w-full" />;

  return (
    <div className="min-w-0 space-y-3">
      {!grants.length ? (
        <p data-ssh-grants-empty="" className="text-sm text-text-muted">
          No grants yet.
        </p>
      ) : (
        <DataTable
          columns={columns}
          data={grants}
          rowProps={(g) => ({ 'data-ssh-grant': g.id })}
          renderCard={(g) => <Card g={g} ctx={ctx} />}
        />
      )}
      <p data-ssh-grants-footer="" className="text-sm text-text-muted">
        {GRANTS_FOOTER}
      </p>
      <GrantSheet
        grant={editing || undefined}
        open={!!editing}
        onOpenChange={(o) => {
          if (!o) setEditing(null);
        }}
      />
      <DeleteGrantDialog key={deleting?.id || ''} grant={deleting} onClose={() => setDeleting(null)} go={go} />
    </div>
  );
}
