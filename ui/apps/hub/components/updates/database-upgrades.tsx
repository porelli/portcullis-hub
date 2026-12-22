'use client';

/**
 * <DatabaseUpgrades list>: the Database upgrades section of /updates/
 * (data-upd-databases, after updates-list.html; the old databasesHtml of
 * web/updates.js): every database major waiting on its own upgrade, its
 * state in the old DB_STATE words, and — while a db_upgrade_batch runs or
 * after it — each app's step (data-upd-db-step) with one Details per
 * instance (the step's own op record). *Upgrade all databases…* (pending
 * and kept ones; no batch running) opens the typed confirm of
 * major-confirm.html#db, whose approve starts the fresh sign-in in the
 * click itself and then posts the proof.
 */
import * as React from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Lock } from 'lucide-react';
import type { DBBatchItem, DBBatchPreview, DatabaseUpgradeView, OpStep, UpdatesList } from '@portcullis/api';
import {
  Badge,
  Button,
  DataTable,
  Mono,
  cancelFreshAuth,
  confirm,
  freshAuth,
  toast,
  typedConfirm,
} from '@portcullis/ui';
import { engineLabel } from '../../lib/updates/model';
import { fetchDBBatchPreview, useOpRecord, useStartDBBatch } from '../../lib/updates/queries';
import { OpSteps } from '../op/op-steps';

/** The old DB_STATE (web/updates.js), verbatim: badge colour, word, note. */
const DB_STATE: Record<DatabaseUpgradeView['state'], ['warn' | 'danger', string, string]> = {
  pending: ['warn', 'upgrade available', 'The app runs pinned on its old database server until you upgrade it'],
  kept: ['warn', 'app update waiting', 'The app keeps its previous template version until its database is upgraded'],
  held: ['danger', "won't start", "The app won't start until its database is upgraded or a backup is restored"],
  failed: ['danger', 'rollback failed', "A database upgrade's rollback failed: restore the backup it names"],
};

const INTRO =
  "Each upgrade stops its app, takes and verifies a backup, and rolls back on any failure. Run one from the app's Database tab, or all of them, one app after another (the first failure stops the rest).";
const CONFIRM_INTRO =
  'These upgrades run one app after another. Each app stops while its database is backed up, verified and upgraded, and is rolled back on failure; the first failure stops the rest.';
const NO_FRESH_AUTH = "Fresh sign-in isn't available: try again in a moment.";

const instanceHref = (id: string, tab?: string) =>
  `/apps/instance/?id=${encodeURIComponent(id)}${tab ? `&tab=${tab}` : ''}`;

/** A row plus its batch step, and whether it carries its instance's Details. */
type Row = { d: DatabaseUpgradeView; step?: OpStep; details: boolean };

function rowsOf(list: UpdatesList): Row[] {
  const b = list.batch;
  const steps = new Map<string, OpStep>();
  if (b && b.op === 'db_upgrade_batch') for (const s of b.steps || []) steps.set(s.key, s);
  const shown = new Set<string>(); // one Details per instance (its first service's row)
  return (list.databases || []).map((d) => {
    const key = `database:${d.instance}`;
    const step = steps.get(key);
    const details = !!step?.op_id && !shown.has(key);
    if (details) shown.add(key);
    return { d, step, details };
  });
}

function StateBadge({ d }: { d: DatabaseUpgradeView }) {
  const st = DB_STATE[d.state] || ['warn', d.state, ''];
  return <Badge variant={st[0]}>{st[1]}</Badge>;
}

function StateNote({ d }: { d: DatabaseUpgradeView }) {
  const note = d.reason || DB_STATE[d.state]?.[2] || '';
  return note ? <span className="text-xs text-text-muted">{note}</span> : null;
}

/** The batch step's outcome: "upgrading…" while it runs, else its detail. */
function StepText({ step }: { step?: OpStep }) {
  if (!step) return null;
  const text = step.state === 'running' ? 'upgrading…' : step.detail;
  return text ? (
    <small data-upd-db-step="" className="text-xs text-text">
      {text}
    </small>
  ) : null;
}

/** The instance's own operation record, polled while it runs and Details is open. */
function StepRecord({ instance, opId }: { instance: string; opId: string }) {
  const { data, error } = useOpRecord(instance, opId, 'detail');
  if (error) {
    return (
      <p role="alert" className="text-sm text-danger-text">
        {error.message || 'Failed'}
      </p>
    );
  }
  if (!data) return <p className="text-sm text-text-muted">Loading…</p>;
  return <OpSteps record={data} app={instance} />;
}

function Details({ instance, opId }: { instance: string; opId: string }) {
  const [open, setOpen] = React.useState(false);
  const key = `database:${instance}`;
  const panelId = React.useId();
  return (
    <div className="space-y-2">
      <button
        type="button"
        className="inline-flex items-center text-sm text-accent underline underline-offset-2"
        style={{ minHeight: 'var(--pc-touch)' }}
        data-upd-det-toggle={key}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
      >
        Details
      </button>
      <div id={panelId} data-upd-det-row={key} hidden={!open}>
        {open && <StepRecord instance={instance} opId={opId} />}
      </div>
    </div>
  );
}

function StateCell({ r }: { r: Row }) {
  return (
    <div className="flex flex-col items-start gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <StateBadge d={r.d} />
        <StateNote d={r.d} />
      </div>
      <StepText step={r.step} />
      {r.details && <Details instance={r.d.instance} opId={r.step!.op_id!} />}
    </div>
  );
}

function OpenLink({ d, full }: { d: DatabaseUpgradeView; full?: boolean }) {
  return (
    <Button asChild variant="outline" size="sm" className={full ? 'w-full' : undefined}>
      <a href={instanceHref(d.instance, 'database')} data-upd-db-open="">
        Open
      </a>
    </Button>
  );
}

function InstanceName({ d }: { d: DatabaseUpgradeView }) {
  return (
    <a className="font-medium text-accent underline-offset-2 hover:underline" href={instanceHref(d.instance)}>
      <Mono>{d.instance}</Mono>
    </a>
  );
}

const versionOf = (d: DatabaseUpgradeView) => `${d.from || '?'} → ${d.to || '?'}`;

const COLUMNS: ColumnDef<Row>[] = [
  { id: 'instance', header: 'Instance', cell: ({ row }) => <InstanceName d={row.original.d} /> },
  {
    id: 'database',
    header: 'Database',
    cell: ({ row }) => (
      <span>
        <Mono>{row.original.d.service}</Mono>{' '}
        <span className="text-xs text-text-muted">{engineLabel(row.original.d.engine)}</span>
      </span>
    ),
  },
  { id: 'version', header: 'Version', cell: ({ row }) => <Mono>{versionOf(row.original.d)}</Mono> },
  { id: 'state', header: 'State', cell: ({ row }) => <StateCell r={row.original} /> },
  {
    id: 'actions',
    header: () => <span className="sr-only">Actions</span>,
    meta: { label: 'Actions' },
    cell: ({ row }) => (
      <div className="flex justify-end">
        <OpenLink d={row.original.d} />
      </div>
    ),
  },
];

/** A row below md, as drawn: name and state, the database and version, Open. */
function RowCard({ r }: { r: Row }) {
  return (
    <div className="space-y-2 rounded-lg border border-border bg-surface p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <InstanceName d={r.d} />
        <span className="grow" />
        <StateBadge d={r.d} />
      </div>
      <div>
        <Mono>{r.d.service}</Mono> {engineLabel(r.d.engine)} <Mono>{versionOf(r.d)}</Mono>
      </div>
      <StateNote d={r.d} />
      <StepText step={r.step} />
      {r.details && <Details instance={r.d.instance} opId={r.step!.op_id!} />}
      <OpenLink d={r.d} full />
    </div>
  );
}

const rowProps = (r: Row) => ({ 'data-upd-db': `${r.d.instance}/${r.d.service}` });
const renderCard = (r: Row) => <RowCard r={r} />;

/** The confirm's items: each app's plan, or "won't run" and why. */
function Items({ items }: { items: DBBatchItem[] }) {
  return (
    <ul className="my-3 list-disc space-y-1 pl-5">
      {items.map((it) => (
        <li key={it.instance} data-upd-db-item={it.instance}>
          <b>{it.instance}</b>
          {it.services.length > 0 && ': '}
          {it.services.map((s, i) => (
            <React.Fragment key={s.service}>
              {i > 0 && ', '}
              <Mono>{s.service}</Mono>{' '}
              <Mono className="text-xs">
                {s.engine} {String(s.from)} → {String(s.to)}
              </Mono>
            </React.Fragment>
          ))}
          {it.refusals.length > 0 && (
            <>
              {' '}
              <Badge variant="warn">won&apos;t run</Badge>{' '}
              <span className="text-xs text-text-muted">{it.refusals.join('; ')}</span>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * The typed confirm's approve: the fresh sign-in first, with no await
 * before it (its popup needs the click's user activation), then the POST
 * with the proof. A rejection stays in the dialog.
 */
function approve(p: DBBatchPreview, start: ReturnType<typeof useStartDBBatch>['mutateAsync']): () => Promise<void> {
  return () => {
    if (!p.fresh_auth) return Promise.reject(new Error(NO_FRESH_AUTH));
    return freshAuth(p.fresh_auth).then(async (r) => {
      if (r.kind !== 'proof') throw new Error(NO_FRESH_AUTH);
      await start({ plan_hash: p.plan_hash, typed: p.typed, ...r.proof });
      toast.success('Upgrading databases…');
    });
  };
}

function UpgradeAll() {
  const start = useStartDBBatch();
  const [checking, setChecking] = React.useState(false);
  const [error, setError] = React.useState('');

  const open = async () => {
    setError('');
    setChecking(true);
    let p: DBBatchPreview;
    try {
      p = await fetchDBBatchPreview();
    } catch (err) {
      setError((err as Error).message || 'Failed');
      return;
    } finally {
      setChecking(false);
    }
    const items = p.items || [];
    if (!p.plan_hash) {
      await confirm({
        title: 'Upgrade all databases',
        body: (
          <>
            <p>{CONFIRM_INTRO}</p>
            <Items items={items} />
            <p>None of them can run now.</p>
          </>
        ),
        confirmLabel: null,
        cancelLabel: 'Close',
        hooks: { dialog: 'upd-db-dialog', cancel: 'upd-db-cancel' },
      });
      return;
    }
    const k = items.filter((it) => !it.refusals.length).length;
    const ok = await typedConfirm({
      title: 'Upgrade all databases',
      expected: p.typed,
      body: (
        <>
          <p>{CONFIRM_INTRO}</p>
          <Items items={items} />
        </>
      ),
      note: (
        <span className="inline-flex items-center gap-1.5">
          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
          You&apos;ll be asked to sign in again (a fresh sign-in) before it starts.
        </span>
      ),
      confirmLabel: `Upgrade ${k} ${k === 1 ? 'database' : 'databases'}`,
      danger: true,
      onApprove: approve(p, start.mutateAsync),
      hooks: {
        dialog: 'upd-db-dialog',
        input: 'upd-db-typed',
        phrase: 'upd-db-phrase',
        approve: 'upd-db-go',
        cancel: 'upd-db-cancel',
      },
    });
    // Cancel (or Escape) also ends a fresh sign-in still in progress.
    if (!ok) cancelFreshAuth();
  };

  return (
    <div className="flex flex-col items-end gap-2">
      <Button write variant="outline" size="sm" data-upd-db-all="" disabled={checking} onClick={() => void open()}>
        Upgrade all databases…
      </Button>
      <div data-upd-db-box="">
        {checking && <p className="text-sm text-text-muted">Checking…</p>}
        {error && (
          <p role="alert" className="text-sm text-danger-text">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

export function DatabaseUpgrades({ list }: { list: UpdatesList }) {
  const dbs = list.databases || [];
  if (!dbs.length) return null;
  const offer = !list.batch?.running && dbs.some((d) => d.state === 'pending' || d.state === 'kept');
  return (
    <section data-upd-databases="" aria-labelledby="upd-db-title" className="space-y-2">
      <h2 id="upd-db-title" className="text-lg font-semibold">
        Database upgrades
      </h2>
      <p className="max-w-3xl text-sm text-text-muted">{INTRO}</p>
      <DataTable columns={COLUMNS} data={rowsOf(list)} rowProps={rowProps} renderCard={renderCard} />
      {offer && <UpgradeAll />}
    </section>
  );
}
