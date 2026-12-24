'use client';

/**
 * <CoreCard> (#backups-core, data-bk-core): what ./portcullis backup
 * records on this server (GET /api/backups/core, contract §11.7; the old
 * web/backups.js coreHtml). The last local and offsite runs with an age
 * badge (warn from the server's run.stale), where offsite goes, and the
 * next run (overdue from the server's core.overdue, never a client clock
 * check; no row on Kubernetes). A records error or no records source
 * replaces the facts; the doctor's backup_stale findings link to the
 * Doctor; "What the Hub can't see" folds into a <details>.
 */
import * as React from 'react';
import Link from 'next/link';
import type { CoreBackupRun, CoreBackupStatus } from '@portcullis/api';
import { Badge, Mono, Skeleton } from '@portcullis/ui';
import { OverviewCard } from '../instance/overview/card';
import { fmtDur, fmtSize } from '../../lib/backups/model';
import { useBackupDoctorFindings, useCoreBackup } from '../../lib/backups/queries';
import { useHubTime, useNow, type HubTime } from '../../lib/time/hub-time';
import { SectionError } from './section-error';

const LINK = 'text-accent underline underline-offset-2';
const MUTED = 'text-text-muted';

function Row({ label, children, ...props }: { label: string; children: React.ReactNode } & React.HTMLAttributes<HTMLElement>) {
  return (
    <div>
      <dt className={MUTED}>{label}</dt>
      <dd {...props}>{children}</dd>
    </div>
  );
}

function RunRow({ label, run, none, t, now }: { label: string; run: CoreBackupRun | null; none: string; t: HubTime; now: number }) {
  if (!run) {
    return (
      <Row label={label} className={MUTED}>
        {none}
      </Row>
    );
  }
  const bits: string[] = [];
  if (typeof run.size === 'number') bits.push(fmtSize(run.size));
  if (typeof run.duration_s === 'number') bits.push('took ' + fmtDur(run.duration_s));
  return (
    <Row label={label}>
      {t.dateTime(run.last_success)}{' '}
      <Badge variant={run.stale ? 'warn' : 'success'} data-bk-age={run.stale ? 'warn' : 'ok'}>
        {t.ago(run.last_success, now)}
      </Badge>
      {bits.length > 0 && <span className={'text-xs ' + MUTED}> {bits.join(', ')}</span>}
    </Row>
  );
}

function Destination({ core }: { core: CoreBackupStatus }) {
  if (core.destination === true) return <>configured</>;
  if (core.destination === false) {
    return (
      <>
        <Badge variant="warn">not configured</Badge> <span className={'text-xs ' + MUTED}>the backups stay on this server</span>
      </>
    );
  }
  return <>not reported by this core</>;
}

function NextRun({ core, t, now }: { core: CoreBackupStatus; t: HubTime; now: number }) {
  if (!core.config_reported) return <>not reported by this core</>;
  if (!core.next_run) {
    return (
      <>
        no backup timer is scheduled
        <div className="mt-1">
          <Mono className="text-xs">./portcullis backup schedule --systemd</Mono>
        </div>
      </>
    );
  }
  if (core.overdue) {
    return (
      <>
        <Badge variant="warn">overdue</Badge> was due {t.dateTime(core.next_run)} ({t.ago(core.next_run, now)})
        {core.config_at && <>; core last reported {t.ago(core.config_at, now)}</>}
      </>
    );
  }
  return (
    <>
      {t.dateTime(core.next_run)} <span className={MUTED}>({t.ago(core.next_run, now)})</span>
    </>
  );
}

/** The old coreNote: what the Hub can't see, folded. */
function CoreNote({ core }: { core: CoreBackupStatus }) {
  const unseen = ['the backups themselves'];
  if (!core.config_reported) unseen.push("their schedule (the host's systemd timer)", 'whether offsite is configured');
  unseen.push('the restic repository or its retention', 'or a backup that failed');
  return (
    <details data-bk-core-note="" className="mt-3 text-sm">
      <summary className="cursor-pointer" style={{ minHeight: 'var(--pc-touch)' }}>
        What the Hub can&apos;t see
      </summary>
      <p className={'text-xs ' + MUTED}>
        The Hub reads only the times <Mono className="text-xs">./portcullis backup</Mono> records. It can&apos;t see{' '}
        {unseen.join(', ')}. A failed run writes no record, so an old “last success” is the only sign of a failure.
      </p>
    </details>
  );
}

function Facts({ core, t, now }: { core: CoreBackupStatus; t: HubTime; now: number }) {
  if (core.error) {
    return (
      <div role="alert" data-bk-core-error="" className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm">
        Core backup records can&apos;t be read: <Mono className="break-all text-xs">{core.error}</Mono>
      </div>
    );
  }
  if (core.source === 'none') {
    return (
      <div data-bk-core-none="" className="rounded-lg border border-info/40 bg-info/10 px-3 py-2 text-sm">
        The Hub can&apos;t see core backups here: core&apos;s backup records aren&apos;t where the Hub reads them.
      </div>
    );
  }
  const kube = core.source === 'kubernetes';
  return (
    <dl className="grid gap-x-4 gap-y-2 text-sm [&>div]:grid [&>div]:gap-x-4 sm:[&>div]:grid-cols-[10rem_minmax(0,1fr)]">
      <RunRow
        label="Last local backup"
        run={core.local}
        none={kube ? 'not recorded on Kubernetes' : 'never recorded'}
        t={t}
        now={now}
      />
      <RunRow label="Last offsite (restic)" run={core.offsite} none="never recorded" t={t} now={now} />
      <Row label="Offsite" data-bk-dest="">
        <Destination core={core} />
      </Row>
      {!kube && (
        <Row label="Next core backup" data-bk-next="">
          <NextRun core={core} t={t} now={now} />
        </Row>
      )}
    </dl>
  );
}

/** The doctor's backup_stale findings, each linking to its finding. */
function DoctorLines() {
  const findings = useBackupDoctorFindings().filter((f) => f.kind === 'backup_stale');
  return (
    <>
      {findings.map((f) => (
        <div key={f.fp} data-bk-core-finding="" className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <Badge variant="warn">Doctor</Badge> <span>{f.title}</span>{' '}
          <Link href={'/doctor/?fp=' + encodeURIComponent(f.fp)} className={LINK}>
            Open in the Doctor →
          </Link>
        </div>
      ))}
    </>
  );
}

export function CoreCard() {
  const query = useCoreBackup();
  const t = useHubTime();
  const now = useNow();
  const core = query.data;

  return (
    <OverviewCard title="Core backup" id="backups-core" data-bk-core="" className="scroll-mt-4">
      <p className={'-mt-2 mb-3 text-sm ' + MUTED}>
        What <Mono className="text-xs">./portcullis backup</Mono> records on this server.
      </p>
      {core ? (
        <>
          <Facts core={core} t={t} now={now} />
          <DoctorLines />
          <CoreNote core={core} />
        </>
      ) : query.error ? (
        <SectionError error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <Skeleton data-bk-loading="" className="h-32 w-full" />
      )}
    </OverviewCard>
  );
}
