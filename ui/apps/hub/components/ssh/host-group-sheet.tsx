'use client';

/**
 * <HostGroupSheet group? open onOpenChange> (web/ssh.js editHostGroup(),
 * an inline form; mockup (b) Edit host group): ACCESS_SLOTS.actions
 * .hostgroups (New host group…, no group) and the rows' Edit….
 *
 * - data-ssh-hg-form. Title "New host group" or "Edit host group <id>",
 *   with "<label> · <n> hosts · <n> grant(s)" when editing.
 * - Id (read-only when editing), Label, Description; "Which hosts":
 *   Unmanaged host name patterns; "From where": Only from these networks
 *   and Only through the Portcullis VPN; "Options": Host certificates,
 *   Delegable, Create shared accounts on managed hosts.
 * - Save sends {...group.editable, ...the form} (POST with the id when
 *   new, else PUT): never a view-only field (the old hgBody rule; the
 *   server's editable is exactly what PUT takes). It goes out without a
 *   proof (useFreshRetry); a fresh_auth_required answer shows <FreshNote>,
 *   with "switching host certificates off changes what people's machines
 *   trust." when host_certs went from on to off. A refusal stays in the
 *   sheet (role="alert"). Every ['ssh'] read again after the write.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, unwrap, type SSHHostGroup, type SSHHostGroupView } from '@portcullis/api';
import {
  Button,
  Input,
  Label,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  cn,
  toast,
  useMediaQuery,
  useSession,
} from '@portcullis/ui';
import { useFreshRetry, type FreshOptions, type Proof } from '../../lib/access/fresh';
import { words } from '../../lib/access/model';
import { invalidateSSH } from '../../lib/access/queries';
import type { AccessGo, AccessParams } from '../access/slots';
import { FreshNote } from './fresh-note';

export const HOST_CERTS_OFF_REASON = "switching host certificates off changes what people's machines trust.";

export interface HostGroupSheetProps {
  group?: SSHHostGroupView;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The action slot's props (unused). */
  params?: AccessParams;
  go?: AccessGo;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "Lab machines · 3 hosts · 1 grant". */
export function hostGroupSubline(g: SSHHostGroupView): string {
  return [g.label || '', plural((g.hosts || []).length, 'host', 'hosts'), plural(g.grants || 0, 'grant', 'grants')]
    .filter(Boolean)
    .join(' · ');
}

function Hint({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <p id={id} className="text-xs text-text-muted">
      {children}
    </p>
  );
}

function Check({
  label,
  hint,
  checked,
  onChange,
  id,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  id: string;
}) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-1 h-4 w-4"
        aria-describedby={hint ? id : undefined}
      />
      <span>
        <span className="font-medium">{label}</span>
        {hint && (
          <span id={id} className="block text-text-muted">
            {hint}
          </span>
        )}
      </span>
    </label>
  );
}

function Form({ group, onDone, onCancel }: { group?: SSHHostGroupView; onDone: () => void; onCancel: () => void }) {
  const qc = useQueryClient();
  const freshRetry = useFreshRetry();
  const ids = React.useId();
  const isNew = !group;
  const ed: SSHHostGroup = group?.editable || { host_certs: true };
  const [id, setId] = React.useState(group?.id || '');
  const [label, setLabel] = React.useState(ed.label || '');
  const [description, setDescription] = React.useState(ed.description || '');
  const [patterns, setPatterns] = React.useState((ed.patterns || []).join(', '));
  const [cidrs, setCidrs] = React.useState((ed.source_cidrs || []).join(', '));
  const [vpnOnly, setVpnOnly] = React.useState(!!ed.vpn_only);
  const [hostCerts, setHostCerts] = React.useState(ed.host_certs !== false);
  const [delegable, setDelegable] = React.useState(!!ed.delegable);
  const [shared, setShared] = React.useState(!!ed.create_shared);
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [fresh, setFresh] = React.useState<{ retry: (o?: FreshOptions) => Promise<unknown>; reason?: string } | null>(
    null
  );
  const { people_url: peopleURL } = useSession();
  const peopleHost = React.useMemo(() => {
    try {
      return new URL(peopleURL).host;
    } catch {
      return '';
    }
  }, [peopleURL]);

  const saved = (gid: string) => {
    void invalidateSSH(qc);
    toast.success(isNew ? `Added host group ${gid}.` : `Saved host group ${gid}.`);
    onDone();
  };

  const save = () => {
    const gid = isNew ? id.trim() : group!.id;
    if (!gid || busy) return;
    const form = {
      label: label.trim(),
      description: description.trim(),
      patterns: words(patterns),
      source_cidrs: words(cidrs),
      vpn_only: vpnOnly,
      host_certs: hostCerts,
      delegable,
      create_shared: shared,
    };
    const body = { ...ed, ...form };
    const send = (p?: Proof) =>
      (isNew
        ? api.POST('/api/ssh/hostgroups', { body: { id: gid, ...body, ...(p || {}) } })
        : api.PUT('/api/ssh/hostgroups/{id}', { params: { path: { id: gid } }, body: { ...body, ...(p || {}) } })
      ).then((r) => unwrap<unknown>(r));
    const reason = ed.host_certs !== false && !hostCerts ? HOST_CERTS_OFF_REASON : undefined;
    setError('');
    setFresh(null);
    setBusy(true);
    freshRetry(send).then(
      (r) => {
        setBusy(false);
        if (r.ok) saved(gid);
        else
          setFresh({
            reason,
            retry: (o) =>
              r.retry(o).then(
                () => saved(gid),
                (err: unknown) => {
                  void invalidateSSH(qc);
                  throw err;
                }
              ),
          });
      },
      (err: unknown) => {
        void invalidateSSH(qc);
        setBusy(false);
        setError(err instanceof Error ? err.message : String(err));
      }
    );
  };

  const text = (
    key: string,
    lab: string,
    value: string,
    set: (v: string) => void,
    hint?: string,
    extra: React.InputHTMLAttributes<HTMLInputElement> = {}
  ) => (
    <div className="space-y-1">
      <Label htmlFor={`${ids}-${key}`}>{lab}</Label>
      <Input
        id={`${ids}-${key}`}
        value={value}
        autoComplete="off"
        spellCheck={false}
        aria-describedby={hint ? `${ids}-${key}-hint` : undefined}
        onChange={(e) => set(e.target.value)}
        {...extra}
      />
      {hint && <Hint id={`${ids}-${key}-hint`}>{hint}</Hint>}
    </div>
  );

  return (
    <>
      <form
        className="flex min-w-0 flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
        }}
      >
        {text('id', 'Id', id, setId, isNew ? 'Lowercase letters, digits and dashes.' : "Can't change after it's created.", {
          readOnly: !isNew,
          placeholder: 'web',
        })}
        {text('label', 'Label', label, setLabel)}
        {text('desc', 'Description', description, setDescription)}
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">Which hosts</legend>
          {text(
            'patterns',
            'Unmanaged host name patterns',
            patterns,
            setPatterns,
            "Comma separated. Managed hosts join by picking the group when they're added.",
            { placeholder: '*.lab.example.org' }
          )}
        </fieldset>
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">From where</legend>
          {text('cidrs', 'Only from these networks', cidrs, setCidrs, 'Comma separated, at most 16.', {
            placeholder: '192.0.2.0/24',
          })}
          <Check id={`${ids}-vpn`} label="Only through the Portcullis VPN" checked={vpnOnly} onChange={setVpnOnly} />
        </fieldset>
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">Options</legend>
          <Check
            id={`${ids}-hc`}
            label="Host certificates"
            hint="People's known_hosts trust the host CA for these hosts."
            checked={hostCerts}
            onChange={setHostCerts}
          />
          <Check
            id={`${ids}-del`}
            label="Delegable"
            hint={`Holders of the ssh_access permission may grant on it from ${peopleHost || 'the people site'}.`}
            checked={delegable}
            onChange={setDelegable}
          />
          <Check id={`${ids}-shared`} label="Create shared accounts on managed hosts" checked={shared} onChange={setShared} />
        </fieldset>
      </form>
      {fresh && <FreshNote retry={fresh.retry} reason={fresh.reason} />}
      {error && (
        <p role="alert" className="break-words text-sm text-danger-text">
          {error}
        </p>
      )}
      <div className="mt-auto flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button write type="button" disabled={(isNew && !id.trim()) || busy} onClick={save}>
          Save
        </Button>
      </div>
    </>
  );
}

export function HostGroupSheet({ group, open, onOpenChange }: HostGroupSheetProps) {
  const wide = useMediaQuery('(min-width: 768px)');
  const close = () => onOpenChange(false);
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      {open && (
        <SheetContent
          data-ssh-hg-form=""
          side={wide ? 'right' : 'bottom'}
          className={cn('flex flex-col gap-4 overflow-y-auto', wide ? 'w-full! sm:max-w-[560px]!' : 'h-dvh max-h-dvh')}
        >
          <SheetHeader className="pr-10 text-left">
            <SheetTitle className="break-all">{group ? `Edit host group ${group.id}` : 'New host group'}</SheetTitle>
            <SheetDescription>{group ? hostGroupSubline(group) : 'Access → SSH access → Host groups'}</SheetDescription>
          </SheetHeader>
          <Form key={group?.id || ''} group={group} onDone={close} onCancel={close} />
        </SheetContent>
      )}
    </Sheet>
  );
}
