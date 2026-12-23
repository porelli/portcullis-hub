'use client';

/**
 * <SchedulesCard> (data-bk-scheds): each server's scheduled instance
 * backups (GET /api/backups/schedules, read-only here: they're set under
 * Settings → Servers; the old web/backups.js schedsHtml). One row per
 * server (data-bk-sched="<server>"): its name, a warn badge with its state
 * when it isn't ready, "<schedule> · next <date> (<ago>) · <n> instances"
 * (", skipped while the server isn't ready" from the server's skipped
 * flag) and Change…. The doctor's server_no_recent_backup findings sit
 * below (data-bk-sched-findings).
 */
import * as React from 'react';
import Link from 'next/link';
import type { BackupScheduleView } from '@portcullis/api';
import { Badge, Button, Skeleton } from '@portcullis/ui';
import { OverviewCard } from '../instance/overview/card';
import { schedText } from '../../lib/backups/model';
import { useBackupDoctorFindings, useBackupSchedules } from '../../lib/backups/queries';
import { useHubTime, useNow, type HubTime } from '../../lib/time/hub-time';
import { SectionError } from './section-error';

const LINK = 'text-accent underline underline-offset-2';

function schedLine(s: BackupScheduleView, t: HubTime, now: number): string {
  const parts = [schedText(s.schedule)];
  if (s.next_run) {
    parts.push(
      'next ' +
        t.dateTime(s.next_run) +
        ' (' +
        t.ago(s.next_run, now) +
        ')' +
        (s.skipped ? ", skipped while the server isn't ready" : '')
    );
  }
  parts.push(s.instances + (s.instances === 1 ? ' instance' : ' instances'));
  return parts.join(' · ');
}

function SchedRow({ s, t, now }: { s: BackupScheduleView; t: HubTime; now: number }) {
  return (
    <li data-bk-sched={s.server} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2 font-medium">
          <span className="break-all">{s.server === 'primary' ? 'This server' : s.name || s.server}</span>
          {s.state && s.state !== 'ready' && <Badge variant="warn">{s.state}</Badge>}
        </div>
        <div className="text-text-muted">{schedLine(s, t, now)}</div>
      </div>
      <Button asChild variant="outline" size="sm">
        <Link href="/settings/?section=servers">Change…</Link>
      </Button>
    </li>
  );
}

/** "Doctor · 1 server has no recent scheduled backup. · Open the Doctor →". */
function DoctorLine() {
  const n = useBackupDoctorFindings().filter((f) => f.kind === 'server_no_recent_backup').length;
  return (
    <div data-bk-sched-findings="" className="flex flex-wrap items-center gap-2 text-sm empty:hidden">
      {n > 0 && (
        <>
          <Badge variant="warn">Doctor</Badge>{' '}
          <span>{n + (n === 1 ? ' server has' : ' servers have') + ' no recent scheduled backup.'}</span>{' '}
          <Link href="/doctor/" className={LINK}>
            Open the Doctor →
          </Link>
        </>
      )}
    </div>
  );
}

export function SchedulesCard() {
  const query = useBackupSchedules();
  const t = useHubTime();
  const now = useNow();

  return (
    <OverviewCard title="Scheduled instance backups" data-bk-scheds="">
      <p className="-mt-2 mb-3 text-sm text-text-muted">
        Set per server under Settings → Servers. Each server&apos;s enabled instances are backed up in turn at the hour
        (the Hub&apos;s time zone); the 3 newest scheduled archives are kept per instance.
      </p>
      {query.data ? (
        <>
          <ul className="mb-2 divide-y divide-border">
            {query.data.map((s) => (
              <SchedRow key={s.server} s={s} t={t} now={now} />
            ))}
          </ul>
          <DoctorLine />
        </>
      ) : query.error ? (
        <SectionError error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <Skeleton data-bk-loading="" className="h-24 w-full" />
      )}
    </OverviewCard>
  );
}
