'use client';

/**
 * The disk scan (the old doctor.js scan()): <ScanButton> (data-dr-scan,
 * Run disk checks) POSTs /api/doctor/scan and follows /api/doctor/op
 * (the 202's poll) for that op_id. While it runs the header's status line
 * is <ScanProgress> ("Scanning the shared folders and shared paths… 14 s ·
 * 5 of 12 done"); when it ends <ScanResult> (in data-dr-scan-result) shows
 * scanLine, or the error, plus the warnings, and the report is read again.
 * useDoctorScan() is the state the three share; the page owns it.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import type { OpRecord } from '@portcullis/api';
import { Button, cn } from '@portcullis/ui';
import { scanLine, scanProgress } from '../../lib/doctor/model';
import { invalidateDoctor, useScan } from '../../lib/doctor/queries';
import { OP_WATCH_GIVE_UP_ERRORS, useOpRecordAt } from '../../lib/updates/queries';
import { useNow } from '../../lib/time/hub-time';
import { WARN_NOTE } from './finding-card';
import { ERROR_BOX, errorOf } from './fix-panel';

const OK_NOTE = 'rounded-md border border-success/50 bg-success/10 px-3 py-2 text-sm';
const DOCTOR_OP = '/api/doctor/op';

export interface DoctorScan {
  /** Starting, or running. */
  busy: boolean;
  /** The running record (progress), once read. */
  running?: OpRecord;
  /** The ended record. */
  ended?: OpRecord;
  /** The start's or the poll's error. */
  error?: string;
  start: () => void;
}

export function useDoctorScan(): DoctorScan {
  const qc = useQueryClient();
  const scan = useScan();
  const [op, setOp] = React.useState<{ poll: string; opId: string } | null>(null);
  const [error, setError] = React.useState<string>();
  const q = useOpRecordAt(op?.poll, op?.opId);
  const rec = op && q.data && (!q.data.op_id || q.data.op_id === op.opId) ? q.data : undefined;
  const ended = rec && !rec.running ? rec : undefined;
  const lost = !!op && !rec && q.isError && q.errorUpdateCount >= OP_WATCH_GIVE_UP_ERRORS;

  React.useEffect(() => {
    if (ended) void invalidateDoctor(qc);
  }, [ended, qc]);

  const start = React.useCallback(() => {
    setError(undefined);
    setOp(null);
    scan.mutateAsync().then(
      (acc) => setOp({ poll: acc.poll || DOCTOR_OP, opId: acc.op_id }),
      (err: unknown) => setError(errorOf(err, 'apply').message)
    );
  }, [scan]);

  return {
    busy: scan.isPending || (!!op && !ended && !lost),
    running: rec && rec.running ? rec : undefined,
    ended,
    error: error || (lost ? errorOf(q.error, 'apply').message : undefined),
    start,
  };
}

export function ScanButton({ scan, className }: { scan: DoctorScan; className?: string }) {
  return (
    <Button
      write
      type="button"
      size="sm"
      data-dr-scan=""
      disabled={scan.busy}
      className={cn('max-sm:w-full', className)}
      onClick={scan.start}
    >
      Run disk checks
    </Button>
  );
}

/** The header's status line while the scan runs. */
export function ScanProgress({ scan }: { scan: DoctorScan }) {
  const now = useNow(1000);
  return (
    <p data-dr-progress="" role="status" className="flex items-center gap-2 text-sm text-text-muted">
      <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
      {scan.running ? scanProgress(scan.running, now) : 'Scanning the shared folders and shared paths…'}
    </p>
  );
}

/** What the scan ended with: scanLine or the error, then the warnings. */
export function ScanResult({ scan }: { scan: DoctorScan }) {
  const rec = scan.ended;
  if (scan.error)
    return (
      <div role="alert" className={ERROR_BOX}>
        {scan.error}
      </div>
    );
  if (!rec) return null;
  return (
    <div className="space-y-2">
      {rec.ok ? (
        <div className={OK_NOTE}>{scanLine(rec)}</div>
      ) : (
        <div role="alert" className={ERROR_BOX}>
          {rec.error || 'the scan failed'}
        </div>
      )}
      {(rec.warnings || []).map((w, i) => (
        <div key={i} className={WARN_NOTE}>
          {w}
        </div>
      ))}
    </div>
  );
}
