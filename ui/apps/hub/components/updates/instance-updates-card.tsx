'use client';

/**
 * <InstanceUpdatesCard id>: the instance's Updates card (the old
 * data-upd-section of web/updates.js, after the Plan 2 mockups
 * instance-update.html and major-confirm.html): the status pills, why it
 * is held, the revisions and changes, the security and failure notes, the
 * update mode, and Update now (useUpdateFlow: refusals first, then the
 * confirm, then the progress sheet). Until its preview is in, the card is
 * drawn from the app's /api/updates row, with Update now in Checking….
 */
import * as React from 'react';
import Link from 'next/link';
import type { ColumnDef } from '@tanstack/react-table';
import { useQueryClient } from '@tanstack/react-query';
import { CircleX, Info, Pause, Play } from 'lucide-react';
import type { UpdateChange, UpdatePreview, UpdateView } from '@portcullis/api';
import {
  Badge,
  Button,
  DataTable,
  Mono,
  READ_ONLY_REASON,
  Skeleton,
  confirm,
  toast,
  useCanWrite,
} from '@portcullis/ui';
import { useOpProgress } from '../op/op-progress-context';
import { MODES, kindVariant } from '../../lib/updates/model';
import { instanceHref, tagOf } from '../../lib/updates/format';
import {
  useResumeUpdates,
  useSetUpdateMode,
  useUpdatePreview,
  useUpdatesList,
} from '../../lib/updates/queries';
import { changeVariant, useUpdateFlow } from './use-update-flow';

type Mode = UpdatePreview['mode'];

/** The status pills of the old card (STATUS in web/updates.js). */
const STATUS: Record<UpdatePreview['status'], ['success' | 'warn' | 'info' | 'danger', string]> = {
  current: ['success', 'up to date'],
  available: ['warn', 'update available'],
  database: ['warn', 'database upgrade first'],
  mail: ['info', 'through its Mail tab'],
  failed: ['danger', 'update failed: paused'],
};

/** The card's status pill; a status this UI doesn't know is a muted
 * "Unknown status: <raw>" (fail closed, never a crash). */
function StatusBadge({ status }: { status: string }) {
  if (!Object.prototype.hasOwnProperty.call(STATUS, status)) {
    return (
      <Badge variant="outline" className="font-normal text-text-muted" data-upd-status="unknown">
        Unknown status: {status || '—'}
      </Badge>
    );
  }
  const [variant, words] = STATUS[status as UpdatePreview['status']];
  return <Badge variant={variant}>{words}</Badge>;
}

/** "9 Dec 2026, 04:12", on the browser's clock (an absolute timestamp). */
function when(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

const shortCommit = (c: string | undefined) => (c || '').slice(0, 12);

function Ref({ value }: { value: string | undefined }) {
  return (
    <Mono className="block max-w-[14rem] truncate md:max-w-xs" title={value}>
      {tagOf(value) || '—'}
    </Mono>
  );
}

const CHANGE_COLUMNS: ColumnDef<UpdateChange>[] = [
  { id: 'service', header: 'Service', cell: ({ row }) => <Mono>{row.original.service}</Mono> },
  {
    id: 'change',
    header: 'Change',
    cell: ({ row }) => {
      const c = row.original;
      return (
        <span className="inline-flex flex-wrap gap-1">
          <Badge variant={changeVariant(c.change)}>{c.change}</Badge>
          {(c.advisories || []).length > 0 && (
            <Badge variant="danger" title={c.advisories!.join(', ')}>
              security
            </Badge>
          )}
        </span>
      );
    },
  },
  { id: 'from', header: 'From', cell: ({ row }) => <Ref value={row.original.from} /> },
  { id: 'to', header: 'To', cell: ({ row }) => <Ref value={row.original.to} /> },
];

function Note({
  tone,
  icon: Icon,
  children,
  ...props
}: { tone: 'info' | 'warn' | 'danger'; icon: typeof Info; children: React.ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  const tones = {
    info: 'border-info/40 bg-info/10',
    warn: 'border-warn/40 bg-warn/10',
    danger: 'border-danger/40 bg-danger/10',
  };
  return (
    <div className={`flex gap-2 rounded border p-3 text-sm ${tones[tone]}`} {...props}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function InstanceUpdatesCard({ id }: { id: string }) {
  const queryClient = useQueryClient();
  const canWrite = useCanWrite();
  const progress = useOpProgress();
  const flow = useUpdateFlow();
  const preview = useUpdatePreview(id);
  const { data: list } = useUpdatesList();
  const setMode = useSetUpdateMode();
  const resume = useResumeUpdates();
  const [busy, setBusy] = React.useState(false);
  const [mode, setModeValue] = React.useState<Mode | null>(null);
  const reasonId = React.useId();

  const fresh = preview.data;
  // The list (polled while an update runs) knows best whether one runs now.
  const row = list?.instances.find((u) => u.instance === id);
  // Until the preview is in, the card draws from the already-loaded list
  // row (the preview can take many seconds); Update now says Checking….
  const p: UpdateView | undefined = fresh ?? row;
  const updating = row ? row.updating : p?.updating;

  // An update that was running ended: the card reads the preview again.
  const lastOp = React.useRef<string | undefined>(undefined);
  React.useEffect(() => {
    if (lastOp.current && !updating) queryClient.invalidateQueries({ queryKey: ['update', id] });
    lastOp.current = updating?.op_id;
  }, [updating, id, queryClient]);

  if (preview.isPending && !row) return <Skeleton className="h-48 w-full max-w-[860px]" />;
  if (preview.isError || !p) {
    return (
      <div data-upd-section className="max-w-[860px] rounded-lg border border-border bg-surface p-4">
        <div data-upd-box>
          <div role="alert" className="text-sm text-danger-text">
            {preview.error?.message || 'Failed'}
          </div>
        </div>
      </div>
    );
  }

  const current = mode ?? p.mode;
  const heldMajor = p.status === 'available' && p.kind === 'major' && !p.automatic;
  const canUpdate = p.status === 'available' || p.status === 'failed';
  const refusal = flow.refusal[id];
  // Refused until a database upgrade runs: disabled, with the Database tab
  // link. Any other refusal leaves the button enabled (a click re-reads).
  const blocked = !!flow.blocked[id];
  // No preview yet, or a click reads a fresh one: Checking… (the confirm
  // opens only with the click's fresh preview and its plan_hash).
  const checking = !fresh || !!flow.checking[id];

  async function onMode(next: Mode) {
    setModeValue(next);
    if (
      next === 'auto_all' &&
      !(await confirm({
        title: 'Apply majors automatically?',
        body: `Let the maintenance window apply major updates to ${id} without asking? Each is still backed up first and rolled back on failure.`,
        cancelLabel: 'Keep the current mode',
        confirmLabel: 'Allow majors',
      }))
    ) {
      setModeValue(null);
      return;
    }
    try {
      await setMode.mutateAsync({ id, mode: next });
      toast.success(`Update mode of ${id} saved`);
      // The select shows the saved mode until the preview has it.
      await queryClient.invalidateQueries({ queryKey: ['update', id] });
    } catch (err) {
      toast.error((err as Error).message || 'Failed');
    }
    setModeValue(null);
  }

  async function onResume() {
    try {
      await resume.mutateAsync(id);
      toast.success(`Automatic updates of ${id} resumed`);
    } catch (err) {
      toast.error((err as Error).message || 'Failed');
    }
  }

  async function onUpdate() {
    setBusy(true);
    try {
      await flow.start(id);
    } finally {
      setBusy(false);
    }
  }

  const cur = p.current || { images: {} };
  return (
    <div data-upd-section className="max-w-[860px] rounded-lg border border-border bg-surface p-4">
      <div data-upd-box className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={p.status} />
          {p.kind && p.status !== 'current' && <Badge variant={kindVariant(p.kind)}>{p.kind} update</Badge>}
          {p.automatic && <span className="text-xs text-text-muted">the maintenance window would apply it</span>}
        </div>

        {heldMajor ? (
          <Note tone="info" icon={Pause} data-upd-reason="">
            <b>Held for you.</b> {id}&apos;s mode applies patch and minor updates only, so the maintenance window
            leaves this major one alone.
          </Note>
        ) : (
          p.reason && (
            <p className="text-xs text-text-muted" data-upd-reason="">
              {p.reason}
            </p>
          )
        )}

        {p.failed && (
          <>
            <Note tone="danger" icon={CircleX} data-upd-failed="">
              Last update failed and was rolled back ({when(p.failed.at)}): {p.failed.error}
              {p.failed.archive && (
                <>
                  {' '}
                  — backup <Mono className="break-all">{p.failed.archive}</Mono>
                </>
              )}
              .{' '}
              {p.failed.op_id && (
                <button
                  type="button"
                  className="text-accent underline underline-offset-2"
                  onClick={() => progress.open(id, p.failed!.op_id)}
                >
                  Show what happened
                </button>
              )}
            </Note>
            <div>
              <Button write variant="outline" size="sm" data-upd-resume="" disabled={resume.isPending} onClick={onResume}>
                <Play className="h-4 w-4" aria-hidden="true" />
                Resume automatic updates
              </Button>
            </div>
          </>
        )}

        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-text-muted">Runs</dt>
          <dd>
            {cur.commit ? (
              <>
                template revision <Mono>{shortCommit(cur.commit)}</Mono>
              </>
            ) : (
              'not recorded yet'
            )}
            {cur.recorded_at && <span className="text-xs text-text-muted"> (recorded {when(cur.recorded_at)})</span>}
          </dd>
          {p.target?.commit && (
            <>
              <dt className="text-text-muted">Available</dt>
              <dd>
                revision <Mono>{shortCommit(p.target.commit)}</Mono>
                {p.since && <span className="text-xs text-text-muted"> (since {when(p.since)})</span>}
              </dd>
            </>
          )}
        </dl>

        {(p.changes || []).length > 0 ? (
          <div data-upd-changes="">
            <DataTable columns={CHANGE_COLUMNS} data={p.changes} />
          </div>
        ) : (
          p.status === 'available' && (
            <p className="text-xs text-text-muted">Only the template&apos;s files changed (no image).</p>
          )
        )}

        {p.template_major && (
          <p className="text-xs text-text-muted">
            The template&apos;s own major moves {p.template_major.from} → {p.template_major.to}.
          </p>
        )}
        {(p.databases || []).length > 0 && (
          <p className="text-xs text-text-muted">
            Database majors (the database upgrade handles them):{' '}
            {p.databases!.map((d, i) => (
              <React.Fragment key={d.service}>
                {i > 0 && ', '}
                <Mono>{d.service}</Mono> {d.from} → {d.to}
              </React.Fragment>
            ))}
            .
          </p>
        )}
        {p.security && (
          <p className={p.security.overdue ? 'text-sm text-danger-text' : 'text-sm'} data-upd-security="">
            Fixes {(p.security.advisories || []).join(', ')}
            {p.security.overdue && ': held longer than the security delay'}.
          </p>
        )}
        {p.shared_files_mixed && (
          <p className="text-xs text-text-muted">
            Another instance of this app runs another revision and they share the template&apos;s support files:
            update them together.
          </p>
        )}

        <div className="flex max-w-[420px] flex-col gap-1">
          <label htmlFor="upd-mode" className="text-sm font-medium">
            Update mode
          </label>
          <select
            id="upd-mode"
            data-upd-mode=""
            className="h-10 rounded border border-border bg-surface px-2 text-sm"
            style={{ minHeight: 'var(--pc-touch)' }}
            value={current}
            disabled={!canWrite || setMode.isPending}
            title={canWrite ? undefined : READ_ONLY_REASON}
            aria-describedby={canWrite ? undefined : reasonId}
            onChange={(e) => onMode(e.target.value as Mode)}
          >
            {MODES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          {!canWrite && (
            <span id={reasonId} className="text-xs text-text-muted">
              {READ_ONLY_REASON}
            </span>
          )}
        </div>

        {canUpdate && (
          <>
            <Note tone="warn" icon={Info}>
              Updating stops the app and backs it up first (always); if the new version doesn&apos;t come up healthy,
              the backup is put back and the previous version starts again.
            </Note>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                write
                size="sm"
                data-upd-go=""
                disabled={busy || !!updating || blocked || checking}
                aria-busy={checking || undefined}
                onClick={onUpdate}
              >
                {checking ? 'Checking…' : p.kind === 'major' ? 'Update now…' : 'Update now'}
              </Button>
            </div>
          </>
        )}

        {updating && (
          <div className="flex flex-wrap items-center gap-2 text-sm text-text-muted">
            <span>An update of {id} is running.</span>
            <Button variant="outline" size="sm" onClick={() => progress.open(id, updating.op_id)}>
              Show progress
            </Button>
          </div>
        )}

        <div data-upd-result="">
          {refusal && (
            <div role="alert" className="flex gap-2 rounded border border-danger/40 bg-danger/10 p-3 text-sm">
              <CircleX className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Can&apos;t update {id} now: {refusal}
                {blocked && (
                  <>
                    {' '}
                    <Link
                      className="text-text underline underline-offset-2"
                      href={instanceHref(id, 'database')}
                    >
                      Open the Database tab
                    </Link>
                  </>
                )}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
