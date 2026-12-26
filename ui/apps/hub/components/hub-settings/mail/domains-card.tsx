'use client';

/**
 * <DomainsCard v> (id="mail-domains"): Settings → Mail's domains (the old
 * settingsHtml's data-mail-domains table and act()'s domain-on /
 * domain-save / domain-off; the mockup's domains_card).
 *
 * - A DataTable (data-mail-domains): Domain (<Mono>; a draining one adds
 *   DRAINING_LINE, without a date: ruling 3), Mail (domainState's badge),
 *   "Groups (who gets an address there)" (<GroupsInput>, placeholder
 *   groupsHint(d)) and the actions. Each row is data-mail-domain="<name>".
 *   Below md each row is a card: "Who gets an address here" over the
 *   field, and the buttons full width.
 * - An enabled domain: Save groups (domain-save) and Turn off… (domain-off,
 *   danger text); any other: Turn on (domain-on, primary). Each is a
 *   <Button write> (read-only while impersonating).
 * - Each sends PUT /api/mail/domains/{name} {enabled, groups}: the row's
 *   typed groups as an array. Turn off… asks first (confirm(), Cancel
 *   focused, a red Turn off). Toasts: "Mail is on for <name>.", "Saved.",
 *   "Mail for <name> is draining.".
 * - A refusal stays under its row (role="alert"): in_use as <InUseNote>,
 *   a domains.<name>.groups field refusal also marks the field. Every
 *   write ends with invalidateMail.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { api, unwrap, type MailDomainView, type MailSettingsView } from '@portcullis/api';
import { Badge, Button, DataTable, Mono, confirm, toast, useCanWrite } from '@portcullis/ui';
import { SettingsCard } from '../settings-card';
import { InUseNote } from '../in-use-note';
import { GroupsInput } from './groups-input';
import { domainState, groupsHint } from '../../../lib/hub-settings/mail/model';
import { invalidateMail } from '../../../lib/hub-settings/mail/queries';
import { isInUse, refusalOf, type Refusal } from '../../../lib/hub-settings/refusal';

export const DOMAINS_SUB = 'The main domain and the added domains you turn mail on for.';
export const DOMAINS_FOOT =
  'Comma-separated groups. Empty on the main domain: every mailbox; on an added domain: nobody. Mailboxes go to the members of mail_users.';
export const DRAINING_LINE = 'The MX goes after the MTA-STS max_age; mail sent meanwhile is still received.';
/** The drawn Turn off body (it carries DRAIN_WARNING's facts). */
export const OFF_BODY =
  'The MX is removed after the MTA-STS max_age (up to 7 days); mail sent meanwhile is still received. Mailboxes stay.';

type Act = 'domain-on' | 'domain-save' | 'domain-off';

interface RowCtl {
  groupsOf: (d: MailDomainView) => readonly string[];
  setGroups: (name: string, g: string[]) => void;
  busy: (name: string) => boolean;
  errOf: (name: string) => Refusal | undefined;
  run: (d: MailDomainView, a: Act) => void;
  canWrite: boolean;
  /** A per-card prefix for the rows' element ids (names never go into ids). */
  idBase: string;
  indexOf: (name: string) => number;
}

const Ctl = React.createContext<RowCtl | null>(null);
const useCtl = () => React.useContext(Ctl)!;

const errId = (c: RowCtl, d: MailDomainView) => `${c.idBase}-err-${c.indexOf(d.name)}`;

/** The refusal names this row's groups (aria-invalid on the field). */
const groupsRefused = (r: Refusal | undefined, d: MailDomainView) =>
  !!r && !isInUse(r) && r.field === 'domains.' + d.name + '.groups';

function RowError({ d }: { d: MailDomainView }) {
  const c = useCtl();
  const r = c.errOf(d.name);
  if (!r) return null;
  if (isInUse(r)) {
    return (
      <div id={errId(c, d)} className="mt-1.5">
        <InUseNote refusal={r} />
      </div>
    );
  }
  return (
    <p id={errId(c, d)} role="alert" className="mt-1.5 text-sm text-danger-text">
      {r.text}
    </p>
  );
}

function DomainName({ d }: { d: MailDomainView }) {
  return (
    <div className="min-w-0">
      <Mono className="break-all">{d.name}</Mono>
      {d.state === 'draining' ? (
        <p data-mail-draining="" className="mt-0.5 text-xs text-text-muted">
          {DRAINING_LINE}
        </p>
      ) : null}
    </div>
  );
}

function StateBadge({ d }: { d: MailDomainView }) {
  const b = domainState(d.state);
  return <Badge variant={b.variant}>{b.word}</Badge>;
}

function Groups({ d, label, id }: { d: MailDomainView; label?: string; id?: string }) {
  const c = useCtl();
  const r = c.errOf(d.name);
  return (
    <div className="min-w-0">
      <GroupsInput
        id={id}
        value={c.groupsOf(d)}
        placeholder={groupsHint(d)}
        aria-label={label}
        disabled={!c.canWrite}
        errorId={groupsRefused(r, d) ? errId(c, d) : undefined}
        onChange={(g) => c.setGroups(d.name, g)}
      />
      <RowError d={d} />
    </div>
  );
}

function Actions({ d, wide = false }: { d: MailDomainView; wide?: boolean }) {
  const c = useCtl();
  const busy = c.busy(d.name);
  const w = wide ? 'w-full' : '';
  const props = (a: Act) => ({
    write: true,
    type: 'button' as const,
    size: 'sm' as const,
    'data-mail-act': a,
    disabled: busy,
    onClick: () => c.run(d, a),
  });
  if (!d.enabled) {
    return (
      <div className={wide ? 'flex flex-col gap-2' : 'flex flex-wrap justify-end gap-2'}>
        <Button {...props('domain-on')} className={w}>
          Turn on
        </Button>
      </div>
    );
  }
  return (
    <div className={wide ? 'flex flex-col gap-2' : 'flex flex-wrap justify-end gap-2'}>
      <Button {...props('domain-save')} variant="outline" className={w}>
        Save groups
      </Button>
      <Button {...props('domain-off')} variant="outline" className={(w + ' text-danger-text').trim()}>
        Turn off…
      </Button>
    </div>
  );
}

const COLUMNS: ColumnDef<MailDomainView>[] = [
  { id: 'domain', header: 'Domain', cell: ({ row }) => <DomainName d={row.original} /> },
  { id: 'mail', header: 'Mail', cell: ({ row }) => <StateBadge d={row.original} /> },
  {
    id: 'groups',
    header: 'Groups (who gets an address there)',
    cell: function GroupsCell({ row }) {
      return <Groups d={row.original} label={'Groups for ' + row.original.name} />;
    },
  },
  {
    id: 'actions',
    header: () => <span className="sr-only">Actions</span>,
    cell: ({ row }) => <Actions d={row.original} />,
  },
];

function DomainCard({ d }: { d: MailDomainView }) {
  const c = useCtl();
  const fieldId = `${c.idBase}-f-${c.indexOf(d.name)}`;
  return (
    <div className="space-y-2 rounded-lg border border-border bg-surface p-3">
      <div className="flex items-start justify-between gap-2">
        <DomainName d={d} />
        <StateBadge d={d} />
      </div>
      <div className="space-y-1">
        <label htmlFor={fieldId} className="text-xs font-medium text-text-muted">
          Who gets an address here
        </label>
        <Groups d={d} id={fieldId} />
      </div>
      <Actions d={d} wide />
    </div>
  );
}

export interface DomainsCardProps {
  v: MailSettingsView;
}

export function DomainsCard({ v }: DomainsCardProps) {
  const qc = useQueryClient();
  const canWrite = useCanWrite();
  const idBase = React.useId();
  const domains = React.useMemo(() => v.domains || [], [v.domains]);
  const [typed, setTyped] = React.useState<Record<string, string[]>>({});
  const [busy, setBusy] = React.useState<Record<string, boolean>>({});
  const [errs, setErrs] = React.useState<Record<string, Refusal | undefined>>({});

  const run = React.useCallback(
    (d: MailDomainView, a: Act) => {
      const name = d.name;
      const groups = typed[name] ?? d.groups ?? [];
      void (async () => {
        if (a === 'domain-off') {
          const ok = await confirm({
            title: 'Turn mail off for ' + name + '?',
            body: <p>{OFF_BODY}</p>,
            confirmLabel: 'Turn off',
            danger: true,
          });
          if (!ok) return;
        }
        setBusy((b) => ({ ...b, [name]: true }));
        setErrs((e) => ({ ...e, [name]: undefined }));
        let done = false;
        try {
          await unwrap(
            await api.PUT('/api/mail/domains/{name}', {
              params: { path: { name } },
              body: { enabled: a !== 'domain-off', groups: [...groups] },
            })
          );
          done = true;
          toast.success(
            a === 'domain-on'
              ? 'Mail is on for ' + name + '.'
              : a === 'domain-save'
                ? 'Saved.'
                : 'Mail for ' + name + ' is draining.'
          );
        } catch (err) {
          setErrs((e) => ({ ...e, [name]: refusalOf(err) }));
        } finally {
          setBusy((b) => ({ ...b, [name]: false }));
          await invalidateMail(qc);
        }
        // Saved: the row follows the server's groups again (a refusal keeps what was typed).
        if (done)
          setTyped((t) => {
            const { [name]: _saved, ...rest } = t;
            return rest;
          });
      })();
    },
    [qc, typed]
  );

  const ctl: RowCtl = {
    groupsOf: (d) => typed[d.name] ?? d.groups ?? [],
    setGroups: (name, g) => setTyped((t) => ({ ...t, [name]: g })),
    busy: (name) => !!busy[name],
    errOf: (name) => errs[name],
    run,
    canWrite,
    idBase: idBase.replace(/:/g, ''),
    indexOf: (name) => domains.findIndex((d) => d.name === name),
  };

  return (
    <SettingsCard id="mail-domains" title="Domains" sub={DOMAINS_SUB}>
      <Ctl.Provider value={ctl}>
        <div data-mail-domains="">
          <DataTable
            columns={COLUMNS}
            data={domains}
            rowProps={(d) => ({ 'data-mail-domain': d.name })}
            renderCard={(d) => <DomainCard d={d} />}
          />
        </div>
      </Ctl.Provider>
      <p className="mt-2 text-xs text-text-muted">
        Comma-separated groups. Empty on the main domain: every mailbox; on an added domain: nobody. Mailboxes go to the
        members of <Mono>mail_users</Mono>.
      </p>
    </SettingsCard>
  );
}
