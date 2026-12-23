'use client';

/**
 * <FileSharingTab inst>: an app whose template has a person_secret option
 * (the old loadFileSharing / credViewHtml, contract §13.16;
 * instance-tabs.html's File sharing frames). One view per person_secret
 * option (GET /api/instances/{id}/credentials answers an array): who has
 * access, their ids, values and password status, Revoke… (an inline
 * confirm in the row; synchronous, up to ~30 s; a 204, then the list is
 * read again), former members' folders and the last sync. Admins list and
 * revoke, never create. Above it, the doctor's lan_only_exposed findings
 * for this instance, each linking to its Doctor card (Rebind… opens the
 * fix: /doctor/?fp=<fp>&fix=1&instance=<id>). On the phone the rows stack.
 */
import * as React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { api, unwrap, type CredentialRow, type CredentialsView, type DoctorFinding, type InstanceView } from '@portcullis/api';
import {
  Button,
  Mono,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  cn,
  toast,
  useMediaQuery,
} from '@portcullis/ui';
import { dayDate, shortDate } from '../../lib/instance/format';
import { useDoctorReport } from '../../lib/instance/queries';
import { fmtBytes } from '../../lib/usage/instance';

type UnitResult = NonNullable<CredentialsView['last_sync']>;

/** The revoke reasons (the old CRED_REASON). */
const CRED_REASON: Record<string, string> = {
  self: 'by the person',
  admin: 'by an administrator',
  leave: 'left the app',
  deleted: 'account deleted',
  restore: 'reset by a restore',
};

/** A row's password words (the old credRowStatus). */
export function credRowStatus(r: CredentialRow): string {
  switch (r.status) {
    case 'active':
      return 'password since ' + dayDate(r.since);
    case 'voided':
      return 'reset by a restore on ' + dayDate(r.since) + ' (no password until they create a new one)';
    case 'revoked':
      return 'revoked (' + (CRED_REASON[r.reason || ''] || r.reason || 'unknown') + ') on ' + dayDate(r.since);
    case 'unavailable':
      return 'unavailable: the username ' + (r.reason || "can't be used");
  }
  return 'no password';
}

/** The last sync's words (the old lastSyncText). */
export function lastSyncText(u: UnitResult | undefined): string {
  if (!u) return 'none yet';
  const when = shortDate(u.at);
  if (u.skipped) return 'skipped (' + u.skipped + '), ' + when;
  if (!u.ok) return 'failed, ' + when + (u.error ? ': ' + u.error : '');
  return 'ok, ' + when + (u.message ? ' (' + u.message + ')' : '');
}

/** The instance's unmuted LAN-only findings (the old PortcullisDoctor.findingsFor(id, ['lan_only_exposed'])). */
export function lanOnlyFindings(findings: DoctorFinding[] | undefined, id: string): DoctorFinding[] {
  return (findings || []).filter((f) => !f.muted && (f.instances || []).includes(id) && f.kind === 'lan_only_exposed');
}

const canRebind = (f: DoctorFinding) =>
  f.fix_class === 'one_click' && (f.fix_kind === 'rebind_port' || (f.more_fix_kinds || []).includes('rebind_port'));

/** The Doctor deep link (one format across Plans 3e, 3b and 5). */
function doctorHref(f: DoctorFinding, id: string, fix: boolean): string {
  return '/doctor/?fp=' + encodeURIComponent(f.fp) + (fix ? '&fix=1' : '') + '&instance=' + encodeURIComponent(id);
}

function useCredentials(id: string) {
  return useQuery({
    queryKey: ['credentials', id],
    queryFn: async () =>
      (await unwrap<CredentialsView[]>(await api.GET('/api/instances/{id}/credentials', { params: { path: { id } } }))) || [],
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
}

function Banner({ f, id }: { f: DoctorFinding; id: string }) {
  const rebind = canRebind(f);
  const bad = f.severity === 'problem';
  return (
    <div
      data-fs-banner=""
      className={cn(
        'flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm',
        bad ? 'border-danger/60 text-danger-text' : 'border-warn/60 text-warn-text'
      )}
    >
      <span className="min-w-0 grow break-words">
        <span aria-hidden="true">⚠ </span>
        {bad && <b className="font-semibold">problem: </b>}
        {f.title} File sharing should only be reachable from your local networks or VPN.
      </span>
      <Button asChild variant="outline" size="sm">
        <Link href={doctorHref(f, id, rebind)} data-doctor-fp={f.fp} data-doctor-fix={rebind ? 'rebind_port' : undefined}>
          {rebind ? 'Rebind… (doctor)' : 'Open in Doctor'}
        </Link>
      </Button>
    </div>
  );
}

type RowState = { phase: 'ask' } | { phase: 'running' } | { phase: 'error'; message: string };

/** The row's action cell: Revoke…, its inline confirm, the wait, a refusal. */
function RevokeCell({
  r,
  state,
  onAsk,
  onCancel,
  onGo,
}: {
  r: CredentialRow;
  state: RowState | undefined;
  onAsk: () => void;
  onCancel: () => void;
  onGo: () => void;
}) {
  const cancelRef = React.useRef<HTMLButtonElement>(null);
  const asking = state?.phase === 'ask';
  React.useEffect(() => {
    if (asking) cancelRef.current?.focus();
  }, [asking]);

  if (state?.phase === 'running') {
    return (
      <span role="status" className="text-sm text-text-muted">
        Revoking… this can take up to 30 seconds.
      </span>
    );
  }
  if (asking) {
    return (
      <span className="inline-flex flex-wrap items-center gap-2 text-sm">
        <span>
          Revoke <Mono className="text-xs">{r.user}</Mono>&apos;s password? Their devices lose access at once.
        </span>
        {/* Cancel first: the safe choice leads the tab order and has the focus. */}
        <Button ref={cancelRef} type="button" size="sm" variant="outline" data-fs-cancel="" onClick={onCancel}>
          Cancel
        </Button>
        <Button write type="button" size="sm" variant="danger" data-fs-revoke-go="" onClick={onGo}>
          Revoke
        </Button>
      </span>
    );
  }
  if (r.status !== 'active') return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {state?.phase === 'error' && (
        <span role="alert" className="text-sm text-danger-text">
          {state.message}
        </span>
      )}
      <Button write type="button" size="sm" variant="outline" data-fs-revoke="" onClick={onAsk}>
        Revoke…
      </Button>
    </span>
  );
}

function idsNode(r: CredentialRow): React.ReactNode {
  const keys = Object.keys(r.ids || {}).sort();
  if (!keys.length) return '—';
  return keys.map((k, i) => (
    <React.Fragment key={k}>
      {i > 0 && ', '}
      {k} <Mono className="text-xs">{String(r.ids![k])}</Mono>
    </React.Fragment>
  ));
}

function valuesText(r: CredentialRow): string {
  const keys = Object.keys(r.values || {}).sort();
  return keys.length ? keys.map((k) => k + ': ' + r.values![k]).join(', ') : '—';
}

function CredView({ id, v, wide, onRevoked }: { id: string; v: CredentialsView; wide: boolean; onRevoked: () => Promise<unknown> }) {
  const headingId = React.useId();
  const [states, setStates] = React.useState<Record<string, RowState>>({});
  const set = (user: string, s: RowState | null) =>
    setStates(({ [user]: _old, ...rest }) => (s ? { ...rest, [user]: s } : rest));

  const revoke = async (user: string) => {
    set(user, { phase: 'running' });
    try {
      await unwrap<void>(
        await api.DELETE('/api/instances/{id}/credentials/{key}/{user}', { params: { path: { id, key: v.key, user } } })
      );
      toast.success(user + "'s password revoked");
      await onRevoked();
      set(user, null);
    } catch (err) {
      set(user, { phase: 'error', message: (err as Error).message || 'Failed' });
    }
  };

  const cell = (r: CredentialRow) => (
    <RevokeCell
      r={r}
      state={states[r.user]}
      onAsk={() => set(r.user, { phase: 'ask' })}
      onCancel={() => set(r.user, null)}
      onGo={() => void revoke(r.user)}
    />
  );
  const rowHooks = (r: CredentialRow) => ({ 'data-fs-row': '', 'data-fs-key': v.key, 'data-fs-user': r.user });
  const rows = v.rows || [];
  const former = (v.folders || []).filter((f) => f.former);

  return (
    <section data-fs-view={v.key} aria-labelledby={headingId} className="min-w-0 space-y-3 rounded-lg border border-border bg-surface p-4">
      <h2 id={headingId} className="text-base font-semibold">
        {v.label || v.key}
      </h2>
      <p className="text-sm">
        People with access: {v.population} · passwords: {v.active}
      </p>
      {!rows.length ? (
        <p className="text-sm text-text-muted">Nobody has access yet.</p>
      ) : wide ? (
        <Table aria-labelledby={headingId}>
          <TableHeader>
            <TableRow>
              <TableHead>Person</TableHead>
              <TableHead>Ids</TableHead>
              <TableHead>Values</TableHead>
              <TableHead>Password</TableHead>
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.user} {...rowHooks(r)}>
                <TableCell>
                  <Mono className="text-xs">{r.user}</Mono>
                </TableCell>
                <TableCell>{idsNode(r)}</TableCell>
                <TableCell>{valuesText(r)}</TableCell>
                <TableCell>{credRowStatus(r)}</TableCell>
                <TableCell data-fs-act="">{cell(r)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <ul className="divide-y divide-border" aria-labelledby={headingId}>
          {rows.map((r) => (
            <li key={r.user} {...rowHooks(r)} className="space-y-1 py-2 text-sm">
              <div>
                <Mono className="text-xs font-semibold">{r.user}</Mono>
              </div>
              <div className="break-words text-text-muted">
                {idsNode(r)} · {valuesText(r)}
              </div>
              <div>{credRowStatus(r)}</div>
              <div data-fs-act="">{cell(r)}</div>
            </li>
          ))}
        </ul>
      )}
      <p className="break-words text-sm">
        Former members&apos; folders:{' '}
        {former.length ? (
          <>
            {former.map((f, i) => (
              <React.Fragment key={f.option + ':' + f.name + ':' + f.uid}>
                {i > 0 && ', '}
                <Mono className="text-xs">{f.name}</Mono> (uid {f.uid}) {f.bytes == null ? 'size unknown' : fmtBytes(f.bytes)}
              </React.Fragment>
            ))}
            {' · kept on disk'}
          </>
        ) : (
          'none'
        )}
      </p>
      <p className="text-sm">Last sync: {lastSyncText(v.last_sync)}</p>
    </section>
  );
}

export function FileSharingTab({ inst }: { inst: InstanceView }) {
  const id = inst.id;
  const creds = useCredentials(id);
  const doctor = useDoctorReport();
  const wide = useMediaQuery('(min-width: 768px)');

  const refresh = () => Promise.all([creds.refetch(), doctor.refetch()]);
  const banners = lanOnlyFindings(doctor.data?.findings, id);

  let body: React.ReactNode;
  if (creds.error) {
    body = (
      <p role="alert" className="text-sm text-danger-text">
        {creds.error.message || 'The passwords could not be read.'}
      </p>
    );
  } else if (!creds.data) {
    body = <Skeleton className="h-32" />;
  } else if (!creds.data.length) {
    body = <p className="text-sm text-text-muted">This app has no file-share passwords.</p>;
  } else {
    body = creds.data.map((v) => <CredView key={v.key} id={id} v={v} wide={wide} onRevoked={() => creds.refetch()} />);
  }

  return (
    <div className="space-y-3">
      {banners.map((f) => (
        <Banner key={f.fp} f={f} id={id} />
      ))}
      {body}
      <div>
        <Button type="button" size="sm" variant="outline" data-fs-reload="" onClick={() => void refresh()}>
          Refresh
        </Button>
      </div>
    </div>
  );
}
