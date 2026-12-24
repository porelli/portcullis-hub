'use client';

/**
 * <HostMenu host> (the ⋯ of a host; web/ssh.js's row buttons; Access
 * mockup (a), Row actions). A managed host that isn't removed has New
 * enrolment code…, Remove an account… and Certificates for this host's
 * groups (/access/?section=ssh&sub=certs&host_groups=<ids>); every host
 * has Remove host…. Below md the menu is a bottom sheet with 44 px rows.
 *
 * New enrolment code… calls freshThen() first thing in the item's onSelect
 * (the popup opens inside the click), then POSTs /api/ssh/hosts/{id}/code
 * through a mutation with gcTime 0, reads the code once and drops the
 * mutation's copy; <CodeDialog> holds it until it closes. A refusal shows
 * inline under the ⋯; a cancelled sign-in shows nothing.
 */
import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Lock, MoreHorizontal } from 'lucide-react';
import { api, unwrap, type SSHHostView } from '@portcullis/api';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  READ_ONLY_REASON,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  cn,
  useCanWrite,
  useMediaQuery,
} from '@portcullis/ui';
import { useFreshThen, type Proof } from '../../lib/access/fresh';
import { invalidateSSH } from '../../lib/access/queries';
import type { AccessGo } from '../access/slots';
import { CodeDialog } from './code-dialog';
import { RemoveAccountDialog } from './remove-account';
import { useRemoveHost } from './remove-host';

export interface HostMenuProps {
  host: SSHHostView;
  go: AccessGo;
}

/** /access/?section=ssh&sub=certs&host_groups=<ids>. */
export function hostCertsHref(h: Pick<SSHHostView, 'host_groups'>): string {
  return '/access/?' + new URLSearchParams({ section: 'ssh', sub: 'certs', host_groups: h.host_groups.join(',') }).toString();
}

interface Enrol {
  id: string;
  code: string;
}

/** POST /api/ssh/hosts/{id}/code: nothing kept in the cache (gcTime 0, reset after reading). */
export function useEnrolCode() {
  return useMutation({
    gcTime: 0,
    mutationFn: async ({ id, p }: { id: string; p: Proof }) =>
      unwrap<Enrol>(await api.POST('/api/ssh/hosts/{id}/code', { params: { path: { id } }, body: p })),
  });
}

const ROW = 'min-h-[var(--pc-touch)]';

export function HostMenu({ host: h, go }: HostMenuProps) {
  const wide = useMediaQuery('(min-width: 768px)');
  const canWrite = useCanWrite();
  const freshThen = useFreshThen();
  const qc = useQueryClient();
  const codeMut = useEnrolCode();
  const removeHost = useRemoveHost();
  const [enrol, setEnrol] = React.useState<Enrol | null>(null);
  const [error, setError] = React.useState('');
  const [accountOpen, setAccountOpen] = React.useState(false);
  const [sheetOpen, setSheetOpen] = React.useState(false);
  const live = h.managed && !h.removed;
  const href = hostCertsHref(h);

  const newCode = () => {
    setError('');
    // No await before freshThen(): the popup opens inside the click.
    freshThen((p) => codeMut.mutateAsync({ id: h.id, p })).then(
      (a) => {
        codeMut.reset();
        void invalidateSSH(qc);
        if (a.code) setEnrol({ id: a.id || h.id, code: a.code });
      },
      (err: unknown) => {
        codeMut.reset();
        setError(err instanceof Error ? err.message : String(err));
      }
    );
  };

  const toCerts = (e: React.MouseEvent) => {
    e.preventDefault();
    setSheetOpen(false);
    go({ section: 'ssh', sub: 'certs', params: { host_groups: h.host_groups.join(',') } });
  };

  const blocked = !canWrite && <span className="ml-2 text-xs text-text-muted">{READ_ONLY_REASON}</span>;
  const label = `More actions for ${h.id}`;

  const menu = wide ? (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={label} style={{ minWidth: 'var(--pc-touch)' }}>
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {live && (
          <>
            <DropdownMenuItem disabled={!canWrite} className={ROW} onSelect={newCode} data-ssh-new-code="">
              <Lock className="h-4 w-4" aria-hidden="true" />
              New enrolment code…{blocked}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!canWrite} className={ROW} onSelect={() => setAccountOpen(true)}>
              Remove an account…{blocked}
            </DropdownMenuItem>
            <DropdownMenuItem asChild className={ROW}>
              <a href={href} onClick={toCerts}>
                Certificates for this host&apos;s groups
              </a>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem
          disabled={!canWrite}
          className={cn(ROW, 'text-danger-text')}
          onSelect={() => removeHost(h)}
        >
          Remove host…{blocked}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ) : (
    <>
      <Button
        variant="ghost"
        size="sm"
        aria-label={label}
        aria-expanded={sheetOpen}
        style={{ minWidth: 'var(--pc-touch)' }}
        onClick={() => setSheetOpen(true)}
      >
        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
      </Button>
      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent side="bottom" className="space-y-1 pb-8 pt-6">
          <div className="pr-12">
            <SheetTitle className="break-all text-base">{h.id}</SheetTitle>
            <SheetDescription>
              {[h.managed ? 'managed' : 'unmanaged', ...h.host_groups].join(' · ')}
            </SheetDescription>
          </div>
          {live && (
            <>
              <Button
                write
                variant="ghost"
                className={cn(ROW, 'w-full justify-start')}
                onClick={() => {
                  // freshThen() first: the popup opens inside the click.
                  newCode();
                  setSheetOpen(false);
                }}
                data-ssh-new-code=""
              >
                <Lock className="h-4 w-4" aria-hidden="true" />
                New enrolment code…
              </Button>
              <Button
                write
                variant="ghost"
                className={cn(ROW, 'w-full justify-start')}
                onClick={() => {
                  setSheetOpen(false);
                  setAccountOpen(true);
                }}
              >
                Remove an account…
              </Button>
              <Button asChild variant="ghost" className={cn(ROW, 'w-full justify-start')}>
                <a href={href} onClick={toCerts}>
                  Certificates for this host&apos;s groups
                </a>
              </Button>
              <hr className="my-1 border-border" />
            </>
          )}
          <Button
            write
            variant="ghost"
            className={cn(ROW, 'w-full justify-start text-danger-text')}
            onClick={() => {
              setSheetOpen(false);
              removeHost(h);
            }}
          >
            Remove host…
          </Button>
        </SheetContent>
      </Sheet>
    </>
  );

  return (
    <div className="flex flex-col items-end">
      {menu}
      {error && (
        <p role="alert" className="max-w-xs break-words text-xs text-danger-text">
          {error}
        </p>
      )}
      {live && <RemoveAccountDialog host={h} open={accountOpen} onOpenChange={setAccountOpen} />}
      {enrol && <CodeDialog key={enrol.code} id={enrol.id} code={enrol.code} onClose={() => setEnrol(null)} />}
    </div>
  );
}
