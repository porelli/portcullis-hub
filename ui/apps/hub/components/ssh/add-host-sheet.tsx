'use client';

/**
 * <AddHostSheet> (web/ssh.js's inline "Add a host" form; Access mockup
 * (a), Add a host): ACCESS_SLOTS.actions.hosts, opened by the header's
 * Add a host….
 *
 * - Id (data-ssh-new-host), Names, Addresses (split with words()), Host
 *   groups (checkboxes from useHostGroups()), and Managed (recommended) /
 *   Unmanaged with their drawn descriptions; then the fresh note, Cancel
 *   and Add host.
 * - Add host calls freshThen() first thing in its click (the popup opens
 *   inside the click), then POSTs /api/ssh/hosts {…, ...proof} through a
 *   mutation with gcTime 0. A managed answer's code goes straight to
 *   <CodeDialog> (key={code}) and the sheet closes; an unmanaged one says
 *   "Added <id>. Set it up with the host group's host trust command.". A
 *   refusal stays in the sheet (role="alert"); a cancelled sign-in shows
 *   nothing. Every ['ssh'] read again after the write.
 */
import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import { api, unwrap } from '@portcullis/api';
import {
  Button,
  Input,
  Label,
  Mono,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  cn,
  toast,
  useMediaQuery,
} from '@portcullis/ui';
import { useFreshThen, type Proof } from '../../lib/access/fresh';
import { words } from '../../lib/access/model';
import { invalidateSSH, useHostGroups } from '../../lib/access/queries';
import type { ActionSlotProps } from '../access/slots';
import { CodeDialog } from './code-dialog';

export const ADD_HOST_FRESH = 'Adding a host needs a fresh sign-in. The sign-in window opens when you click Add host.';

interface HostInput {
  id: string;
  names: string[];
  addrs: string[];
  host_groups: string[];
  managed: boolean;
}

interface Enrol {
  id: string;
  code: string;
}

function Hint({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <p id={id} className="text-xs text-text-muted">
      {children}
    </p>
  );
}

export function AddHostSheet({ open, onOpenChange }: ActionSlotProps) {
  const wide = useMediaQuery('(min-width: 768px)');
  const groupsQ = useHostGroups({ enabled: open });
  const freshThen = useFreshThen();
  const qc = useQueryClient();
  const add = useMutation({
    gcTime: 0,
    mutationFn: async (body: HostInput & Proof) => unwrap<Enrol>(await api.POST('/api/ssh/hosts', { body })),
  });
  const ids = React.useId();
  const [id, setId] = React.useState('');
  const [names, setNames] = React.useState('');
  const [addrs, setAddrs] = React.useState('');
  const [picked, setPicked] = React.useState<string[]>([]);
  const [managed, setManaged] = React.useState(true);
  const [status, setStatus] = React.useState('');
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [enrol, setEnrol] = React.useState<Enrol | null>(null);
  const groups = groupsQ.data || [];

  const reset = () => {
    setId('');
    setNames('');
    setAddrs('');
    setPicked([]);
    setManaged(true);
    setStatus('');
    setError('');
    setBusy(false);
  };

  const submit = () => {
    const body: HostInput = {
      id: id.trim(),
      names: words(names),
      addrs: words(addrs),
      host_groups: groups.map((g) => g.id).filter((g) => picked.includes(g)),
      managed,
    };
    if (!body.id) return;
    setError('');
    setBusy(true);
    // No await before freshThen(): the popup opens inside the click.
    freshThen((p) => add.mutateAsync({ ...body, ...p }), { onStatus: setStatus }).then(
      (a) => {
        add.reset();
        void invalidateSSH(qc);
        reset();
        onOpenChange(false);
        if (!body.managed) toast.success(`Added ${body.id}. Set it up with the host group's host trust command.`);
        else if (a?.code) setEnrol({ id: a.id || body.id, code: a.code });
        else toast.success(`Added ${body.id}.`);
      },
      (err: unknown) => {
        add.reset();
        void invalidateSSH(qc);
        setBusy(false);
        setStatus('');
        setError(err instanceof Error ? err.message : String(err));
      }
    );
  };

  const toggle = (g: string, on: boolean) => setPicked((l) => (on ? [...l.filter((x) => x !== g), g] : l.filter((x) => x !== g)));

  return (
    <>
      <Sheet
        open={open}
        onOpenChange={(o) => {
          if (!o) reset();
          onOpenChange(o);
        }}
      >
        <SheetContent
          side={wide ? 'right' : 'bottom'}
          className={cn('flex flex-col gap-4 overflow-y-auto', wide ? 'w-full! sm:max-w-[560px]!' : 'h-dvh max-h-dvh')}
        >
          <SheetHeader className="pr-10 text-left">
            <SheetTitle>Add a host</SheetTitle>
            <SheetDescription>Access → SSH access → Hosts</SheetDescription>
          </SheetHeader>
          <form
            className="flex min-w-0 flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
            }}
          >
            <div className="space-y-1">
              <Label htmlFor={`${ids}-id`}>Id</Label>
              <Input
                id={`${ids}-id`}
                data-ssh-new-host=""
                placeholder="web-1"
                autoComplete="off"
                spellCheck={false}
                value={id}
                aria-describedby={`${ids}-id-hint`}
                onChange={(e) => setId(e.target.value)}
              />
              <Hint id={`${ids}-id-hint`}>Lowercase letters, digits and dashes. It can&apos;t change later.</Hint>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${ids}-names`}>Names</Label>
              <Input
                id={`${ids}-names`}
                placeholder="web-1.example.com"
                autoComplete="off"
                spellCheck={false}
                value={names}
                aria-describedby={`${ids}-names-hint`}
                onChange={(e) => setNames(e.target.value)}
              />
              <Hint id={`${ids}-names-hint`}>Comma separated. They go into the host certificate.</Hint>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${ids}-addrs`}>Addresses</Label>
              <Input
                id={`${ids}-addrs`}
                placeholder="192.0.2.10 (optional)"
                autoComplete="off"
                spellCheck={false}
                value={addrs}
                aria-describedby={`${ids}-addrs-hint`}
                onChange={(e) => setAddrs(e.target.value)}
              />
              <Hint id={`${ids}-addrs-hint`}>Optional, comma separated.</Hint>
            </div>
            <fieldset className="space-y-1" aria-describedby={`${ids}-groups-hint`}>
              <legend className="text-sm font-medium">Host groups</legend>
              {groups.map((g) => (
                <label key={g.id} className="flex min-h-[var(--pc-touch)] items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    value={g.id}
                    checked={picked.includes(g.id)}
                    onChange={(e) => toggle(g.id, e.target.checked)}
                    className="h-4 w-4"
                  />
                  <span className="min-w-0 break-words">
                    {g.id}
                    {g.label ? ` — ${g.label}` : ''}
                  </span>
                </label>
              ))}
              <Hint id={`${ids}-groups-hint`}>The groups decide who can reach it, through grants.</Hint>
            </fieldset>
            <fieldset className="space-y-2">
              <legend className="sr-only">How the host is kept</legend>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  name={`${ids}-managed`}
                  checked={managed}
                  onChange={() => setManaged(true)}
                  className="mt-1 h-4 w-4"
                  aria-describedby={`${ids}-managed-hint`}
                />
                <span>
                  <span className="font-medium">Managed (recommended)</span>
                  <span id={`${ids}-managed-hint`} className="block text-text-muted">
                    Enrolled once with a one-time code, then kept current: accounts, keys, revocations and the host
                    certificate.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  name={`${ids}-managed`}
                  checked={!managed}
                  onChange={() => setManaged(false)}
                  className="mt-1 h-4 w-4"
                  aria-describedby={`${ids}-unmanaged-hint`}
                />
                <span>
                  <span className="font-medium">Unmanaged</span>
                  <span id={`${ids}-unmanaged-hint`} className="block text-text-muted">
                    Trusts the CA with the host group&apos;s <Mono>portcullis host trust</Mono> command and never reports
                    back.
                  </span>
                </span>
              </label>
            </fieldset>
          </form>
          <p className="flex items-start gap-2 text-sm text-text-muted" role="status">
            <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{status || ADD_HOST_FRESH}</span>
          </p>
          {error && (
            <p role="alert" className="break-words text-sm text-danger-text">
              {error}
            </p>
          )}
          <div className="mt-auto flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                reset();
                onOpenChange(false);
              }}
            >
              Cancel
            </Button>
            <Button write type="button" disabled={!id.trim() || busy} onClick={submit}>
              <Lock className="h-4 w-4" aria-hidden="true" />
              Add host
            </Button>
          </div>
        </SheetContent>
      </Sheet>
      {enrol && <CodeDialog key={enrol.code} id={enrol.id} code={enrol.code} onClose={() => setEnrol(null)} />}
    </>
  );
}
