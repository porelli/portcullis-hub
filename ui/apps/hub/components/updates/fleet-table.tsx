'use client';

/**
 * <FleetTable list>: every app that is not up to date (data-upd-fleet,
 * after updates-list.html): its status in words, the kind (and security
 * when overdue) as badges, the changes, the mode, and one visible action
 * per row (rowAction) with the rest in a ⋯ menu. Up-to-date apps are
 * hidden behind "Show them". Below md the rows stack as cards.
 */
import * as React from 'react';
import Link from 'next/link';
import type { ColumnDef } from '@tanstack/react-table';
import { CircleAlert, CircleX, Loader2, Lock, Mail, MoreHorizontal, Pause, ShieldAlert } from 'lucide-react';
import type { UpdateNow, UpdatesList, UpdateView } from '@portcullis/api';
import {
  Badge,
  Button,
  DataTable,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Mono,
  cn,
} from '@portcullis/ui';
import { useOpProgress } from '../op/op-progress-context';
import {
  MODE_SHORT,
  isUpToDate,
  kindVariant,
  modeLabel,
  rowAction,
  statusText,
  statusNoteParts,
  cardMetaParts,
  type NotePart,
} from '../../lib/updates/model';
import { changeText, elapsed, instanceHref } from '../../lib/updates/format';
import { useUpdateFlow, type UpdateFlow } from './use-update-flow';

/** What a row's cells need beyond the row itself. */
type Ctx = { list: UpdatesList; running: boolean; flow: UpdateFlow; now: Date };

// A context, not a closure: the columns stay one module-level array, so
// their cell components keep their identity (and state) across renders.
const FleetContext = React.createContext<Ctx | null>(null);

function useFleet(): Ctx {
  const ctx = React.useContext(FleetContext);
  if (!ctx) throw new Error('useFleet needs a <FleetTable>');
  return ctx;
}

function InstanceName({ u }: { u: UpdateView }) {
  return (
    <Link className="font-medium text-accent underline-offset-2 hover:underline" href={instanceHref(u.instance)}>
      <Mono>{u.instance}</Mono>
    </Link>
  );
}

function MailTag({ u }: { u: UpdateView }) {
  if (u.status !== 'mail') return null;
  return (
    <Badge variant="outline" className="gap-1">
      <Mail className="h-3 w-3" aria-hidden="true" />
      mail provider
    </Badge>
  );
}

function SecurityBadge({ u }: { u: UpdateView }) {
  if (!u.security?.overdue) return null;
  return (
    <Badge variant="danger" className="gap-1" data-upd-security="">
      <ShieldAlert className="h-3 w-3" aria-hidden="true" />
      security
    </Badge>
  );
}

function KindBadge({ u }: { u: UpdateView }) {
  if (!u.kind || u.status === 'current') return null;
  return <Badge variant={kindVariant(u.kind)}>{u.kind}</Badge>;
}

/** App `id`'s running operation `n`: its step (n of total) and how long it
 * has run (the old nowCell), marked `data-upd-now` (the page's one "now"
 * marker per app) unless `marker` is false (it is marked elsewhere). */
export function NowLine({ id, n, now, marker = true }: { id: string; n: UpdateNow; now: Date; marker?: boolean }) {
  const step = n.step ? `${n.step} (${n.index} of ${n.total})` : 'updating';
  return (
    <span data-upd-now={marker ? id : undefined}>
      {step} · <Mono>{elapsed(n.step_at || n.started_at, now)}</Mono>
    </span>
  );
}

/** The status in words (never a pill), with its note on a second line. */
function StatusCell({ u }: { u: UpdateView }) {
  const ctx = useFleet();
  if (u.updating) {
    return (
      <div>
        <div className="flex items-center gap-1.5">
          <Loader2 className="h-4 w-4 motion-safe:animate-spin text-accent" aria-hidden="true" /> Updating
        </div>
        <div className="text-xs text-text-muted">
          <NowLine id={u.instance} n={u.updating!} now={ctx.now} />
        </div>
      </div>
    );
  }
  const s = statusText(u, ctx.list.window, ctx.list.security_days);
  const parts = statusNoteParts(u, ctx.list, ctx.now);
  return (
    <div>
      <div className="flex flex-wrap items-center gap-1.5">
        {u.status === 'failed' && <Pause className="h-4 w-4 text-danger" aria-hidden="true" />}
        {s.text} <SecurityBadge u={u} />
      </div>
      {parts ? (
        <div className="text-xs text-text-muted">
          <Note u={u} parts={parts} />
        </div>
      ) : (
        s.note && (
          <div className={cn('flex items-center gap-1 text-xs', s.tone === 'danger' ? 'text-danger-text' : 'text-text-muted')}>
            {s.tone === 'danger' && <CircleAlert className="h-3 w-3 shrink-0" aria-hidden="true" />}
            {s.note}
          </div>
        )
      )}
    </div>
  );
}

/** A note's parts (statusNoteParts / cardMetaParts): text, Mono values, the "why" link. */
function Note({ u, parts }: { u: UpdateView; parts: NotePart[] }) {
  const progress = useOpProgress();
  return (
    <span>
      {parts.map((p, i) =>
        typeof p === 'string' ? (
          <React.Fragment key={i}>{p}</React.Fragment>
        ) : 'mono' in p ? (
          <Mono key={i} className="text-xs">
            {p.mono}
          </Mono>
        ) : (
          <button
            key={i}
            type="button"
            className="inline-flex items-center text-accent underline underline-offset-2"
            style={{ minHeight: 'var(--pc-touch)' }}
            onClick={() => progress.open(u.instance, p.why)}
          >
            why
          </button>
        )
      )}
    </span>
  );
}

function Changes({ u }: { u: UpdateView }) {
  return (
    <div className="space-y-0.5">
      {(u.changes || []).map((c) => (
        <div key={c.service}>
          <Mono className="break-all text-xs">{changeText(c)}</Mono>
        </div>
      ))}
    </div>
  );
}

function ModeText({ u }: { u: UpdateView }) {
  return (
    <span className="text-xs" title={modeLabel(u.mode)}>
      {MODE_SHORT[u.mode] || u.mode}
    </span>
  );
}

/** The row's one visible action (rowAction), and an Update's inline refusal. */
function MainAction({ u, full }: { u: UpdateView; full?: boolean }) {
  const ctx = useFleet();
  const progress = useOpProgress();
  const id = u.instance;
  const width = full ? 'w-full' : undefined;
  const a = rowAction(u, ctx.running);
  switch (a.kind) {
    case 'update': {
      const refusal = ctx.flow.refusal[id];
      // The fresh preview loads: Checking…, until the confirm (or a refusal).
      const checking = !!ctx.flow.checking[id];
      return (
        <div className={cn('flex flex-col gap-2', width)}>
          <Button
            write
            variant="outline"
            size="sm"
            className={width}
            data-upd-one={id}
            data-kind={u.kind || ''}
            disabled={!!ctx.flow.blocked[id] || checking}
            aria-busy={checking || undefined}
            onClick={() => void ctx.flow.start(id)}
          >
            {checking ? 'Checking…' : 'Update…'}
          </Button>
          {refusal && (
            <div role="alert" className="flex gap-1.5 text-xs text-danger-text">
              <CircleX className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
              <span>
                Can&apos;t update {id} now: {refusal}
              </span>
            </div>
          )}
        </div>
      );
    }
    case 'progress':
      return (
        <Button
          variant="outline"
          size="sm"
          className={width}
          data-upd-open-panel={id}
          onClick={() => progress.open(id, u.updating?.op_id)}
        >
          Show progress
        </Button>
      );
    case 'review':
      return (
        <Button asChild variant="outline" size="sm" className={width}>
          <Link href={instanceHref(id, 'updates')}>Review…</Link>
        </Button>
      );
    case 'database':
      return (
        <Button asChild variant="outline" size="sm" className={width}>
          <Link href={instanceHref(id, 'database')}>Database…</Link>
        </Button>
      );
    case 'mail':
      return (
        <Button asChild variant="outline" size="sm" className={width}>
          <Link
            href={instanceHref(id, 'mail')}
            data-upd-mail=""
            title="The mail server holds everyone's mail: confirm its update with a fresh sign-in"
          >
            <Lock className="h-4 w-4" aria-hidden="true" />
            Update on Mail tab
          </Link>
        </Button>
      );
    case 'wait':
      return <span className="text-xs text-text-muted">wait for the batch</span>;
    default:
      return null;
  }
}

/** The ⋯ menu: the app's Updates tab, its mode, its backups. */
function RowMenu({ u }: { u: UpdateView }) {
  const a = rowAction(u, false).kind;
  if (a === 'progress' || a === 'database' || a === 'mail') return null;
  const id = u.instance;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={`More for ${id}`} style={{ minWidth: 'var(--pc-touch)' }}>
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild>
          <Link href={instanceHref(id, 'updates')}>Open {id}&apos;s Updates tab</Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href={`${instanceHref(id, 'updates')}#upd-mode`}>Change update mode…</Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <a href={`/backups/?instance=${encodeURIComponent(id)}`}>Backups of {id}</a>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A row below md, as drawn: name and badges, status, changes, mode, the actions. */
function RowCard({ u }: { u: UpdateView }) {
  const ctx = useFleet();
  const s = u.updating ? null : statusText(u, ctx.list.window, ctx.list.security_days);
  const meta = u.updating ? undefined : cardMetaParts(u, ctx.list, ctx.now);
  return (
    <div className="space-y-2 rounded-lg border border-border bg-surface p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <InstanceName u={u} />
        <span className="grow" />
        <SecurityBadge u={u} />
        <MailTag u={u} />
        <KindBadge u={u} />
      </div>
      <div className="text-text-muted">
        {meta ? (
          <span className="text-text">
            {u.status === 'failed' && <Pause className="mr-1 inline h-4 w-4 text-danger" aria-hidden="true" />}
            <Note u={u} parts={meta} />
          </span>
        ) : s ? (
          <>
            <span className="text-text">{s.text}</span>
            {s.note && <span className={s.tone === 'danger' ? 'text-danger-text' : undefined}> · {s.note}</span>}
          </>
        ) : (
          <span className="flex items-center gap-1.5 text-text">
            <Loader2 className="h-4 w-4 motion-safe:animate-spin text-accent" aria-hidden="true" />
            <NowLine id={u.instance} n={u.updating!} now={ctx.now} />
          </span>
        )}
      </div>
      <Changes u={u} />
      <div className="text-xs text-text-muted" title={modeLabel(u.mode)}>
        Mode: {MODE_SHORT[u.mode] || u.mode}
      </div>
      <div className="flex items-start gap-2 pt-1">
        <div className="flex-1">
          <MainAction u={u} full />
        </div>
        <RowMenu u={u} />
      </div>
    </div>
  );
}

const COLUMNS: ColumnDef<UpdateView>[] = [
  {
    id: 'instance',
    header: 'Instance',
    cell: ({ row }) => (
      <div className="flex flex-wrap items-center gap-2">
        <InstanceName u={row.original} /> <MailTag u={row.original} />
      </div>
    ),
  },
  { id: 'status', header: 'Status', cell: ({ row }) => <StatusCell u={row.original} /> },
  { id: 'kind', header: 'Kind', cell: ({ row }) => <KindBadge u={row.original} /> },
  { id: 'changes', header: 'Changes', cell: ({ row }) => <Changes u={row.original} /> },
  { id: 'mode', header: 'Mode', cell: ({ row }) => <ModeText u={row.original} /> },
  {
    id: 'actions',
    header: () => <span className="sr-only">Actions</span>,
    meta: { label: 'Actions' },
    cell: ({ row }) => (
      <div className="flex items-start justify-end gap-1">
        <MainAction u={row.original} />
        <RowMenu u={row.original} />
      </div>
    ),
  },
];

const rowProps = (u: UpdateView) => ({ 'data-upd-row': u.instance });
const renderCard = (u: UpdateView) => <RowCard u={u} />;

/**
 * `others`: the "Other apps" mode while a batch runs (batch.html): the
 * fleet without these apps (the batch's, listed in its own panel), under
 * its own heading.
 */
export function FleetTable({ list, others }: { list: UpdatesList; others?: ReadonlySet<string> }) {
  const flow = useUpdateFlow();
  const [showCurrent, setShowCurrent] = React.useState(false);
  const items = (list.instances || []).filter((u) => !others?.has(u.instance));
  const running = !!list.batch?.running;
  const now = new Date();
  const ctx: Ctx = { list, running, flow, now };
  const nCurrent = items.filter(isUpToDate).length;
  const shown = showCurrent ? items : items.filter((u) => !isUpToDate(u));

  return (
    <FleetContext.Provider value={ctx}>
      <div data-upd-fleet="" className="space-y-3">
        {others && (
          <div className="space-y-1">
            <h2 className="text-lg font-semibold">Other apps</h2>
            <p className="text-sm text-text-muted">
              {list.batch?.op === 'db_upgrade_batch'
                ? 'The apps whose databases are not in this batch (unchanged from the list view).'
                : 'The apps not in this batch: majors, manual-only apps and the mail provider (unchanged from the list view).'}
            </p>
          </div>
        )}
        {!items.length ? (
          <p className="text-sm text-text-muted">{others ? 'No other apps.' : 'No instances.'}</p>
        ) : (
          <>
            {shown.length ? (
              <DataTable columns={COLUMNS} data={shown} rowProps={rowProps} renderCard={renderCard} />
            ) : (
              <p className="text-sm text-text-muted">{others ? 'Every other app is up to date.' : 'Every app is up to date.'}</p>
            )}
            {nCurrent > 0 && (
              <p className="text-sm text-text-muted">
                <span className="upd-current-note">
                  {nCurrent} {nCurrent === 1 ? 'app is' : 'apps are'} up to date{showCurrent ? '' : ' (hidden)'}.
                </span>{' '}
                <button
                  type="button"
                  className="inline-flex items-center text-accent underline underline-offset-2"
                  style={{ minHeight: 'var(--pc-touch)' }}
                  data-upd-toggle-current=""
                  onClick={() => setShowCurrent((v) => !v)}
                >
                  {showCurrent ? 'Hide them' : 'Show them'}
                </button>
              </p>
            )}
          </>
        )}
      </div>
    </FleetContext.Provider>
  );
}
