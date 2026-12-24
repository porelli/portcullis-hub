'use client';

/**
 * <GrantSheet grant? open onOpenChange> (web/ssh.js editGrant(), an inline
 * form; mockup (b) Edit grant): ACCESS_SLOTS.actions.grants (New grant…,
 * no grant) and the rows' Edit….
 *
 * - data-ssh-grant-form. Title "New grant" or "Edit grant <id>" with
 *   "<group> → <host group>" under it.
 * - Group, Host group (a select of "id — label"), "Accounts": Each
 *   member's own account and Shared accounts; "Rights": sudo (no sudo /
 *   full sudo), Certificate lifetime in hours (empty = the default),
 *   Port forwarding and Agent forwarding.
 * - Privileged only by the server's check (useGrantCheck, never a local
 *   rule: a host's report can make a harmless-looking grant privileged).
 *   When it says privileged, the amber note "Privileged grant: <why>." plus
 *   what the save asks for (privilegedNote);
 *   when confirm_required, the field "Type <group> to confirm"
 *   (data-ssh-confirm) with "It doesn't match the group's name." until the
 *   trimmed input equals the group exactly.
 * - Save stays off until the check has answered for the current draft
 *   (pending or failed is off), and, when confirm_required, the name
 *   matches. fresh_required: the click starts freshThen() first thing (the
 *   popup opens inside the click) and sends {...draft, confirm, ...proof}.
 *   Otherwise it goes through useFreshRetry(), and a fresh_auth_required
 *   answer shows <FreshNote>. Any refusal shows inline (role="alert").
 * - Preview POSTs /api/ssh/grants/preview and renders "Who could reach
 *   what with this grant" and <AccessTable> in data-ssh-preview, for the
 *   draft it was asked for only: any change clears it. Its check fields
 *   count as the check of that draft; without them the check is failed.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import { api, unwrap, type AccessRow, type GrantCheck, type SSHGrantView } from '@portcullis/api';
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
} from '@portcullis/ui';
import { useFreshRetry, useFreshThen, type FreshOptions, type Proof } from '../../lib/access/fresh';
import { words } from '../../lib/access/model';
import { invalidateSSH, useHostGroups, useSSHSettings } from '../../lib/access/queries';
import type { AccessGo, AccessParams } from '../access/slots';
import { AccessTable } from './access-table';
import { FreshNote } from './fresh-note';
import { useGrantCheck, type GrantDraft } from './use-grant-check';

export interface GrantSheetProps {
  grant?: SSHGrantView;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The action slot's props (unused). */
  params?: AccessParams;
  go?: AccessGo;
}

const OWN = '{username}';

/**
 * "Privileged grant: <why>." plus what the save asks for: the typed name
 * (and the fresh sign-in) when confirm_required, else " A fresh sign-in
 * follows." when only fresh_required, else nothing.
 */
export function privilegedNote(c: Pick<GrantCheck, 'why' | 'confirm_required' | 'fresh_required'>): string {
  const head = `Privileged grant: ${c.why || 'the Hub calls it privileged'}.`;
  if (c.confirm_required) return `${head} Type the group's name again to confirm; a fresh sign-in follows.`;
  if (c.fresh_required) return `${head} A fresh sign-in follows.`;
  return head;
}

const SELECT =
  'h-10 w-full rounded border border-border bg-surface px-2 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50';

function Hint({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <p id={id} className="text-xs text-text-muted">
      {children}
    </p>
  );
}

function Form({ grant, onDone, onCancel }: { grant?: SSHGrantView; onDone: () => void; onCancel: () => void }) {
  const qc = useQueryClient();
  const freshThen = useFreshThen();
  const freshRetry = useFreshRetry();
  const groupsQ = useHostGroups();
  const settingsQ = useSSHSettings();
  const ids = React.useId();
  const isNew = !grant;
  const [group, setGroup] = React.useState(grant?.group || '');
  const [hostGroup, setHostGroup] = React.useState(grant?.host_group || '');
  const [own, setOwn] = React.useState(grant ? (grant.accounts || []).includes(OWN) : true);
  const [shared, setShared] = React.useState((grant?.accounts || []).filter((a) => a !== OWN).join(', '));
  const [sudo, setSudo] = React.useState<'none' | 'full'>(grant?.sudo === 'full' ? 'full' : 'none');
  const [hours, setHours] = React.useState(grant?.ttl_hours ? String(grant.ttl_hours) : '');
  const [pf, setPf] = React.useState(!!grant?.port_forwarding);
  const [af, setAf] = React.useState(!!grant?.agent_forwarding);
  const [typed, setTyped] = React.useState('');
  const [status, setStatus] = React.useState('');
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [fresh, setFresh] = React.useState<{ retry: (o?: FreshOptions) => Promise<unknown> } | null>(null);
  const [preview, setPreview] = React.useState<{ key: string; rows: AccessRow[] } | null>(null);
  const [previewError, setPreviewError] = React.useState('');
  const groups = groupsQ.data || [];
  const hg = hostGroup || groups[0]?.id || '';
  const defaultTTL = settingsQ.data?.default_ttl_hours;

  const draft: GrantDraft = {
    ...(isNew ? {} : { id: grant!.id }),
    group: group.trim(),
    host_group: hg,
    accounts: [...(own ? [OWN] : []), ...words(shared)],
    sudo,
    ttl_hours: Number(hours) || 0,
    port_forwarding: pf,
    agent_forwarding: af,
  };
  const key = JSON.stringify(draft);
  const { state: check, fromPreview } = useGrantCheck(draft);
  const confirmRequired = !check.pending && check.confirm_required;
  const matches = typed.trim() === draft.group;
  const canSave = !check.pending && !!draft.group && !!draft.host_group && (!confirmRequired || matches) && !busy;

  // Any change of a field clears the preview (and what the last save said).
  const change =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      setPreview(null);
      setPreviewError('');
      setFresh(null);
    };

  const saved = () => {
    void invalidateSSH(qc);
    toast.success(`Saved the grant ${draft.group} → ${draft.host_group}.`);
    onDone();
  };
  const failed = (err: unknown) => {
    void invalidateSSH(qc);
    setBusy(false);
    setStatus('');
    setError(err instanceof Error ? err.message : String(err));
  };

  const send = (body: GrantDraft & { confirm?: string } & Partial<Proof>) =>
    (isNew
      ? api.POST('/api/ssh/grants', { body })
      : api.PUT('/api/ssh/grants/{id}', { params: { path: { id: grant!.id } }, body })
    ).then((r) => unwrap<unknown>(r));

  const save = () => {
    if (!canSave || check.pending) return;
    const body = { ...draft, ...(check.confirm_required ? { confirm: typed.trim() } : {}) };
    setError('');
    setFresh(null);
    setBusy(true);
    if (check.fresh_required) {
      // No await before freshThen(): the popup opens inside the click.
      freshThen((p) => send({ ...draft, confirm: typed.trim(), ...p }), { onStatus: setStatus }).then(saved, failed);
      return;
    }
    freshRetry((p?: Proof) => send({ ...body, ...(p || {}) })).then((r) => {
      setBusy(false);
      if (r.ok) saved();
      else setFresh({ retry: (o) => r.retry(o).then(saved, (err: unknown) => (void invalidateSSH(qc), Promise.reject(err))) });
    }, failed);
  };

  const runPreview = () => {
    const asked = draft;
    const askedKey = key;
    setPreviewError('');
    api
      .POST('/api/ssh/grants/preview', { body: asked })
      .then((r) => unwrap<{ rows?: AccessRow[] }>(r))
      .then(
        (v) => {
          fromPreview(asked, v);
          setPreview({ key: askedKey, rows: v?.rows || [] });
        },
        (err: unknown) => setPreviewError(err instanceof Error ? err.message : String(err))
      );
  };

  const shown = preview && preview.key === key ? preview : null;

  return (
    <>
      <form
        className="flex min-w-0 flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
        }}
      >
        <div className="space-y-1">
          <Label htmlFor={`${ids}-group`}>Group</Label>
          <Input
            id={`${ids}-group`}
            value={group}
            placeholder="an LLDAP group"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => change(setGroup)(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${ids}-hg`}>Host group</Label>
          <select
            id={`${ids}-hg`}
            className={SELECT}
            value={hg}
            onChange={(e) => change(setHostGroup)(e.target.value)}
            style={{ minHeight: 'var(--pc-touch)' }}
          >
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.id + (g.label ? ` — ${g.label}` : '')}
              </option>
            ))}
          </select>
        </div>
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">Accounts</legend>
          <label className="flex min-h-[var(--pc-touch)] items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4" checked={own} onChange={(e) => change(setOwn)(e.target.checked)} />
            Each member&apos;s own account
          </label>
          <div className="space-y-1">
            <Label htmlFor={`${ids}-shared`}>Shared accounts</Label>
            <Input
              id={`${ids}-shared`}
              value={shared}
              placeholder="deploy"
              autoComplete="off"
              spellCheck={false}
              aria-describedby={`${ids}-shared-hint`}
              onChange={(e) => change(setShared)(e.target.value)}
            />
            <Hint id={`${ids}-shared-hint`}>Comma separated. root makes the grant privileged.</Hint>
          </div>
        </fieldset>
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">Rights</legend>
          <div className="space-y-1">
            <Label htmlFor={`${ids}-sudo`}>sudo</Label>
            <select
              id={`${ids}-sudo`}
              className={SELECT}
              value={sudo}
              onChange={(e) => change(setSudo)(e.target.value === 'full' ? 'full' : 'none')}
              style={{ minHeight: 'var(--pc-touch)' }}
            >
              <option value="none">no sudo</option>
              <option value="full">full sudo</option>
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${ids}-ttl`}>Certificate lifetime</Label>
            <Input
              id={`${ids}-ttl`}
              type="number"
              inputMode="numeric"
              min={1}
              max={12}
              value={hours}
              aria-describedby={`${ids}-ttl-hint`}
              onChange={(e) => change(setHours)(e.target.value)}
            />
            <Hint id={`${ids}-ttl-hint`}>
              {`hours (1–12, empty = the default${defaultTTL ? ` ${defaultTTL} h` : ''})`}
            </Hint>
          </div>
          <label className="flex min-h-[var(--pc-touch)] items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4" checked={pf} onChange={(e) => change(setPf)(e.target.checked)} />
            Port forwarding
          </label>
          <label className="flex min-h-[var(--pc-touch)] items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4" checked={af} onChange={(e) => change(setAf)(e.target.checked)} />
            Agent forwarding
          </label>
        </fieldset>
        {!check.pending && check.privileged && (
          <div data-ssh-privileged="" className="space-y-2 rounded border border-warn/60 bg-warn/10 p-3 text-sm">
            <p className="break-words">
              {privilegedNote(check)}
            </p>
            {check.confirm_required && (
              <div className="space-y-1">
                <Label htmlFor={`${ids}-confirm`} className="break-all">
                  Type {draft.group} to confirm
                </Label>
                <Input
                  id={`${ids}-confirm`}
                  data-ssh-confirm=""
                  value={typed}
                  placeholder="the group's name, again"
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={matches ? undefined : true}
                  aria-describedby={matches ? undefined : `${ids}-confirm-hint`}
                  onChange={(e) => setTyped(e.target.value)}
                />
                {!matches && (
                  <p id={`${ids}-confirm-hint`} className="text-xs text-danger-text">
                    It doesn&apos;t match the group&apos;s name.
                  </p>
                )}
              </div>
            )}
          </div>
        )}
        {check.pending && check.error && (
          <p role="alert" className="break-words text-sm text-danger-text">
            {`The Hub couldn't check this grant: ${check.error}`}
          </p>
        )}
      </form>
      {fresh && <FreshNote retry={fresh.retry} />}
      <p role="status" className="text-sm text-text-muted">
        {status}
      </p>
      {error && (
        <p role="alert" className="break-words text-sm text-danger-text">
          {error}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" variant="outline" disabled={!draft.group || !draft.host_group} onClick={runPreview}>
          Preview
        </Button>
        <Button write type="button" disabled={!canSave} onClick={save}>
          {!check.pending && check.fresh_required && <Lock className="h-4 w-4" aria-hidden="true" />}
          Save
        </Button>
      </div>
      <div data-ssh-preview="" className="min-w-0 space-y-2">
        {previewError && (
          <p role="alert" className="break-words text-sm text-danger-text">
            {previewError}
          </p>
        )}
        {shown && (
          <>
            <h3 className="text-sm font-semibold">Who could reach what with this grant</h3>
            <AccessTable rows={shown.rows} />
          </>
        )}
      </div>
    </>
  );
}

export function GrantSheet({ grant, open, onOpenChange }: GrantSheetProps) {
  const wide = useMediaQuery('(min-width: 768px)');
  const close = () => onOpenChange(false);
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      {open && (
        <SheetContent
          data-ssh-grant-form=""
          side={wide ? 'right' : 'bottom'}
          className={cn('flex flex-col gap-4 overflow-y-auto', wide ? 'w-full! sm:max-w-[760px]!' : 'h-dvh max-h-dvh')}
        >
          <SheetHeader className="pr-10 text-left">
            <SheetTitle className="break-all">{grant ? `Edit grant ${grant.id}` : 'New grant'}</SheetTitle>
            <SheetDescription className="break-all">
              {grant ? `${grant.group} → ${grant.host_group}` : 'Access → SSH access → Grants'}
            </SheetDescription>
          </SheetHeader>
          <Form key={grant?.id || ''} grant={grant} onDone={close} onCancel={close} />
        </SheetContent>
      )}
    </Sheet>
  );
}
