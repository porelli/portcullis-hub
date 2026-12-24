'use client';

/**
 * <Certificates> (web/ssh.js renderCerts(); Access mockup (c),
 * Certificates): SSH access → Certificates, ACCESS_SLOTS.ssh.certs.
 *
 * - The person filter: Person (?user=, empty means everyone; a datalist of
 *   usernames) and Show, which calls go() (replaceState). With a person
 *   shown who has unexpired certificates, Revoke all of <u>'s
 *   certificates… (revokeAll). A new host-group filter drops the picks it
 *   hides.
 * - incomplete: the warn note data-ssh-incomplete with the short
 *   fingerprints (full in a title).
 * - Issued: a checkbox ("Select <fp>"), Issued, Person (their page on
 *   people.<domain>), Host group, Key (shortFP), Principals, Valid until,
 *   How ("pkce (own key)") and From; each row data-ssh-cert. ?host_groups=
 *   (comma-joined) filters the rows here, one removable chip per group
 *   (data-ssh-hg-filter). The selection is a set of fingerprints (a key on
 *   two rows counts once); while it has one, the bar (data-ssh-selection)
 *   says "<n> selected · Clear · Revoke <n> key(s)…" (revokeSelected),
 *   and sticks to the bottom below md.
 * - Revoked keys: Key, Why, By, Added, Listed until ("never ends"), a
 *   key unknown badge and Un-revoke… (unrevoke); each row
 *   data-ssh-revoked="<fp>".
 * - Below md both lists are cards, as drawn. Every server string is a
 *   text node.
 */
import * as React from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { X } from 'lucide-react';
import type { IssuedRecord, SSHRevokedView } from '@portcullis/api';
import { Badge, Button, DataTable, Input, Label, Mono, Skeleton, useSession } from '@portcullis/ui';
import { personHref, shortFP } from '../../lib/access/model';
import { useCertificates, useDirectoryUsernames } from '../../lib/access/queries';
import { useHubTime, type HubTime } from '../../lib/time/hub-time';
import { SectionError } from '../access/section-error';
import type { SlotProps } from '../access/slots';
import { keysWord, useRevoke } from './revoke';
import { useUnrevoke } from './unrevoke';

const CHECK = 'h-[18px] w-[18px]';

/** A shortened fingerprint, the full value in its title. */
function FP({ fp, className }: { fp: string; className?: string }) {
  return (
    <Mono title={fp} className={className}>
      {shortFP(fp)}
    </Mono>
  );
}

const how = (c: IssuedRecord) => c.flow + (c.own ? ' (own key)' : '');
const listedUntil = (r: SSHRevokedView, t: HubTime) => (r.until ? t.date(r.until) : 'never ends');

function Person({ user }: { user: string }) {
  const session = useSession();
  let host = '';
  try {
    host = new URL(session.people_url).host;
  } catch {
    host = '';
  }
  return (
    <a
      href={personHref(session, user)}
      target="_blank"
      rel="noopener noreferrer"
      title={host ? `Open ${user}'s page on ${host}` : undefined}
      className="font-mono text-primary underline-offset-2 hover:underline"
    >
      {user}
    </a>
  );
}

interface Sel {
  has: (fp: string) => boolean;
  toggle: (fp: string, on: boolean) => void;
}

function Tick({ fp, sel }: { fp: string; sel: Sel }) {
  return (
    <input
      type="checkbox"
      className={CHECK}
      aria-label={`Select ${fp}`}
      checked={sel.has(fp)}
      onChange={(e) => sel.toggle(fp, e.target.checked)}
    />
  );
}

function IssuedCard({ c, sel, t }: { c: IssuedRecord; sel: Sel; t: HubTime }) {
  const line = `issued ${t.short(c.time)} · valid until ${t.short(c.valid_before)} · ${how(c)} · from ${c.addr}`;
  return (
    <div className="min-w-0 space-y-1 rounded-lg border border-border bg-surface p-3 text-sm">
      <div className="flex min-w-0 items-center gap-2">
        <label className="flex min-h-[var(--pc-touch)] min-w-[var(--pc-touch)] items-center justify-center">
          <Tick fp={c.key_fp} sel={sel} />
        </label>
        <FP fp={c.key_fp} className="min-w-0 truncate" />
      </div>
      <p className="break-words">
        <Person user={c.user} /> · <Mono>{c.host_group}</Mono> · as {(c.principals || []).join(', ')}
      </p>
      <p className="break-words text-text-muted">{line}</p>
    </div>
  );
}

function RevokedCard({ r, t, onUnrevoke }: { r: SSHRevokedView; t: HubTime; onUnrevoke: (r: SSHRevokedView) => void }) {
  const line = `${r.reason} · by ${r.actor} · ${t.short(r.added)} · listed until ${listedUntil(r, t)}`;
  return (
    <div className="min-w-0 space-y-2 rounded-lg border border-border bg-surface p-3 text-sm">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <FP fp={r.fp} className="min-w-0 truncate" />
        {r.no_key && <Badge variant="warn">key unknown</Badge>}
      </div>
      <p className="break-words text-text-muted">{line}</p>
      <UnrevokeButton r={r} onUnrevoke={onUnrevoke} className="w-full" />
    </div>
  );
}

function UnrevokeButton({
  r,
  onUnrevoke,
  className,
}: {
  r: SSHRevokedView;
  onUnrevoke: (r: SSHRevokedView) => void;
  className?: string;
}) {
  return (
    <Button write type="button" variant="outline" size="sm" className={className} aria-label={`Un-revoke ${r.fp}…`} onClick={() => onUnrevoke(r)}>
      Un-revoke…
    </Button>
  );
}

const sub = 'text-sm text-text-muted';

export function Certificates({ params, go }: SlotProps) {
  const t = useHubTime();
  const user = params.user.trim();
  const q = useCertificates(user);
  const people = useDirectoryUsernames();
  const { revokeSelected, revokeAll } = useRevoke();
  const unrevoke = useUnrevoke();
  const ids = React.useId();
  const [who, setWho] = React.useState(params.user);
  const [seenUser, setSeenUser] = React.useState(params.user);
  if (params.user !== seenUser) {
    setSeenUser(params.user);
    setWho(params.user);
  }
  const [picked, setPicked] = React.useState<ReadonlySet<string>>(() => new Set());

  const filter = React.useMemo(
    () =>
      params.host_groups
        .split(',')
        .map((g) => g.trim())
        .filter(Boolean),
    [params.host_groups]
  );
  const all = q.data?.issued;
  const issued = React.useMemo(
    () => (all || []).filter((c) => !filter.length || filter.includes(c.host_group)),
    [all, filter]
  );
  // The selection: the picked fingerprints still listed, in row order, each once.
  const selected = React.useMemo(() => [...new Set(issued.map((c) => c.key_fp))].filter((fp) => picked.has(fp)), [issued, picked]);
  const visibleFPs = React.useMemo(() => [...new Set(issued.map((c) => c.key_fp))], [issued]);
  // A new host-group filter drops the picks it hides (removing the filter
  // later doesn't bring them back).
  const [seenFilter, setSeenFilter] = React.useState(params.host_groups);
  if (params.host_groups !== seenFilter) {
    setSeenFilter(params.host_groups);
    setPicked((s) => new Set([...s].filter((fp) => visibleFPs.includes(fp))));
  }
  const userCerts = user ? (all || []).filter((c) => c.user === user).length : 0;

  const sel: Sel = React.useMemo(
    () => ({
      has: (fp) => picked.has(fp),
      toggle: (fp, on) =>
        setPicked((s) => {
          const n = new Set(s);
          if (on) n.add(fp);
          else n.delete(fp);
          return n;
        }),
    }),
    [picked]
  );
  const clear = React.useCallback(() => setPicked(new Set()), []);
  const allTicked = visibleFPs.length > 0 && visibleFPs.every((fp) => picked.has(fp));

  const issuedColumns = React.useMemo<ColumnDef<IssuedRecord>[]>(
    () => [
      {
        id: 'pick',
        header: () => (
          <input
            type="checkbox"
            className={CHECK}
            aria-label="Select all"
            checked={allTicked}
            onChange={(e) => setPicked(e.target.checked ? new Set(visibleFPs) : new Set())}
          />
        ),
        cell: ({ row }) => <Tick fp={row.original.key_fp} sel={sel} />,
      },
      { id: 'time', header: 'Issued', cell: ({ row }) => <span className="whitespace-nowrap tabular-nums">{t.short(row.original.time)}</span> },
      { id: 'user', header: 'Person', cell: ({ row }) => <Person user={row.original.user} /> },
      { id: 'hg', header: 'Host group', cell: ({ row }) => <Mono>{row.original.host_group}</Mono> },
      { id: 'key', header: 'Key', cell: ({ row }) => <FP fp={row.original.key_fp} className="whitespace-nowrap" /> },
      { id: 'principals', header: 'Principals', cell: ({ row }) => (row.original.principals || []).join(', ') },
      {
        id: 'until',
        header: 'Valid until',
        cell: ({ row }) => <span className="whitespace-nowrap tabular-nums">{t.short(row.original.valid_before)}</span>,
      },
      { id: 'how', header: 'How', cell: ({ row }) => how(row.original) },
      { id: 'from', header: 'From', cell: ({ row }) => <Mono>{row.original.addr}</Mono> },
    ],
    [allTicked, sel, t, visibleFPs]
  );

  const revokedColumns = React.useMemo<ColumnDef<SSHRevokedView>[]>(
    () => [
      { id: 'key', header: 'Key', cell: ({ row }) => <FP fp={row.original.fp} className="whitespace-nowrap" /> },
      { id: 'why', header: 'Why', cell: ({ row }) => row.original.reason },
      { id: 'by', header: 'By', cell: ({ row }) => row.original.actor },
      { id: 'added', header: 'Added', cell: ({ row }) => <span className="whitespace-nowrap tabular-nums">{t.short(row.original.added)}</span> },
      { id: 'listed', header: 'Listed until', cell: ({ row }) => listedUntil(row.original, t) },
      {
        id: 'badge',
        header: () => <span className="sr-only">Note</span>,
        cell: ({ row }) => (row.original.no_key ? <Badge variant="warn">key unknown</Badge> : null),
      },
      {
        id: 'act',
        header: () => <span className="sr-only">Actions</span>,
        cell: ({ row }) => (
          <div className="flex justify-end">
            <UnrevokeButton r={row.original} onUnrevoke={unrevoke} />
          </div>
        ),
      },
    ],
    [t, unrevoke]
  );

  const show = () => go({ section: 'ssh', sub: 'certs', params: { user: who.trim(), host_groups: params.host_groups } });
  const dropFilter = (g: string) =>
    go({ section: 'ssh', sub: 'certs', params: { user, host_groups: filter.filter((x) => x !== g).join(',') } });

  const n = selected.length;

  return (
    <div className="min-w-0 space-y-4">
      <form
        className="flex min-w-0 flex-col gap-2 md:flex-row md:flex-wrap md:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          show();
        }}
      >
        <div className="min-w-0 space-y-1 md:w-64">
          <Label htmlFor={`${ids}-who`}>Person</Label>
          <Input
            id={`${ids}-who`}
            list={`${ids}-people`}
            className="font-mono"
            placeholder="a username (empty: everyone)"
            autoComplete="off"
            spellCheck={false}
            value={who}
            onChange={(e) => setWho(e.target.value)}
          />
          <datalist id={`${ids}-people`}>
            {people.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
        </div>
        <Button type="submit" variant="outline" className="max-md:w-full">
          Show
        </Button>
        {userCerts > 0 && (
          <Button
            write
            type="button"
            variant="outline"
            className="text-danger-text max-md:w-full"
            onClick={() => revokeAll(user, userCerts)}
          >
            Revoke all of {user}&apos;s certificates…
          </Button>
        )}
      </form>

      {filter.length > 0 && (
        <div data-ssh-hg-filter="" className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-text-muted">Host group</span>
          {filter.map((g) => (
            <span key={g} className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-2 py-0.5 pl-3 pr-1">
              <Mono>{g}</Mono>
              <button
                type="button"
                aria-label={`Remove the host group filter ${g}`}
                onClick={() => dropFilter(g)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-full hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      )}

      {q.error && !q.data ? (
        <SectionError what="certificates" error={q.error} onRetry={() => void q.refetch()} />
      ) : !q.data ? (
        <Skeleton data-ssh-loading="" className="h-32 w-full" />
      ) : (
        <>
          {(q.data.incomplete || []).length > 0 && (
            <div data-ssh-incomplete="" className="break-words rounded border border-warn/60 bg-warn/10 p-3 text-sm">
              Revocation incomplete (key unknown):{' '}
              {q.data.incomplete.map((fp, i) => (
                <React.Fragment key={fp}>
                  {i > 0 && ', '}
                  <FP fp={fp} />
                </React.Fragment>
              ))}
              . The Hub never saw that key, so hosts can&apos;t refuse it by fingerprint until its certificate expires.
            </div>
          )}

          <section className="min-w-0 space-y-2" aria-labelledby={`${ids}-issued`}>
            <h2 id={`${ids}-issued`} className="text-base font-semibold">
              Issued
            </h2>
            <p className={sub}>Unexpired certificates, newest first. Revoking a key makes hosts refuse it from their next sync.</p>
            {issued.length ? (
              <DataTable
                columns={issuedColumns}
                data={issued}
                rowProps={(c) => ({ 'data-ssh-cert': c.serial })}
                renderCard={(c) => <IssuedCard c={c} sel={sel} t={t} />}
              />
            ) : (
              <p className={sub}>None.</p>
            )}
            {n > 0 && (
              <div
                data-ssh-selection=""
                className="flex flex-wrap items-center gap-2 rounded border border-border bg-surface-2 p-2 text-sm max-md:sticky max-md:bottom-0 max-md:z-10 max-md:shadow-lg"
              >
                <span role="status" className="mr-auto">
                  {n} selected
                </span>
                <Button type="button" variant="outline" size="sm" onClick={clear}>
                  Clear
                </Button>
                <Button write type="button" variant="danger" size="sm" onClick={() => revokeSelected(selected, issued, clear)}>
                  Revoke {keysWord(n)}…
                </Button>
              </div>
            )}
          </section>

          <section className="min-w-0 space-y-2" aria-labelledby={`${ids}-revoked`}>
            <h2 id={`${ids}-revoked`} className="text-base font-semibold">
              Revoked keys
            </h2>
            <p className={sub}>Hosts refuse these keys. An entry ends when the last certificate of the key would have expired.</p>
            {(q.data.revoked || []).length ? (
              <DataTable
                columns={revokedColumns}
                data={q.data.revoked}
                rowProps={(r) => ({ 'data-ssh-revoked': r.fp })}
                renderCard={(r) => <RevokedCard r={r} t={t} onUnrevoke={unrevoke} />}
              />
            ) : (
              <p className={sub}>None.</p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
