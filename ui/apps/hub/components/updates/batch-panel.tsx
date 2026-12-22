'use client';

/**
 * <BatchPanel list>: the current or last batch on /updates/ (batch.html;
 * the old summaryHtml / detailFor of web/updates.js): one summary block
 * (who started it and when, how long, the outcome counts as buttons over
 * a segmented bar, Stop after the current app, the backups taken), then
 * every app of the batch in step order with its outcome and an inline
 * Details panel. An updated app stays in this list (no loose list). Once
 * the batch ended the list folds behind "Open batch details". Below md
 * the rows are cards.
 *
 * Details: the running and failed rows open by themselves; the admin's own
 * open or close of a row wins for the page's life. React keeps an open
 * panel's nodes across polls (an open Output, the focus). An inline
 * Details never carries `data-upd-now`: the row's own "now" line does.
 */
import * as React from 'react';
import { useQueries } from '@tanstack/react-query';
import { Check, ChevronDown, CircleHelp, CircleX, Clock, ExternalLink, Loader2, SkipForward, Square, TriangleAlert, X, type LucideIcon } from 'lucide-react';
import { ApiError, type OpRecord, type UpdatesList, type UpdateView } from '@portcullis/api';
import { Badge, Button, Mono, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, cn, toast, useMediaQuery } from '@portcullis/ui';
import { OUTCOME_WORDS, batchRows, batchSummary, type BatchRow, type Outcome } from '../../lib/updates/batch';
import { plural } from '../../lib/updates/model';
import { fetchOpRecord, useOpRecord, useStopBatch } from '../../lib/updates/queries';
import { useOpProgress } from '../op/op-progress-context';
import { opClock } from '../op/op-progress-sheet';
import { OpSteps } from '../op/op-steps';
import { opPhase, opWords } from '../op/op-words';
import { NowLine } from './fleet-table';

const instanceHref = (id: string, tab?: string) =>
  `/apps/instance/?id=${encodeURIComponent(id)}${tab ? `&tab=${tab}` : ''}`;

/** The counts' order (the old summary's, with the running states). */
const ORDER: Outcome[] = ['updated', 'failed', 'running', 'checking', 'queued', 'skipped', 'not_started', 'stopped', 'unknown'];
/** The rows whose Details open by themselves. */
const AUTO_OPEN: ReadonlySet<Outcome> = new Set(['running', 'checking', 'failed', 'unknown']);
/** The outcomes that announce nothing when an open row reaches them. */
const QUIET: ReadonlySet<Outcome> = new Set(['queued', 'checking']);
/** The outcomes whose app may still have an own operation running. */
const LIVE: ReadonlySet<Outcome> = new Set(['running', 'checking', 'queued']);

/** An outcome in words: a count's ("2 updated", "1 stopped with the batch"). */
function countWord(o: Outcome, db: boolean): string {
  if (o === 'updated') return db ? 'upgraded' : 'updated';
  if (o === 'running') return db ? 'upgrading' : 'updating';
  return OUTCOME_WORDS[o];
}

/** An outcome in words on its badge. */
function badgeWord(o: Outcome, db: boolean): string {
  return o === 'stopped' ? 'stopped' : countWord(o, db);
}

const BADGE: Record<Outcome, { variant: 'success' | 'danger' | 'default' | 'secondary' | 'warn' | 'outline'; icon: LucideIcon }> = {
  updated: { variant: 'success', icon: Check },
  failed: { variant: 'danger', icon: X },
  running: { variant: 'default', icon: Loader2 },
  checking: { variant: 'default', icon: Loader2 },
  queued: { variant: 'secondary', icon: Clock },
  skipped: { variant: 'warn', icon: SkipForward },
  not_started: { variant: 'warn', icon: SkipForward },
  stopped: { variant: 'secondary', icon: Square },
  // Fail closed (R32): muted, never success.
  unknown: { variant: 'outline', icon: CircleHelp },
};

/** A segment's fill on the bar (queued: none). */
const SEGMENT: Record<Outcome, string> = {
  updated: 'bg-success',
  failed: 'bg-danger',
  running: 'bg-accent',
  checking: 'bg-accent',
  queued: '',
  skipped: 'bg-warn',
  not_started: 'bg-warn',
  stopped: 'bg-text-muted',
  unknown: 'bg-text-muted',
};

/** A dot's colour next to a count. */
const DOT: Record<Outcome, string> = {
  ...SEGMENT,
  queued: 'bg-text-muted',
};

/** "under a minute", "22 min": the old summary's dur. */
function dur(from: string, to: Date): string {
  const ms = to.getTime() - new Date(from).getTime();
  if (!(ms >= 0)) return '';
  const m = Math.round(ms / 60000);
  return m < 1 ? 'under a minute' : `${m} min`;
}

const detDomId = (key: string) => `upd-det-${key.replace(/[^A-Za-z0-9_-]/g, '_')}`;

/** The step's detail as the row's short note: without its leading
 * "<outcome>: " (the badge already says it; nothing is read from it). */
function noteOf(r: BatchRow): string {
  const d = (r.detail ?? '').trim();
  const lead = `${OUTCOME_WORDS[r.outcome]}: `;
  return d.toLowerCase().startsWith(lead) ? d.slice(lead.length) : d;
}

function OutcomeBadge({ row, db }: { row: BatchRow; db: boolean }) {
  // stepOutcome only gives known outcomes; anything else still fails closed here.
  const b = BADGE[row.outcome] ?? BADGE.unknown;
  const Icon = b.icon;
  const spin = row.outcome === 'running' || row.outcome === 'checking';
  const unknown = b === BADGE.unknown;
  return (
    <Badge
      variant={b.variant}
      className={cn('gap-1', unknown && 'font-normal text-text-muted')}
      data-upd-batch-state={unknown ? 'unknown' : row.outcome}
    >
      <Icon className={cn('h-3 w-3', spin && 'motion-safe:animate-spin')} aria-hidden="true" />
      {unknown ? `unknown: ${row.raw || row.outcome || '—'}` : badgeWord(row.outcome, db)}
    </Badge>
  );
}

/** The row's note next to its badge: the running step, the apps before it, or why. */
function OutcomeNote({ row, u, marker, now }: { row: BatchRow; u?: UpdateView; marker: boolean; now: Date }) {
  if (u?.updating) return <NowLine u={u} now={now} marker={marker} />;
  if (row.outcome === 'queued' && row.before != null) {
    return <span className="text-text-muted">{plural(row.before, 'app')} before it</span>;
  }
  if (row.outcome === 'updated' || LIVE.has(row.outcome)) return null;
  const note = noteOf(row);
  return note ? <span>{note}</span> : null;
}

/** A skipped or not-started app's next step: its Database… or Review… link. */
function RowAction({ row, u }: { row: BatchRow; u?: UpdateView }) {
  if (!u || (row.outcome !== 'skipped' && row.outcome !== 'not_started')) return null;
  if (u.status === 'database') {
    return (
      <Button asChild variant="ghost" size="sm">
        <a href={instanceHref(u.instance, 'database')}>Database…</a>
      </Button>
    );
  }
  if (u.status === 'failed') {
    return (
      <Button asChild variant="ghost" size="sm">
        <a href={instanceHref(u.instance, 'updates')}>Review…</a>
      </Button>
    );
  }
  return null;
}

function Note({ tone, children }: { tone: 'warn' | 'bad' | 'plain'; children: React.ReactNode }) {
  const Icon = tone === 'bad' ? CircleX : tone === 'warn' ? TriangleAlert : null;
  return (
    <div
      className={cn(
        'flex gap-2 rounded border px-3 py-2 text-sm',
        tone === 'bad' ? 'border-danger' : tone === 'warn' ? 'border-warn' : 'border-border text-text-muted'
      )}
    >
      {Icon && (
        <Icon
          className={cn('mt-0.5 h-4 w-4 shrink-0', tone === 'bad' ? 'text-danger-text' : 'text-warn-text')}
          aria-hidden="true"
        />
      )}
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </div>
  );
}

function OpenPanel({ id, opId }: { id: string; opId?: string }) {
  const progress = useOpProgress();
  return (
    <Button variant="outline" size="sm" className="w-full md:w-auto" data-upd-open-panel={id} onClick={() => progress.open(id, opId)}>
      Open progress panel
      <ExternalLink className="h-4 w-4" aria-hidden="true" />
    </Button>
  );
}

function DetailHead({ title, sub, action }: { title: string; sub?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2 md:flex-row md:items-center">
      <p className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">
        <strong>{title}</strong>
        {sub && <span className="text-text-muted"> · {sub}</span>}
      </p>
      {action}
    </div>
  );
}

/** A running app: its steps from the list's own UpdateView.updating. */
function RunningDetail({ u, db }: { u: UpdateView; db: boolean }) {
  const n = u.updating!;
  const op = db ? 'db_upgrade' : 'update';
  const record: OpRecord = {
    op,
    op_id: n.op_id,
    at: n.started_at,
    ok: false,
    running: true,
    stoppable: n.stoppable,
    stopping: n.stopping,
    point_of_no_return: n.point_of_no_return,
    actor: n.actor,
    steps: n.steps,
  };
  const phase = opPhase(record);
  return (
    <div className="space-y-3">
      <DetailHead
        title={opWords(op).title(u.instance, phase)}
        sub={
          <>
            started at <Mono>{opClock(n.started_at)}</Mono>
          </>
        }
        action={<OpenPanel id={u.instance} opId={n.op_id} />}
      />
      <OpSteps record={record} app={u.instance} nowMarker={false} />
    </div>
  );
}

/** An app's own operation record, by the step's op_id. */
function RecordDetail({ row, db }: { row: BatchRow; db: boolean }) {
  const id = row.instance;
  const opId = row.opId!;
  // A stopped app's own update may still run: it is read again while it does.
  const q = useOpRecord(id, opId, row.outcome === 'stopped' || row.outcome === 'running' ? 'detail' : 'once');
  const words = opWords(db ? 'db_upgrade' : 'update');
  if (q.error) {
    if (q.error instanceof ApiError && q.error.status === 404) {
      return (
        <div className="space-y-2">
          <DetailHead title={`${words.ing} ${id} — its record is no longer kept`} />
          <Note tone="warn">
            The Hub no longer keeps this operation&apos;s record (it keeps the last 20 per app): its outcome can&apos;t be
            read. Check the app to see where it stands.
          </Note>
        </div>
      );
    }
    return <Note tone="bad">The record can&apos;t be read right now: {q.error.message || 'failed'}</Note>;
  }
  const rec = q.data;
  if (!rec) return <p className="text-sm text-text-muted">Loading…</p>;
  if (rec.op_id !== opId) {
    return <Note tone="bad">The record can&apos;t be read right now: the Hub answered another operation.</Note>;
  }
  const phase = opPhase(rec);
  const w = opWords(rec.op);
  const start = rec.steps?.find((s) => s.started_at)?.started_at ?? rec.at;
  let sub: React.ReactNode;
  if (phase === 'stopped' || phase === 'stopping' || phase === 'undo_failed') {
    sub = (
      <>
        stopped by {rec.stopped_by || 'the Hub'} at <Mono>{opClock(rec.stopped_at)}</Mono>
      </>
    );
  } else {
    sub = (
      <>
        started by {rec.actor || w.nobody} at <Mono>{opClock(start)}</Mono>
        {phase !== 'running' && (
          <>
            {' '}
            · ended at <Mono>{opClock(rec.at)}</Mono>
          </>
        )}
      </>
    );
  }
  const live = phase === 'running' || phase === 'stopping';
  return (
    <div className="space-y-3">
      <DetailHead title={w.title(id, phase)} sub={sub} action={live ? <OpenPanel id={id} opId={opId} /> : undefined} />
      <OpSteps record={rec} app={id} nowMarker={false} />
    </div>
  );
}

/** What a row's Details shows (the brief's table). */
function RowDetail({ row, u, db, running }: { row: BatchRow; u?: UpdateView; db: boolean; running: boolean }) {
  if (u?.updating) return <RunningDetail u={u} db={db} />;
  if (row.outcome === 'queued' && running) {
    return <Note tone="plain">Waiting for its turn ({plural(row.before ?? 0, 'app')} before it).</Note>;
  }
  if (row.outcome === 'checking') {
    return (
      <Note tone="plain">
        {db ? `Checking that the database of ${row.instance} can be upgraded…` : `Checking that ${row.instance} can be updated…`}
      </Note>
    );
  }
  if (row.opId) return <RecordDetail row={row} db={db} />;
  if (row.detail) return <p className="text-sm [overflow-wrap:anywhere]">{row.detail}</p>;
  return <Note tone="plain">Details aren&apos;t kept for this batch.</Note>;
}

type RowProps = {
  row: BatchRow;
  u?: UpdateView;
  db: boolean;
  running: boolean;
  open: boolean;
  now: Date;
  onToggle: (key: string) => void;
};

/** The instance's page; on a phone card a 44 px (--pc-touch) target. */
function InstanceLink({ id, touch }: { id: string; touch?: boolean }) {
  return (
    <a
      className={cn('font-medium text-accent underline-offset-2 hover:underline', touch && 'inline-flex min-w-0 items-center')}
      style={touch ? { minHeight: 'var(--pc-touch)' } : undefined}
      href={instanceHref(id)}
    >
      <Mono className="break-all">{id}</Mono>
    </a>
  );
}

function DetailsToggle({ row, open, onToggle, phone }: { row: BatchRow; open: boolean; onToggle: (k: string) => void; phone?: boolean }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className={phone ? 'justify-start px-0 text-accent' : undefined}
      data-upd-det-toggle={row.key}
      aria-expanded={open}
      aria-controls={detDomId(row.key)}
      onClick={() => onToggle(row.key)}
    >
      {phone && open ? 'Hide details' : 'Details'}
      <span className="sr-only"> of {row.instance}</span>
      <ChevronDown className={cn('h-4 w-4 transition-transform', open && 'rotate-180')} aria-hidden="true" />
    </Button>
  );
}

function DetailBox({ row, u, db, running, open }: Omit<RowProps, 'onToggle' | 'now'>) {
  return (
    <div id={detDomId(row.key)} data-upd-det={row.key} className="min-w-0 rounded border border-border bg-surface p-3">
      {open && <RowDetail row={row} u={u} db={db} running={running} />}
    </div>
  );
}

function TableRows({ row, u, db, running, open, now, onToggle }: RowProps) {
  return (
    <>
      <TableRow data-upd-batch-row={row.key} className={cn(row.outcome === 'running' && 'bg-surface-2')}>
        <TableCell className="text-text-muted">
          <Mono>{row.index}</Mono>
        </TableCell>
        <TableCell>
          <InstanceLink id={row.instance} />
        </TableCell>
        <TableCell>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <OutcomeBadge row={row} db={db} />
            <OutcomeNote row={row} u={u} marker={running} now={now} />
          </div>
        </TableCell>
        <TableCell>{row.change && <Mono className="break-all text-xs">{row.change}</Mono>}</TableCell>
        <TableCell className="text-xs">{row.took ? <Mono>{row.took}</Mono> : <span className="text-text-muted">—</span>}</TableCell>
        <TableCell>
          <div className="flex items-center justify-end gap-1">
            <RowAction row={row} u={u} />
            <DetailsToggle row={row} open={open} onToggle={onToggle} />
          </div>
        </TableCell>
      </TableRow>
      <TableRow data-upd-det-row={row.key} hidden={!open} className="hover:bg-transparent">
        <TableCell />
        <TableCell colSpan={5}>
          <DetailBox row={row} u={u} db={db} running={running} open={open} />
        </TableCell>
      </TableRow>
    </>
  );
}

function RowCard({ row, u, db, running, open, now, onToggle }: RowProps) {
  return (
    <li
      data-upd-batch-row={row.key}
      className={cn(
        'min-w-0 space-y-2 rounded-lg border bg-surface p-4 text-sm',
        row.outcome === 'failed' ? 'border-danger' : row.outcome === 'running' ? 'border-accent' : 'border-border'
      )}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Mono className="text-xs text-text-muted">{row.index}</Mono>
        <InstanceLink id={row.instance} touch />
        <span className="grow" />
        <OutcomeBadge row={row} db={db} />
      </div>
      <div className="min-w-0 text-text [overflow-wrap:anywhere]">
        <OutcomeNote row={row} u={u} marker={running} now={now} />
      </div>
      {(row.change || row.took) && (
        <div className="text-xs">
          {row.change && <Mono className="break-all">{row.change}</Mono>}
          {row.change && row.took && <span className="text-text-muted"> · </span>}
          {row.took && <Mono className="text-text-muted">{row.took}</Mono>}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <DetailsToggle row={row} open={open} onToggle={onToggle} phone />
        <RowAction row={row} u={u} />
      </div>
      <div data-upd-det-row={row.key} hidden={!open}>
        <DetailBox row={row} u={u} db={db} running={running} open={open} />
      </div>
    </li>
  );
}

/** The backups the batch's apps took: their ended records' result.archive. */
function useBackupsTaken(rows: BatchRow[]): string[] {
  const ended = rows.filter((r) => r.opId && !LIVE.has(r.outcome) && !r.updating);
  const results = useQueries({
    queries: ended.map((r) => ({
      queryKey: ['op-record', r.instance, r.opId],
      queryFn: () => fetchOpRecord(r.instance, r.opId!),
      // useOpRecord's rule: an ended record never goes stale; a running one (a
      // stopped app's update still finishing) stays stale, so a remount or its
      // open Details (the same key, polled) reads it again.
      staleTime: (query: { state: { data?: OpRecord } }) =>
        query.state.data && !query.state.data.running ? Infinity : 0,
    })),
  });
  return ended
    .filter((r, i) => {
      const rec = results[i]?.data;
      return !!rec && rec.op_id === r.opId && !!rec.result?.archive;
    })
    .map((r) => r.instance);
}

/** Who started the batch: its actor, else the maintenance window. */
const whoOf = (who: string) => who || 'the maintenance window';

export function BatchPanel({ list }: { list: UpdatesList }) {
  const batch = list.batch!;
  const wide = useMediaQuery('(min-width: 768px)');
  const now = new Date();
  const db = batch.op === 'db_upgrade_batch';
  const rows = React.useMemo(() => batchRows(batch, list), [batch, list]);
  const s = batchSummary(batch, now);
  const running = s.running;
  const views = new Map((list.instances || []).map((u) => [u.instance, u]));
  const backups = useBackupsTaken(rows);
  const stop = useStopBatch();

  const [userOpen, setUserOpen] = React.useState<Record<string, boolean>>({});
  const [listOpen, setListOpen] = React.useState(false);
  const listId = React.useId();
  const rootRef = React.useRef<HTMLElement>(null);
  const [focusReq, setFocusReq] = React.useState<{ key: string } | null>(null);

  // What the rows were last seen as: `auto`, the rows that opened by
  // themselves (one stays open once it ends, its outcome shown, until the
  // admin closes it); `seen`, each open row's outcome; `live`, the last
  // announcement. Updated while rendering when a poll changes them (React's
  // "storing information from previous renders"), so it converges at once.
  const [track, setTrack] = React.useState<{ auto: Record<string, true>; seen: Record<string, Outcome>; live: string }>({
    auto: {},
    seen: {},
    live: '',
  });
  const isOpen = (r: BatchRow) =>
    r.key in userOpen ? !!userOpen[r.key] : AUTO_OPEN.has(r.outcome) || !!r.updating || !!track.auto[r.key];
  {
    // One polite announcement when an open row's outcome changes (running →
    // updated or failed), never on a poll that leaves it as it was.
    const words = opWords(db ? 'db_upgrade' : 'update');
    const auto = { ...track.auto };
    const seen = { ...track.seen };
    const said: string[] = [];
    let changed = false;
    for (const r of rows) {
      if ((AUTO_OPEN.has(r.outcome) || r.updating) && !auto[r.key]) {
        auto[r.key] = true;
        changed = true;
      }
      if (!isOpen(r) || seen[r.key] === r.outcome) continue;
      const prev = seen[r.key];
      seen[r.key] = r.outcome;
      changed = true;
      if (prev === undefined || QUIET.has(r.outcome)) continue;
      if (r.outcome === 'updated') said.push(words.title(r.instance, 'ok'));
      else if (r.outcome === 'failed') said.push(words.title(r.instance, 'failed'));
      else if (r.outcome === 'running') said.push(words.title(r.instance, 'running'));
      else said.push(`${r.instance}: ${OUTCOME_WORDS[r.outcome]}`);
    }
    if (changed) setTrack({ auto, seen, live: said.length ? said.join('. ') : track.live });
  }
  const live = track.live;
  const toggle = (key: string) => {
    const r = rows.find((x) => x.key === key);
    if (r) setUserOpen((m) => ({ ...m, [key]: !isOpen(r) }));
  };

  const counts = new Map<Outcome, number>();
  for (const r of rows) counts.set(r.outcome, (counts.get(r.outcome) ?? 0) + 1);
  const shownCounts = ORDER.filter((o) => counts.get(o));

  /** A count opens its rows and brings the first one into view, focused. */
  const openCount = (o: Outcome) => {
    const keys = rows.filter((r) => r.outcome === o).map((r) => r.key);
    if (!keys.length) return;
    setUserOpen((m) => ({ ...m, ...Object.fromEntries(keys.map((k) => [k, true])) }));
    setListOpen(true);
    setFocusReq({ key: keys[0]! });
  };
  React.useEffect(() => {
    if (!focusReq) return;
    const el = rootRef.current?.querySelector<HTMLElement>(`[data-upd-det-toggle="${CSS.escape(focusReq.key)}"]`);
    el?.scrollIntoView?.({ block: 'center' });
    el?.focus({ preventScroll: true });
  }, [focusReq]);

  const stopBatch = async () => {
    try {
      await stop.mutateAsync({ op_id: batch.op_id });
      toast.success('The batch stops after the current app');
    } catch (err) {
      toast.error((err as Error).message || 'Failed');
    }
  };

  const countButton = (o: Outcome) => (
    <Button key={o} variant="outline" size="sm" data-upd-count={o} onClick={() => openCount(o)}>
      <span className={cn('h-2 w-2 rounded-full', DOT[o])} aria-hidden="true" />
      {counts.get(o)} {countWord(o, db)}
    </Button>
  );

  const started = (
    <>
      started by {whoOf(s.who)} at <Mono>{opClock(s.start, now)}</Mono>
    </>
  );

  const summary = running ? (
    <p data-upd-batch="" className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">
      <span className="font-semibold">{s.title}</span>{' '}
      <span className="text-text-muted">
        {started} · running {dur(s.start, now) || 'under a minute'} · {s.done} of {plural(s.total, 'app')} done
      </span>
    </p>
  ) : (
    // batch.html's ended summary (R31): this line, then the counts row.
    <p data-upd-batch="" className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">
      <span className="font-semibold">Last batch: {s.title}</span>{' '}
      <span className="text-text-muted">
        {started}, ended <Mono>{opClock(s.end, now)}</Mono>
        {s.end && dur(s.start, new Date(s.end)) ? ` (${dur(s.start, new Date(s.end))})` : ''}
        {batch.stopped_at && (
          <>
            {' '}
            · stopped by {batch.stopped_by || 'the Hub'} at <Mono>{opClock(batch.stopped_at, now)}</Mono>
          </>
        )}
      </span>
    </p>
  );

  const stopButton = running && (
    <Button
      write
      variant="outline"
      size="sm"
      className={wide ? undefined : 'w-full'}
      data-upd-batch-stop=""
      data-op={batch.op_id}
      disabled={stop.isPending}
      onClick={() => void stopBatch()}
    >
      <Square className="h-4 w-4" aria-hidden="true" />
      Stop after the current app
    </Button>
  );

  const showList = running || listOpen;
  const rowProps = (r: BatchRow): RowProps => ({
    row: r,
    u: views.get(r.instance),
    db,
    running,
    open: isOpen(r),
    now,
    onToggle: toggle,
  });

  return (
    <section ref={rootRef} aria-label={running ? 'Running batch' : 'Last batch'} className="min-w-0 space-y-3">
      <div className="min-w-0 space-y-3 rounded-lg border border-border bg-surface p-4">
        <div className="flex flex-col gap-2 md:flex-row md:items-start">
          {summary}
          {wide && stopButton}
        </div>
        <div aria-hidden="true" className="flex h-1.5 overflow-hidden rounded-full bg-surface-2">
          {rows.map((r) => (
            <span key={r.key} className={cn('h-full', SEGMENT[r.outcome])} style={{ width: `${100 / rows.length}%` }} />
          ))}
        </div>
        {shownCounts.length > 0 && <div className="flex flex-wrap gap-2">{shownCounts.map(countButton)}</div>}
        {!wide && stopButton}
        {backups.length > 0 && (
          <p data-upd-batch-backups="" className="text-sm">
            {plural(backups.length, 'backup')} taken:{' '}
            {backups.map((id, i) => (
              <React.Fragment key={id}>
                {i > 0 && ', '}
                <a className="text-accent underline underline-offset-2" href={`/backups/?instance=${encodeURIComponent(id)}`}>
                  {id}
                </a>
              </React.Fragment>
            ))}
            .
          </p>
        )}
        {!running && (
          <Button variant="outline" size="sm" aria-expanded={listOpen} aria-controls={listId} onClick={() => setListOpen((o) => !o)}>
            {listOpen ? 'Hide batch details' : 'Open batch details'}
            <ChevronDown className={cn('h-4 w-4 transition-transform', listOpen && 'rotate-180')} aria-hidden="true" />
          </Button>
        )}
      </div>
      <div id={listId} hidden={!showList} data-upd-batch-list="">
        {showList &&
          (wide ? (
            <Table aria-label={running ? 'The batch, in order' : 'The last batch, in order'}>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-11">#</TableHead>
                  <TableHead>Instance</TableHead>
                  <TableHead>Outcome</TableHead>
                  <TableHead>Change</TableHead>
                  <TableHead>Took</TableHead>
                  <TableHead>
                    <span className="sr-only">Details</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRows key={r.key} {...rowProps(r)} />
                ))}
              </TableBody>
            </Table>
          ) : (
            <ol aria-label={running ? 'The batch, in order' : 'The last batch, in order'} className="space-y-3">
              {rows.map((r) => (
                <RowCard key={r.key} {...rowProps(r)} />
              ))}
            </ol>
          ))}
      </div>
      <p aria-live="polite" className="sr-only" data-upd-live="">
        {live}
      </p>
    </section>
  );
}
