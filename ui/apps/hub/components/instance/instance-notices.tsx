'use client';

/**
 * <InstanceNotices inst op compat>: what the instance page says between
 * its header and its tabs (instance-overview.html): the op banner (an
 * operation running, or the last one failed), the doctor line, an
 * unfinished delete or restore, the error state and a runtime verdict
 * with its reasons. op is the instance's last operation record (null: it
 * has none; undefined: not read yet).
 */
import * as React from 'react';
import Link from 'next/link';
import { AlertTriangle, Loader2, Stethoscope } from 'lucide-react';
import type { Compat, InstanceView, OpRecord } from '@portcullis/api';
import { cn } from '@portcullis/ui';
import { opPhase, opWords } from '../op/op-words';
import { useOpProgress } from '../op/op-progress-context';
import { useDeleteLauncher } from '../apps/launchers';
import { compatWords } from '../apps/status-badge';
import { elapsed, instanceHref, opClock, plural } from '../../lib/updates/format';
import { findingsFor, useDoctorReport } from '../../lib/instance/queries';

const LINK = 'text-accent underline underline-offset-2';
const LINK_BUTTON = 'inline-flex items-center text-accent underline underline-offset-2';
const NOTE = 'flex items-start gap-2 rounded-md border px-3 py-2 text-sm';

/** "step <n> of <m>": the running step, else the steps done so far. */
function stepOf(r: OpRecord): string {
  const steps = r.steps || [];
  if (!steps.length) return '';
  const at = steps.findIndex((s) => s.state === 'running');
  const n = at >= 0 ? at + 1 : Math.max(1, steps.filter((s) => s.state === 'done').length);
  return 'step ' + n + ' of ' + steps.length;
}

/** The current time, every second while on. */
function useNow(on: boolean): Date {
  const [now, setNow] = React.useState(() => new Date());
  React.useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

/** A sentence's end: the error's own full stop, else one. */
const sentence = (s: string) => s.replace(/[.\s]+$/, '') + '.';

function OpBanner({ id, op }: { id: string; op: OpRecord | null | undefined }) {
  const progress = useOpProgress();
  const phase = op ? opPhase(op) : null;
  const running = phase === 'running' || phase === 'stopping';
  const now = useNow(running);
  if (!op || !phase) return null;

  if (running) {
    const start = op.steps?.find((s) => s.started_at)?.started_at ?? op.at;
    const parts = [op.stopping ? 'Stopping' : opWords(op.op).ing, stepOf(op), elapsed(start, now)].filter(Boolean);
    return (
      <div
        id={'op-banner-' + id}
        data-op-banner="running"
        className={cn(NOTE, 'items-center border-accent/50 bg-surface-2')}
      >
        <Loader2 className="h-4 w-4 shrink-0 text-accent motion-safe:animate-spin" aria-hidden="true" />
        <span className="min-w-0 grow">{parts.join(' · ')}</span>
        <button
          type="button"
          className={LINK_BUTTON}
          style={{ minHeight: 'var(--pc-touch)' }}
          data-op-show={id}
          onClick={() => progress.open(id, op.op_id)}
        >
          Show progress
        </button>
      </div>
    );
  }

  // A failed last operation (the old loadOpBanner): but a Stop the admin
  // asked for is no failure.
  if (op.ok || phase === 'stopped') return null;
  return (
    <div id={'op-banner-' + id} data-op-banner="failed" className={cn(NOTE, 'border-danger/60 bg-surface-2')}>
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger-text" aria-hidden="true" />
      <p className="min-w-0 break-words">
        <span className="text-danger-text">
          Last {op.op} failed ({opClock(op.at)}): {sentence(op.error || 'it failed')}
        </span>{' '}
        <Link href={instanceHref(id, 'logs')} className={LINK} data-op-details={id}>
          Details
        </Link>
        {(op.steps || []).length > 0 && (
          <>
            {' · '}
            <button
              type="button"
              className={LINK_BUTTON}
              style={{ minHeight: 'var(--pc-touch)' }}
              data-op-show={id}
              onClick={() => progress.open(id, op.op_id)}
            >
              {op.stoppable ? 'show steps and Stop' : 'show steps'}
            </button>
          </>
        )}
      </p>
    </div>
  );
}

function DoctorLine({ id }: { id: string }) {
  const { data } = useDoctorReport();
  const found = findingsFor(data, id);
  if (!found.length) return null;
  return (
    <div id={'doctor-line-' + id} data-doctor-line="" className={cn(NOTE, 'items-center border-border text-text-muted')}>
      <Stethoscope className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 grow break-words">
        Doctor: {plural(found.length, 'finding')} for this instance —{' '}
        <b className="font-semibold text-text">{found[0]!.title}</b>.
      </span>
      <Link
        href={'/doctor/?instance=' + encodeURIComponent(id)}
        className={cn(LINK, 'inline-flex shrink-0 items-center')}
        style={{ minHeight: 'var(--pc-touch)' }}
        data-doctor-goto={id}
      >
        Open in Doctor
      </Link>
    </div>
  );
}

const RUNTIME_NAMES: Record<string, string> = { kubernetes: 'Kubernetes', podman: 'Rootless Podman' };

/** The runtime verdict (contract §11.10), degraded or refused, with its reasons on the page. */
function CompatReasons({ compat }: { compat: Compat | undefined }) {
  const w = compatWords(compat);
  if (!compat || !w) return null;
  const reasons = compat.reasons || [];
  const refused = compat.status === 'refused';
  return (
    <section
      data-compat-reasons=""
      className={cn('space-y-2 rounded-md border p-3 text-sm', refused ? 'border-danger/60' : 'border-warn/60')}
    >
      <h2 className={cn('font-semibold', refused ? 'text-danger-text' : 'text-warn-text')}>
        {(RUNTIME_NAMES[compat.runtime] || 'Rootless Podman') + ' ' + w.text}
      </h2>
      {reasons.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5">
          {reasons.map((r, n) => (
            <li key={n}>{r}</li>
          ))}
        </ul>
      )}
      {refused && <p className="text-warn-text">It can&apos;t be started here until the reasons above are resolved.</p>}
    </section>
  );
}

export function InstanceNotices({
  inst,
  op,
  compat,
}: {
  inst: InstanceView;
  op: OpRecord | null | undefined;
  compat: Compat | undefined;
}) {
  const id = inst.id;
  const del = useDeleteLauncher();
  return (
    <div className="space-y-2 empty:hidden" data-inst-notices="">
      <OpBanner id={id} op={op} />
      <DoctorLine id={id} />
      {inst.state === 'deleting' && (
        <p className={cn(NOTE, 'block border-warn/60 text-warn-text')} data-inst-notice="deleting">
          A delete stopped part-way:{' '}
          <button
            type="button"
            className={LINK_BUTTON}
            style={{ minHeight: 'var(--pc-touch)' }}
            data-page-tab-go="delete"
            onClick={() => del.open(id)}
          >
            open Delete
          </button>{' '}
          to finish it (the first backup is kept).
        </p>
      )}
      {inst.state === 'restoring' && (
        <p className={cn(NOTE, 'block border-warn/60 text-warn-text')} data-inst-notice="restoring">
          A restore didn&apos;t finish: restore it again from{' '}
          <Link href={instanceHref(id, 'backups')} className={LINK} data-page-tab-go="backups">
            Backups
          </Link>{' '}
          (its pre-restore backup is put back first).
        </p>
      )}
      {inst.state === 'error' && inst.error && (
        <p className={cn(NOTE, 'block border-danger/60 text-danger-text')} data-inst-notice="error">
          can&apos;t run: {inst.error}
        </p>
      )}
      <CompatReasons compat={compat} />
    </div>
  );
}
